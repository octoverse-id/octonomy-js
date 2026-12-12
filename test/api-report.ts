import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { OPERATIONS } from "../src/operations";

// The public-API report (DES-1, ENG-23, ENG-53): the declarations the
// TypeScript compiler emits for every export of src/index.ts, printed without
// comments and sorted by name. It is built with the compiler API rather than
// by normalizing text, so a formatting change in the emitter cannot pass for
// a change in the surface, and `typescript` is pinned exactly so the printer
// stays stable.

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SOURCE = join(ROOT, "src");
const OUT = join(ROOT, ".api-report");

/** One exported declaration, printed. */
export interface Exported {
  name: string;
  /** The printed declaration(s): an overloaded function has several. */
  text: string;
  nodes: ts.Statement[];
}

const printer = ts.createPrinter({ removeComments: true, newLine: ts.NewLineKind.LineFeed });

/** The name a top-level statement declares, if any. */
function declaredNames(statement: ts.Statement): string[] {
  if (ts.isVariableStatement(statement)) {
    return statement.declarationList.declarations.flatMap((declaration) =>
      ts.isIdentifier(declaration.name) ? [declaration.name.text] : [],
    );
  }
  if (
    (ts.isInterfaceDeclaration(statement) ||
      ts.isTypeAliasDeclaration(statement) ||
      ts.isClassDeclaration(statement) ||
      ts.isFunctionDeclaration(statement) ||
      ts.isEnumDeclaration(statement)) &&
    statement.name !== undefined
  ) {
    return [statement.name.text];
  }
  return [];
}

/** Emit src/index.ts's declarations in memory and collect every export, sorted by name. */
export function exportedDeclarations(): Exported[] {
  const config = ts.readConfigFile(join(ROOT, "tsconfig.json"), ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, ROOT);
  const options: ts.CompilerOptions = {
    ...parsed.options,
    declaration: true,
    emitDeclarationOnly: true,
    noEmit: false,
    // `@internal` members (a service's constructor) are not public surface.
    stripInternal: true,
    rootDir: SOURCE,
    outDir: OUT,
  };
  const program = ts.createProgram([join(SOURCE, "index.ts")], options);
  const emitted = new Map<string, string>();
  const result = program.emit(undefined, (file, text) => emitted.set(file, text), undefined, true);
  if (result.diagnostics.length > 0) {
    throw new Error(ts.formatDiagnostics(result.diagnostics, ts.createCompilerHost(options)));
  }

  const checker = program.getTypeChecker();
  const index = program.getSourceFile(join(SOURCE, "index.ts"));
  const module = index === undefined ? undefined : checker.getSymbolAtLocation(index);
  if (module === undefined) {
    throw new Error("src/index.ts has no module symbol");
  }
  const parsedFiles = new Map<string, ts.SourceFile>();
  const exported: Exported[] = [];
  for (const symbol of checker.getExportsOfModule(module)) {
    const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
    const declaration = target.declarations?.[0];
    if (declaration === undefined || target.name !== symbol.name) {
      throw new Error(`cannot report the export ${symbol.name}`);
    }
    const source = relative(SOURCE, declaration.getSourceFile().fileName);
    const file = join(OUT, source.replace(/\.ts$/, ".d.ts"));
    let dts = parsedFiles.get(file);
    if (dts === undefined) {
      const text = emitted.get(file);
      if (text === undefined) {
        throw new Error(`no declarations were emitted for ${source}`);
      }
      dts = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
      parsedFiles.set(file, dts);
    }
    const nodes = dts.statements.filter((statement) =>
      declaredNames(statement).includes(symbol.name),
    );
    const text = nodes
      .map((node) => printer.printNode(ts.EmitHint.Unspecified, node, dts))
      .join("\n");
    exported.push({ name: symbol.name, text, nodes });
  }
  return exported.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** docs/public-api.md: every export's declaration, in one TypeScript block. */
export function renderReport(exported: readonly Exported[]): string {
  return [
    "# Public API",
    "",
    "The declarations the TypeScript compiler emits for every export of `src/index.ts`, without",
    "comments and sorted by name. `test/api-report.test.ts` regenerates this page and fails when it",
    "differs: after an intended change to the exported surface, run",
    "`npx vitest run test/api-report.test.ts -u` and review the diff as part of the change.",
    "",
    "```ts",
    exported.map((entry) => entry.text).join("\n\n"),
    "```",
    "",
  ].join("\n");
}

/** A method of a service class, as the declarations give it. */
export interface MethodShape {
  /** e.g. `tags.get`. */
  name: string;
  /** Each parameter as printed, e.g. `id: string`. */
  parameters: { name: string; optional: boolean; type: string }[];
  returns: string;
}

function printed(node: ts.Node | undefined, file: ts.SourceFile): string {
  return node === undefined ? "" : printer.printNode(ts.EmitHint.Unspecified, node, file);
}

/** Every SDK method's declared signature, in OPERATIONS order. */
export function methodShapes(exported: readonly Exported[]): MethodShape[] {
  const classes = new Map<string, ts.ClassDeclaration>();
  for (const entry of exported) {
    for (const node of entry.nodes) {
      if (ts.isClassDeclaration(node)) {
        classes.set(entry.name, node);
      }
    }
  }
  const client = classes.get("Octonomy");
  if (client === undefined) {
    throw new Error("Octonomy is not exported");
  }
  const services = new Map<string, string>();
  for (const member of client.members) {
    if (ts.isPropertyDeclaration(member) && ts.isIdentifier(member.name) && member.type) {
      services.set(member.name.text, printed(member.type, member.getSourceFile()));
    }
  }
  return OPERATIONS.map((operation) => {
    const [service = "", method = ""] = operation.name.split(".");
    const node = classes
      .get(services.get(service) ?? "")
      ?.members.find(
        (member): member is ts.MethodDeclaration =>
          ts.isMethodDeclaration(member) &&
          ts.isIdentifier(member.name) &&
          member.name.text === method,
      );
    if (node === undefined) {
      throw new Error(`${operation.name} has no declared method`);
    }
    const file = node.getSourceFile();
    return {
      name: operation.name,
      parameters: node.parameters.map((parameter) => ({
        name: printed(parameter.name, file),
        optional: parameter.questionToken !== undefined,
        type: printed(parameter.type, file),
      })),
      returns: printed(node.type, file),
    };
  });
}

/** The interface a method's return type yields, e.g. `Tag` for `Promise<Page<Tag>>`. */
export function modelOf(returns: string): string | null {
  const match = /^(?:Promise<(?:Page<)?|AsyncIterableIterator<)(\w+)>+$/.exec(returns);
  const model = match?.[1];
  return model === undefined || model === "void" ? null : model;
}

/** A type for a Markdown table cell: GFM needs `|` escaped even in code spans. */
function cell(type: string): string {
  return `\`${type.replaceAll("|", "\\|")}\``;
}

/** The body of docs/api.md's "Signatures" section. */
export function renderSignatures(methods: readonly MethodShape[]): string {
  const rows = methods.map((method) => {
    const path = method.parameters.filter((p) => p.name !== "params" && p.name !== "options");
    const params = method.parameters.find((p) => p.name === "params");
    const paramsCell =
      params === undefined
        ? "—"
        : `${cell(params.type.replace(/ \| null$/, ""))}${params.optional ? ", optional" : ""}`;
    const pathCell =
      path.length === 0 ? "—" : path.map((p) => cell(`${p.name}: ${p.type}`)).join(", ");
    return `| \`${method.name}\` | ${pathCell} | ${paramsCell} | ${cell(method.returns)} |`;
  });
  return [
    "Every method's declared parameters and return type, as the published declarations give them;",
    "each also takes `options?: RequestOptions | null` last. `test/api-report.test.ts` checks this",
    "table against the declarations the compiler emits.",
    "",
    "| Method | Path arguments | Params | Returns |",
    "| ------ | -------------- | ------ | ------- |",
    ...rows,
  ].join("\n");
}

/** The body of docs/api.md's "Models" section. */
export function renderModels(
  declarations: readonly Exported[],
  methods: readonly MethodShape[],
): string {
  const returnedBy = new Map<string, string[]>();
  for (const method of methods) {
    const model = modelOf(method.returns);
    if (model !== null) {
      returnedBy.set(model, [...(returnedBy.get(model) ?? []), method.name]);
    }
  }
  const interfaceOf = (model: string) =>
    declarations.find((entry) => entry.name === model)?.nodes.find(ts.isInterfaceDeclaration);
  // A model no method returns, held in one that a method does (Assignment, in
  // BulkAssignResult), gets a table of its own after them.
  const nestedIn = new Map<string, string[]>();
  const queue = [...returnedBy.keys()];
  for (let i = 0; i < queue.length; i++) {
    const holder = queue[i] ?? "";
    const node = interfaceOf(holder);
    for (const member of node?.members.filter(ts.isPropertySignature) ?? []) {
      const held = (member.type?.getText(node?.getSourceFile()) ?? "").replace(
        /(\[\]| \| null)$/,
        "",
      );
      if (returnedBy.has(held) || interfaceOf(held) === undefined) {
        continue;
      }
      if (!nestedIn.has(held)) {
        queue.push(held);
      }
      const holders = nestedIn.get(held) ?? [];
      nestedIn.set(held, holders.includes(holder) ? holders : [...holders, holder]);
    }
  }
  const named = (names: readonly string[]) => names.map((name) => `\`${name}\``).join(", ");
  const blocks = [
    ...[...returnedBy].map(([model, names]) =>
      modelBlock(declarations, model, `Returned by ${named(names)}.`),
    ),
    ...[...nestedIn].map(([model, holders]) =>
      modelBlock(declarations, model, `Held in ${named(holders)}.`),
    ),
  ];
  return [
    "The models the methods return, and the models they hold, with each field's declared type.",
    "`test/api-report.test.ts` checks these tables against the declarations the compiler emits.",
    "",
    blocks.join("\n\n"),
  ].join("\n");
}

/** One model's heading, its note and its fields. */
function modelBlock(declarations: readonly Exported[], model: string, note: string): string {
  const nodes = declarations.find((entry) => entry.name === model)?.nodes ?? [];
  // A discriminated union (TagResolution) ties each field's type to the
  // discriminant, which a field table cannot show: it is shown as declared.
  const alias = nodes.find(ts.isTypeAliasDeclaration);
  if (alias !== undefined) {
    const declared = alias.getText(alias.getSourceFile()).replace(/^export /, "");
    return [`### \`${model}\``, "", note, "", "```ts", declared, "```"].join("\n");
  }
  const node = nodes.find(ts.isInterfaceDeclaration);
  if (node === undefined) {
    throw new Error(`${model} is not an exported interface or type`);
  }
  const file = node.getSourceFile();
  const rows = node.members.filter(ts.isPropertySignature).map((member) => {
    const name = member.name.getText(file) + (member.questionToken ? "?" : "");
    return `| \`${name}\` | ${cell(member.type?.getText(file) ?? "unknown")} |`;
  });
  return [`### \`${model}\``, "", note, "", "| Field | Type |", "| ----- | ---- |", ...rows].join(
    "\n",
  );
}

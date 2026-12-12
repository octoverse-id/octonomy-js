#!/usr/bin/env node
// The guide's proxy recipe, run as written through a local forward proxy (DX-17, ENG-52). CI's
// `proxy` job runs it on Node 22.19.0, undici 8's floor, and on the latest 24. It:
//
//   1. installs undici from this directory's lockfile, and the packed SDK, into an empty project in
//      the system temp directory, with --ignore-scripts;
//   2. takes the ```ts block in docs/guide.md's "Sending requests through a proxy", swaps its proxy
//      and server origins for local ones (each must appear exactly once), and appends one
//      `client.tags.list()`;
//   3. runs it against a forward proxy (CONNECT tunnels and absolute-form requests) in front of
//      scripts/check-support.mjs, and fails unless every request the target received came in on a
//      connection the proxy opened;
//   4. runs it again with the dispatcher removed, and fails unless that run is caught bypassing the
//      proxy, so a pass in step 3 is known to mean something.
//
// Usage: node scripts/proxy-check/check.mjs [TARBALL]   (no TARBALL: pack this checkout's build;
//        make proxy-check builds first)
// Exit codes: 0 the recipe went through the proxy | 1 it did not, or the guide changed shape | 2 usage

import { execFile, execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, request as forward } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { givenTarball, LISTED, packCheckout, startTarget } from "../check-support.mjs";

const PACKAGE = "@octoverse-id/octonomy";
const TOKEN = "proxy-check-token";
const GUIDE = new URL("../../docs/guide.md", import.meta.url);
const PINNED = JSON.parse(readFileSync(new URL("package.json", import.meta.url), "utf8"))
  .dependencies.undici;
// The recipe's placeholders, which this check replaces with local origins.
const PROXY_ORIGIN = '"http://proxy.internal:3128"';
const SERVER_ORIGIN = '"https://octonomy.example.com"';
const WITH_DISPATCHER = "{ ...init, dispatcher }";

function fail(message) {
  throw new Error(message);
}

/** The proxy section's ```ts block, the tenant it names, and the undici major it installs. */
function recipe() {
  const guide = readFileSync(GUIDE, "utf8");
  const start = guide.indexOf("\n## Sending requests through a proxy\n");
  if (start === -1) fail('docs/guide.md has no "## Sending requests through a proxy" section');
  const end = guide.indexOf("\n## ", start + 1);
  const section = guide.slice(start, end === -1 ? undefined : end);
  const block =
    /\n```ts\n([\s\S]*?)\n```\n/.exec(section)?.[1] ?? fail("the proxy section has no ```ts block");
  const tenantId =
    /\btenantId: "([^"]+)"/.exec(block)?.[1] ?? fail("the proxy recipe names no tenantId literal");
  const major =
    /npm install undici@(\d+)\b/.exec(section)?.[1] ??
    fail("the proxy section has no `npm install undici@<major>` line");
  return { block, tenantId, major };
}

function replaceOnce(text, from, to) {
  const count = text.split(from).length - 1;
  if (count !== 1) {
    fail(`the proxy recipe holds ${from} ${count} times, not once: update scripts/proxy-check`);
  }
  return text.replace(from, () => to);
}

/** A forward proxy that records the local port of every connection it opens to an upstream. */
async function startProxy() {
  const upstreamPorts = new Set();
  let handled = 0;
  const server = createServer((request, response) => {
    // Absolute-form: GET http://host:port/path HTTP/1.1.
    let url;
    try {
      url = new URL(request.url);
    } catch {
      response.writeHead(400).end("not a proxy request");
      return;
    }
    handled += 1;
    const upstream = forward(
      {
        host: url.hostname,
        port: url.port,
        method: request.method,
        path: `${url.pathname}${url.search}`,
        headers: request.headers,
        agent: false,
      },
      (reply) => {
        response.writeHead(reply.statusCode ?? 502, reply.headers);
        reply.pipe(response);
      },
    );
    upstream.on("socket", (socket) =>
      socket.on("connect", () => upstreamPorts.add(socket.localPort)),
    );
    upstream.on("error", () => response.destroy());
    request.pipe(upstream);
  });
  server.on("connect", (request, client, head) => {
    handled += 1;
    const { hostname, port } = new URL(`http://${request.url}`);
    const upstream = connect(Number(port), hostname, () => {
      upstreamPorts.add(upstream.localPort);
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.on("error", () => client.destroy());
    client.on("error", () => upstream.destroy());
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    upstreamPorts,
    handled: () => handled,
    close: () =>
      new Promise((done) => {
        server.closeAllConnections();
        server.close(done);
      }),
  };
}

const given = givenTarball(process.argv.slice(2), "node scripts/proxy-check/check.mjs [TARBALL]");

// Node resolves modules through symlinks, so compare against the real path.
const dir = realpathSync(mkdtempSync(join(tmpdir(), "octonomy-proxy-")));
const servers = [];
let failed = false;
try {
  const tarball = given ?? packCheckout(dir);
  const { block, tenantId, major } = recipe();
  if (PINNED.split(".")[0] !== major) {
    fail(`the guide installs undici@${major}, but scripts/proxy-check pins ${PINNED}`);
  }

  for (const file of ["package.json", "package-lock.json"]) {
    copyFileSync(new URL(file, import.meta.url), join(dir, file));
  }
  const quiet = { cwd: dir, stdio: ["ignore", "ignore", "inherit"] };
  execFileSync("npm", ["ci", "--ignore-scripts", "--no-audit", "--no-fund"], quiet);
  execFileSync(
    "npm",
    ["install", "--no-save", "--ignore-scripts", "--no-audit", "--no-fund", tarball],
    quiet,
  );
  const installed = JSON.parse(
    readFileSync(join(dir, "node_modules/undici/package.json"), "utf8"),
  ).version;
  if (installed !== PINNED) fail(`installed undici ${installed}, not the pinned ${PINNED}`);

  const target = await startTarget({ token: TOKEN, tenantId });
  servers.push(target);
  const proxy = await startProxy();
  servers.push(proxy);

  const prefix = `${pathToFileURL(join(dir, "node_modules")).href}/`;
  const source = (recipeBlock) =>
    `${replaceOnce(
      replaceOnce(recipeBlock, PROXY_ORIGIN, JSON.stringify(proxy.url)),
      SERVER_ORIGIN,
      JSON.stringify(target.url),
    )}

// Appended by scripts/proxy-check/check.mjs.
const where = import.meta.resolve("${PACKAGE}");
if (!where.startsWith(${JSON.stringify(prefix)})) {
  throw new Error("resolved " + where + ", not the installed package");
}
const page = await client.tags.list();
console.log("listed " + page.data.length + " tags");
`;

  // Asynchronously: the proxy and the target answer from this process's event loop. The recipe
  // gets only PATH and its token, so no proxy variable in this environment can route it.
  const run = async (label, recipeSource) => {
    writeFileSync(join(dir, `${label}.mjs`), recipeSource);
    const before = target.requests.length;
    const outcome = await promisify(execFile)(process.execPath, [`${label}.mjs`], {
      cwd: dir,
      env: { PATH: process.env.PATH, OCTONOMY_TOKEN: TOKEN },
      timeout: 60_000,
    }).then(
      ({ stdout }) => ({ ok: true, stdout }),
      (error) => ({ ok: false, stdout: error.stdout ?? "", stderr: error.stderr ?? "" }),
    );
    const received = target.requests.slice(before);
    const bypassed = received.filter((request) => !proxy.upstreamPorts.has(request.port));
    return { ...outcome, received, bypassed };
  };

  const through = await run("recipe", source(block));
  if (!through.ok) fail(`the recipe failed:\n${through.stderr}`);
  if (through.stdout !== `listed ${LISTED} tags\n`) fail(`the recipe printed ${through.stdout}`);
  if (through.received.length === 0) fail("the server received no request");
  if (through.bypassed.length > 0) {
    fail(`${through.bypassed.length} of ${through.received.length} requests bypassed the proxy`);
  }
  console.log(
    `undici ${installed} on Node ${process.versions.node}: the recipe listed ${LISTED} tags; ` +
      `${through.received.length} request(s), all through the proxy`,
  );

  const control = await run("control", source(replaceOnce(block, WITH_DISPATCHER, "{ ...init }")));
  if (control.received.length === 0 || control.bypassed.length !== control.received.length) {
    fail("the control run, without the dispatcher, was not caught bypassing the proxy");
  }
  console.log(
    `control without the dispatcher: ${control.bypassed.length} request(s) bypassed, and were caught`,
  );
  console.log("proxy-check OK");
} catch (error) {
  failed = true;
  console.error(`proxy-check FAILED on Node ${process.versions.node}: ${error.message}`);
} finally {
  await Promise.all(servers.map((server) => server.close()));
  rmSync(dir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);

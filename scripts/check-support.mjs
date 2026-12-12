// What the checks that run the packed SDK outside the test suite share (scripts/floor-check.mjs,
// scripts/proxy-check/check.mjs): the tarball to install, and a local stand-in for Octonomy.
//
// Plain ESM with no dependencies: the floor check runs it on Node 22.0.0.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

/**
 * The tarball a check's command line names, or null to pack this checkout's build. Exits with 2,
 * after printing `usage`, on any other command line, before the check creates anything.
 */
export function givenTarball(args, usage) {
  const [given, ...extra] = args;
  if (
    extra.length > 0 ||
    (given !== undefined && (!given.endsWith(".tgz") || !existsSync(given)))
  ) {
    console.error(`usage: ${usage}`);
    process.exit(2);
  }
  return given === undefined ? null : resolve(given);
}

/** Pack this checkout's build (`make floor-check` and `make proxy-check` build first) into `dir/pack`. */
export function packCheckout(dir) {
  const into = join(dir, "pack");
  mkdirSync(into);
  const packed = execFileSync(
    "npm",
    ["pack", "--ignore-scripts", "--json", "--pack-destination", into],
    { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  );
  return join(into, JSON.parse(packed)[0].filename);
}

// The stand-in answers the one request the checks make, GET /api/v2/tags, with the reply
// octonomy-php captured from a real server (test/fixtures/v2/tags/list.json), and only when it
// carries the expected credentials. It records each request's source port, so a check can tell
// which connection carried it.

const LIST = JSON.parse(
  readFileSync(new URL("../test/fixtures/v2/tags/list.json", import.meta.url), "utf8"),
);

/** The tags the captured list holds, which a successful `client.tags.list()` returns. */
export const LISTED = LIST.response.body.data.length;

/**
 * Listen on 127.0.0.1 on a free port. Resolves to the server's origin, the requests it received
 * (`{ method, url, port }`, where `port` is the client socket's) and `close()`.
 */
export async function startTarget({ token, tenantId }) {
  const requests = [];
  const server = createServer((request, response) => {
    requests.push({ method: request.method, url: request.url, port: request.socket.remotePort });
    const authorized =
      request.headers.authorization === `Bearer ${token}` &&
      request.headers["x-tenant-id"] === tenantId;
    if (
      request.method !== LIST.request.method ||
      request.url !== LIST.request.path ||
      !authorized
    ) {
      // Not a reply any server sends: it makes the client throw, and the check fail, by name.
      response.writeHead(400, { "Content-Type": "application/json" }).end(
        JSON.stringify({
          error: {
            code: "unexpected_request",
            message: `the fixture target answers only an authorized ${LIST.request.method} ${LIST.request.path}`,
          },
        }),
      );
      return;
    }
    response
      .writeHead(LIST.response.status, LIST.response.headers)
      .end(JSON.stringify(LIST.response.body));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  };
}

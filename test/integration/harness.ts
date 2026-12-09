/**
 * The integration suite's view of the harness (scripts/octonomy-harness.sh).
 *
 * `make test-integration` loads `.octonomy-harness.env` into the environment.
 * With no `OCTONOMY_TEST_BASE_URL` every integration test skips, which is the
 * normal case on a laptop; CI sets `OCTONOMY_TEST_REQUIRED=1`, so a harness
 * whose credentials did not arrive fails the run instead of passing it empty.
 *
 * These tests talk to a real Octonomy through the real `fetch`: the corpus
 * rules for unit tests (test/fixtures/README.md) do not apply, and the server's
 * answer is the assertion.
 */

import { describe } from "vitest";
import { type ApiVersion, Octonomy, type RequestOptions } from "../../src";

/** The harness's credentials and identity (its env file's OCTONOMY_TEST_* values). */
export interface Harness {
  baseUrl: string;
  /** Tenant-wide, every scope, a wildcard namespace grant. */
  token: string;
  tenantId: string;
  applicationId: string;
  namespaceType: string;
  namespaceAId: string;
  /** An exact grant for merchant A alone, bound to `applicationId`. */
  namespaceAToken: string;
  namespaceBId: string;
  /** An exact grant for merchant B alone, bound to `applicationId`. */
  namespaceBToken: string;
  /** Tenant-wide, global only, `tags:read` alone. */
  readToken: string;
  /** The server image the harness booted, pinned by digest. */
  serverImage: string;
}

function load(): Harness | null {
  const env = process.env;
  const baseUrl = env.OCTONOMY_TEST_BASE_URL ?? "";
  if (baseUrl === "") {
    if (env.OCTONOMY_TEST_REQUIRED === "1") {
      throw new Error(
        "OCTONOMY_TEST_REQUIRED=1 but OCTONOMY_TEST_BASE_URL is empty: boot the harness (make harness-up) and run make test-integration",
      );
    }
    return null;
  }
  const need = (name: string): string => {
    const value = env[`OCTONOMY_TEST_${name}`];
    if (value === undefined || value === "") {
      throw new Error(
        `the harness env file sets OCTONOMY_TEST_BASE_URL but not OCTONOMY_TEST_${name}`,
      );
    }
    return value;
  };
  return {
    baseUrl,
    token: need("TOKEN"),
    tenantId: need("TENANT_ID"),
    applicationId: need("APPLICATION_ID"),
    namespaceType: need("NAMESPACE_TYPE"),
    namespaceAId: need("NAMESPACE_A_ID"),
    namespaceAToken: need("NAMESPACE_A_TOKEN"),
    namespaceBId: need("NAMESPACE_B_ID"),
    namespaceBToken: need("NAMESPACE_B_TOKEN"),
    readToken: need("READ_TOKEN"),
    serverImage: need("SERVER_IMAGE"),
  };
}

const loaded = load();

/** `describe`, skipped when no harness is up. */
export function describeHarness(name: string, body: () => void): void {
  describe.skipIf(loaded === null)(name, body);
}

/** The harness; only call inside `describeHarness`. */
export function harness(): Harness {
  if (loaded === null) {
    throw new Error("no harness: call harness() only inside describeHarness");
  }
  return loaded;
}

/** A client on the harness, with the wildcard token unless another is given. */
export function client(
  options: { token?: string; apiVersion?: ApiVersion; baseUrl?: string } = {},
): Octonomy {
  const h = harness();
  return new Octonomy({
    baseUrl: options.baseUrl ?? h.baseUrl,
    token: options.token ?? h.token,
    tenantId: h.tenantId,
    apiVersion: options.apiVersion,
    actorId: "octonomy-js-integration",
  });
}

/** Request options scoped to one merchant namespace. */
export function merchant(id: string): RequestOptions {
  return { namespace: { type: harness().namespaceType, id } };
}

/** A namespace id no other run uses, so this run's writes never meet another's or the corpus. */
export function freshNamespace(label: string): string {
  return `js-it-${label}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

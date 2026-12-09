/**
 * Health probes: is the server up, and ready? OctonomyHealth holds no token,
 * so this needs only OCTONOMY_BASE_URL.
 */

import { OctonomyHealth } from "@octoverse-id/octonomy";

const health = new OctonomyHealth({ baseUrl: process.env.OCTONOMY_BASE_URL ?? "" });

/** False when the server is not ready, or does not answer in 2 s. */
async function isReady(): Promise<boolean> {
  try {
    return (await health.ready({ signal: AbortSignal.timeout(2000) })).ok;
  } catch (error) {
    const { code, reason } = error as { code?: string; reason?: string };
    console.warn("octonomy not ready:", code ?? reason);
    return false;
  }
}

const live = await health.live();
console.log(`live: ${live.ok} (${live.status})`);
console.log(`ready: ${await isReady()}`);

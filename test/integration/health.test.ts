/** The health probes against a live server: no credentials, at the server root. */

import { expect, it } from "vitest";
import { NotFoundError, OctonomyHealth } from "../../src";
import { client, describeHarness, harness } from "./harness";

const healthy = { ok: true, status: "ok", httpStatus: 200 };

describeHarness("health probes", () => {
  it("answers live and ready through the client, on either API version", async () => {
    for (const apiVersion of ["v1", "v2"] as const) {
      const { health } = client({ apiVersion });

      expect(await health.live()).toEqual(healthy);
      expect(await health.ready()).toEqual(healthy);
    }
  });

  it("answers through a standalone OctonomyHealth, which holds no token", async () => {
    const health = new OctonomyHealth({ baseUrl: harness().baseUrl });

    expect(await health.live({ signal: AbortSignal.timeout(5000) })).toEqual(healthy);
    expect(await health.ready()).toEqual(healthy);
  });

  it("reports a baseUrl with a wrong path as a 404 with no API version", async () => {
    const health = new OctonomyHealth({ baseUrl: `${harness().baseUrl}/not-octonomy` });

    const error = await health.ready().then(
      () => expect.unreachable("resolved"),
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(NotFoundError);
    expect((error as NotFoundError).context).toMatchObject({
      apiVersion: null,
      path: "/not-octonomy/health/ready",
    });
  });
});

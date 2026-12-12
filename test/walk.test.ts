import { describe, expect, it } from "vitest";
import {
  NotFoundError,
  OctonomyMalformedResponseError,
  OctonomyTransportError,
  OctonomyUsageError,
  OctonomyWalkInterruptedError,
  type RequestOptions,
  type Tag,
  type TagWalkParams,
} from "../src";
import { expectCapturedRequest, fixture, makeClient, mutated, query, replay } from "./helpers";

// walk() (decision 6, DES-2, CEO-SR17, ENG-12, ENG-53). The captured walk pages
// list four tags in the harness namespace, three to a page.

const first = fixture("v2/tags/walk-first");
const last = fixture("v2/tags/walk-last");
const scoped: RequestOptions = {
  namespace: { type: "merchant", id: "harness-merchant-a" },
};
const filters: TagWalkParams = { applicationId: "harness-app", pageSize: 3 };

/** Collect a walk, or the error it stops with and what it yielded before. */
async function drain(walk: AsyncIterable<Tag>): Promise<{ slugs: string[]; error: unknown }> {
  const slugs: string[] = [];
  try {
    for await (const tag of walk) {
      slugs.push(tag.slug);
    }
    return { slugs, error: undefined };
  } catch (error) {
    return { slugs, error };
  }
}

describe("walk()", () => {
  it("yields every item across pages, advancing by the items received", async () => {
    const server = makeClient([replay(first), replay(last)]);

    const { slugs, error } = await drain(server.client.tags.walk(filters, scoped));

    expect(error).toBeUndefined();
    expect(slugs).toEqual(["featured", "promotions", "red", "sale"]);
    expectCapturedRequest(server.requests[0]!, first);
    expectCapturedRequest(server.requests[1]!, last);
  });

  it("asks for 200 items a page by default, the server's maximum", async () => {
    const captured = fixture("v2/tags/walk-limit-200");
    const server = makeClient([replay(captured)]);

    const { slugs } = await drain(
      server.client.tags.walk({ applicationId: "harness-app" }, scoped),
    );

    expect(slugs).toEqual(["featured", "promotions", "red", "sale"]);
    expectCapturedRequest(server.requests[0]!, captured);
  });

  it("starts at startOffset and stops at an empty page", async () => {
    const end = fixture("v2/tags/walk-end");
    const server = makeClient([replay(end)]);

    const { slugs, error } = await drain(
      server.client.tags.walk({ ...filters, startOffset: 4 }, scoped),
    );

    expect([slugs, error]).toEqual([[], undefined]);
    expectCapturedRequest(server.requests[0]!, end);
  });

  it("yields nothing for an empty first page, without throwing", async () => {
    const server = makeClient([replay(fixture("v2/tags/list-empty"))]);

    const { slugs, error } = await drain(
      server.client.tags.walk({ applicationId: "harness-app", slug: "no-such-tag" }, scoped),
    );

    expect([slugs, error]).toEqual([[], undefined]);
    expect(server.requests).toHaveLength(1);
  });

  it("stops at an empty page even when next still points on", async () => {
    const end = fixture("v2/tags/walk-end");
    const server = makeClient([
      mutated(end, { path: ["pagination", "next"], set: "https://octonomy.test/api/v2/tags" }),
    ]);

    const { error } = await drain(server.client.tags.walk({ ...filters, startOffset: 4 }, scoped));

    expect(error).toBeUndefined();
    expect(server.requests).toHaveLength(1);
  });

  it("never requests the next URL, which could carry the token to another host", async () => {
    const server = makeClient([
      mutated(first, {
        path: ["pagination", "next"],
        set: "https://elsewhere.test/api/v2/tags?limit=3&offset=3",
      }),
      replay(last),
    ]);

    await drain(server.client.tags.walk(filters, scoped));

    expect(server.requests.map((request) => new URL(request.url).origin)).toEqual([
      "https://octonomy.test",
      "https://octonomy.test",
    ]);
  });

  it("fetches nothing more after the caller breaks", async () => {
    const server = makeClient([replay(first)]);

    for await (const tag of server.client.tags.walk(filters, scoped)) {
      expect(tag.slug).toBe("featured");
      break;
    }

    expect(server.requests).toHaveLength(1);
  });

  it("walks vocabularies the same way", async () => {
    const captured = fixture("v2/vocabularies/list");
    const server = makeClient([replay(captured)]);

    const slugs: string[] = [];
    for await (const vocabulary of server.client.vocabularies.walk(
      { applicationId: "harness-app" },
      scoped,
    )) {
      slugs.push(vocabulary.slug);
    }

    expect(slugs).toEqual(
      (captured.response.body as { data: { slug: string }[] }).data.map((row) => row.slug),
    );
    expect(query(server.requests[0]!)).toMatchObject({ limit: "200", offset: "0" });
  });
});

describe("walk() captures its inputs (ENG-53)", () => {
  it("keeps the filters and namespace it was called with", async () => {
    const server = makeClient([replay(first), replay(last)]);
    const params: TagWalkParams = { ...filters };
    const options = { namespace: { type: "merchant", id: "harness-merchant-a" } };
    const walk = server.client.tags.walk(params, options);

    params.applicationId = "other-app";
    params.pageSize = 50;
    options.namespace.id = "other-merchant";
    const { slugs } = await drain(walk);

    expect(slugs).toHaveLength(4);
    expectCapturedRequest(server.requests[0]!, first);
    expectCapturedRequest(server.requests[1]!, last);
  });

  it.each<[string, TagWalkParams | Record<string, unknown>, string]>([
    ["a zero pageSize", { pageSize: 0 }, "`pageSize` is 0; it must be a whole number from 1."],
    ["a fractional pageSize", { pageSize: 2.5 }, "`pageSize` is 2.5"],
    ["a string pageSize", { pageSize: "3" }, "`pageSize` is a string"],
    ["a negative startOffset", { startOffset: -1 }, "`startOffset` is -1"],
    ["the list's limit", { limit: 3 }, "the params object has the key `limit`"],
    ["the list's offset", { offset: 3 }, "the params object has the key `offset`"],
    ["a request option", { signal: AbortSignal.timeout(1000) }, "`signal` is a request option"],
  ])("rejects %s on the first next(), sending nothing", async (_label, params, message) => {
    const server = makeClient([]);
    const walk = server.client.tags.walk(params as TagWalkParams);

    await expect(walk.next()).rejects.toThrow(message);
    await expect(walk.next()).resolves.toEqual({ done: true, value: undefined });
    expect(server.requests).toHaveLength(0);
  });

  it("refuses a surplus argument, like every method", async () => {
    const server = makeClient([]);
    const walk = (server.client.tags.walk as (...args: unknown[]) => AsyncIterator<Tag>)(
      filters,
      {},
      scoped,
    );

    const error = await walk.next().catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(OctonomyUsageError);
    expect((error as OctonomyUsageError).reason).toBe("surplus_argument");
  });
});

describe("walk() errors (DES-2)", () => {
  it("rejects a first-page failure exactly as list() would", async () => {
    const server = makeClient([replay(fixture("v2/errors/not-found"))]);

    const { error } = await drain(server.client.tags.walk(filters, scoped));

    expect(error).toBeInstanceOf(NotFoundError);
    expect(error).not.toBeInstanceOf(OctonomyWalkInterruptedError);
  });

  it("wraps a later page's failure with the offset to resume from", async () => {
    const server = makeClient([replay(first), { status: 503, data: "upstream down" }]);

    const { slugs, error } = await drain(server.client.tags.walk(filters, scoped));

    expect(slugs).toEqual(["featured", "promotions", "red"]);
    expect(error).toBeInstanceOf(OctonomyWalkInterruptedError);
    const interrupted = error as OctonomyWalkInterruptedError;
    expect(interrupted.reachedOffset).toBe(3);
    expect(interrupted.cause.name).toBe("ApiError");
    expect(interrupted.message).toBe(
      "[interrupted] tags.walk: the page at offset 3 failed with ApiError [http_503]; every item " +
        "before it was yielded. Fix: handle `cause`, then pass `reachedOffset` back as " +
        "`startOffset` to resume the walk.",
    );
    expect(interrupted.docsUrl).toMatch(/docs\/errors\.md#walk-interrupted$/);

    const resumed = makeClient([replay(last)]);
    const rest = await drain(
      resumed.client.tags.walk({ ...filters, startOffset: interrupted.reachedOffset }, scoped),
    );
    expect(rest.slugs).toEqual(["sale"]);
    expectCapturedRequest(resumed.requests[0]!, last);
  });

  it("refuses a page served at another offset, instead of repeating page one forever", async () => {
    // A proxy that drops `offset` answers the second request with page one.
    const server = makeClient([replay(first), replay(first)]);

    const { slugs, error } = await drain(server.client.tags.walk(filters, scoped));

    expect(slugs).toEqual(["featured", "promotions", "red"]);
    expect(error).toBeInstanceOf(OctonomyWalkInterruptedError);
    const cause = (error as OctonomyWalkInterruptedError).cause;
    expect(cause).toBeInstanceOf(OctonomyMalformedResponseError);
    expect((cause as OctonomyMalformedResponseError).reason).toBe("offset_mismatch");
    expect(cause.message).toContain("asked for offset 3, but the page is at offset 0");
  });

  it("refuses a first page served at another offset, unwrapped", async () => {
    const server = makeClient([replay(first)]);

    const { error } = await drain(server.client.tags.walk({ ...filters, startOffset: 3 }, scoped));

    expect(error).toBeInstanceOf(OctonomyMalformedResponseError);
    expect((error as OctonomyMalformedResponseError).reason).toBe("offset_mismatch");
  });

  it("stops at once, unwrapped, when the caller aborts between two items of a page", async () => {
    const server = makeClient([replay(first), replay(last)]);
    const controller = new AbortController();
    const slugs: string[] = [];

    const error = await (async () => {
      for await (const tag of server.client.tags.walk(filters, {
        ...scoped,
        signal: controller.signal,
      })) {
        slugs.push(tag.slug);
        controller.abort();
      }
    })().catch((caught: unknown) => caught);

    expect(slugs).toEqual(["featured"]);
    expect(error).toBeInstanceOf(OctonomyTransportError);
    expect((error as OctonomyTransportError).reason).toBe("aborted");
    expect((error as OctonomyTransportError).context.query.offset).toBe("1");
    expect(server.requests).toHaveLength(1);
  });

  it("does not wrap an abort between pages", async () => {
    const server = makeClient([replay(first), replay(last)]);
    const controller = new AbortController();
    const walk = server.client.tags.walk(filters, { ...scoped, signal: controller.signal });

    for (let i = 0; i < 3; i++) {
      await walk.next();
    }
    controller.abort();
    const error = await walk.next().catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(OctonomyTransportError);
    expect((error as OctonomyTransportError).reason).toBe("aborted");
    expect(server.requests).toHaveLength(1);
  });

  it("rejects a malformed later page as interrupted, keeping the decode error as cause", async () => {
    const server = makeClient([
      replay(first),
      mutated(last, { path: ["data", 0, "slug"], set: 7 }),
    ]);

    const { error } = await drain(server.client.tags.walk(filters, scoped));

    const cause = (error as OctonomyWalkInterruptedError).cause as OctonomyMalformedResponseError;
    expect(cause.reason).toBe("decode");
    expect(cause.message).toContain("data[0].slug: expected a string, got a number");
    expect((error as OctonomyWalkInterruptedError).reachedOffset).toBe(3);
  });
});

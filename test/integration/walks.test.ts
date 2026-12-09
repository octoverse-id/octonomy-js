/**
 * walk() against the real server's paging (ENG-51): its order, its clamp of
 * `limit` and an offset past the total. Server 3.2.1 and later order the tag
 * list totally (upstream octonomy#162), which the harness's pinned 3.2.2 has.
 */

import { expect, it } from "vitest";
import { client, describeHarness, harness, merchant } from "./harness";

async function collect<T>(iterator: AsyncIterable<T>): Promise<T[]> {
  const items: T[] = [];
  for await (const item of iterator) {
    items.push(item);
  }
  return items;
}

describeHarness("walk", () => {
  it("yields every row once, in list order, one row per page", async () => {
    const octonomy = client();
    const params = { applicationId: harness().applicationId };
    const listed = (await octonomy.tags.list({ ...params, limit: 200 })).data.map((tag) => tag.id);
    const walked = (await collect(octonomy.tags.walk({ ...params, pageSize: 1 }))).map(
      (tag) => tag.id,
    );
    expect(walked).toEqual(listed);
    expect(new Set(walked).size).toBe(4);
  });

  it("walks a merchant partition and the vocabularies", async () => {
    const h = harness();
    const tags = await collect(
      client().tags.walk({ applicationId: h.applicationId, pageSize: 1 }, merchant(h.namespaceBId)),
    );
    expect(tags.map((tag) => tag.slug).sort()).toEqual(["clearance", "red"]);
    const vocabularies = await collect(
      client().vocabularies.walk({ applicationId: h.applicationId }),
    );
    expect(vocabularies.map((vocabulary) => vocabulary.slug).sort()).toEqual(["colors", "sizes"]);
  });

  it("clamps a limit above the server's maximum to 200, and a walk asking for more still ends", async () => {
    const octonomy = client();
    const params = { applicationId: harness().applicationId };
    const page = await octonomy.tags.list({ ...params, limit: 500 });
    expect(page.pagination.limit).toBe(200);
    expect(page.pagination.offset).toBe(0);
    const walked = await collect(octonomy.tags.walk({ ...params, pageSize: 500 }));
    expect(walked).toHaveLength(4);
  });

  it("yields nothing when resumed past the total", async () => {
    const octonomy = client();
    const params = { applicationId: harness().applicationId };
    const page = await octonomy.tags.list({ ...params, offset: 100 });
    expect(page.data).toEqual([]);
    expect(page.pagination.count).toBe(4);
    expect(page.pagination.next).toBeNull();
    expect(await collect(octonomy.tags.walk({ ...params, startOffset: 100 }))).toEqual([]);
  });

  it("resumes where it stopped", async () => {
    const octonomy = client();
    const params = { applicationId: harness().applicationId, pageSize: 2 };
    const all = (await collect(octonomy.tags.walk(params))).map((tag) => tag.id);
    const rest = (await collect(octonomy.tags.walk({ ...params, startOffset: 3 }))).map(
      (tag) => tag.id,
    );
    expect(rest).toEqual(all.slice(3));
  });
});

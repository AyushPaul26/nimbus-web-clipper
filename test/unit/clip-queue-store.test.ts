// test/unit/clip-queue-store.test.ts
import { afterEach, describe, expect, test } from "vitest";
import { getQueue, updateQueue } from "../../src/background/clip-queue-store.ts";
import { handleClip } from "../../src/background/handlers.ts";
import { enqueue, type QueuedClip } from "../../src/shared/queue.ts";
import { installChromeStub } from "./chrome-stub.ts";

afterEach(() => {
  (globalThis as unknown as { chrome?: unknown }).chrome = undefined;
});

function entry(url: string): QueuedClip {
  return {
    payload: { url, title: url, mode: "article", body: "b", tags: [], capturedAt: 1 },
    queuedAt: 1,
    attempts: 0,
  };
}

/** An entry whose 2,000-character body dwarfs `entry`'s. */
function bigEntry(url: string): QueuedClip {
  const small = entry(url);
  return { ...small, payload: { ...small.payload, body: "x".repeat(2000) } };
}

describe("getQueue", () => {
  test("returns [] when unset or malformed; keeps only well-formed entries", async () => {
    installChromeStub();
    expect(await getQueue()).toEqual([]);
    installChromeStub({ storage: { clipQueue: [entry("a"), { bad: true }] } });
    expect((await getQueue()).map((e) => e.payload.url)).toEqual(["a"]);
  });
});

describe("updateQueue", () => {
  test("concurrent queued saves report their own actual evictions", async () => {
    installChromeStub({
      storage: { clipQueue: Array.from({ length: 50 }, (_, i) => entry(`u${i}`)) },
    });
    const save = (url: string) =>
      handleClip(
        {
          getConnection: async () => ({
            origin: "http://127.0.0.1:8765",
            token: "test",
            label: "test",
            pairedAt: 1,
          }),
          postClip: async () => ({ ok: false, reason: "unreachable" }),
          updateQueue,
          nowMs: () => 1,
          recordTags: async () => undefined,
        },
        {
          kind: "clip",
          capture: { url, title: url, body: "b", mode: "article", readableFound: true },
        },
        true,
      );
    const [first, second] = await Promise.all([save("new-a"), save("new-b")]);
    expect(first).toMatchObject({ droppedCount: 1, droppedTitle: "u0" });
    expect(second).toMatchObject({ droppedCount: 1, droppedTitle: "u1" });
    expect((await getQueue()).map((e) => e.payload.url)).toEqual([
      ...Array.from({ length: 48 }, (_, i) => `u${i + 2}`),
      "new-a",
      "new-b",
    ]);
  });

  test("quota retries also report the entries actually removed", async () => {
    installChromeStub({ failFirstSet: true, storage: { clipQueue: [entry("a"), entry("b")] } });
    const res = await handleClip(
      {
        getConnection: async () => ({
          origin: "http://127.0.0.1:8765",
          token: "test",
          label: "test",
          pairedAt: 1,
        }),
        postClip: async () => ({ ok: false, reason: "unreachable" }),
        updateQueue,
        nowMs: () => 1,
        recordTags: async () => undefined,
      },
      {
        kind: "clip",
        capture: { url: "c", title: "c", body: "b", mode: "article", readableFound: true },
      },
      true,
    );
    expect(res).toMatchObject({ droppedCount: 1, droppedTitle: "a" });
    expect((await getQueue()).map((e) => e.payload.url)).toEqual(["b", "c"]);
  });

  test("applies the mutator and persists", async () => {
    installChromeStub({ storage: { clipQueue: [] } });
    const out = await updateQueue((q) => enqueue(q, entry("a")));
    expect(out.map((e) => e.payload.url)).toEqual(["a"]);
    expect((await getQueue()).map((e) => e.payload.url)).toEqual(["a"]);
  });

  test("serializes concurrent read-modify-writes (no lost update)", async () => {
    // Both calls are invoked synchronously, so without the lock both reads would see
    // [] at the first await and each write a single entry — the result would be ["a"]
    // or ["b"], never ["a","b"]. This assertion therefore fails the moment the
    // promise-chain lock is removed (a real regression guard, not just a happy path).
    installChromeStub({ storage: { clipQueue: [] } });
    const p1 = updateQueue((q) => enqueue(q, entry("a")));
    const p2 = updateQueue((q) => enqueue(q, entry("b")));
    await Promise.all([p1, p2]);
    expect((await getQueue()).map((e) => e.payload.url)).toEqual(["a", "b"]);
  });

  test("quota fail-safe: on a write rejection while growing, evicts oldest and retries", async () => {
    installChromeStub({ failFirstSet: true, storage: { clipQueue: [entry("a"), entry("b")] } });
    const out = await updateQueue((q) => enqueue(q, entry("c")));
    expect(out.map((e) => e.payload.url)).toEqual(["b", "c"]);
    expect((await getQueue()).map((e) => e.payload.url)).toEqual(["b", "c"]);
  });

  test("quota fail-safe: keeps evicting the oldest until a big new entry fits", async () => {
    const old = ["a", "b", "c", "d", "e"].map(entry);
    const big = bigEntry("z");
    // Room for two small entries beside the big one, so three must go.
    const quota = JSON.stringify({ clipQueue: [entry("d"), entry("e"), big] }).length;
    installChromeStub({ setQuota: quota, storage: { clipQueue: old } });
    const out = await updateQueue((q) => enqueue(q, big));
    expect(out.map((e) => e.payload.url)).toEqual(["d", "e", "z"]);
    expect((await getQueue()).map((e) => e.payload.url)).toEqual(["d", "e", "z"]);
  });

  test("quota fail-safe: throws and leaves the stored queue intact when even the new entry alone does not fit", async () => {
    const big = bigEntry("z");
    installChromeStub({ setQuota: 500, storage: { clipQueue: [entry("a"), entry("b")] } });
    await expect(updateQueue((q) => enqueue(q, big))).rejects.toThrow("clip queue write failed");
    expect((await getQueue()).map((e) => e.payload.url)).toEqual(["a", "b"]);
  });
});

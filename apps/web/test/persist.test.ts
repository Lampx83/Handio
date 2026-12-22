// Lưu thư mục ảo của bản web: không được mất tệp vì hai tab trình duyệt, vì đọc lỗi hay vì hết chỗ.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryEnv } from "@neu/agent-core";

const disk = new Map<string, unknown>();
let failRead = false;
let quotaFull = false;

/** IndexedDB giả, đúng thứ tự sự kiện thật: yêu cầu ghi "success" TRƯỚC, hết chỗ chỉ lộ ra khi giao dịch chốt (abort). */
function fakeIndexedDb() {
  const later = (f: () => void) => setTimeout(f, 0);
  const db = {
    close() {},
    transaction(_s: string, _mode: string) {
      const t: any = { error: null };
      const run = (work: () => unknown, write: boolean) => {
        const r: any = {};
        later(() => {
          if (!write && failRead) {
            r.error = t.error = new Error("UnknownError");
            r.onerror?.();
            t.onabort?.();
            return;
          }
          if (write && quotaFull) {
            r.onsuccess?.();
            t.error = Object.assign(new Error("QuotaExceededError"), { name: "QuotaExceededError" });
            later(() => t.onabort?.());
            return;
          }
          r.result = work();
          r.onsuccess?.();
          later(() => t.oncomplete?.());
        });
        return r;
      };
      t.objectStore = () => ({
        get: (k: string) => run(() => structuredClone(disk.get(k)), false),
        put: (v: unknown, k: string) => run(() => void disk.set(k, structuredClone(v)), true),
        delete: (k: string) => run(() => void disk.delete(k), true),
      });
      return t;
    },
  };
  return { open: () => { const r: any = {}; later(() => { r.result = db; r.onsuccess?.(); }); return r; } };
}

/** Web Locks giả dùng chung giữa các "tab" (mỗi tab = một lần nạp lại mô-đun). */
const locks = new Set<string>();
let grantDelay = 0; // máy đang tải nặng: trình duyệt trả lời chậm dù khoá đang trống
const fakeLocks = {
  request(name: string, opts: { signal?: AbortSignal; ifAvailable?: boolean }, cb: (l: object | null) => Promise<void> | void) {
    return new Promise<void>((resolve, reject) => {
      let gone = false;
      opts.signal?.addEventListener("abort", () => ((gone = true), reject(new Error("AbortError"))));
      setTimeout(() => {
        if (gone) return;
        if (locks.has(name)) return opts.ifAvailable ? void Promise.resolve(cb(null)).then(resolve) : undefined;
        locks.add(name);
        void Promise.resolve(cb({})).then(() => (locks.delete(name), resolve()));
      }, grantDelay);
    });
  },
};
const tab = async () => {
  vi.resetModules();
  return import("../src/persist");
};
const files = async (env: MemoryEnv) => env.exportEntries().map((e) => e.path).sort();
const settle = () => new Promise((r) => setTimeout(r, 480));

beforeEach(() => {
  disk.clear();
  locks.clear();
  failRead = quotaFull = false;
  grantDelay = 0;
  vi.stubGlobal("indexedDB", fakeIndexedDb());
  vi.stubGlobal("navigator", { locks: fakeLocks });
});
afterEach(() => vi.unstubAllGlobals());

describe("lưu thư mục ảo của bản web", () => {
  it("tab thứ hai mở cùng dự án: báo rõ và KHÔNG ghi đè tệp của tab đầu", async () => {
    const a = await tab();
    const envA = new MemoryEnv("/work");
    const seenA: string[] = [];
    a.onSaveProblem((p) => seenA.push(...p));
    await a.attach("work", envA);
    const b = await tab();
    const envB = new MemoryEnv("/work");
    let seenB: string[] = [];
    b.onSaveProblem((p) => (seenB = p));
    await b.attach("work", envB);
    expect(seenB).toEqual(["other-tab"]);
    await envA.writeText("/work/bao-cao.md", "của tab A");
    await settle();
    await envB.writeText("/work/khac.md", "của tab B");
    await settle();
    const c = new MemoryEnv("/work");
    locks.clear();
    await (await tab()).attach("work", c);
    expect(await files(c)).toEqual(["/work/bao-cao.md"]);
    expect(seenA).toEqual([]);
  });

  it("máy chậm, khoá đang trống: không báo nhầm là tab khác (báo nhầm = mất tệp)", async () => {
    grantDelay = 1700;
    const p = await tab();
    let seen: string[] = [];
    p.onSaveProblem((x) => (seen = x));
    const env = new MemoryEnv("/work");
    await p.attach("work", env);
    expect(seen).toEqual([]);
    await env.writeText("/work/a.md", "1");
    await settle();
    expect((disk.get("work") as unknown[]).length).toBe(1);
  });

  it("mở lại dự án trong cùng một tab thì vẫn lưu bình thường", async () => {
    const p = await tab();
    await p.attach("work", new MemoryEnv("/work"));
    const env = new MemoryEnv("/work");
    await p.attach("work", env);
    await env.writeText("/work/a.md", "1");
    await settle();
    expect((disk.get("work") as unknown[]).length).toBe(1);
  });

  it("đọc lỗi: không coi là dự án trống rồi ghi đè; báo cho người dùng", async () => {
    disk.set("work", [{ path: "/work/luan-van.md", data: new TextEncoder().encode("quý") }]);
    failRead = true;
    const p = await tab();
    let seen: string[] = [];
    p.onSaveProblem((x) => (seen = x));
    const env = new MemoryEnv("/work");
    await p.attach("work", env);
    expect(seen).toEqual(["read"]);
    await env.writeText("/work/moi.md", "x");
    await settle();
    expect((disk.get("work") as { path: string }[]).map((e) => e.path)).toEqual(["/work/luan-van.md"]);
  });

  it("hết chỗ lúc chốt giao dịch: báo chưa lưu; lưu lại được thì thôi báo", async () => {
    const p = await tab();
    let seen: string[] = [];
    p.onSaveProblem((x) => (seen = x));
    const env = new MemoryEnv("/work");
    await p.attach("work", env);
    quotaFull = true;
    await env.writeText("/work/to.bin", "x");
    await settle();
    expect(seen).toEqual(["write"]);
    quotaFull = false;
    await env.writeText("/work/to.bin", "y");
    await settle();
    expect(seen).toEqual([]);
  });

  it("trình duyệt cũ không có Web Locks: vẫn lưu như trước", async () => {
    vi.stubGlobal("navigator", {});
    const p = await tab();
    const env = new MemoryEnv("/work");
    await p.attach("work", env);
    await env.writeText("/work/a.md", "1");
    await settle();
    expect(disk.has("work")).toBe(true);
  });
});

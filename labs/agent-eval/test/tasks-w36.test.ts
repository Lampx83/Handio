import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { prepare, selfCheck } from "../runner";
import { TASKS } from "../tasks";
import { SIZES, TASKS_W36 } from "../tasks-w36";

// Bộ bài giữ riêng W36: chỉ kiểm bộ chấm, không gọi mô hình.
const root = path.resolve(__dirname, "../../..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agent-eval-w36-"));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe("bộ bài W36", () => {
  it("40 bài, 8 họ × 5 cỡ, mã không trùng và không trùng bộ chính", () => {
    expect(TASKS_W36.length).toBe(40);
    const ids = TASKS_W36.map((t) => t.id);
    expect(new Set(ids).size).toBe(40);
    expect(ids.some((id) => TASKS.some((t) => t.id === id))).toBe(false);
    for (const s of Object.keys(SIZES)) expect(ids.filter((id) => id.includes(`-${s}-`)).length).toBe(8);
  });

  it("đề và tệp không còn sót chỗ cần thay", async () => {
    for (const t of TASKS_W36) {
      const p = await prepare(t, path.join(tmp, "sot", t.id));
      expect(p.prompt, t.id).not.toMatch(/\{\{/);
    }
  });

  it("bộ chấm: đề chưa làm thì không đạt, làm theo lời giải thì đạt", async () => {
    for (const t of TASKS_W36) {
      const r = await selfCheck(t, path.join(tmp, "tu-kiem", t.id), { root, tmpDir: tmp });
      expect(r.unsolvedFails, `${t.id}: đề chưa làm mà vẫn đạt`).toBe(true);
      expect(r.solvedPasses, `${t.id}: ${r.failed.map((c) => `${c.name} (${c.detail ?? ""})`).join("; ")}`).toBe(true);
    }
  }, 300_000);
});

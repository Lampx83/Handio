import { describe, expect, it } from "vitest";
import { MemoryEnv, PROFILES, builtinTools, office, type ToolContext } from "../src";

const mk = (seed: Record<string, string> = {}) => {
  const env = new MemoryEnv("/ws", seed);
  const ctx: ToolContext = { env, root: "/ws", extraDirs: [], readFiles: new Map(), undoStack: [], todos: [] };
  const tools = new Map([...builtinTools(env), ...office.officeTools(env), ...office.workTools(env)].map((t) => [t.name, t]));
  return { env, ctx, run: (n: string, a: any) => tools.get(n)!.run(ctx, a), tools };
};
const CSV = "ngay,khu_vuc,so_tien\n" + Array.from({ length: 60 }, (_, i) => `2026-01-${String((i % 28) + 1).padStart(2, "0")},${["Hà Nội", "Đà Nẵng", "Huế"][i % 3]},${100 + i * 7}`).join("\n") + "\n";
const sum = (k: number) => Array.from({ length: 60 }, (_, i) => (i % 3 === k ? 100 + i * 7 : 0)).reduce((a, b) => a + b, 0);

describe("table_stats", () => {
  it("tổng theo nhóm trên CSV đúng tuyệt đối, có dòng tổng chung", async () => {
    const out = await mk({ "a.csv": CSV }).run("table_stats", { path: "a.csv", group_by: ["khu_vuc"], values: [{ column: "so_tien", agg: "sum" }, { agg: "count" }] });
    for (const [n, k] of [["Hà Nội", 0], ["Đà Nẵng", 1], ["Huế", 2]] as const) expect(out).toContain(`${n} | ${sum(k)} | 20`);
    expect(out).toContain(`TẤT CẢ | ${sum(0) + sum(1) + sum(2)} | 60`);
  });
  it("không nhóm: trung bình, nhỏ nhất, lớn nhất; tên cột không phân biệt hoa thường và dấu", async () => {
    const out = await mk({ "a.csv": "Họ tên,Điểm\nA,7.5\nB,8\nC,9.25\n" }).run("table_stats", { path: "a.csv", values: [{ column: "diem", agg: "avg" }, { column: "Điểm", agg: "min" }, { column: "ĐIỂM", agg: "max" }] });
    expect(out).toContain("8.25 | 7.5 | 9.25");
  });
  it("điều kiện lọc, sắp xếp, giới hạn", async () => {
    const out = await mk({ "a.csv": CSV }).run("table_stats", { path: "a.csv", group_by: ["khu_vuc"], values: [{ column: "so_tien", agg: "count" }], where: [{ column: "so_tien", op: ">=", value: 300 }, { column: "khu_vuc", op: "!=", value: "huế" }], sort: "desc", limit: 1 });
    const n = (k: number) => Array.from({ length: 60 }, (_, i) => i).filter((i) => i % 3 === k && 100 + i * 7 >= 300).length;
    expect(out).toContain(`${n(1) > n(0) ? "Đà Nẵng" : "Hà Nội"} | ${Math.max(n(0), n(1))}`);
    expect(out).not.toMatch(/^Huế/m);
  });
  it("số kiểu Việt; ô trống và ô chữ bị bỏ qua và được báo", async () => {
    const out = await mk({ "a.csv": "muc;tien\nA;1.234.567,5\nB;2.000\nC;\nD;chưa có\n" }).run("table_stats", { path: "a.csv", values: [{ column: "tien", agg: "sum" }] });
    expect(out).toContain("1236567.5");
    expect(out).toMatch(/1 ô trống/);
    expect(out).toMatch(/1 ô không phải số.*chưa có/);
  });
  it("dấu chấm là dấu thập phân khi cột có số kiểu quốc tế", async () => {
    const out = await mk({ "a.csv": "x\n1.234\n2.5\n" }).run("table_stats", { path: "a.csv", values: [{ column: "x", agg: "sum" }] });
    expect(out).toContain("3.734");
  });
  it("0,1 + 0,2 không ra số lẻ dài", async () => {
    const out = await mk({ "a.csv": "x\n0.1\n0.2\n" }).run("table_stats", { path: "a.csv", values: [{ column: "x", agg: "sum" }] });
    expect(out).toMatch(/\b0\.3$/m);
  });
  it("tên cột sai: báo các cột đang có", async () => {
    await expect(mk({ "a.csv": CSV }).run("table_stats", { path: "a.csv", values: [{ column: "doanh_thu", agg: "sum" }] })).rejects.toThrow(/ngay, khu_vuc, so_tien/);
  });
  it("Excel có dòng tiêu đề lớn phía trên bảng", async () => {
    const { run } = mk();
    await run("create_xlsx", { path: "b.xlsx", sheets: [{ name: "DS", rows: [["BẢNG LƯƠNG THÁNG 5"], ["Tên", "Lương"], ["A", 1000], ["B", 2500]] }] });
    expect(await run("table_stats", { path: "b.xlsx", values: [{ column: "Lương", agg: "sum" }] })).toContain("3500");
  });
  it("chỉ đọc và lời nhắc tab Work bắt dùng công cụ để tính", () => {
    const t = mk().tools.get("table_stats")!;
    expect(t.readonly).toBe(true);
    expect(PROFILES.work.systemBase).toContain("table_stats");
  });
});

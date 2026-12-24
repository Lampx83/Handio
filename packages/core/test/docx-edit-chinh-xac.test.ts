import { describe, expect, it } from "vitest";
import { MemoryEnv, builtinTools, office, type ToolContext } from "../src";

const mk = async (content: string) => {
  const env = new MemoryEnv("/ws", {});
  const ctx: ToolContext = { env, root: "/ws", extraDirs: [], readFiles: new Map(), undoStack: [], todos: [] };
  const tools = new Map([...builtinTools(env), ...office.officeTools(env)].map((t) => [t.name, t]));
  const run = (n: string, a: any) => tools.get(n)!.run(ctx, a) as Promise<string>;
  await run("create_docx", { path: "a.docx", content });
  await run("read_document", { path: "a.docx" });
  return { env, ctx, run };
};
const BANG = "Mở đầu\n\n| Tên | Lớp | Điểm |\n|---|---|---|\n| An |  |  |\n|  |  |  |\n|  |  |  |\n\nKết";

describe("docx_edit: sửa đúng ô, báo lỗi giúp sửa được", () => {
  it("ô trống giống nhau: chữ vào đúng hàng và cột được chỉ định", async () => {
    const { run } = await mk(BANG);
    await run("docx_edit", { path: "a.docx", table: [{ table: 1, op: "set_cell", row: 2, col: 3, text: "9" }, { table: 1, op: "set_cell", row: 4, col: 2, text: "K66" }] });
    const md = await run("read_document", { path: "a.docx" });
    const rows = md.split("\n").filter((l) => l.startsWith("|") && !/---/.test(l)).map((l) => l.replace(/^\||\|\s*$/g, "").split("|").map((c) => c.trim()));
    expect(rows).toEqual([["Tên", "Lớp", "Điểm"], ["An", "", "9"], ["", "", ""], ["", "K66", ""]]);
  });
  it("xoá và thêm hàng đúng chỗ khi các hàng giống hệt nhau", async () => {
    const { run } = await mk(BANG);
    await run("docx_edit", { path: "a.docx", table: [{ table: 1, op: "add_row", row: 4, cells: ["Cuối", "", ""] }] });
    const md = await run("read_document", { path: "a.docx" });
    expect(md.split("\n").filter((l) => l.startsWith("|")).at(-1)).toContain("Cuối");
  });
  it("chữ có ký hiệu $ không bị hiểu thành mẫu thay thế", async () => {
    const { run } = await mk(BANG);
    await run("docx_edit", { path: "a.docx", table: [{ table: 1, op: "set_cell", row: 2, col: 2, text: "Giá $& và $1" }] });
    expect(await run("read_document", { path: "a.docx" })).toContain("Giá $& và $1");
  });
  it("sửa đoạn mà ¶ là bảng: nói rõ bảng số mấy, kích thước và nội dung hàng đầu", async () => {
    const { run } = await mk(BANG);
    await expect(run("docx_edit", { path: "a.docx", replace_paragraph: [{ para: 2, text: "x" }] })).rejects.toMatchObject({ kind: "bad_args", message: expect.stringMatching(/bảng 1.*4 hàng × 3 cột.*Tên \| Lớp \| Điểm/) });
  });
  it("¶ vượt quá: nêu các đoạn cuối để chọn lại", async () => {
    const { run } = await mk("Một\n\nHai\n\nBa");
    await expect(run("docx_edit", { path: "a.docx", delete: [9] })).rejects.toMatchObject({ kind: "bad_args", message: expect.stringMatching(/¶3 “Ba”/) });
  });
  it("nội dung đã đúng sẵn: không phải lỗi", async () => {
    const { run, ctx } = await mk("Một\n\nHai");
    const n = ctx.undoStack.length;
    await run("docx_edit", { path: "a.docx", replace_paragraph: [{ para: 1, text: "Một mới" }] });
    const out = await run("docx_edit", { path: "a.docx", replace_paragraph: [{ para: 1, text: "Một mới" }] });
    expect(out).toMatch(/đã đúng như yêu cầu/);
    expect(ctx.undoStack.length).toBe(n + 1);
  });
  it("sau khi chèn hoặc xoá, trả luôn số ¶ mới để sửa tiếp", async () => {
    const { run } = await mk("Một\n\nHai\n\nBa");
    const out = await run("docx_edit", { path: "a.docx", insert_after: [{ para: 1, text: "Chen" }] });
    expect(out).toMatch(/¶2 Chen/);
    expect(out).toMatch(/¶4 Ba/);
    await run("docx_edit", { path: "a.docx", replace_paragraph: [{ para: 4, text: "Ba mới" }] });
    expect(await run("read_document", { path: "a.docx" })).toMatch(/¶4 Ba mới/);
  });
});

describe("read_file gặp tệp văn phòng", () => {
  it("đọc luôn như read_document thay vì báo lỗi, rồi sửa được ngay", async () => {
    const { run, ctx } = await mk("Một\n\nHai");
    ctx.readFiles.clear();
    expect(await run("read_file", { path: "a.docx" })).toMatch(/¶2 Hai/);
    expect(await run("docx_edit", { path: "a.docx", delete: [2] })).toMatch(/Đã lưu/);
  });
  it("tab không có công cụ văn phòng: vẫn báo tệp nhị phân", async () => {
    const env = new MemoryEnv("/ws", {});
    await env.writeBytes("/ws/a.docx", new Uint8Array([80, 75, 0, 0, 1]));
    const ctx: ToolContext = { env, root: "/ws", extraDirs: [], readFiles: new Map(), undoStack: [], todos: [] };
    await expect(new Map(builtinTools(env).map((t) => [t.name, t])).get("read_file")!.run(ctx, { path: "a.docx" })).rejects.toMatchObject({ kind: "binary" });
  });
});

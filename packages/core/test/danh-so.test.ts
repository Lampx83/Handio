import { describe, expect, it } from "vitest";
import { MemoryEnv, office, reviewPrompt, type ToolContext } from "../src";

const mk = () => {
  const env = new MemoryEnv("/ws", {});
  const ctx: ToolContext = { env, root: "/ws", extraDirs: [], readFiles: new Map(), undoStack: [], todos: [] };
  const tools = new Map(office.officeTools(env).map((t) => [t.name, t]));
  return (n: string, a: any) => tools.get(n)!.run(ctx, a) as Promise<string>;
};
const NGAT = "Mở đầu.\n\n1. **Nộp quyển**: hạn 17h00.\n\n2. Lịch như sau:\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n3. Đúng giờ.\n\nHết.";

describe("mục đánh số trong Word", () => {
  for (const style of ["modern", "formal"])
    it(`bị ngắt bởi dòng trống và bảng vẫn chạy tiếp 1, 2, 3 (${style})`, async () => {
      const run = mk();
      await run("create_docx", { path: "a.docx", content: NGAT, style });
      const out = await run("read_document", { path: "a.docx" });
      expect([...out.matchAll(/^¶\d+ (\d+)\. /gm)].map((m) => m[1])).toEqual(["1", "2", "3"]);
    });
  it("danh sách mới dưới đề mục khác, bắt đầu lại từ 1, thì đánh lại từ 1", async () => {
    const run = mk();
    await run("create_docx", { path: "a.docx", content: "## A\n1. x\n2. y\n\n## B\n1. z\n2. t" });
    expect([...(await run("read_document", { path: "a.docx" })).matchAll(/^(?:¶\d+ )?(\d+)\. /gm)].map((m) => m[1])).toEqual(["1", "2", "1", "2"]);
  });
  it("sửa một mục đánh số mà chữ mới có sẵn “2. ”: không thành “2. 2. ”", async () => {
    const run = mk();
    await run("create_docx", { path: "a.docx", content: NGAT });
    await run("docx_edit", { path: "a.docx", replace_paragraph: [{ para: 3, text: "2. Lịch mới:" }] });
    expect(await run("read_document", { path: "a.docx" })).toMatch(/¶3 2\. Lịch mới:/);
  });
});

describe("đếm bằng máy, mô hình không tự đếm", () => {
  it("measure: từ (bỏ dấu Markdown và dòng kẻ bảng), mục đánh số, hàng bảng", () => {
    expect(office.measure("# Tiêu đề lớn\n\n1. **Một** hai\n2. Ba\n\n| A | B |\n| --- | --- |\n| 1 | 2 |")).toEqual({ words: 10, headings: 1, numbered: 2, bullets: 0, tables: 1, rows: 1 });
  });
  it("create_docx và read_document báo số từ của cả văn bản, kể cả danh sách và bảng", async () => {
    const run = mk();
    expect(await run("create_docx", { path: "a.docx", content: NGAT })).toMatch(/16 từ/);
    expect(await run("read_document", { path: "a.docx" })).toMatch(/^\[Word — \d+ ký tự, 16 từ\]/);
  });
  it("người soát nhận số đo của từng tệp", () => {
    const p = reviewPrompt({ requests: ["viết 200 từ"], files: [{ path: "a.docx", text: "1. một\n2. hai ba" }], sources: [], report: "Xong" })[1].content!;
    expect(p).toMatch(/a\.docx \(đếm bằng máy: 3 từ, 2 mục đánh số\)/);
  });
});

import { describe, expect, it } from "vitest";
import { MemoryEnv, builtinTools, office, type ToolContext } from "../src";

const mk = async () => {
  const env = new MemoryEnv("/ws", { "ghi-chu.txt": "x".repeat(400) + " kinh phí 7 triệu " + "y".repeat(400) + "\n" });
  const ctx: ToolContext = { env, root: "/ws", extraDirs: [], readFiles: new Map(), undoStack: [], todos: [] };
  const tools = new Map([...builtinTools(env), ...office.officeTools(env)].map((t) => [t.name, t]));
  const run = (n: string, a: any) => tools.get(n)!.run(ctx, a) as Promise<string>;
  await run("create_docx", { path: "qc.docx", content: Array.from({ length: 130 }, (_, i) => `Điều ${i + 1}. ${"Nội dung đệm dài dòng của điều này. ".repeat(8)}Giao cho Thư viện với kinh phí ${i + 20} triệu đồng.`).join("\n\n") });
  await run("create_xlsx", { path: "b.xlsx", sheets: [{ name: "KP", rows: [["Đơn vị", "Ghi chú"], ["Thư viện", "kinh phí 99 triệu"]] }] });
  return { env, ctx, run };
};

describe("grep trong tệp Word/Excel/PowerPoint/PDF", () => {
  it("tìm được trong Word: vị trí đoạn, và hiện đúng chỗ khớp dù nằm cuối đoạn dài", async () => {
    const out = await (await mk()).run("grep", { pattern: "kinh phí \\d+ triệu", path: "qc.docx" });
    expect(out).toContain("qc.docx:đoạn 1:");
    expect(out).toContain("kinh phí 20 triệu");
    expect(out).toContain("kinh phí 149 triệu"); // đủ cả 130 điều, không dừng ở 100
  });
  it("quá dài so với một kết quả: nói còn nữa và xem tiếp được bằng offset, không sót không trùng", async () => {
    const { ctx, run } = await mk();
    ctx.maxOut = 6000;
    const seen: string[] = [];
    for (let off = 0, i = 0; i < 20; i++) {
      const out = await run("grep", { pattern: "kinh phí \\d+ triệu", path: "qc.docx", offset: off });
      expect(out.length).toBeLessThanOrEqual(6000);
      seen.push(...[...out.matchAll(/kinh phí (\d+) triệu/g)].map((m) => m[1]));
      const m = /offset=(\d+)/.exec(out);
      if (!m) break;
      off = Number(m[1]);
    }
    expect(seen).toEqual(Array.from({ length: 130 }, (_, i) => String(i + 20)));
  });
  it("một đoạn có nhiều chỗ khớp: hiện đủ cả", async () => {
    const { run } = await mk();
    await run("create_docx", { path: "dc.docx", content: "Đệm ".repeat(60) + [7, 23, 41].map((n) => `Kinh phí của nhiệm vụ số ${n} được điều chỉnh thành ${n * 2} triệu đồng, thay cho mức đã nêu.`).join(" ") });
    const out = await run("grep", { pattern: "điều chỉnh thành", path: "dc.docx" });
    for (const n of [14, 46, 82]) expect(out).toContain(`${n} triệu`);
  });
  it("tìm cả thư mục gồm Excel và tệp chữ", async () => {
    const out = await (await mk()).run("grep", { pattern: "kinh phí (7|99) triệu" });
    expect(out).toMatch(/b\.xlsx:KP!/);
    expect(out).toMatch(/ghi-chu\.txt:1:…?.*kinh phí 7 triệu/);
  });
  it("tệp nhị phân không đọc được: nói rõ, không trả lời là không có", async () => {
    const { env, run } = await mk();
    await env.writeBytes("/ws/hinh.png", new Uint8Array([1, 0, 2, 0]));
    await expect(run("grep", { pattern: "a", path: "hinh.png" })).rejects.toThrow(/nhị phân/);
  });
});

describe("đọc tiếp Word từ một đoạn ¶", () => {
  it("read_document para=N và read_file offset=N đều bắt đầu ở ¶N mà grep vừa chỉ", async () => {
    const { run } = await mk();
    const a = await run("read_document", { path: "qc.docx", para: 129, max_chars: 1000 });
    expect(a).toMatch(/\n¶129 Điều 129\./);
    expect(a).not.toContain("¶128");
    expect(a).toContain("149 triệu");
    expect(await run("read_file", { path: "qc.docx", offset: 130, limit: 5 })).toMatch(/\n¶130 Điều 130\./);
    await expect(run("read_document", { path: "qc.docx", para: 999 })).rejects.toThrow(/130 đoạn/);
  });
});

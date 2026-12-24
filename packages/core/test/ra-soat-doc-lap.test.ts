// Các lỗi do người soát độc lập tìm ra trước khi gộp nhánh "agent thông minh hơn".
import { describe, expect, it } from "vitest";
import { LlmClient, MemoryEnv, builtinTools, namedFiles, office, resolveSafe, reviewPrompt, type ToolContext } from "../src";
import { makeController } from "./helpers";

const mk = (seed: Record<string, string> = {}) => {
  const env = new MemoryEnv("/ws", seed);
  const ctx: ToolContext = { env, root: "/ws", extraDirs: [], readFiles: new Map(), undoStack: [], todos: [] };
  const tools = new Map([...builtinTools(env), ...office.officeTools(env), ...office.workTools(env)].map((t) => [t.name, t]));
  const run = async (n: string, a: any) => (await tools.get(n)!.run(ctx, a)) as string;
  /** Tệp Word với thân XML tự viết. */
  const word = async (path: string, body: string) => {
    await run("create_docx", { path, content: "x" });
    const zip = await office.loadZip(await env.readBytes("/ws/" + path));
    const xml = await zip.file("word/document.xml")!.async("string");
    zip.file("word/document.xml", xml.replace(/<w:body>[\s\S]*<\/w:body>/, `<w:body>${body}</w:body>`));
    await env.writeBytes("/ws/" + path, await zip.generateAsync({ type: "uint8array" }));
    await run("read_document", { path });
  };
  const xml = async (path: string) => (await office.loadZip(await env.readBytes("/ws/" + path))).file("word/document.xml")!.async("string");
  return { env, ctx, run, word, xml };
};
const p = (t: string, ppr = "") => `<w:p>${ppr}<w:r><w:t>${t}</w:t></w:r></w:p>`;
const tc = (inner: string, pr = "") => `<w:tc>${pr}${inner}</w:tc>`;
const tr = (...c: string[]) => `<w:tr>${c.join("")}</w:tr>`;
const tbl = (...r: string[]) => `<w:tbl>${r.join("")}</w:tbl>`;
const md = (...r: string[]) => [r[0], "|---|---|", ...r.slice(1)].join("\n");

describe("viết lại bảng Word không làm mất nội dung", () => {
  it("ô nhiều đoạn không bị sửa thì giữ nguyên từng đoạn", async () => {
    const { run, word, xml } = mk();
    await word("a.docx", tbl(tr(tc(p("A")), tc(p("B"))), tr(tc(p("Ý một") + p("Ý hai")), tc(p("1")))) + p("Hết"));
    await run("docx_edit", { path: "a.docx", replace_paragraph: [{ para: 1, text: md("| A | B |", "| Ý một / Ý hai | 2 |") }] });
    const x = await xml("a.docx");
    expect(x).toContain(p("Ý một") + p("Ý hai"));
    expect(x).toContain("<w:t xml:space=\"preserve\">2</w:t>");
  });
  it("bảng lồng nhau, có vùng nội dung (sdt) hoặc có hàng gộp ô: từ chối, tệp không đổi", async () => {
    const cases = [
      tbl(tr(tc(p("A")), tc(p("B"))), tr(tc(tbl(tr(tc(p("lồng1")))) + p("trái")), tc(p("phải")))),
      tbl(`<w:sdt><w:sdtContent>${tr(tc(p("A")), tc(p("B")))}</w:sdtContent></w:sdt>`, tr(tc(p("1")), tc(p("2")))),
      tbl(tr(tc(p("A")), tc(p("B"))), tr(tc(p("Tổng"), '<w:tcPr><w:gridSpan w:val="2"/></w:tcPr>'))),
    ];
    for (const body of cases) {
      const { run, word, xml } = mk();
      await word("a.docx", body + p("Hết"));
      const before = await xml("a.docx");
      await expect(run("docx_edit", { path: "a.docx", replace_paragraph: [{ para: 1, text: md("| A | B |", "| 1 | 9 |") }] })).rejects.toThrow(/set_cell/);
      expect(await xml("a.docx")).toBe(before);
    }
  });
  it("dấu | trong ô (read_document in là \\|) không làm lệch cột", async () => {
    const { run, word } = mk();
    await word("a.docx", tbl(tr(tc(p("A")), tc(p("B"))), tr(tc(p("x|y")), tc(p("1")))) + p("Hết"));
    await run("docx_edit", { path: "a.docx", replace_paragraph: [{ para: 1, text: md("| A | B |", "| x\\|y | 2 |") }] });
    expect(await run("read_document", { path: "a.docx" })).toContain("| x\\|y | 2 |");
  });
});

describe("thay đoạn Word", () => {
  it("dòng gạch đầu dòng gõ tay giữ thụt lề, căn đều; không biến thành danh sách", async () => {
    const { run, word, xml } = mk();
    const ppr = '<w:pPr><w:ind w:firstLine="567"/><w:jc w:val="both"/></w:pPr>';
    await word("a.docx", p("- Căn cứ Luật B", ppr) + p("Hết"));
    await run("docx_edit", { path: "a.docx", replace_paragraph: [{ para: 1, text: "- Căn cứ Luật C" }] });
    const x = await xml("a.docx");
    expect(x).toContain(ppr);
    expect(x).toContain("- Căn cứ Luật C");
    expect(x).not.toContain("w:numPr");
  });
  it("thay một đoạn bằng bảng Markdown: thành bảng thật, không sót chữ “| A | B |”", async () => {
    const { run, word, xml } = mk();
    await word("a.docx", p("Bảng ở đây") + p("Hết"));
    await run("docx_edit", { path: "a.docx", replace_paragraph: [{ para: 1, text: md("| A | B |", "| 1 | 2 |") }] });
    expect(await xml("a.docx")).not.toContain("| A");
    expect(await run("read_document", { path: "a.docx" })).toMatch(/\| A \| B \|\n\| --- \| --- \|\n\| 1 \| 2 \|/);
  });
  it("đoạn mang ngắt phần: nhiều dòng thay vào vẫn chỉ có một ngắt phần, nằm sau cùng", async () => {
    const { run, word, xml } = mk();
    const sect = '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr>';
    await word("a.docx", p("Cuối phần 1", `<w:pPr>${sect}</w:pPr>`) + p("Phần 2"));
    await run("docx_edit", { path: "a.docx", replace_paragraph: [{ para: 1, text: "Một\nHai\nBa" }] });
    const x = await xml("a.docx");
    expect(x.split("<w:sectPr").length - 1).toBe(1);
    expect(x.indexOf("<w:sectPr")).toBeGreaterThan(x.indexOf("Ba<"));
    expect(x.indexOf("<w:sectPr")).toBeLessThan(x.indexOf("Phần 2"));
  });
});

describe("table_stats không trộn, không cộng trùng", () => {
  it("tên khác dấu là hai người khác nhau; hoa thường và khoảng trắng thì bỏ qua", async () => {
    const { run } = mk({ "a.csv": "ten,tien\nNguyễn Văn Hùng,100\nNguyễn Văn Hưng,50\nnguyễn văn  hùng,1\n" });
    const out = await run("table_stats", { path: "a.csv", group_by: ["ten"], values: [{ column: "tien", agg: "sum" }] });
    expect(out).toContain("Nguyễn Văn Hùng | 101");
    expect(out).toContain("Nguyễn Văn Hưng | 50");
    expect(await run("table_stats", { path: "a.csv", values: [{ column: "tien", agg: "sum" }], where: [{ column: "ten", op: "=", value: "Nguyễn Văn Hùng" }] })).toMatch(/\n101(\n|$)/);
  });
  it("dòng Tổng cộng có sẵn bị loại và được báo; “Tổng hợp” là dữ liệu thường", async () => {
    const { run } = mk({ "a.csv": "nhom,tien\nTổng hợp,100\nB,50\nTổng cộng,150\n" });
    const out = await run("table_stats", { path: "a.csv", group_by: ["nhom"], values: [{ column: "tien", agg: "sum" }] });
    expect(out).toContain("TẤT CẢ | 150");
    expect(out).toMatch(/bỏ 1 dòng tổng có sẵn/i);
    expect(out).toContain("Tổng hợp | 100");
  });
  it("điều kiện = không khớp dòng nào: nêu các giá trị đang có", async () => {
    const { run } = mk({ "a.csv": "khu_vuc,tien\nHà Nội,100\nHuế,50\n" });
    expect(await run("table_stats", { path: "a.csv", values: [{ column: "tien", agg: "sum" }], where: [{ column: "khu_vuc", op: "=", value: "Ha Noi" }] })).toMatch(/Không có dòng nào.*Hà Nội, Huế/);
  });
});

describe("đường dẫn, đọc tiếp, grep", () => {
  it("thư mục con trùng tên dự án: không ghi đè tệp ở gốc", async () => {
    const { ctx } = mk({ "index.html": "gốc" });
    expect(await resolveSafe(ctx, "ws/index.html")).toBe("/ws/ws/index.html");
  });
  it("read_file trên tệp văn phòng dài: lời nhắc và offset đều dẫn tới phần sau", async () => {
    const { ctx, run } = mk();
    ctx.maxOut = 3000;
    await run("create_xlsx", { path: "b.xlsx", sheets: [{ name: "S", rows: [["Mã"], ...Array.from({ length: 900 }, (_, i) => [`MA-${i}-${"dài-dòng-".repeat(5)}`])] }] });
    const a = await run("read_file", { path: "b.xlsx" });
    const off = Number(/read_document với offset=(\d+)/.exec(a)![1]);
    expect(await run("read_file", { path: "b.xlsx", offset: off })).not.toBe(a);
    expect(await run("read_document", { path: "b.xlsx", offset: off })).not.toContain("MA-0-");
    ctx.maxOut = 24_000;
    expect(await run("read_file", { path: "b.xlsx" })).toContain("read_document với range");
  });
  it("grep nêu số tệp chưa tìm được thay vì nói không có kết quả", async () => {
    const { env, run } = mk();
    await env.writeBytes("/ws/hong.docx", new Uint8Array([1, 2, 3]));
    expect(await run("grep", { pattern: "abc" })).toMatch(/chưa tìm được trong 1 tệp.*hong\.docx/);
  });
});

describe("người soát", () => {
  const w = (path: string, content: string) => ({ name: "write_file", args: { path, content } });
  const opt = (extra: any = {}) => ({ profile: "design" as const, review: () => '{"problems":[]}', seed: {}, ...extra });
  it("thấy cả lời nhắn gửi giữa lượt", async () => {
    const box: any = {};
    const m = await makeController((_m, n) => { if (n === 0) { void box.c.send("À chỉ cần 3 mục thôi"); return { calls: [w("a.md", "1\n2\n3")] }; } return { text: "Xong." }; }, opt());
    box.c = m.c;
    await m.c.send("Tạo tệp a.md gồm đúng 5 mục về kế hoạch học tập của lớp");
    const seen = m.llm.reviews[0].messages[1].content!;
    expect(seen).toContain("đúng 5 mục");
    expect(seen).toContain("chỉ cần 3 mục thôi");
  });
  it("nhiều hơn 6 tệp: nêu tên tệp không đưa vào để không coi là thiếu", async () => {
    const m = await makeController([{ calls: Array.from({ length: 8 }, (_, i) => w(`t${i}.md`, "x")) }, { text: "Xong 8 tệp." }], opt());
    await m.c.send("Tạo 8 tệp từ t0.md tới t7.md, mỗi tệp một dòng nội dung x");
    const seen = m.llm.reviews[0].messages[1].content!;
    for (let i = 0; i < 8; i++) expect(seen).toContain(`t${i}.md`);
    expect(seen).toMatch(/không đưa vào đây.*không phải là thiếu/s);
  });
  it("số từ đếm trên cả tệp dù phần gửi đi bị cắt", () => {
    const text = "từ ".repeat(20_000);
    const seen = reviewPrompt({ requests: ["x"], files: [{ path: "a.md", text }], sources: [], report: "" }, 9000)[1].content!;
    expect(seen).toContain("20000 từ");
    expect(seen.length).toBeLessThan(12_000);
  });
  it("đếm sẵn cụm từ trong ngoặc kép của yêu cầu (từ bị cấm, câu bắt buộc)", () => {
    const seen = reviewPrompt({ requests: ['Không dùng từ "sinh viên", kết bằng “Trân trọng.”'], files: [{ path: "a.md", text: "Thẻ Sinh viên.\nTrân trọng." }], sources: [], report: "" })[1].content!;
    expect(seen).toContain("“sinh viên” 1 lần");
    expect(seen).toContain("“Trân trọng.” 1 lần");
  });
  it("tên tệp có dấu cách không bị báo thiếu", async () => {
    const m = await makeController([{ calls: [w("Ghi chú tháng 5.md", "x")] }, { text: "Đã tạo Ghi chú tháng 5.md." }], opt());
    await m.c.send("Tạo giúp tôi tệp Ghi chú tháng 5.md với nội dung là chữ x");
    expect(m.llm.calls).toHaveLength(2);
  });
  it("chuỗi dài không dấu cách không làm treo", () => {
    const t0 = Date.now();
    expect(namedFiles("A".repeat(60_000))).toEqual([]);
    expect(Date.now() - t0).toBeLessThan(300);
  });
  it("máy chủ quá tải lúc soát: không chờ thử lại", async () => {
    let n = 0;
    const llm = new LlmClient(() => ({ baseUrl: "http://localhost:1/v1", apiKey: "k", model: "m", allowInsecure: true }) as any, (async () => (n++, new Response("busy", { status: 503 }))) as unknown as typeof fetch);
    await expect(llm.chat([], { retries: 0, serverRetries: 0 })).rejects.toMatchObject({ kind: "server" });
    expect(n).toBe(1);
  });
});

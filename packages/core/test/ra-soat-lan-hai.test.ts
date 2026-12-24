// Các lỗi do lượt soát độc lập thứ hai tìm ra (nhánh "agent thông minh hơn").
import { vnNumber } from "../src/grep-sum";
import { describe, expect, it } from "vitest";
import { LlmClient, MemoryEnv, builtinTools, office, parseReview, reviewPrompt, type ToolContext } from "../src";
import { makeController } from "./helpers";

const mk = (seed: Record<string, string> = {}) => {
  const env = new MemoryEnv("/ws", seed);
  const ctx: ToolContext = { env, root: "/ws", extraDirs: [], readFiles: new Map(), undoStack: [], todos: [] };
  const tools = new Map([...builtinTools(env), ...office.officeTools(env), ...office.workTools(env)].map((t) => [t.name, t]));
  const run = async (n: string, a: any) => (await tools.get(n)!.run(ctx, a)) as string;
  const xml = async (path = "a.docx") => (await office.loadZip(await env.readBytes("/ws/" + path))).file("word/document.xml")!.async("string");
  const word = async (body: string, path = "a.docx") => {
    await run("create_docx", { path, content: "x" });
    const zip = await office.loadZip(await env.readBytes("/ws/" + path));
    zip.file("word/document.xml", (await xml(path)).replace(/<w:body>[\s\S]*<\/w:body>/, () => `<w:body>${body}</w:body>`));
    await env.writeBytes("/ws/" + path, await zip.generateAsync({ type: "uint8array" }));
    return run("read_document", { path });
  };
  const edit = (a: any) => run("docx_edit", { path: "a.docx", ...a });
  return { env, ctx, run, word, xml, edit };
};
const p = (t: string, ppr = "") => `<w:p>${ppr}${t ? `<w:r><w:t>${t}</w:t></w:r>` : ""}</w:p>`;
const tc = (inner: string) => `<w:tc>${inner}</w:tc>`;
const tr = (...c: string[]) => `<w:tr>${c.map((x) => tc(x.startsWith("<") ? x : p(x))).join("")}</w:tr>`;
const tbl = (...r: string[]) => `<w:tbl>${r.join("")}</w:tbl>`;
const SECT = '<w:sectPr><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/></w:sectPr>';

describe("docx_edit giữ nội dung", () => {
  it("một đoạn thay bằng nhiều dòng: báo số ¶ đã đổi", async () => {
    const { word, edit } = mk();
    await word(p("Một") + p("Hai") + p("Ba"));
    expect(await edit({ replace_paragraph: [{ para: 1, text: "Dòng 1\nDòng 2" }] })).not.toContain("không đổi");
    expect(await edit({ replace_paragraph: [{ para: 1, text: "Dòng một" }] })).toContain("không đổi");
  });
  it("hàng trống và hàng “-” của bảng được giữ, đúng chỗ", async () => {
    const { word, edit, xml, run } = mk();
    await word(tbl(tr("Tên", "Điểm"), tr("An", "5"), tr("", ""), tr("-", "-"), tr("Bình", "7")) + p("Hết"));
    await edit({ replace_paragraph: [{ para: 1, text: "| Tên | Điểm |\n| --- | --- |\n| An | 9 |\n|  |  |\n| - | - |\n| Bình | 7 |" }] });
    expect((await xml()).split("<w:tr>").length - 1).toBe(5);
    expect(await run("read_document", { path: "a.docx" })).toMatch(/An \| 9 \|\n\|\s+\|\s+\|\n\| - \| - \|\n\| Bình \| 7/);
  });
  it("chèn bảng có hàng trống và ô chứa \\|", async () => {
    const { word, edit, run, xml } = mk();
    await word(p("Đầu") + p("Hết"));
    await edit({ insert_after: [{ para: 1, text: "| STT | Tên |\n|---|---|\n| 1 | x\\|y |\n|  |  |\n|  |  |" }] });
    expect((await xml()).split("<w:tr>").length - 1).toBe(4);
    expect(await run("read_document", { path: "a.docx" })).toContain("| 1 | x\\|y |");
  });
  it("bảng lồng nhau: sửa đúng ô ngoài; ô chứa bảng con thì từ chối", async () => {
    const { word, edit, xml, run } = mk();
    const read = await word(tbl(tr("A", "B"), tr(tbl(tr("con1", "con2")) + p("trái"), "phải")) + p("Hết"));
    expect(read).toContain("con1");
    await edit({ table: [{ table: 1, op: "set_cell", row: 2, col: 2, text: "PHẢI" }] });
    expect(await run("read_document", { path: "a.docx" })).toMatch(/con1.*con2.*trái.*\| PHẢI \|/);
    const before = await xml();
    await expect(edit({ table: [{ table: 1, op: "set_cell", row: 2, col: 1, text: "x" }] })).rejects.toThrow(/bảng con/);
    expect(await xml()).toBe(before);
  });
  it("viết lại bảng với ít hàng hơn: nêu nội dung đã bỏ", async () => {
    const { word, edit } = mk();
    await word(tbl(tr("Tên", "Điểm"), tr("An", "5"), tr("Bình", "7"), tr("Chi", "8")) + p("Hết"));
    expect(await edit({ replace_paragraph: [{ para: 1, text: "| Tên | Điểm |\n|---|---|\n| An | 5 |" }] })).toMatch(/bỏ 2 hàng.*Bình.*Chi/);
  });
  it("xoá đoạn mang ngắt phần vẫn giữ ngắt phần; ngắt phần có theo dõi thay đổi không hỏng XML", async () => {
    const { word, edit, xml } = mk();
    await word(p("Ngang", `<w:pPr>${SECT}</w:pPr>`) + p("Sau"));
    await edit({ delete: [1] });
    expect(await xml()).toContain(SECT);
    const track = SECT.replace("</w:sectPr>", `<w:sectPrChange w:id="1" w:author="a">${SECT}</w:sectPrChange></w:sectPr>`);
    await word(p("Ngang", `<w:pPr>${track}</w:pPr>`) + p("Sau"));
    await edit({ replace_paragraph: [{ para: 1, text: "Một\nHai" }] });
    expect(await xml()).toContain(`<w:p><w:pPr>${track}</w:pPr></w:p>`);
  });
  it("đoạn có theo dõi thay đổi: giữ đúng pPr; cấu trúc lạ làm lệch thẻ thì không lưu", async () => {
    const { word, edit, xml } = mk();
    const ppr = '<w:pPr><w:jc w:val="center"/><w:pPrChange w:id="1" w:author="a"><w:pPr><w:jc w:val="left"/></w:pPr></w:pPrChange></w:pPr>';
    await word(p("Cũ", ppr) + p("Sau"));
    await edit({ replace_paragraph: [{ para: 1, text: "Mới" }] });
    expect(await xml()).toContain(`<w:p>${ppr}<w:r>`);
    await word(`<w:p><w:r><w:pict><v:textbox><w:txbxContent>${p("trong hộp")}</w:txbxContent></v:textbox></w:pict></w:r></w:p>` + p("Sau"));
    const before = await xml();
    await expect(edit({ replace_paragraph: [{ para: 1, text: "Mới" }] })).rejects.toThrow(/không lưu/);
    expect(await xml()).toBe(before);
  });
  it("ô có đoạn trống thừa: “Nam / Nữ” vẫn là một đoạn", async () => {
    const { word, edit, xml } = mk();
    await word(tbl(tr("Giới tính", p("cũ") + p(""))) + p("Hết"));
    await edit({ table: [{ table: 1, op: "set_cell", row: 1, col: 2, text: "Nam / Nữ" }] });
    expect(await xml()).toContain("Nam / Nữ");
  });
});

describe("table_stats nhận dòng tổng", () => {
  const sum = async (csv: string, extra: any = {}) => mk({ "a.csv": csv }).run("table_stats", { path: "a.csv", values: [{ column: "so", agg: "sum" }], ...extra });
  it("“Cộng”/“Trừ” là dữ liệu, không phải dòng tổng", async () => {
    expect(await sum("loai,so\nCộng,5\nTrừ,2\nCộng,3\n")).toMatch(/\n10(\n|$)/);
    expect(await sum("ten,so\nA,5\nTổng cộng đồng ABC,2\nB,3\n")).toMatch(/\n10(\n|$)/);
  });
  it("tổng nhóm và tổng chung đều bị loại khi khớp số", async () => {
    expect(await sum("ten,so\nA1,50\nA2,50\nCộng nhóm A,100\nB1,20\nB2,40\nCộng nhóm B,60\nTổng tiền,160\n")).toMatch(/\n160\n.*bỏ 3 dòng tổng/);
  });
  it("lọc bỏ “Tổng” không làm cộng trùng “Tổng cộng”", async () => {
    expect(await sum("ten,so\nA,100\nB,50\nTổng cộng,150\n", { where: [{ column: "ten", op: "!=", value: "Tổng" }] })).toMatch(/\n150\n/);
  });
  it("dòng nhãn “Tổng…” không khớp số: vẫn tính nhưng cảnh báo", async () => {
    expect(await sum("ten,so\nA,100\nB,50\nTổng tiền,170\nC,1\n")).toMatch(/Tổng tiền.*vẫn được tính/);
  });
  it("hai cột chỉ khác dấu: lấy đúng cột; hỏi không dấu thì báo mơ hồ", async () => {
    const { run } = mk({ "a.csv": "Mục thu,Mức thu\nPhí A,10\nPhí A,5\n" });
    expect(await run("table_stats", { path: "a.csv", group_by: ["Mục thu"], values: [{ column: "Mức thu", agg: "sum" }] })).toContain("Phí A | 15");
    await expect(run("table_stats", { path: "a.csv", values: [{ column: "muc thu", agg: "sum" }] })).rejects.toThrow(/Mục thu.*Mức thu/);
  });
});

describe("soát, dừng, hỏi cửa sổ ngữ cảnh", () => {
  it("bấm Dừng lúc người soát đang đọc tệp: không gọi mô hình nữa", async () => {
    const m = await makeController([{ calls: [{ name: "write_file", args: { path: "a.md", content: "x" } }] }, { text: "Xong." }], { profile: "design", review: () => '{"problems":["Sai gì đó"]}' });
    const env = m.env;
    const read = env.readBytes.bind(env);
    let armed = false;
    env.readBytes = async (f: string) => { if (m.llm.calls.length === 2 && !armed) { armed = true; m.c.interrupt(); } return read(f); };
    await m.c.send("Tạo tệp a.md chỉ có chữ x, một dòng, không thêm gì khác");
    expect(armed).toBe(true);
    expect(m.llm.reviews).toHaveLength(0);
  });
  it("lời nhắn thêm giữa lượt không bị cắt khi yêu cầu đầu rất dài", () => {
    const seen = reviewPrompt({ requests: ["a".repeat(9000)], added: ["chỉ 3 mục thôi"], files: [{ path: "a.md", text: "x" }], sources: [], report: "" })[1].content!;
    expect(seen).toContain("chỉ 3 mục thôi");
  });
  it("cụm trong ngoặc kép bị ngắt dòng vẫn đếm được", () => {
    expect(reviewPrompt({ requests: ['kết bằng "Trân trọng thông báo"'], files: [{ path: "a.md", text: "Trân trọng\n thông báo" }], sources: [], report: "" })[1].content!).toContain("“Trân trọng thông báo” 1 lần");
  });
  it("grep không báo tệp khoá ~$ của Word", async () => {
    const { env, run } = mk();
    await env.writeBytes("/ws/~$bao-cao.docx", new Uint8Array([1, 2]));
    expect(await run("grep", { pattern: "abc" })).not.toContain("chưa tìm được");
  });
  it("hỏi /models bị dừng hoặc 401: lượt sau hỏi lại; lỗi khác thì nghỉ một lúc", async () => {
    const ask = async (first: () => Promise<Response>) => {
      let n = 0;
      const c = new LlmClient(() => ({ baseUrl: "http://localhost:1/v1", model: "m" }) as any, (async () => (n++ === 0 ? first() : new Response(JSON.stringify({ data: [{ id: "m", max_model_len: 16000 }] })))) as unknown as typeof fetch);
      const ac = new AbortController();
      const one = c.contextWindow(ac.signal);
      ac.abort();
      await one;
      return c.contextWindow();
    };
    expect(await ask(async () => new Response("", { status: 401 }))).toBe(16000);
    expect(await ask(async () => { await Promise.resolve(); throw new Error("abort"); })).toBe(16000);
    let n = 0;
    const c = new LlmClient(() => ({ baseUrl: "http://localhost:1/v1", model: "m" }) as any, (async () => (n++, new Response("", { status: 503 }))) as unknown as typeof fetch);
    await c.contextWindow();
    await c.contextWindow();
    expect(n).toBe(1);
  });
});

describe("create_pptx với số slide cho trước", () => {
  const T = ["Giới thiệu chương trình", "Mục tiêu đào tạo", "Chuẩn đầu ra", "Khung chương trình", "Học phí", "Thông tin liên hệ"];
  const deck = (first: string, titles = T.slice(1)) => [first, ...titles.map((t) => `## ${t}\n- Ý một\n- Ý hai\n- Ý ba`)].join("\n\n---\n\n");
  it("đã viết đủ số slide thì giữ nguyên từng tiêu đề, không thêm bìa/cảm ơn, không gộp", async () => {
    const { run } = mk();
    for (const first of [`## ${T[0]}\nKhoa Thử nghiệm`, `# ${T[0]}\nKhoa Thử nghiệm`, `## ${T[0]}\n- Ý một\n- Ý hai`]) {
      await run("create_pptx", { path: "a.pptx", content: deck(first), slide_count: 6 });
      const read = await run("read_document", { path: "a.pptx" });
      expect([...read.matchAll(/^## Slide \d+: (.*)$/gm)].map((m) => m[1])).toEqual(T);
      expect(read).not.toMatch(/^\d+$/m); // số trang không lẫn vào nội dung
    }
  });
  it("mô hình tự thêm bìa và cảm ơn làm thừa slide: bỏ chúng, giữ đủ các tiêu đề người dùng nêu", async () => {
    const { run, ctx } = mk();
    ctx.request = `Tạo a.pptx giới thiệu chương trình đào tạo, đúng 6 slide tính cả bìa, tiêu đề theo thứ tự: ${T.join("; ")}.`;
    const heads = async () => [...(await run("read_document", { path: "a.pptx" })).matchAll(/^## Slide \d+: (.*)$/gm)].map((m) => m[1]);
    const body = `## ${T[0]}\n- Ý một\n- Ý hai`;
    for (const c of [`# GIỚI THIỆU CHƯƠNG TRÌNH ĐÀO TẠO\nKhoa Thử nghiệm\n\n---\n\n${deck(body)}`, `## Cử nhân Dữ liệu\nKhoa Thử nghiệm\n\n---\n\n${deck(body)}\n\n---\n\n## Cảm ơn\nHỏi đáp`]) {
      const out = await run("create_pptx", { path: "a.pptx", content: c, slide_count: 6 });
      expect(await heads()).toEqual(T);
      expect(out).toMatch(/đã bỏ slide tự thêm/);
      expect(await run("read_document", { path: "a.pptx" })).toContain("Ý hai"); // không mất ý, chuyển vào ghi chú
    }
    // không nêu tiêu đề: không tự bỏ bìa
    ctx.request = "Làm bài 6 slide về trường";
    await run("create_pptx", { path: "a.pptx", content: `# Trường\nKhoa\n\n---\n\n${deck(body)}`, slide_count: 6 });
    expect((await heads())[0]).toBe("Trường");
  });
  it("viết thừa: gộp tối thiểu và nói rõ đã gộp gì", async () => {
    const { run } = mk();
    const out = await run("create_pptx", { path: "a.pptx", content: deck(`## ${T[0]}\nKhoa`), slide_count: 5 });
    expect(out).toMatch(/viết 6 slide nhưng cần 5.*gộp 1 cặp.* & /);
  });
  it("mọi mục đều đạt mà vẫn chép lời mẫu vào problems: coi như không có lỗi", () => {
    expect(parseReview('{"checks":[{"yc":"a","thay":"b","ok":true}],"problems":["each failed check: exact place and what it should be"]}')).toEqual([]);
  });
});

describe("máy cộng số và đếm tên mục thay mô hình", () => {
  const doc = Array.from({ length: 48 }, (_, i) => `Điều ${i + 1}. Nhiệm vụ giao cho ${i % 2 ? "Phòng A" : "Phòng B"} chủ trì với kinh phí ${i + 1} triệu đồng.`).join("\n\n");
  it("grep có ngoặc: tổng theo tên trên mọi chỗ khớp, kể cả khi danh sách bị cắt", async () => {
    const { run, ctx } = mk();
    ctx.maxOut = 4000;
    await run("create_docx", { path: "q.docx", content: doc });
    const out = await run("grep", { pattern: "giao cho (.+?) chủ trì với kinh phí (\\d+)", path: "q.docx" });
    expect(out).toContain("CÒN NỮA");
    expect(out).toContain("- Phòng A: 24 chỗ, tổng 600");
    expect(out).toContain("- Phòng B: 24 chỗ, tổng 576");
    expect(out).toContain("Tổng chung: 1176");
    expect(out.length).toBeLessThan(4000);
  });
  it("không có ngoặc: gợi ý; ít chỗ khớp thì không", async () => {
    const { run } = mk({ "a.txt": doc, "b.txt": "x 1\nx 2" });
    expect(await run("grep", { pattern: "kinh phí \\d+", path: "a.txt" })).toMatch(/gọi lại với ngoặc/);
    expect(await run("grep", { pattern: "x \\d", path: "b.txt" })).not.toMatch(/ngoặc/);
    expect(await run("grep", { pattern: "x (\\d)", path: "b.txt" })).toContain("(tất cả): 2 chỗ, tổng 3");
  });
  it("đọc số kiểu Việt Nam", () => {
    expect(["1.200.000", "12,5", "3.5", "1.200", "450 đồng", "abc"].map(vnNumber)).toEqual([1200000, 12.5, 3.5, 1200, 450, null]);
  });
  it("người soát được báo tên mục viết khác yêu cầu", () => {
    const m = reviewPrompt({ requests: ["Soạn bc.docx gồm đúng 3 mục theo thứ tự: Tình hình; Kết quả; Phương hướng năm tới. Mục nào cũng ngắn."], files: [{ path: "bc.docx", text: "I. TÌNH HÌNH\nII. KẾT QUẢ\nIII. PHƯƠNG HƯỚNG NĂM HỌC TỚI" }], sources: [], report: "Xong" });
    expect(m[1].content).toMatch(/“Tình hình” 1 lần, “Kết quả” 1 lần, “Phương hướng năm tới” 0 lần/);
  });
});

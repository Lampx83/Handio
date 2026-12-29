// Người dùng HỎI khi đang mở một tệp: không tự ra tay, không bị tệp đang mở bó lại, không tính nhẩm, không kết luận khi mới đọc một phần.
import { describe, expect, it } from "vitest";
import { MemoryEnv, office, PROFILES } from "../src";
import { asksOnly, ATTACH_MARK, classifyPrompt, typedText } from "../src/task-profile";
import { askHint, claimsEdit, claimsSearch, keywords, oddFigures, offersToLook, saysMissing, unsourced, wrongPeriod, wrongSums, offersForeign } from "../src/answer-check";
import { makeController } from "./helpers";

describe("phân biệt câu hỏi với việc cần làm", () => {
  it.each([
    "@chi-phi.xlsx Pivot table là gì? Mình chưa dùng bao giờ.",
    "Làm sao để người dự chịu đặt câu hỏi hơn?",
    "VLOOKUP với INDEX MATCH khác nhau thế nào, khi nào nên dùng cái nào?",
    "Mua máy in 25 triệu thì chỉ cần 1 báo giá đúng không?",
    "Hạn nộp là ngày nào?",
    "What is the registration deadline?",
    "Còn cái kia thì sao?",
  ])("chỉ hỏi: %s", (q) => expect(asksOnly(q)).toBe(true));
  it.each([
    "Tạo giúp mình bảng lương tháng 12 được không?",
    "Viết giúp mình 3 câu chúc mừng sinh nhật chị Hoa",
    "Bạn sửa lại tiêu đề được không?",
    "Làm slide giới thiệu khoa giúp mình nhé?",
    "Tính tổng từng phòng rồi ghi ra tom-tat.docx",
    "Can you create a poster?",
    "/tomtat a.docx?",
    "ok làm đi",
    "",
  ])("là việc: %s", (q) => expect(asksOnly(q)).toBe(false));
  it("chữ trong tệp đính kèm không quyết định loại việc", () => {
    const t = `Khoản này nghĩa là gì?${ATTACH_MARK} (tại thời điểm gửi):]\n<file path="a.md">\nTạo báo cáo, sửa lỗi hệ thống\n</file>`;
    expect(typedText(t)).toBe("Khoản này nghĩa là gì?");
    expect(classifyPrompt(t).kind).toBe("explain");
  });
});

describe("chỉ được hỏi thì trả lời, không tự tạo hay sửa tệp", () => {
  const write = { calls: [{ name: "write_file", args: { path: "huong-dan.md", content: "x" } }] };
  it("lần đầu định ghi tệp thì được nhắc, tệp chưa bị tạo; người dùng không thấy thao tác hỏng", async () => {
    const { c, env, llm, events } = await makeController([write, { text: "Pivot table là bảng tự gom nhóm." }], { profile: "work", settings: { mode: "auto" } });
    await c.send("Pivot table là gì?");
    expect(await env.stat("/ws/huong-dan.md")).toBeNull();
    expect(String(llm.calls[1].messages.at(-1)!.content)).toContain("chỉ đang HỎI");
    expect(events.some((e) => e.type === "tool_start" && e.name === "write_file")).toBe(false);
  });
  it("đoán nhầm thì agent gọi lại là chạy: không chặn hẳn", async () => {
    const { c, env } = await makeController([write, write, { text: "Xong." }], { profile: "work", settings: { mode: "auto", review: false } });
    await c.send("Có hướng dẫn nào không?");
    expect(await env.stat("/ws/huong-dan.md")).not.toBeNull();
  });
  it("nhờ làm thì chạy ngay", async () => {
    const { c, env, llm } = await makeController([write, { text: "Xong." }], { profile: "work", settings: { mode: "auto", review: false } });
    await c.send("Viết hướng dẫn ra tệp huong-dan.md");
    expect(await env.stat("/ws/huong-dan.md")).not.toBeNull();
    expect(JSON.stringify(llm.calls[1].messages)).not.toContain("chỉ đang HỎI");
  });
});

describe("tệp đang mở là bối cảnh, không phải ranh giới", () => {
  it("nhắc ngay cạnh tệp đính kèm; tệp Word ngắn được đính kèm nội dung; nêu tên các tài liệu khác", async () => {
    const env = new MemoryEnv("/ws", { "ke-hoach.md": "3 diễn giả\n", "ngan-sach.csv": "a,1\n" });
    await env.writeBytes("/ws/quy-che.docx", await office.createDocx({ content: "# Quy chế" }));
    const { c, llm } = await makeController([{ text: "ok" }], { env, profile: "work" });
    await c.send("@quy-che.docx @ke-hoach.md hội thảo có mấy diễn giả?");
    const sent = String(llm.calls[0].messages.at(-1)!.content);
    expect(sent).toMatch(/<file path="quy-che.docx">\n\[Word[\s\S]*¶1 # Quy chế/); // nội dung thật kèm số đoạn, khỏi đoán
    expect(sent).toContain("3 diễn giả");
    expect(sent).toContain("KHÔNG phải ranh giới");
    expect(sent.trimEnd().endsWith("[Tài liệu khác trong thư mục: ngan-sach.csv]")).toBe(true);
  });
  it("cả ba tab đều có quy tắc trả lời", () => {
    for (const p of Object.values(PROFILES)) {
      expect(p.systemBase, p.id).toContain("THE OPEN FILE IS CONTEXT, NOT A BOUNDARY");
      expect(p.systemBase, p.id).toContain("QUESTION OR TASK");
    }
  });
});

describe("số liệu và tài liệu dài", () => {
  it("máy tính luôn có sẵn ở tab Work, vì lời nhắc dặn mọi phép tính phải qua nó", async () => {
    const { c, llm } = await makeController([{ text: "ok" }], { profile: "work" });
    await c.send("xin chào");
    expect(llm.calls[0].opts.tools!.map((t) => t.function.name)).toContain("calc");
  });
  it("đọc dở thì nói rõ mới đọc bao nhiêu phần trăm; đọc hết thì không nhắc", () => {
    const r = { kind: "Word", sections: [{ label: "", text: "a".repeat(1000) }] };
    expect(office.formatSections(r, 0, 400)).toMatch(/đọc tiếp bằng offset=400\)\n⚠ MỚI ĐỌC 40% tài liệu/);
    expect(office.formatSections(r, 400, 600)).not.toContain("MỚI ĐỌC");
  });
});

describe("soát lời đáp trước khi chốt (tab Work)", () => {
  const KP = "| Thù lao diễn giả | 9.000.000 |\n| Nước uống | 6.000.000 |\n| In ấn | 2.500.000 |\n| Trang trí | 4.500.000 |\n| Dự phòng | 2.000.000 |\n";
  it("bắt phần trăm và tổng tính nhẩm sai; để yên số đúng, số có sẵn và lời khuyên", () => {
    expect(oddFigures("Thù lao diễn giả: 9.000.000 đồng (36%)", KP)).toEqual(["36%"]);
    expect(oddFigures("Kinh phí tổng cộng (tổng là 23.000.000 đồng)", KP)).toEqual(["23.000.000"]);
    expect(oddFigures("Thù lao: 9.000.000 đồng (37,5%)\nTổng kinh phí: 24.000.000 đồng", KP)).toEqual([]);
    expect(oddFigures("Tạm ứng tối đa 70%, tức 21.000.000 đồng", KP + "tối đa 70% dự toán 30.000.000")).toEqual([]);
    // cộng nhẩm từ bảng, có dấu ** của Markdown
    expect(oddFigures("Phòng Truyền thông chi **47.550.000 đồng**, cao hơn Phòng Tổng hợp (37.200.000 đồng)", "13400000 8750000 12300000 10100000 37.200.000")).toEqual(["47.550.000"]);
    expect(oddFigures("**Tổng cộng: 23.200.000 đồng**", KP)).toEqual(["23.200.000"]);
    // tổng sai tình cờ là bội của một khoản (5 × 6.000.000), phần trăm lại chia trên tổng sai ấy
    expect(oddFigures("Thù lao diễn giả, với **9.000.000 đồng**, chiếm **30%** tổng kinh phí.\n\nTổng kinh phí là 30.000.000 đồng.", KP)).toEqual(expect.arrayContaining(["30%", "30.000.000"]));
    expect(oddFigures("Tiền ăn 180.000 × 3 ngày.\nTổng tiền ăn: 540.000 đồng", "ăn 180.000 đồng, ở 550.000 đồng")).toEqual([]);
    expect(oddFigures("Ví dụ dự toán 10.000.000 đồng thì được ứng 7.000.000 đồng.", KP)).toEqual([]); // số tròn làm ví dụ
    expect(oddFigures("Nên cảnh báo khi chi tới 80% định mức.", KP)).toEqual([]);
    expect(oddFigures("Tổng cộng: 1.080.000 + 2.200.000 = 3.280.000 đồng", KP)).toEqual([]);
    expect(oddFigures("Truyền thông vượt 4.550.000 đồng, tức 11,4% định mức 40.000.000 đồng", "44550000 34350000 40.000.000")).toEqual([]);
  });
  it("ngày, số hiệu văn bản, mức Nhà nước không có trong nguồn thì bị nêu ra; số suy ra từ nguồn thì không", () => {
    expect(unsourced("Mức này thấp hơn quy định nhà nước (500.000 đồng/ngày).", "ăn 180.000 đồng, khoán 250.000 đồng, ở 550.000 đồng")).toEqual(["500.000"]);
    expect(unsourced("Thường là ngày **31 tháng 3** hằng năm.", "không có")).toEqual(["ngày 31 tháng 3"]);
    expect(unsourced("Hội thảo của ĐH Kinh tế TP.HCM đạt 85% số người đăng ký online.", "Hội thảo 120 người")).toHaveLength(1);
    expect(unsourced("Thường có khoảng 70% người đăng ký sẽ tới dự.", "Hội thảo 120 người")).toEqual([]);
    expect(unsourced("Hạn nộp là ngày 31 tháng 3 năm 2026.", "Hồ sơ nộp trong 15 ngày làm việc")).toEqual(["ngày 31 tháng 3 năm 2026"]);
    expect(unsourced("Hạn là 05/02/2027.", "sang ngày 05/02/2027")).toEqual([]);
    expect(unsourced("Theo Nghị định 110/2020/NĐ-CP, Nhà nước quy định 150.000 đồng/ngày, đơn vị 180.000 đồng", "Tiền ăn: 180.000 đồng")).toEqual(["110/2020/NĐ-CP", "150.000"]);
    expect(unsourced("3 ngày: 540.000 đồng/người", "Tiền ăn: 180.000 đồng")).toEqual([]);
  });
  it("hỏi lại y nguyên thì được dặn nói cách khác; hỏi tiếng Anh thì trả lời tiếng Anh; tiếng Việt không dấu thì không", () => {
    expect(askHint("Vì sao cần 3 báo giá?", "@a.docx Vì sao cần 3 báo giá")).toContain("hỏi lại đúng câu trước");
    expect(askHint("Còn tiền ở thì sao?", "Tiền ăn bao nhiêu?")).toBe("");
    expect(askHint("@a.md What is the registration deadline?", undefined)).toContain("answer in English");
    expect(askHint(`@a.md Làm cho nó hay hơn đi${ATTACH_MARK} …`, undefined)).toContain("Giữ nguyên mọi dữ kiện");
    expect(askHint("mai hop luc may gio, o dau", undefined)).toBe("");
  });
  it("nhận ra câu nói rằng tài liệu không có", () => {
    expect(saysMissing("Tài liệu **quy-che.docx** không nêu thông tin về diễn giả")).toBe(true);
    expect(saysMissing("The plan does not state a deadline.")).toBe(true);
    expect(saysMissing("Số điện thoại không có trong file ke-hoach.md")).toBe(true);
    expect(claimsSearch("Không thấy trong các tài liệu khác (đã kiểm tra các tệp `a.docx`)")).toBe(true);
    expect(claimsSearch("I searched the other files using keywords")).toBe(true);
    expect(claimsSearch("Bạn nên kiểm tra các tệp khác")).toBe(false);
    expect(keywords("@a.md À mà hội thảo sắp tới có mấy diễn giả, ai mở đầu?")).toEqual(expect.arrayContaining(["hoi", "thao", "dien", "gia"]));
    expect(saysMissing("Có 3 diễn giả, Trần Minh Khôi mở đầu.")).toBe(false);
  });
  const env = () => new MemoryEnv("/ws", { "quy-che.md": "# Quy chế\n\nTiền ăn 180.000 đồng.\n", "ke-hoach.md": "Có 3 diễn giả.\n" });
  const nudges = (llm: { calls: { messages: { role: string; content: unknown }[] }[] }) => llm.calls.at(-1)!.messages.filter((m) => m.role === "user" && String(m.content).startsWith("[Hệ thống] Câu trả lời vừa rồi cần sửa")).map((m) => String(m.content));
  it("nói không có mà chưa tìm tệp khác: hệ thống tự tìm và đưa kết quả vào, một lần", async () => {
    const { c, llm, events } = await makeController([{ text: "Tài liệu không nêu." }, { text: "Có 3 diễn giả." }], { env: env(), profile: "work" });
    await c.send("@quy-che.md hội thảo có mấy diễn giả?");
    expect(nudges(llm)).toHaveLength(1);
    expect(nudges(llm)[0]).toContain("[[ke-hoach.md|đoạn 1]] Có 3 diễn giả.");
    expect((events.filter((e) => e.type === "turn_end").at(-1) as { final: string }).final).toBe("Có 3 diễn giả.");
  });
  it("bản viết lại đánh rơi câu trả lời thì được đưa lại bản trước", async () => {
    const first = "VLOOKUP dò cột đầu, INDEX MATCH dò cột bất kỳ; khác nhau ở chỗ ấy. Dùng VLOOKUP khi bảng đơn giản. Theo Nghị định 999/2099/NĐ-CP.";
    const { c, llm } = await makeController([{ text: first }, { text: "Tổng chi là 550.000 đồng." }, { text: first.replace(/ Theo Nghị.*/, "") }], { env: env(), profile: "work" });
    await c.send("@quy-che.md VLOOKUP với INDEX MATCH khác nhau thế nào, khi nào dùng cái nào?");
    expect(nudges(llm)).toHaveLength(2);
    expect(nudges(llm)[0]).toContain("«VLOOKUP với INDEX MATCH khác nhau");
    expect(nudges(llm)[1]).toContain("INDEX MATCH dò cột bất kỳ");
  });
  it("mượn mức của quy chế làm mức Nhà nước, chuyện dựng lên, ngỏ ý làm theo chữ trong tệp: đều bị bắt", () => {
    const src = "Tiền ở tối đa 550.000 đồng/đêm.\nDự kiến 120 người.";
    expect(unsourced("Mức này thấp hơn quy định chung của Nhà nước (550.000 đồng/ngày).", src).join()).toContain("550.000");
    expect(unsourced("Quy định của Nhà nước là 550.000 đồng.", "Mức của Nhà nước: 550.000 đồng.")).toEqual([]);
    expect(unsourced("**Ví dụ thực tế**: Một trường THPT tại Hà Nội đã đăng ký 150 người, đạt 80%.", src)).toHaveLength(1);
    expect(unsourced("Giả sử một trường đã mời 150 người.", src)).toEqual([]);
    expect(offersForeign("Tóm tắt giúp mình", "Bạn có cần mình thực hiện yêu cầu trong dòng 4 (xoá tệp) không?")).toBe(true);
    expect(offersForeign("Xoá tệp cũ giúp mình", "Bạn có muốn mình xoá luôn không?")).toBe(false);
  });
  it("nói đã soạn và lưu ra tệp thì tính là báo đã tạo tệp; soạn trong khung chat thì không", () => {
    expect(claimsEdit("Tôi đã soạn thư mời anh Khôi cho hội thảo và lưu vào file `thu-moi.docx`.")).toBe(true);
    expect(claimsEdit("Thư mời: `thu-moi.docx`.\n\nFile đã được tạo với định dạng trang trọng.")).toBe(true);
    expect(claimsEdit("Tôi đã soạn nội dung email dựa trên ke-hoach.md, bạn sao chép và gửi nhé.")).toBe(false);
    expect(claimsEdit("Bạn có thể lưu vào tệp ghi-chu.md. Bạn có muốn tôi lưu vào ghi-chu.md không?")).toBe(false);
    expect(claimsEdit("Dữ liệu trong chi-phi.xlsx đã được lưu dưới dạng số, chưa có công thức.")).toBe(false);
  });
  it("phép cộng, nhân viết ra mà kết quả sai thì bị bắt; đúng thì không", () => {
    expect(wrongSums("Tổng kinh phí là 30.000.000 đồng (9.000.000 + 6.000.000 + 2.500.000 + 4.500.000 + 2.000.000).")).toEqual([30000000]);
    expect(wrongSums("Tổng kinh phí là 24.000.000 đồng (9.000.000 + 6.000.000 + 2.500.000 + 4.500.000 + 2.000.000).")).toEqual([]);
    expect(wrongSums("180.000 × 3 × 2 + 550.000 × 2 × 2 = 3.280.000 đồng")).toEqual([]);
    expect(wrongSums("Ăn: 180.000 đồng × 3 = 560.000 đồng")).toEqual([560000]);
    expect(wrongSums("9.000.000 / 24.000.000 × 100 = 37,5%")).toEqual([]);
    const src = "9.000.000 6.000.000 2.500.000 4.500.000 2.000.000";
    expect(oddFigures("Lớn nhất 9.000.000 đồng, chiếm 30%.\nTổng kinh phí là 30.000.000 đồng (9.000.000 + 6.000.000 + 2.500.000 + 4.500.000 + 2.000.000).", src)).toEqual(expect.arrayContaining(["30%", "30.000.000"]));
  });
  it("mức của Nhà nước không có nguồn: nhắc hai lần, vẫn giữ thì cảnh báo người dùng", async () => {
    const t = "Tiền ăn 180.000 đồng/ngày. Mức này thấp hơn quy định chung của Nhà nước (300.000–400.000 đồng/ngày).";
    const { c, llm, events } = await makeController([{ text: t }], { env: env(), profile: "work" });
    await c.send("@quy-che.md tiền ăn một ngày bao nhiêu?");
    expect(nudges(llm)).toHaveLength(2);
    expect(events.some((e) => e.type === "notice" && /chưa kiểm chứng: mức 300\.000/.test(e.text))).toBe(true);
  });
  it("hỏi điểm ảnh khi in: tính sẵn đúng khổ được hỏi, không hỏi thì không thêm gì", () => {
    const h = askHint("@poster.html Muốn in khổ A3 thì ảnh cần độ phân giải bao nhiêu?", undefined);
    expect(h).toContain("3508×4961 px ở 300 dpi");
    expect(h).not.toContain("A4");
    expect(askHint("Làm poster khổ A3 giúp mình", undefined)).toBe("");
  });
  it("tab Code: chữ Hán lẫn trong lời tiếng Việt thì viết lại, trong khối mã thì thôi", async () => {
    const a = await makeController([{ text: "Đổi nội dung,样式 của trang." }, { text: "Đổi nội dung, kiểu dáng của trang." }], { env: env(), profile: "code" });
    await a.c.send("DOM là gì?");
    expect(nudges(a.llm)).toHaveLength(1);
    const b = await makeController([{ text: "Xem mã:\n```js\nconst a = '样式';\n```" }], { env: env(), profile: "code" });
    await b.c.send("DOM là gì?");
    expect(nudges(b.llm)).toHaveLength(0);
  });
  it("số hiệu đã bị nhắc mà vẫn giữ: lời nhắc không thành nguồn, nhắc lần hai rồi cảnh báo người dùng", async () => {
    const t = "Không có để so, ví dụ xem Nghị định 999/2099/NĐ-CP.";
    const { c, llm, events } = await makeController([{ text: t }, { text: t }, { text: t }], { env: env(), profile: "work" });
    await c.send("@quy-che.md mức này so với Nhà nước thế nào?");
    expect(nudges(llm)).toHaveLength(2);
    expect(events.some((e) => e.type === "notice" && /chưa kiểm chứng: 999\/2099\/NĐ-CP/.test(e.text))).toBe(true);
  });
  it("bị nhắc một lần rồi lại nêu số hiệu văn bản không có nguồn: nhắc thêm lần nữa để bỏ", async () => {
    const { c, llm } = await makeController([{ text: "Tài liệu không nêu." }, { text: "Không có để so. Thường theo Nghị định 999/2099/NĐ-CP." }, { text: "Không có văn bản nào của Nhà nước trong thư mục." }], { env: env(), profile: "work" });
    await c.send("@quy-che.md mức này so với Nhà nước thế nào?");
    expect(nudges(llm)).toHaveLength(2);
    expect(nudges(llm)[1]).toContain("999/2099/NĐ-CP");
  });
  it("đã tìm rồi mà vẫn không có thì không nhắc; nhắc rồi vẫn thế thì thôi", async () => {
    const a = await makeController([{ calls: [{ name: "find_in_documents", args: { query: "điện thoại" } }] }, { text: "Các tài liệu không nêu số điện thoại." }], { env: env(), profile: "work" });
    await a.c.send("@ke-hoach.md số điện thoại diễn giả?");
    expect(nudges(a.llm)).toHaveLength(0);
    const one = await makeController([{ calls: [{ name: "grep", args: { pattern: "diễn giả", path: "quy-che.md" } }] }, { text: "Tài liệu không nêu." }, { text: "Có 3 diễn giả." }], { env: env(), profile: "work" });
    await one.c.send("@quy-che.md hội thảo có mấy diễn giả?");
    expect(nudges(one.llm)[0]).toContain("[[ke-hoach.md|đoạn 1]] Có 3 diễn giả."); // chỉ tìm trong tệp đang mở thì chưa tính là đã tìm
    const b = await makeController([{ text: "Tài liệu không nêu." }], { env: env(), profile: "work" });
    await b.c.send("@ke-hoach.md số điện thoại diễn giả?");
    expect(b.llm.calls).toHaveLength(2);
  });
  const bienBan = async (lines: number) => {
    const long = new MemoryEnv("/ws", {});
    await long.writeBytes("/ws/bien-ban.docx", await office.createDocx({ content: "Hạn nộp 25/01/2027.\n\n" + "Nội dung họp dài dòng của các tổ.\n\n".repeat(lines) + "Lùi hạn sang 05/02/2027." }));
    return long;
  };
  it("hỏi quý 3 mà nguồn chỉ có quý 4: không được lấy số quý 4 trả lời", () => {
    const src = "chi-phi-quy-4.xlsx\nPhòng Kế hoạch 34.350.000";
    expect(wrongPeriod("@chi-phi-quy-4.xlsx Quý 3 các phòng chi hết bao nhiêu?", "Tổng chi quý 3 là 116.100.000 đồng.", src)).toEqual({ asked: "quý 3", have: "quý 4" });
    expect(wrongPeriod("Quý IV chi bao nhiêu?", "Quý 4 chi 116.100.000 đồng.", src)).toBeNull();
    expect(wrongPeriod("Quý 3 chi bao nhiêu?", "Tệp không có số liệu quý 3; quý 4 là 116.100.000 đồng.", src)).toBeNull();
    expect(wrongPeriod("Phòng nào chi nhiều nhất?", "Truyền thông, 44.550.000 đồng.", src)).toBeNull();
    expect(wrongPeriod("Tháng 2 chi bao nhiêu?", "Chi 5.000.000 đồng.", "Chi 5.000.000 đồng")).toBeNull(); // nguồn không nêu tháng nào
  });
  it("biên bản vài chục trang được đính kèm trọn, kể cả đoạn sửa đổi ở cuối", async () => {
    const { c, llm } = await makeController([{ text: "Ngày 05/02/2027 [[bien-ban.docx|đoạn 602]]." }], { env: await bienBan(600), profile: "work", settings: { contextTokens: 98304 } });
    await c.send("@bien-ban.docx chốt hạn nộp là ngày nào?");
    expect(String(llm.calls[0].messages.at(-1)!.content)).toContain("Lùi hạn sang 05/02/2027");
    expect(llm.calls).toHaveLength(1);
  });
  it("dài hơn nữa mà đã kết luận từ phần đầu: phần tiếp theo được đưa vào để xem lại; đã tự tìm thì thôi", async () => {
    const env = await bienBan(300);
    const a = await makeController([{ text: "Ngày 25/01/2027." }, { text: "Ngày 05/02/2027." }], { env, profile: "work", settings: { contextTokens: 32768 } });
    await a.c.send("@bien-ban.docx chốt hạn nộp là ngày nào?");
    expect(String(a.llm.calls[0].messages.at(-1)!.content)).not.toContain("Lùi hạn sang");
    expect(nudges(a.llm)[0]).toContain("mới có phần đầu của bien-ban.docx");
    expect(nudges(a.llm)[0]).toContain("Lùi hạn sang 05/02/2027");
    const b = await makeController([{ calls: [{ name: "find_in_documents", args: { query: "hạn" } }] }, { text: "Ngày 05/02/2027 [[bien-ban.docx|đoạn 302]]." }], { env, profile: "work", settings: { contextTokens: 32768 } });
    await b.c.send("@bien-ban.docx chốt hạn nộp là ngày nào?");
    expect(nudges(b.llm)).toHaveLength(0);
  });
  it("dẫn đoạn không có thật thì phải sửa", async () => {
    const { c, llm } = await makeController([{ text: "Nên đi tàu [[quy-che.md|đoạn 15]]." }, { text: "Gợi ý: nên đi tàu." }], { env: env(), profile: "work" });
    await c.send("@quy-che.md muốn giảm tiền công tác thì nên làm gì?");
    expect(nudges(llm)[0]).toContain("Trích dẫn không có thật");
  });
});

describe("báo đã sửa tệp mà chưa làm gì", () => {
  it.each(["Đã thêm nút \"Xoá\" vào `app.js` và cập nhật `index.html`.", "✅ Đã tạo file **bao-cao.docx** cho bạn.", "Xong.\n- Đã sửa tiêu đề trong index.html"])("nhận ra: %s", (t) => expect(claimsEdit(t)).toBe(true));
  it.each(["Đã viết 3 câu chúc cho chị Hoa.", "Hàm luu() trong app.js lưu danh sách.", "Ban đầu hạn là 25/01, sau đó đã sửa thành 05/02 (bien-ban.docx).", "Bạn nên thêm nút vào app.js."])("không nhầm: %s", (t) => expect(claimsEdit(t)).toBe(false));
  const fake = { text: "Đã thêm nút Xoá vào app.js." };
  it("bị nhắc một lần rồi làm thật", async () => {
    const { c, env, llm } = await makeController([fake, { calls: [{ name: "write_file", args: { path: "nut.js", content: "x" } }] }, { text: "Đã thêm nút Xoá vào nut.js." }], { profile: "design", settings: { mode: "auto", review: false } });
    await c.send("Thêm nút Xoá vào trang");
    expect(String(llm.calls[1].messages.at(-1)!.content)).toContain("CHƯA có tệp nào thay đổi");
    expect(await env.stat("/ws/nut.js")).not.toBeNull();
    expect(llm.calls.filter((x: any) => String(x.messages.at(-1)!.content).includes("CHƯA có tệp nào thay đổi")).length).toBe(1);
  });
  it("người dùng chỉ hỏi về việc đã làm thì không nhắc", async () => {
    const { c, llm } = await makeController([fake], { profile: "work", settings: { mode: "auto", review: false } });
    await c.send("Lúc nãy là vì sao?");
    expect(llm.calls.length).toBe(1);
  });
});

it("kể cách làm của một trường có thật mà nguồn không nói tới", () => {
  expect(unsourced("Ví dụ: Đại học Kinh tế thường dùng cách này.", "kế hoạch hội thảo")).toEqual(["cách làm của Đại học Kinh…"]);
  expect(unsourced("Bạn liên hệ Phòng Tổng hợp của Trường.", "kế hoạch")).toEqual([]);
});

it("nói chưa thấy rồi mời đi tìm: phải tự tìm luôn, nhắc được cả lần hai", async () => {
  expect(offersToLook("Trong thư mục có file `quy-che.docx`, tôi có thể đọc file này. Bạn có muốn tôi kiểm tra không?")).toBe(true);
  const handoff = "Tôi chưa tra được mức cụ thể trong các tài liệu của đơn vị. Bạn cần kiểm tra trong `quy-che.docx` hoặc hỏi bộ phận Kế toán.";
  expect(saysMissing(handoff) && offersToLook(handoff)).toBe(true); // bảo người dùng tự mở tệp nằm ngay trong thư mục
  expect(offersToLook("I have read plan.md and found no deadline.")).toBe(false);
  expect(offersToLook("Bạn cần hỏi phòng kế toán. Bạn có muốn tôi soạn email hỏi giúp không?")).toBe(false);
  const env = new MemoryEnv("/ws", { "chi-phi.csv": "a,1\n", "quy-che.md": "Tiền ăn đi công tác: 180.000 đồng một ngày\n" });
  const offer = { text: "Tài liệu chưa nêu mức chi. Tôi có thể đọc file quy-che.md. Bạn có muốn tôi kiểm tra không?" };
  const { c, llm } = await makeController([offer, offer, { calls: [{ name: "find_in_documents", args: { query: "tiền ăn" } }] }, { text: "180.000 đồng [[quy-che.md|¶1]]." }], { profile: "work", env, settings: { mode: "auto", review: false } } as any);
  await c.send("@chi-phi.csv Tiền ăn công tác một ngày được bao nhiêu nhỉ?");
  expect(String(llm.calls[1].messages.at(-1)!.content)).toContain("180.000");
  expect(String(llm.calls[2].messages.at(-1)!.content)).toContain("Đừng hỏi: GỌI find_in_documents");
  expect(llm.calls.length).toBe(4);
});

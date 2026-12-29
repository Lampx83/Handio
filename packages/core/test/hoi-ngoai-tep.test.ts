// Người dùng HỎI khi đang mở một tệp: không tự ra tay, không bị tệp đang mở bó lại, không tính nhẩm, không kết luận khi mới đọc một phần.
import { describe, expect, it } from "vitest";
import { MemoryEnv, office, PROFILES } from "../src";
import { asksOnly, ATTACH_MARK, classifyPrompt, typedText } from "../src/task-profile";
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
  it("nhắc ngay cạnh tệp đính kèm; tệp Word được chỉ đúng đường dẫn để đọc", async () => {
    const env = new MemoryEnv("/ws", { "ke-hoach.md": "3 diễn giả\n" });
    await env.writeBytes("/ws/quy-che.docx", await office.createDocx({ content: "# Quy chế" }));
    const { c, llm } = await makeController([{ text: "ok" }], { env, profile: "work" });
    await c.send("@quy-che.docx @ke-hoach.md hội thảo có mấy diễn giả?");
    const sent = String(llm.calls[0].messages.at(-1)!.content);
    expect(sent).toMatch(/<file path="quy-che.docx">\(chưa đọc: gọi read_document/);
    expect(sent).toContain("3 diễn giả");
    expect(sent.trimEnd().endsWith("không có.]")).toBe(true);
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

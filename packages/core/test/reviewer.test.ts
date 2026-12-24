import { describe, expect, it } from "vitest";
import { namedFiles, parseReview, reviewPrompt } from "../src";
import { makeController } from "./helpers";

const ASK = "Tạo tệp ghi-chu.md gồm đúng 3 mục: Mở đầu, Nội dung, Kết luận, mỗi mục một câu";
const write = (path: string, content: string) => ({ calls: [{ name: "write_file", args: { path, content } }] });
const notes = (ev: any[]) => ev.filter((e) => e.type === "notice").map((e) => e.text).join("\n");
const opt = (review: any, extra: any = {}) => ({ profile: "design" as const, review, ...extra });

describe("người soát độc lập", () => {
  it("thấy yêu cầu gốc và nội dung thật của tệp; có lỗi thì agent sửa, soát lại đúng một lần nữa", async () => {
    const { c, llm, env, events } = await makeController(
      [write("ghi-chu.md", "# Mở đầu\nA\n"), { text: "Đã xong đủ 3 mục." }, { calls: [{ name: "edit_file", args: { path: "ghi-chu.md", old_string: "A\n", new_string: "A\n# Nội dung\nB\n# Kết luận\nC\n" } }] }, { text: "Đã tạo ghi-chu.md đủ 3 mục." }],
      opt(() => '{"problems":["Thiếu mục Nội dung và Kết luận"]}'),
    );
    await c.send(ASK);
    expect(llm.reviews).toHaveLength(2); // người soát giả lúc nào cũng nêu lỗi: vẫn dừng sau hai lần
    expect(llm.reviews[1].messages[1].content).toContain("# Kết luận");
    const p = llm.reviews[0].messages[1].content!;
    expect(p).toContain(ASK);
    expect(p).toContain("# Mở đầu\nA");
    expect(p).toContain("Đã xong đủ 3 mục.");
    expect(llm.calls[2].messages.at(-1)!.content).toContain("Thiếu mục Nội dung và Kết luận");
    expect(new TextDecoder().decode(await env.readBytes("/ws/ghi-chu.md"))).toContain("# Kết luận");
    expect(notes(events)).toMatch(/Soát lại.*1 điểm/);
    expect(notes(events)).toMatch(/vẫn còn điểm bạn nên xem:[\s\S]*Thiếu mục Nội dung/); // còn lỗi thì nói thẳng, không sửa vòng hai
    expect(llm.calls).toHaveLength(4);
  });
  it("agent không sửa gì sau góp ý: không soát lại", async () => {
    const m = await makeController([write("ghi-chu.md", "x"), { text: "Xong." }, { text: "Góp ý không đúng, giữ nguyên." }], opt(() => '{"problems":["Sai gì đó"]}'));
    await m.c.send(ASK);
    expect(m.llm.reviews).toHaveLength(1);
  });
  it("chỉ nêu tên tệp mà agent tự lập thư mục mới: nhắc chuyển ra gốc; thư mục có sẵn hoặc được nêu thì thôi", async () => {
    const run = async (ask: string, seed: Record<string, string> = {}) => {
      const m = await makeController([write("bai-lam/sai-lech.csv", "a"), { text: "Đã tạo bai-lam/sai-lech.csv." }, write("sai-lech.csv", "a"), { text: "Đã tạo sai-lech.csv." }], opt(() => '{"problems":[]}', { seed }));
      await m.c.send(ask);
      return m.llm.calls.length;
    };
    expect(await run("Đối chiếu các báo cáo rồi ghi kết quả vào sai-lech.csv nhé")).toBe(4);
    expect(await run("Đối chiếu các báo cáo rồi ghi sai-lech.csv vào thư mục bai-lam")).toBe(2);
    expect(await run("Đối chiếu các báo cáo rồi ghi kết quả vào sai-lech.csv nhé", { "bai-lam/cu.txt": "x" })).toBe(2);
  });
  it("không lỗi thì kết thúc luôn", async () => {
    const { c, llm } = await makeController([write("ghi-chu.md", "x"), { text: "xong" }], opt(() => '{"problems":[]}'));
    await c.send(ASK);
    expect(llm.reviews).toHaveLength(1);
    expect(llm.calls).toHaveLength(2);
  });
  it("lượt không sửa tệp nào, hoặc đã tắt: không soát", async () => {
    const a = await makeController([{ text: "chào" }], opt(() => "{}"));
    await a.c.send(ASK);
    expect(a.llm.reviews).toHaveLength(0);
    const b = await makeController([write("ghi-chu.md", "x"), { text: "xong" }], opt(() => "{}", { settings: { review: false } }));
    await b.c.send(ASK);
    expect(b.llm.reviews).toHaveLength(0);
  });
  it("người soát lỗi mạng hoặc trả lời lung tung: bỏ qua, người dùng vẫn nhận kết quả", async () => {
    for (const r of [() => { throw new Error("mạng"); }, () => "không phải json", () => '{"problems":"x"}']) {
      const { c, llm, events } = await makeController([write("ghi-chu.md", "x"), { text: "xong" }], opt(r));
      await c.send(ASK);
      expect(llm.calls).toHaveLength(2);
      expect(events.some((e: any) => e.type === "notice" && e.level === "error")).toBe(false);
    }
  });
  it("bấm Dừng lúc đang soát: dừng ngay, không gọi thêm", async () => {
    const box: { stop?: () => void } = {};
    const { c, llm } = await makeController([write("ghi-chu.md", "x"), { text: "xong" }], opt(() => { box.stop!(); throw Object.assign(new Error("abort"), { kind: "abort" }); }));
    box.stop = () => void c.interrupt();
    await c.send(ASK);
    expect(llm.calls).toHaveLength(2);
  });
});

describe("tệp đã báo phải có thật", () => {
  it("báo đã tạo tệp không tồn tại: bị nhắc một lần kèm tên tệp thật vừa ghi", async () => {
    const { c, llm } = await makeController([write("diem.md", "x"), { text: "Đã tạo `bang-diem.md`." }, { calls: [{ name: "write_file", args: { path: "bang-diem.md", content: "x" } }] }, { text: "Đã tạo `bang-diem.md`." }], opt(() => "{}"));
    await c.send("Từ dữ liệu này hãy lập bảng điểm và lưu vào bang-diem.md giúp tôi nhé");
    const m = llm.calls[2].messages.at(-1)!.content!;
    expect(m).toContain("bang-diem.md");
    expect(m).toContain("diem.md");
    expect(llm.calls).toHaveLength(4);
  });
  it("tệp có thật (kể cả trong thư mục con) thì không nhắc", async () => {
    const { c, llm } = await makeController([write("out/a.md", "x"), { text: "Đã tạo a.md và xem thêm https://x.vn/b.pdf" }], opt(() => "{}"));
    await c.send("Tạo cho tôi tệp a.md trong thư mục out với nội dung x");
    expect(llm.calls).toHaveLength(2);
  });
});

describe("hàm thuần", () => {
  it("parseReview nhận JSON bọc chữ hoặc ```", () => {
    expect(parseReview('Kết quả:\n```json\n{"problems":["Sai tổng ở dòng 3"]}\n```')).toEqual(["Sai tổng ở dòng 3"]);
    expect(parseReview("ok")).toEqual([]);
  });
  it("lượt soát ép trả lời theo khuôn JSON", async () => {
    const m = await makeController([write("ghi-chu.md", "x"), { text: "Xong." }], opt(() => '{"checks":[],"problems":[]}'));
    await m.c.send(ASK);
    expect(m.llm.reviews[0].opts.jsonSchema).toMatchObject({ required: ["checks", "problems"] });
  });
  it("parseReview: trả lời bị cắt giữa chừng vẫn lấy các mục không đạt đã soát xong", () => {
    const cut = '{"checks":[{"yc":"đủ 3 mục","thay":"có 3 mục","ok":true},{"yc":"dài 180–260 từ","thay":"128 từ","ok":false},{"yc":"câu cuối là';
    expect(parseReview(cut)).toEqual(["dài 180–260 từ: 128 từ"]);
    expect(parseReview('{"checks":[{"yc":"a","thay":"b","ok":true}],"problems":[]}')).toEqual([]);
  });
  it("namedFiles đọc tên tệp tiếng Việt, đường dẫn, bỏ URL", () => {
    expect(namedFiles("Lưu `bang-diem.xlsx`, out/báo-cáo.docx; xem https://a.vn/x.pdf và mục 1.2.")).toEqual(["bang-diem.xlsx", "out/báo-cáo.docx"]);
  });
  it("nội dung dài bị cắt có ghi rõ, tổng không vượt trần nhiều", () => {
    const p = reviewPrompt({ requests: ["r"], files: [{ path: "a", text: "x".repeat(90_000) }], sources: [], report: "" }, 20_000)[1].content!;
    expect(p.length).toBeLessThan(20_000);
    expect(p).toContain("KHÔNG kết luận gì về phần này");
  });
});

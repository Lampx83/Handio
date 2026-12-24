import { describe, expect, it } from "vitest";
import { makeController } from "./helpers";

const DAI = "Thử:\n- Ca 1: Triết\n- Ca 2: Toán\nSai.\n".repeat(300);
const VIEC = "Xếp lịch thi 6 môn theo các ràng buộc sau rồi lưu vào lich-thi.csv gồm 3 cột mon, ca, phong.";

describe("mô hình nghĩ thành lời đến hết độ dài mà chưa làm gì", () => {
  it("nhắc làm bằng công cụ, cho suy luận riêng, và rút gọn đoạn nháp trong ngữ cảnh", async () => {
    const { c, llm, env } = await makeController(
      [{ text: DAI, finish: "length" }, { calls: [{ name: "write_file", args: { path: "lich-thi.csv", content: "mon,ca,phong\n" } }] }, { text: "Đã tạo lich-thi.csv." }],
      { profile: "work", seed: {}, trusted: true, decide: () => ({ allow: true }) as any },
    );
    await c.send(VIEC);
    expect(new TextDecoder().decode(await env.readBytes("/ws/lich-thi.csv"))).toContain("mon,ca,phong");
    const second = llm.calls[1];
    expect(second.opts.thinkingBudget).toBeGreaterThan(0);
    expect(JSON.stringify(second.messages).length).toBeLessThan(JSON.stringify(llm.calls[0].messages).length + 5000);
    expect(second.messages.at(-1)!.content).toMatch(/hết độ dài.*công cụ/s);
  });
  it("chỉ nhắc một lần, và câu hỏi giải thích thì không nhắc", async () => {
    const a = await makeController([{ text: DAI, finish: "length" }], { profile: "work", seed: {} });
    await a.c.send(VIEC);
    expect(a.llm.calls.length).toBe(2);
    const b = await makeController([{ text: DAI, finish: "length" }], { profile: "work", seed: {} });
    await b.c.send("Giải thích giúp mình lạm phát là gì, viết thật dài và chi tiết từng ý một nhé");
    expect(b.llm.calls.length).toBe(1);
  });
});

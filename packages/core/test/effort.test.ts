import { describe, expect, it } from "vitest";
import { LlmClient, thinkBudget, THINK_AUTO, THINK_FORCED, type ThinkInput } from "../src";
import { makeController } from "./helpers";

const base: ThinkInput = { forced: false, auto: true, first: true, kind: "build", redo: false, chars: 200, failing: false, fixing: false, used: 0 };
const think = (o: Partial<ThinkInput>) => thinkBudget({ ...base, ...o });
const sse = (...chunks: unknown[]) => new Response(chunks.map((x) => "data: " + JSON.stringify(x) + "\n\n").join(""), { status: 200 });
const cfg = () => ({ baseUrl: "https://x/v1", model: "m" });
const ok = () => sse({ choices: [{ delta: { content: "ok" }, finish_reason: "stop" }] });

describe("khi nào suy luận", () => {
  it("việc tạo/sửa thật sự: có; câu nối tiếp, câu ngắn, bước giữa chừng: không", () => {
    expect(think({})).toBe(THINK_AUTO);
    expect(think({ kind: "followup" })).toBe(0);
    expect(think({ kind: "explain", chars: 40 })).toBe(0);
    expect(think({ kind: "explain", chars: 400 })).toBe(THINK_AUTO);
    expect(think({ kind: "explain", chars: 40, counts: true })).toBe(THINK_AUTO); // "chiếm bao nhiêu phần trăm?"
    expect(think({ first: false })).toBe(0);
  });
  it("đang kẹt hoặc đang sửa theo góp ý: có, nhưng không quá số lần cho phép", () => {
    expect(think({ first: false, failing: true })).toBe(THINK_AUTO);
    expect(think({ first: false, fixing: true })).toBe(THINK_AUTO);
    expect(think({ first: false, failing: true, used: 5 })).toBe(0);
  });
  it("người dùng tự bật thì luôn bật; tắt tự động thì không tự bật", () => {
    expect(think({ forced: true, first: false, used: 99 })).toBe(THINK_FORCED);
    expect(think({ auto: false, failing: true })).toBe(0);
  });
});

describe("gửi trần suy luận tới máy chủ", () => {
  it("máy chủ không hiểu tham số: gửi lại không có nó, và nhớ cho lần sau", async () => {
    const bodies: any[] = [];
    const f = (async (_u: string, init: any) => {
      const b = JSON.parse(init.body);
      bodies.push(b);
      return "thinking_token_budget" in b ? new Response('{"message":"thinking_token_budget is set but reasoning_config is not configured"}', { status: 400 }) : ok();
    }) as unknown as typeof fetch;
    const c = new LlmClient(cfg, f);
    expect((await c.chat([], { thinking: true, thinkingBudget: 500 })).content).toBe("ok");
    await c.chat([], { thinking: true, thinkingBudget: 500 });
    expect(bodies.map((b) => b.thinking_token_budget)).toEqual([500, undefined, undefined]);
    // tự bật mà không giới hạn được thì tắt; người dùng tự bật (trần cao) thì vẫn suy luận
    expect(bodies.map((b) => b.chat_template_kwargs.enable_thinking)).toEqual([true, false, false]);
    await c.chat([], { thinking: true, thinkingBudget: 4096 });
    expect(bodies.at(-1)).toMatchObject({ chat_template_kwargs: { enable_thinking: true } });
  });
  it("ép khuôn JSON; máy chủ không hiểu thì gửi lại không có khuôn và nhớ cho lần sau", async () => {
    const bodies: any[] = [];
    const f = (async (_u: string, init: any) => {
      const b = JSON.parse(init.body);
      bodies.push(b);
      return "response_format" in b ? new Response('{"message":"response_format is not supported"}', { status: 400 }) : ok();
    }) as unknown as typeof fetch;
    const c = new LlmClient(cfg, f);
    await c.chat([], { jsonSchema: { type: "object" } });
    await c.chat([], { jsonSchema: { type: "object" } });
    expect(bodies.map((b) => b.response_format?.json_schema.schema)).toEqual([{ type: "object" }, undefined, undefined]);
  });
  it("không suy luận thì không gửi trần", async () => {
    let body: any;
    await new LlmClient(cfg, (async (_u: string, i: any) => ((body = JSON.parse(i.body)), ok())) as unknown as typeof fetch).chat([], { thinking: false, thinkingBudget: 500 });
    expect(body).not.toHaveProperty("thinking_token_budget");
  });
});

describe("trong phiên", () => {
  const TASK = "Tạo tệp a.txt có nội dung xin chào, rồi kiểm tra lại nội dung đã ghi đúng yêu cầu";
  it("bật ở bước đầu, tắt ở bước sau", async () => {
    const { c, llm } = await makeController([{ calls: [{ name: "list_dir", args: {} }] }, { text: "xong" }]);
    await c.send(TASK);
    expect(llm.calls[0].opts).toMatchObject({ thinking: true, thinkingBudget: THINK_AUTO });
    expect(llm.calls[1].opts.thinking).toBe(false);
  });
  it("câu chào: trả lời thẳng", async () => {
    const { c, llm } = await makeController([{ text: "chào" }]);
    await c.send("xin chào");
    expect(llm.calls[0].opts.thinking).toBe(false);
  });
  it("hai lỗi liên tiếp thì nghĩ kỹ ở bước kế", async () => {
    const { c, llm } = await makeController([{ calls: [{ name: "read_file", args: { path: "x1" } }] }, { calls: [{ name: "read_file", args: { path: "x2" } }] }, { text: "xong" }]);
    await c.send("xem x1");
    expect(llm.calls.map((k) => !!k.opts.thinking)).toEqual([false, false, true]);
  });
  it("làm lại y nguyên một thao tác thì nghĩ kỹ ở bước kế", async () => {
    const same = { calls: [{ name: "list_dir", args: {} }] };
    const { c, llm } = await makeController([same, same, { text: "xong" }]);
    await c.send("xem thư mục");
    expect(llm.calls.map((k) => !!k.opts.thinking)).toEqual([false, false, true]);
  });
  it("/effort low tắt hẳn, /effort auto bật lại", async () => {
    const { c, llm } = await makeController([{ text: "a" }]);
    await c.send("/effort low");
    await c.send(TASK);
    expect(llm.calls.at(-1)!.opts.thinking).toBe(false);
    await c.send("/effort auto");
    await c.send(TASK);
    expect(llm.calls.at(-1)!.opts.thinking).toBe(true);
  });
  it("nghĩ xong mà không trả lời gì: gọi lại một lần không suy luận", async () => {
    const { c, llm } = await makeController([{ text: "" }, { text: "đây" }]);
    await c.send(TASK);
    expect(llm.calls.map((k) => !!k.opts.thinking)).toEqual([true, false]);
  });
});

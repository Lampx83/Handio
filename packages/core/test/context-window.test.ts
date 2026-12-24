import { describe, expect, it } from "vitest";
import { LlmClient } from "../src";
import { makeController } from "./helpers";

const list = (data: unknown) => (async () => new Response(JSON.stringify({ data }), { status: 200, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;
const cfg = () => ({ baseUrl: "https://x/v1", model: "m" });

describe("ngữ cảnh theo máy chủ", () => {
  it("đọc max_model_len của đúng mô hình và chỉ hỏi một lần", async () => {
    let n = 0;
    const inner = list([{ id: "khac", max_model_len: 1 }, { id: "m", max_model_len: 98304 }]);
    const c = new LlmClient(cfg, ((...a: Parameters<typeof fetch>) => (n++, inner(...a))) as typeof fetch);
    expect(await c.contextWindow()).toBe(98304);
    expect(await c.contextWindow()).toBe(98304);
    expect(n).toBe(1);
  });
  it("lỗi mạng hoặc máy chủ không báo: 0, không ném lỗi", async () => {
    expect(await new LlmClient(cfg, (async () => { throw new Error("x"); }) as unknown as typeof fetch).contextWindow()).toBe(0);
    expect(await new LlmClient(cfg, list([{ id: "m" }])).contextWindow()).toBe(0);
  });
  const limit = async (win: number, contextTokens?: number) => {
    const { c } = await makeController([{ text: "a" }], contextTokens ? { settings: { contextTokens } } : {});
    (c.currentSession.o.llm as any).contextWindow = async () => win;
    await c.send("chào");
    return c.currentSession.ctxLimit();
  };
  it("mặc định: theo máy chủ nhưng không quá 65536; không biết thì 32768", async () => {
    expect(await limit(98304)).toBe(65536);
    expect(await limit(40960)).toBe(40960);
    expect(await limit(16384)).toBe(16384);
    expect(await limit(0)).toBe(32768);
  });
  it("người dùng tự đặt số khác thì tôn trọng, trừ khi máy chủ nhỏ hơn", async () => {
    expect(await limit(98304, 20000)).toBe(20000);
    expect(await limit(98304, 90000)).toBe(90000);
    expect(await limit(32768, 90000)).toBe(32768);
  });
});

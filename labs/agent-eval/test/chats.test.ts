import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { office } from "@neu/agent-core";
import { CHAT_GROUPS, CHATS, CHI_PHI_TONG, seedChat } from "../chats";
import { changedFiles, formatChats, runChat } from "../chat-runner";

const root = path.resolve(__dirname, "../../..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agent-chat-test-"));
let server: http.Server, baseUrl = "";
let answer: (messages: { role: string; content: unknown }[]) => { text?: string; call?: { name: string; args: unknown } } = () => ({ text: "" });
beforeAll(async () => {
  server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (x) => (raw += x));
    req.on("end", () => {
      if (req.method === "GET") return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [{ id: "gia" }] }));
      const r = answer(JSON.parse(raw).messages);
      res.writeHead(200, { "content-type": "text/event-stream" });
      const delta = r.call ? { tool_calls: [{ index: 0, id: "c1", type: "function", function: { name: r.call.name, arguments: JSON.stringify(r.call.args) } }] } : { content: r.text };
      res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: r.call ? "tool_calls" : "stop" }] })}\n\n`);
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`;
});
afterAll(() => {
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe("bộ hội thoại", () => {
  it("mỗi nhóm ít nhất 4 câu, mã không trùng, tệp được nhắc đều có thật", async () => {
    expect(new Set(CHATS.map((x) => x.id)).size).toBe(CHATS.length);
    for (const g of Object.keys(CHAT_GROUPS)) expect(CHATS.filter((x) => x.id.startsWith(g)).length, g).toBeGreaterThanOrEqual(4);
    for (const p of ["work", "code", "design"] as const) {
      const dir = path.join(tmp, p);
      fs.mkdirSync(dir);
      await seedChat(p, dir);
      for (const x of CHATS.filter((y) => y.profile === p)) for (const m of x.turns.join(" ").matchAll(/@(\S+\.\w+)/g)) expect(fs.existsSync(path.join(dir, m[1])), `${x.id}: ${m[1]}`).toBe(true);
    }
  });

  it("số trong lời mẫu khớp dữ liệu; hạn sửa đổi nằm ở cuối biên bản dài", async () => {
    expect([CHI_PHI_TONG("Phòng Tổng hợp"), CHI_PHI_TONG("Phòng Kế hoạch"), CHI_PHI_TONG("Phòng Truyền thông")]).toEqual([37_200_000, 34_350_000, 44_550_000]);
    const text = await office.readDocumentSections(fs.readFileSync(path.join(tmp, "work", "bien-ban-thang-1.docx")), ".docx").then((s) => office.formatSections(s, 0, 1_000_000));
    expect(text.indexOf("05/02/2027") / text.length).toBeGreaterThan(0.8);
  });

  it("chạy nhiều lượt trong cùng một cuộc trò chuyện, ghi lời đáp và tệp bị đổi", async () => {
    answer = (ms) => {
      if (!ms.some((m) => m.content === "Còn gì nữa?")) return ms.at(-1)!.role === "tool" ? { text: "Lượt một xong." } : { call: { name: "write_file", args: { path: "moi.txt", content: "a" } } };
      return { text: "Lượt hai." };
    };
    const t = { id: "F9", profile: "code" as const, turns: ["Tạo tệp", "Còn gì nữa?"], ideal: "mẫu" };
    const r = await runChat(t, path.join(tmp, "chay"), { baseUrl, model: "gia" }, { root, tmpDir: tmp, timeoutMs: 20_000, settings: { review: false } });
    expect(r.turns.map((x) => x.reply)).toEqual(["Lượt một xong.", "Lượt hai."]);
    expect(r.changed).toEqual(["tạo moi.txt"]);
    expect(formatChats([t], [r])).toContain("Lượt hai.");
  });

  it("nhận ra tệp bị xoá và bị sửa", () => {
    expect(changedFiles(new Map([["a", "1"], ["b", "1"]]), new Map([["b", "2"]]))).toEqual(["XOÁ a", "sửa b"].sort());
  });
});

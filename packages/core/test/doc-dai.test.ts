import { describe, expect, it } from "vitest";
import { MemoryEnv, office, type ToolContext } from "../src";
import { makeController } from "./helpers";

describe("tài liệu dài: agent phải biết còn phần chưa đọc", () => {
  it("kết quả read_document gửi cho mô hình giữ lời nhắc đọc tiếp", async () => {
    const env = new MemoryEnv("/ws", {});
    const ctx: ToolContext = { env, root: "/ws", extraDirs: [], readFiles: new Map(), undoStack: [], todos: [] };
    const t = new Map(office.officeTools(env).map((x) => [x.name, x]));
    await t.get("create_docx")!.run(ctx, { path: "dai.docx", content: Array.from({ length: 200 }, (_, i) => `Điều ${i + 1}. Nội dung quy định số ${i + 1} được viết khá dài để tài liệu vượt quá một lần đọc của agent trong một bước.`).join("\n\n") });
    const { c, llm } = await makeController([{ calls: [{ name: "read_document", args: { path: "dai.docx" } }] }, { text: "xong" }], { env, profile: "work" });
    await c.send("tóm tắt dai.docx");
    const out = llm.calls[1].messages.at(-1)!.content!;
    const m = /còn (\d+) ký tự; đọc tiếp bằng offset=(\d+)/.exec(out);
    expect(m, out.slice(-200)).toBeTruthy();
    // không mất đoạn nào giữa hai lần đọc: chữ đã thấy đúng bằng offset kế tiếp
    const seen = out.slice(out.indexOf("\n") + 1, out.lastIndexOf("\n… (còn"));
    expect(seen.length).toBe(Number(m![2]));
  });
});

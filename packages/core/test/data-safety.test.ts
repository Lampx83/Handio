// Rà soát 12/2026: không làm mất dữ liệu của người dùng (/undo, tóm tắt ngữ cảnh) và nút Dừng phải dừng thật.
import { describe, expect, it } from "vitest";
import type { MemoryEnv } from "../src";
import { makeController } from "./helpers";

const text = async (env: MemoryEnv, p: string) => new TextDecoder().decode(await env.readBytes(p));

describe("/undo không đụng tới phần người dùng tự làm", () => {
  it("thư mục agent tạo mà người dùng đã bỏ tệp vào: giữ nguyên, nói rõ", async () => {
    const { c, env } = await makeController([{ calls: [{ name: "make_dir", args: { path: "Quý 4" } }] }, { text: "xong" }], { seed: {}, profile: "work" });
    await c.send("tạo thư mục");
    await env.writeText("/ws/Quý 4/cua-toi.docx", "tài liệu của tôi");
    const msg = await c.currentSession.undo();
    expect(await text(env as MemoryEnv, "/ws/Quý 4/cua-toi.docx")).toBe("tài liệu của tôi");
    expect(msg).toContain("Quý 4");
    expect(msg).toMatch(/giữ/);
  });

  it("tệp người dùng đã sửa sau khi agent ghi: lần đầu chỉ cảnh báo, /undo lần nữa mới hoàn tác", async () => {
    const { c, env } = await makeController([{ calls: [{ name: "write_file", args: { path: "a.txt", content: "agent" } }] }, { text: "xong" }], { seed: {}, settings: { mode: "auto" } as never });
    await c.send("viết");
    await env.writeText("/ws/a.txt", "agent + phần tôi thêm");
    const msg = await c.currentSession.undo();
    expect(msg).toMatch(/a\.txt/);
    expect(msg).toMatch(/lần nữa/);
    expect(await text(env as MemoryEnv, "/ws/a.txt")).toBe("agent + phần tôi thêm");
    await c.currentSession.undo();
    expect(await env.stat("/ws/a.txt")).toBeNull();
  });

  it("nhiều lần sửa của agent trên cùng một tệp vẫn hoàn tác lần lượt, không cảnh báo nhầm", async () => {
    const { c, env } = await makeController(
      [{ calls: [{ name: "write_file", args: { path: "a.txt", content: "1" } }] }, { calls: [{ name: "edit_file", args: { path: "a.txt", old_string: "1", new_string: "2" } }] }, { calls: [{ name: "edit_file", args: { path: "a.txt", old_string: "2", new_string: "3" } }] }, { text: "xong" }],
      { seed: {}, settings: { mode: "auto" } as never },
    );
    await c.send("sửa");
    expect(await text(env as MemoryEnv, "/ws/a.txt")).toBe("3");
    await c.currentSession.undo();
    expect(await text(env as MemoryEnv, "/ws/a.txt")).toBe("2");
    await c.currentSession.undo();
    expect(await text(env as MemoryEnv, "/ws/a.txt")).toBe("1");
    await c.currentSession.undo();
    expect(await env.stat("/ws/a.txt")).toBeNull();
  });
});

describe("tóm tắt ngữ cảnh ở đầu lượt", () => {
  const isSummary = (m: { role: string; content?: unknown }[]) => String(m[0]?.content ?? "").length < 4000 && String(m[1]?.content ?? "").startsWith("Conversation to summarize");
  it("yêu cầu vừa gửi được giữ NGUYÊN VĂN khi phần cũ bị tóm tắt", async () => {
    const seen: { role: string; content?: unknown }[][] = [];
    const { c } = await makeController(
      (messages) => {
        if (isSummary(messages)) return { text: "Tóm tắt phần cũ." };
        seen.push(JSON.parse(JSON.stringify(messages)));
        return { text: "ok", usage: {} as never };
      },
      { settings: { contextTokens: 32768 } as never },
    );
    for (let i = 0; i < 4; i++) await c.send("Câu hỏi cũ " + i + " " + "nội dung cũ ".repeat(900));
    const ask = "ĐỀ BÀI MỚI " + Array.from({ length: 900 }, (_, i) => "yêu cầu số " + i).join("; ") + " HẾT ĐỀ";
    await c.send("/compact");
    for (let i = 0; i < 3; i++) await c.send("Câu hỏi cũ B" + i + " " + "nội dung cũ ".repeat(1200));
    await c.send(ask);
    const last = seen.at(-1)!;
    expect(last.some((m) => String(m.content).startsWith("[Tóm tắt phần hội thoại"))).toBe(true);
    expect(last.at(-1)).toMatchObject({ role: "user", content: ask });
  });
});

describe("nút Dừng", () => {
  it("bấm Dừng lúc đang tóm tắt: không gọi mô hình thêm lần nào, lượt được ghi là bị dừng", async () => {
    let stop = () => {};
    let after = 0;
    const { c, events } = await makeController(
      (messages) => {
        if (String(messages[1]?.content ?? "").startsWith("Conversation to summarize")) {
          stop();
          throw Object.assign(new Error("Đã dừng."), { kind: "abort" });
        }
        after++;
        return { text: "ok", usage: {} as never };
      },
      { settings: { contextTokens: 32768 } as never },
    );
    for (let i = 0; i < 5; i++) await c.send("Câu cũ " + i + " " + "nội dung cũ ".repeat(1200)).catch(() => undefined);
    const before = after;
    stop = () => c.interrupt();
    events.length = 0;
    await c.send("yêu cầu mới " + "chi tiết ".repeat(3000));
    expect(after).toBe(before);
    expect(events.at(-1)).toMatchObject({ type: "turn_end", interrupted: true });
    expect(events.some((e) => e.type === "notice" && /Không tóm tắt được/.test(e.text))).toBe(false);
  });

  it("sau khi bấm Dừng một lượt, /compact vẫn chạy được", async () => {
    let n = 0;
    let stop = () => {};
    const { c, events } = await makeController(() => {
      if (++n === 3) stop();
      return n === 3 ? { calls: [{ name: "list_dir", args: { path: "." } }] } : { text: "ok" };
    });
    await c.send("một");
    await c.send("hai");
    stop = () => c.interrupt();
    await c.send("ba");
    events.length = 0;
    await c.send("/compact");
    expect(events.filter((e) => e.type === "notice").map((e) => (e as { text: string }).text)).toContain("Đã tóm tắt hội thoại.");
  });
});

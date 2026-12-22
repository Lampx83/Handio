// Giao diện mở lại (nạp lại cửa sổ, đóng rồi mở) và tin bị từ chối.
import { describe, expect, it } from "vitest";
import { makeController } from "./helpers";

describe("currentView: dựng lại giao diện sau khi nạp lại", () => {
  it("trả hội thoại đang mở (đúng lời người dùng gõ), kể cả khi agent đang rảnh", async () => {
    const { c } = await makeController([{ text: "Chào bạn." }]);
    expect(await c.currentView()).toEqual({ history: [], pending: [] });
    await c.send("xin chào");
    expect((await c.currentView()).history).toEqual([{ kind: "user", text: "xin chào" }, { kind: "assistant", text: "Chào bạn." }]);
  });
  it("yêu cầu duyệt quyền đang chờ còn nguyên; duyệt xong thì hết", async () => {
    let answer!: (r: { allow: boolean }) => void;
    const { c } = await makeController([{ calls: [{ name: "write_file", args: { path: "a.txt", content: "1" } }] }, { text: "xong" }], { settings: { mode: "default" } as never, decide: () => new Promise((r) => (answer = r)) as never });
    const turn = c.send("viết");
    for (let i = 0; i < 100 && !answer; i++) await new Promise((r) => setTimeout(r, 5));
    const v = await c.currentView();
    expect(v.pending).toHaveLength(1);
    expect(v.pending[0]).toMatchObject({ tool: "write_file" });
    answer({ allow: true });
    await turn;
    expect((await c.currentView()).pending).toEqual([]);
  });
});

describe("tin bị từ chối thì giao diện biết để trả lại ô nhập", () => {
  it("nhóm không được dùng tab / lệnh khi agent đang bận: phát send_rejected kèm nguyên văn", async () => {
    const { c, events } = await makeController([{ text: "ok" }], { profile: "code" });
    (c as unknown as { quota: unknown }).quota = { tabs: ["work"] };
    await c.send("làm giúp tôi");
    expect(events.filter((e) => e.type === "send_rejected")).toEqual([{ type: "send_rejected", text: "làm giúp tôi" }]);
    expect(events.some((e) => e.type === "turn_start")).toBe(false);
  });
});

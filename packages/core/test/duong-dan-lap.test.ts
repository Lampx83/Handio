import { describe, expect, it } from "vitest";
import { MemoryEnv, resolveSafe, type ToolContext } from "../src";

const at = (seed: Record<string, string> = {}, root = "/nha/Tài liệu/Đề án"): ToolContext => ({ env: new MemoryEnv(root, seed), root, extraDirs: [], readFiles: new Map(), undoStack: [], todos: [] });

describe("đường dẫn lặp lại phần đuôi của thư mục dự án", () => {
  it("bỏ phần lặp từ 2 cấp, cả khi tạo tệp mới", async () => {
    expect(await resolveSafe(at(), "Tài liệu/Đề án/bang-diem.xlsx")).toBe("/nha/Tài liệu/Đề án/bang-diem.xlsx");
    expect(await resolveSafe(at(), "Tài liệu/Đề án")).toBe("/nha/Tài liệu/Đề án");
  });
  it("lặp 1 cấp: chỉ bỏ khi tệp đích đang có thật; tạo thư mục con trùng tên dự án vẫn được", async () => {
    expect(await resolveSafe(at({ "a.txt": "x" }), "Đề án/a.txt")).toBe("/nha/Tài liệu/Đề án/a.txt");
    expect(await resolveSafe(at(), "Đề án/moi.txt")).toBe("/nha/Tài liệu/Đề án/Đề án/moi.txt");
  });
  it("dự án có sẵn thư mục tên đó: giữ nguyên", async () => {
    expect(await resolveSafe(at({ "Tài liệu/Đề án/a.txt": "x" }), "Tài liệu/Đề án/b.txt")).toBe("/nha/Tài liệu/Đề án/Tài liệu/Đề án/b.txt");
  });
  it("không mở được lối ra ngoài dự án", async () => {
    await expect(resolveSafe(at(), "Tài liệu/Đề án/../../../bi-mat.txt")).rejects.toMatchObject({ kind: "outside_project" });
  });
});

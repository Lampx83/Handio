import { describe, expect, it } from "vitest";
import pkg from "../package.json";

describe("đóng gói", () => {
  it("electron ghi phiên bản chính xác: electron-builder từ chối dạng ^x.y.z nên bản phát hành không dựng được", () => {
    expect(pkg.devDependencies.electron).toMatch(/^\d+\.\d+\.\d+$/);
  });
});

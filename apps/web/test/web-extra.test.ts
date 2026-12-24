import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { withExtraScript } from "../../../scripts/web-extra.mjs";

const html = fs.readFileSync("apps/web/index.html", "utf8");

describe("script thêm của nơi triển khai (NEU_WEB_EXTRA_SCRIPT)", () => {
  it("không đặt biến thì trang giữ nguyên: bản mã nguồn mở không kèm trang trí", () => {
    expect(withExtraScript(html, undefined)).toBe(html);
    expect(html).not.toContain("le-hoi");
  });
  it("chèn đúng một thẻ defer, đường dẫn tương đối (ứng dụng nằm ở /agent/), CSP không đổi", () => {
    const out = withExtraScript(html, "deploy/web-extra/le-hoi.js");
    expect(out.match(/<script src="le-hoi\.js" defer><\/script>/g)).toHaveLength(1);
    expect(out.match(/Content-Security-Policy[^>]+/)![0]).toBe(html.match(/Content-Security-Policy[^>]+/)![0]);
  });
  it("có tệp .css cùng tên thì gắn kèm; trang trí chỉ hiện ở màn hình bắt đầu, không phủ lên lúc trò chuyện hay soạn mã", () => {
    expect(withExtraScript(html, "deploy/web-extra/le-hoi.js", () => true)).toContain('<link rel="stylesheet" href="le-hoi.css">');
    expect(withExtraScript(html, "deploy/web-extra/le-hoi.js")).not.toContain("le-hoi.css");
    const css = fs.readFileSync("deploy/web-extra/le-hoi.css", "utf8");
    expect(css).toContain(".welcome");
    // hai lớp mà CSS dựa vào vẫn còn trong giao diện
    expect(fs.readFileSync("packages/ui/src/app.ts", "utf8")).toContain('class: "welcome"');
    expect(fs.readFileSync("deploy/web-extra/le-hoi-rieng.js", "utf8")).toContain('vao: ".welcome .brand-mark"');
    expect(fs.readFileSync("packages/ui/src/style.css", "utf8")).toContain(".brand-mark");
  });
  it("nhận nhiều tệp cách nhau dấu phẩy (tệp chung + bộ hình riêng)", () => {
    const out = withExtraScript(html, "deploy/web-extra/le-hoi.js,deploy/web-extra/le-hoi-rieng.js");
    expect(out.match(/<script src="[\w-]+\.js" defer>/g)).toEqual(['<script src="le-hoi.js" defer>', '<script src="le-hoi-rieng.js" defer>']);
  });
  it("tên tệp lạ thì dừng dựng, không ghép vào HTML", () => {
    expect(() => withExtraScript(html, 'x"><img>.js')).toThrow();
    expect(() => withExtraScript(html, "app.js")).toThrow();
  });
  it("le-hoi.js không gọi mạng ngoài", () => {
    const js = ["le-hoi.js", "le-hoi-rieng.js"].map((f) => fs.readFileSync("deploy/web-extra/" + f, "utf8")).join("\n");
    expect(js.match(/https?:\/\/[^"' ]+/g)).toEqual(["http://www.w3.org/2000/svg"]);
    expect(js).not.toMatch(/\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|\beval\(|new Function/);
  });
});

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
  it("màu đỏ, mũ trên logo và tuyết của Noel chỉ áp ở màn hình bắt đầu, chữ đủ tương phản", () => {
    const js = fs.readFileSync("deploy/web-extra/le-hoi-rieng.js", "utf8");
    const noel = new Function("window", js + ";return window.LE_HOI_RIENG({ f: Number }).noel;")({}) as { trang: string; logo: string; tuyet: { o: string; vao: string } };
    const rules = [...noel.trang.replace(/@media[^{]+\{/g, "").matchAll(/([^{}]+)\{([^{}]+)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));
    expect(rules.length).toBeGreaterThan(3);
    for (const r of rules) expect(r.sel).toMatch(/^:root\S*:has\(\.panel:not\(\[hidden\]\) \.welcome\)/);
    // lớp mà mũ và tuyết bám vào vẫn còn trong giao diện
    expect(noel.logo).toBe(".topbar .brand-mark");
    expect(noel.tuyet).toMatchObject({ o: "dau", vao: ".topbar" });
    expect(fs.readFileSync("packages/ui/src/shell.ts", "utf8")).toMatch(/class: "topbar"[\s\S]*class: "brand" \}, brandMark\(/);
    const lum = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((a, c, i) => a + c * [0.2126, 0.7152, 0.0722][i], 0);
    const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
    const get = (body: string, k: string) => body.match(new RegExp("(?:^|;)" + k + ":(#[0-9a-f]{6})"))?.[1];
    let pairs = 0;
    for (const r of rules) for (const [fg, bg] of [["--accent-fg", "--accent"], ["--accent", "--accent-soft"], ["--err", "--err-soft"], ["--text", "--raise"], ["--muted", "--panel2"]]) {
      const a = get(r.body, fg), b = get(r.body, bg);
      if (a && b) { pairs++; expect(ratio(a, b), `${fg} trên ${bg} (${r.sel})`).toBeGreaterThanOrEqual(4.5); }
    }
    expect(pairs).toBeGreaterThanOrEqual(8);
    // biến nào đổi ở nền sáng thì nền tối cũng phải đặt lại, không thì màu sáng lấn sang (chữ sáng trên nền sáng)
    const vars = (b: string) => [...b.matchAll(/(--[\w-]+):/g)].map((m) => m[1]).sort();
    const goc = rules.filter((r) => !/\s\.topbar/.test(r.sel) && r.body.includes("--accent"));
    expect(goc).toHaveLength(3); // sáng, tối do người dùng chọn, tối theo máy
    for (const r of goc) expect(vars(r.body)).toEqual(vars(goc[0].body));
    // nút chính đã đỏ thì báo lỗi phải khác màu
    for (const r of rules) if (get(r.body, "--err")) expect(get(r.body, "--err")).not.toBe(get(r.body, "--accent"));
  });
  it("le-hoi.js không gọi mạng ngoài", () => {
    const js = ["le-hoi.js", "le-hoi-rieng.js"].map((f) => fs.readFileSync("deploy/web-extra/" + f, "utf8")).join("\n");
    expect(js.match(/https?:\/\/[^"' ]+/g)).toEqual(["http://www.w3.org/2000/svg"]);
    expect(js).not.toMatch(/\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|\beval\(|new Function/);
  });
});

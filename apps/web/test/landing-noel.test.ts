import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { noelPage } from "../../../deploy/web-extra/landing-noel.mjs";

// Bản Noel của trang giới thiệu công khai: dựng lúc triển khai, nginx chọn theo ngày. CSP của trang cấm script nên chỉ dùng CSS và SVG nội tuyến.
const html = fs.readFileSync("deploy/220/guide-public/index.html", "utf8");
const out: string = noelPage(html);

describe("trang giới thiệu dịp Noel", () => {
  it("chỉ thêm, không bớt: bỏ phần thêm ra thì đúng bằng trang gốc", () => {
    expect(out).not.toBe(html);
    expect(out.replace(/<!--noel-->[\s\S]*?<!--\/noel-->/g, "")).toBe(html);
    expect(out.match(/<!--noel-->/g)).toHaveLength(3); // kiểu, mũ, tuyết
  });
  it("hợp CSP: không script, không tệp ngoài, không url() trong CSS", () => {
    const added = [...out.matchAll(/<!--noel-->([\s\S]*?)<!--\/noel-->/g)].map((m) => m[1]).join("\n");
    expect(added).not.toMatch(/<script|javascript:|\son[a-z]+\s*=|<link|<img|url\(|@import|https?:/i);
  });
  it("mũ và tuyết không chặn bấm, không đọc lên bằng trình đọc màn hình", () => {
    expect(out).toMatch(/\.noel\{[^}]*pointer-events:none/);
    expect(out.match(/<svg class="noel [^>]*aria-hidden="true"/g)).toHaveLength(2);
  });
  it("chữ đủ tương phản 4,5:1 ở cả nền sáng và nền tối, kể cả dải cuối trang", () => {
    const css = out.match(/<!--noel--><style>([\s\S]*?)<\/style>/)![1];
    const lum = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((a, c, i) => a + c * [0.2126, 0.7152, 0.0722][i], 0);
    const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
    const vars = (body: string) => Object.fromEntries([...body.matchAll(/(--[\w-]+|background|color):(#[0-9a-f]{6})/g)].map((m) => [m[1], m[2]]));
    const roots = [...css.matchAll(/:root\{([^}]+)\}/g)].map((m) => vars(m[1]));
    expect(roots).toHaveLength(2); // sáng, tối
    for (const v of roots) for (const [fg, bg] of [["--on-accent", "--accent"], ["--accent", "--bg"], ["--accent", "--accent-soft"]]) expect(ratio(v[fg], v[bg]), `${fg} trên ${bg}`).toBeGreaterThanOrEqual(4.5);
    const band = vars(css.match(/\.cta-band\{([^}]+)\}/)![1]);
    expect(ratio(band["--on-accent"], band["--accent"])).toBeGreaterThanOrEqual(4.5);
    for (const m of css.matchAll(/\.btn-primary(?::hover)?\{([^}]+)\}/g)) { const v = vars(m[1]); expect(ratio(v.color, v.background), m[0]).toBeGreaterThanOrEqual(4.5); }
  });
  it("trang gốc đổi khung thì báo lỗi, không lặng lẽ ra trang thiếu", () => {
    expect(() => noelPage("<html></html>")).toThrow();
  });
  it("nginx chỉ chọn bản Noel từ 15/12 đến 1/1, thiếu tệp thì về trang thường", () => {
    const conf = fs.readFileSync("deploy/220/neu-agent.http.conf", "utf8");
    const re = new RegExp(conf.match(/map \$time_iso8601 \$neu_noel \{[^\n]*"~([^"]+)" \/noel/)![1]);
    for (const d of ["2026-12-15", "2026-12-24", "2026-12-31", "2027-01-01"]) expect(re.test(d + "T10:00:00+07:00"), d).toBe(true);
    for (const d of ["2026-12-14", "2027-01-02", "2027-01-15", "2027-02-01", "2026-11-20"]) expect(re.test(d + "T10:00:00+07:00"), d).toBe(false);
    const loc = fs.readFileSync("deploy/220/neu-agent.locations.conf", "utf8").match(/location @neu_landing \{[\s\S]*?\n\}/)![0];
    expect(loc).toContain("try_files $neu_noel/index.html /index.html =404;");
    expect(loc).toContain("default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    expect(fs.readFileSync(".github/workflows/deploy.yml", "utf8")).toContain("node deploy/web-extra/landing-noel.mjs stage/guide-public");
  });
});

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
    const noel = new Function("window", js + ";return window.LE_HOI_RIENG({ f: Number }).noel;")({}) as { trang?: string; logo: string; tuyet: { o: string; vao: string } };
    expect(noel.trang).toBeUndefined(); // màu nằm ở le-hoi.css, không đổi lần hai lúc le-hoi.js chạy
    const css = fs.readFileSync("deploy/web-extra/le-hoi.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const rules = [...css.slice(css.indexOf("@media")).replace(/@media[^{]+\{/g, "").matchAll(/([^{}]+)\{([^{}]+)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));
    expect(rules.length).toBeGreaterThan(3);
    for (const r of rules) expect(r.sel).toMatch(/^html\[data-mua="noel"\]\S*:has\(\.panel:not\(\[hidden\]\) \.welcome\)/);
    // lớp mà mũ và tuyết bám vào vẫn còn trong giao diện
    expect(noel.logo).toBe(".topbar .brand-mark");
    expect(noel.tuyet).toMatchObject({ o: "dau", vao: ".topbar" });
    expect(fs.readFileSync("packages/ui/src/shell.ts", "utf8")).toMatch(/class: "topbar"[\s\S]*class: "brand" \}, brandMark\(/);
    const lum = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((a, c, i) => a + c * [0.2126, 0.7152, 0.0722][i], 0);
    const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
    const get = (body: string, k: string) => body.match(new RegExp("(?:^|;)\\s*" + k + ":(#[0-9a-f]{6})"))?.[1];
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
  it("tiền tố head: chạy trước mọi CSS và trước lần vẽ đầu (không defer), CSP không đổi; bản của Trường có dùng", () => {
    const env = fs.readFileSync(".github/workflows/deploy.yml", "utf8").match(/NEU_WEB_EXTRA_SCRIPT: (\S+)/)![1];
    const out = withExtraScript(html, env, (f) => fs.existsSync(f.replace(/\.js$/, ".css")));
    const som = out.indexOf('<script src="le-hoi-som.js"></script>');
    expect(som).toBeGreaterThan(out.indexOf("Content-Security-Policy"));
    expect(som).toBeLessThan(out.indexOf('rel="stylesheet"'));
    expect(out.indexOf('href="le-hoi.css"')).toBeLessThan(out.indexOf("</head>"));
    expect(out.match(/<script src="[\w-]+\.js" defer>/g)).toHaveLength(2);
    expect(out.match(/Content-Security-Policy[^>]+/)![0]).toBe(html.match(/Content-Security-Policy[^>]+/)![0]);
  });

  /** Chạy le-hoi-som.js trong trang giả; trả về dấu data-mua và hàm báo <body> vừa đổi. */
  function som(o: { at: number; search?: string; path?: string; off?: string | null; iframe?: boolean }) {
    const attrs: Record<string, string> = {}, kv: Record<string, string> = o.off ? { "le-hoi-off:/agent/": o.off } : {};
    let changed = () => {}, now = o.at;
    const win: Record<string, unknown> = {}; win.self = win; win.top = o.iframe ? {} : win;
    class FakeDate extends Date { constructor(v?: number) { super(v ?? now); } static now() { return now; } }
    const doc = { currentScript: { src: "https://vidu.test/agent/le-hoi-som.js" }, fullscreenElement: null, body: {}, documentElement: { setAttribute: (k: string, v: string) => void (attrs[k] = v), removeAttribute: (k: string) => void delete attrs[k] }, addEventListener: (_: string, f: () => void) => f() };
    class MO { constructor(f: () => void) { changed = f; } observe() {} }
    new Function("window", "document", "location", "localStorage", "MutationObserver", "Date", fs.readFileSync("deploy/web-extra/le-hoi-som.js", "utf8"))(win, doc, { search: o.search ?? "", pathname: o.path ?? "/agent/" }, { getItem: (k: string) => kv[k] ?? null }, MO, FakeDate);
    return { mua: () => attrs["data-mua"], set: (k: string, v: string) => { kv[k] = v; }, at: (t: number) => { now = t; }, changed: () => changed() };
  }
  const vn = (s: string) => Date.parse(s + "+07:00");
  const chung = fs.readFileSync("deploy/web-extra/le-hoi.js", "utf8");

  it("dấu data-mua đúng dịp như le-hoi.js, từng ngày một tới hết 2036", () => {
    const dong = (re: RegExp) => chung.match(re)![0];
    const when = [...chung.matchAll(/\{ id: "([\w-]+)", when: ((?:span|near)\([^)]*\))/g)];
    expect(when).toHaveLength(6);
    const pick = new Function("d", [/var TET = .*/, /var RAM8 = .*/, /function near.*/, /function span.*/].map(dong).join("\n") + `;return [${when.map((m) => `["${m[1]}", ${m[2]}]`).join(",")}].filter(function (e) { return e[1](d); }).map(function (e) { return e[0]; })[0];`) as (d: { y: number; m: number; d: number }) => string | undefined;
    const thay = new Set<string>();
    for (let t = vn("2026-12-01T00:00:00"); t < vn("2037-01-05T00:00:00"); t += 864e5) {
      const d = new Date(t + 7 * 3600e3), want = pick({ y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() });
      if (want) thay.add(want);
      for (const lech of [0, 864e5 - 1000]) expect(som({ at: t + lech }).mua(), d.toISOString()).toBe(want);
    }
    expect(thay.size).toBe(6);
  });
  it("trang bỏ qua và khóa tắt khớp le-hoi.js", () => {
    const src = fs.readFileSync("deploy/web-extra/le-hoi-som.js", "utf8"), skip = /var SKIP = .*/;
    expect(src.match(skip)![0]).toBe(chung.match(skip)![0]);
    expect(chung).toContain('"le-hoi-off"');
    expect(chung).toContain("ev.id === \"noel\" && d.m === 1 ? d.y - 1 : d.y");
    const at = vn("2026-12-29T12:00:00");
    expect(som({ at }).mua()).toBe("noel");
    expect(som({ at, off: "noel-2026" }).mua()).toBeUndefined();
    expect(som({ at, off: "noel-2025" }).mua()).toBe("noel");
    expect(som({ at: vn("2027-01-01T12:00:00"), off: "noel-2026" }).mua()).toBeUndefined();
    expect(som({ at, path: "/agent/thi/1" }).mua()).toBeUndefined();
    expect(som({ at, iframe: true }).mua()).toBeUndefined();
    expect(som({ at, search: "?le=0" }).mua()).toBeUndefined();
    expect(som({ at, search: "?le=tet", off: "tet-2026" }).mua()).toBe("tet");
  });
  it("bấm tắt trên thiệp hoặc qua nửa đêm hết dịp thì dấu được gỡ, không cần tải lại", () => {
    const a = som({ at: vn("2026-12-29T12:00:00") });
    a.set("le-hoi-off:/agent/", "noel-2026"); a.changed();
    expect(a.mua()).toBeUndefined();
    const b = som({ at: vn("2027-01-01T23:59:00") });
    expect(b.mua()).toBe("noel");
    b.at(vn("2027-01-02T00:00:01")); b.changed();
    expect(b.mua()).toBeUndefined();
  });
  it("le-hoi.js không gọi mạng ngoài", () => {
    const js = ["le-hoi.js", "le-hoi-rieng.js", "le-hoi-som.js"].map((f) => fs.readFileSync("deploy/web-extra/" + f, "utf8")).join("\n");
    expect(js.match(/https?:\/\/[^"' ]+/g)).toEqual(["http://www.w3.org/2000/svg"]);
    expect(js).not.toMatch(/\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|\beval\(|new Function/);
  });
});

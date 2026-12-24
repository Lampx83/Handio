#!/usr/bin/env node
// Bản Noel của trang giới thiệu công khai (chỉ bản của Trường): áo đỏ, chữ N đội mũ, tuyết dưới thanh đầu trang.
// CSP của trang cấm script nên chỉ thêm CSS và SVG nội tuyến; nginx chọn bản này theo ngày ($neu_noel trong neu-agent.http.conf).
//   node deploy/web-extra/landing-noel.mjs <thư mục guide-public>   ghi <thư mục>/noel/index.html
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const CSS = `:root{--bg:#fbf7f5;--accent:#b3202c;--accent-hover:#8a1620;--accent-soft:#fdeeee;--on-accent:#ffffff;--noel-dau:#8f1824;--noel-dam:#741019}
@media (prefers-color-scheme:dark){:root{--bg:#140e10;--panel:#1e1618;--panel2:#291d20;--border:#3d2c30;--accent:#f58a8a;--accent-hover:#ffa3a1;--accent-soft:#3a1a1f;--on-accent:#2a0a0d;--noel-dau:#5c0f19;--noel-dam:#430a12}
.btn-primary{background:#c0303c;color:#ffffff}.btn-primary:hover{background:#a52430;color:#ffffff}}
.cta-band{--accent:#8f1824;--on-accent:#ffffff}
.site-head{background:var(--noel-dau);border-color:var(--noel-dam);-webkit-backdrop-filter:none;backdrop-filter:none}
.site-head .brand,.site-head .brand:hover,.site-head .site-nav a:hover,.site-head .site-nav a[aria-current]{color:#fff}
.site-head .site-nav a{color:#ffdcd9}.site-head .site-nav a:hover,.site-head .site-nav a[aria-current]{background:var(--noel-dam)}
.site-head .head-cta .btn-primary{background:#ffd66b;color:#4a0d15}.site-head .head-cta .btn-primary:hover{background:#ffe29a;color:#4a0d15}
.site-head .menu summary{background:var(--noel-dam);border-color:#ad4650;color:#fff}
.site-head :is(.brand,.site-nav a,.btn,summary):focus-visible{outline-color:#ffd66b}
.menu .menu-panel{z-index:1}
.brand{position:relative}.noel{position:absolute;pointer-events:none}
.brand svg.noel-mu{left:5px;top:-10px;width:22px;height:18px;border-radius:0;overflow:visible}
.noel-tuyet{left:0;bottom:-1px;width:100%;max-width:none;height:10px}`;

const MU = `<svg class="noel noel-mu" viewBox="0 0 64 52" aria-hidden="true"><g transform="rotate(-12 32 28) translate(-2 18) scale(1.95)"><path d="M6.5 6C7.5-2 13-7.6 18.5-7.2 24.5-6.8 28.4-3.6 29.4.6 27.6-.8 25.8-1.2 24.2-.8 25.2 1.4 25.6 3.6 25.6 6z" fill="#e2333f"/><path d="M24.2-.8C22.8-2.6 21-3.6 19-3.8" fill="none" stroke="#991b1b" stroke-width=".8" stroke-linecap="round"/><rect x="4.2" y="3.4" width="23.6" height="5.4" rx="2.7" fill="#fff" stroke="#cbd5e1" stroke-width=".6"/><circle cx="29.6" cy="1.6" r="2.7" fill="#fff" stroke="#cbd5e1" stroke-width=".6"/></g></svg>`;

// Ụ tuyết cao thấp không đều, vẽ một lần cho màn hình rộng tới 2400px; hạt giống cố định nên lần dựng nào cũng ra cùng một hình.
function snow(w = 2400, h = 10) {
  let s = 24;
  const rnd = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
  const layer = (fill, lo, hi) => {
    const p = [];
    for (let x = 0; x < w + 130; x += 34 + rnd() * 70) p.push([Math.round(x), +(h * (1 - lo - rnd() * (hi - lo))).toFixed(1)]);
    let d = `M0 ${h}V${p[0][1]}`;
    for (let i = 1; i < p.length; i++) { const m = Math.round((p[i - 1][0] + p[i][0]) / 2); d += `C${m} ${p[i - 1][1]} ${m} ${p[i][1]} ${p[i][0]} ${p[i][1]}`; }
    return `<path d="${d}V${h}z" fill="${fill}"/>`;
  };
  return `<svg class="noel noel-tuyet" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMax slice" aria-hidden="true">${layer("#c9dcec", 0.45, 0.98)}${layer("#fdfdff", 0.2, 0.72)}</svg>`;
}

/** Trang gốc + ba đoạn thêm (kiểu, mũ, tuyết), mỗi đoạn nằm giữa <!--noel--> và <!--/noel-->. */
export function noelPage(html) {
  const add = (src, re, piece, after) => {
    const m = src.match(re);
    if (!m) throw new Error(`landing-noel: trang giới thiệu đổi khung, không thấy ${re}`);
    const at = m.index + (after ? m[0].length : 0);
    return `${src.slice(0, at)}<!--noel-->${piece}<!--/noel-->${src.slice(at)}`;
  };
  let out = add(html, /<\/head>/, `<style>${CSS}</style>`, false);
  out = add(out, /<header class="site-head">[\s\S]*?<a class="brand"[^>]*><svg[^>]*><use href="#mark"\/><\/svg>/, MU, true);
  return add(out, /<\/header>/, snow(), false);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = process.argv[2];
  if (!dir) { console.error("Dùng: node deploy/web-extra/landing-noel.mjs <thư mục guide-public>"); process.exit(2); }
  const out = noelPage(fs.readFileSync(path.join(dir, "index.html"), "utf8"));
  fs.mkdirSync(path.join(dir, "noel"), { recursive: true });
  fs.writeFileSync(path.join(dir, "noel/index.html"), out);
  console.log(`Đã dựng trang giới thiệu dịp Noel: ${path.join(dir, "noel/index.html")}`);
}

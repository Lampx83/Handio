import path from "node:path";

/** Danh sách tệp trong biến NEU_WEB_EXTRA_SCRIPT (cách nhau dấu phẩy). Tên lạ thì dừng dựng. */
export function extraFiles(value) {
  const files = (value ?? "").split(",").map((f) => f.trim()).filter(Boolean);
  for (const f of files) {
    const name = path.basename(f);
    if (!/^[\w-]+\.js$/.test(name) || ["app.js", "sandbox-worker.js"].includes(name)) throw new Error(`NEU_WEB_EXTRA_SCRIPT: tên tệp không hợp lệ: ${name}`);
  }
  return files;
}

/**
 * Chèn script riêng của nơi triển khai vào index.html lúc dựng; không đặt biến thì trang giữ nguyên.
 * hasCss(tệp): có tệp .css cùng tên cạnh script thì gắn kèm.
 */
export function withExtraScript(html, value, hasCss = () => false) {
  const files = extraFiles(value);
  const css = files.filter(hasCss).map((f) => `  <link rel="stylesheet" href="${path.basename(f, ".js")}.css">\n`).join("");
  const js = files.map((f) => `  <script src="${path.basename(f)}" defer></script>\n`).join("");
  return html.replace("</head>", `${css}</head>`).replace("</body>", `${js}</body>`);
}

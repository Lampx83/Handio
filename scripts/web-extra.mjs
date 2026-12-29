import path from "node:path";

/** Danh sách tệp trong biến NEU_WEB_EXTRA_SCRIPT (cách nhau dấu phẩy); tiền tố "head:" = chạy trước lần vẽ đầu. Tên lạ thì dừng dựng. */
export function extraFiles(value) {
  return (value ?? "").split(",").map((f) => f.trim()).filter(Boolean).map((f) => {
    const head = f.startsWith("head:"), file = head ? f.slice(5) : f, name = path.basename(file);
    if (!/^[\w-]+\.js$/.test(name) || ["app.js", "sandbox-worker.js"].includes(name)) throw new Error(`NEU_WEB_EXTRA_SCRIPT: tên tệp không hợp lệ: ${name}`);
    return { file, name, head };
  });
}

/**
 * Chèn script riêng của nơi triển khai vào index.html lúc dựng; không đặt biến thì trang giữ nguyên.
 * hasCss(tệp): có tệp .css cùng tên cạnh script thì gắn kèm.
 */
export function withExtraScript(html, value, hasCss = () => false) {
  const files = extraFiles(value);
  const css = files.filter((f) => hasCss(f.file)).map((f) => `  <link rel="stylesheet" href="${f.name.slice(0, -3)}.css">\n`).join("");
  const som = files.filter((f) => f.head).map((f) => `  <script src="${f.name}"></script>\n`).join("");
  const js = files.filter((f) => !f.head).map((f) => `  <script src="${f.name}" defer></script>\n`).join("");
  // script "head:" đứng trước mọi tệp CSS, sau thẻ CSP
  return html.replace('  <link rel="stylesheet"', (m) => som + m).replace("</head>", `${css}</head>`).replace("</body>", `${js}</body>`);
}

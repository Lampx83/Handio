import path from "node:path";

/**
 * Chèn script riêng của nơi triển khai (biến NEU_WEB_EXTRA_SCRIPT) vào index.html lúc dựng; không đặt biến thì trang giữ nguyên.
 * hasCss: có tệp .css cùng tên cạnh script thì gắn kèm.
 */
export function withExtraScript(html, file, hasCss = false) {
  if (!file) return html;
  const name = path.basename(file);
  if (!/^[\w-]+\.js$/.test(name) || ["app.js", "sandbox-worker.js"].includes(name)) throw new Error(`NEU_WEB_EXTRA_SCRIPT: tên tệp không hợp lệ: ${name}`);
  const css = hasCss ? `  <link rel="stylesheet" href="${name.replace(/\.js$/, ".css")}">\n` : "";
  return html.replace("</head>", `${css}</head>`).replace("</body>", `  <script src="${name}" defer></script>\n</body>`);
}

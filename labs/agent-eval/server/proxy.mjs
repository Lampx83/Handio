// Cầu nối tới máy chủ mô hình: agent trong container eval chạy lệnh tuỳ ý nên không được thấy khoá và không có Internet.
// Chỉ cho hai đường dẫn, tự gắn khoá đọc từ tệp. Biến: MO_HINH (http://máy:cổng), TEP_KHOA.
import fs from "node:fs";
import http from "node:http";

const target = new URL(process.env.MO_HINH);
const key = fs.readFileSync(process.env.TEP_KHOA, "utf8").trim();
const ALLOW = new Set(["/v1/models", "/v1/chat/completions"]);

http.createServer((req, res) => {
  if (!ALLOW.has(req.url)) return void res.writeHead(404).end();
  const headers = { "content-type": req.headers["content-type"] ?? "application/json", authorization: `Bearer ${key}` };
  if (req.headers["content-length"]) headers["content-length"] = req.headers["content-length"];
  const up = http.request({ host: target.hostname, port: target.port, path: req.url, method: req.method, headers }, (r) => {
    res.writeHead(r.statusCode, { "content-type": r.headers["content-type"] ?? "application/json" });
    r.pipe(res);
  });
  up.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end(); });
  res.on("close", () => up.destroy()); // agent bị ngắt: đừng để mô hình sinh tiếp
  req.pipe(up);
}).listen(8000);

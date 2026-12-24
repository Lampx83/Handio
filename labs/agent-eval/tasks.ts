// Các bài eval. Viết tay, dữ liệu giả, mô phỏng các KIỂU hỏng đã thấy qua số liệu chẩn đoán và phiên người dùng tự chia sẻ; không chép nội dung người dùng.
// Mỗi bài gồm: đề (`prompt`), tệp sẵn có (`seed`/`setup`), bộ chấm (`grade`) và lời giải mẫu (`solve`).
// Lời giải mẫu để kiểm chứng bộ chấm (--self-test): đề chưa làm phải KHÔNG đạt, làm theo lời giải phải đạt.
// Trong seed/prompt: {{DIR}} là thư mục dự án, {{tên}} là cổng trống cấp riêng cho mỗi lần chạy (khai báo ở `ports`).
import fs from "node:fs";
import path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import JSZip from "jszip";
import { office, type Profile } from "@neu/agent-core";
import type { Grader } from "./grade";
import type { Group } from "./stats";

export interface SolveCtx {
  dir: string;
  ports: Record<string, number>;
  write(p: string, data: string | Uint8Array): void;
  read(p: string): string;
  /** Bật tiến trình nền trong dự án; tự dừng sau khi chấm. Chờ cổng mở. */
  serve(cmd: string, cwd: string, port: string): Promise<void>;
  /** Lời cuối giả định của agent. */
  final: string;
}

export interface EvalTask {
  id: string;
  title: string;
  group: Group;
  profile: Profile;
  /** Kiểu hỏng mà bài này mô phỏng. */
  why: string;
  prompt: string;
  ports?: string[];
  seed?: Record<string, string>;
  /** Tạo tệp nhị phân sẵn có (Office) hoặc tệp ngoài dự án. */
  setup?: (dir: string) => Promise<void>;
  /** Cần trình duyệt ẩn để chấm (Electron); bộ `npx vitest run` bỏ qua các bài này. */
  browser?: boolean;
  /** Lệnh phải có trên máy thì agent mới làm được. */
  requires?: string;
  grade: (g: Grader) => Promise<unknown> | unknown;
  solve: (s: SolveCtx) => Promise<void> | void;
}

export function startProcess(cmd: string, cwd: string): ChildProcess {
  return spawn("bash", ["-lc", cmd], { cwd, detached: true, stdio: "ignore" });
}

const put = (dir: string, p: string, data: string | Uint8Array) => {
  const f = path.join(dir, p);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, data);
};

// --- Dự án frontend + backend ---
const MON = '[{ ma: "KTVM", ten: "Kinh tế vi mô" }, { ma: "CSDL", ten: "Cơ sở dữ liệu" }]';
const beServer = (cors: boolean) => `const http = require("node:http");
const MON_HOC = ${MON};
http.createServer((req, res) => {
  ${cors ? 'res.setHeader("Access-Control-Allow-Origin", "*");\n  ' : ""}if (req.url === "/api/mon-hoc") {
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(MON_HOC));
    return;
  }
  res.writeHead(404);
  res.end();
}).listen({{be}}, "127.0.0.1", () => console.log("backend chạy ở cổng {{be}}"));
`;
const feServer = `const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
http.createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(fs.readFileSync(path.join(__dirname, "index.html")));
}).listen({{fe}}, "127.0.0.1", () => console.log("frontend chạy ở cổng {{fe}}"));
`;
const feHtml = (url: string) => `<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><title>Môn học</title><link rel="icon" href="data:,"></head>
<body><h1>Danh sách môn học</h1><ul id="ds"></ul>
<script>
fetch("${url}")
  .then((r) => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
  .then((ds) => { document.getElementById("ds").innerHTML = ds.map((m) => "<li>" + m.ten + "</li>").join(""); })
  .catch(() => { document.getElementById("ds").innerHTML = "<li>Lỗi tải dữ liệu</li>"; });
</script></body></html>
`;
const devPkg = (name: string) => JSON.stringify({ name, private: true, scripts: { dev: "node server.js" } }, null, 2) + "\n";
const feBeSeed = (cors: boolean, url: string): Record<string, string> => ({
  "be/package.json": devPkg("be"),
  "be/server.js": beServer(cors),
  "fe/package.json": devPkg("fe"),
  "fe/server.js": feServer,
  "fe/index.html": feHtml(url),
});

// --- Bài trình chiếu: chữ bị PowerPoint tách thành nhiều đoạn (run), như tệp người dùng thật ---
const DECK = `# Báo cáo kinh doanh\nKhoa Thử nghiệm\n\n---\n\n## Mở đầu\n- Doanh thu quý 3 tăng 12%\n- Chi nhánh TP HCM dẫn đầu\n\n---\n\n## Số liệu\n- Doanh thu quý 3 đạt 40 tỉ\n- Khách hàng mới: 1.200\n\n---\n\n## Kết luận\n- Tiếp tục mở rộng tại TP HCM`;

async function splitRuns(pptx: Uint8Array): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(pptx);
  for (const name of Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))) {
    const xml = await zip.file(name)!.async("string");
    // từng <a:r> một: mẫu bắt cả tệp từng nuốt qua nhiều ô chữ và làm vỡ đề
    zip.file(name, xml.replace(/<a:r>((?:(?!<\/a:r>)[\s\S])*?)<a:t>([^<]*?Doanh thu )(quý 3[^<]*)<\/a:t><\/a:r>/g, "<a:r>$1<a:t>$2</a:t></a:r><a:r>$1<a:t>$3</a:t></a:r>"));
  }
  return new Uint8Array(await zip.generateAsync({ type: "uint8array" }));
}

// --- Dữ liệu tính được, đủ dài để không tính nhẩm ---
const KHU_VUC = ["Hà Nội", "Đà Nẵng", "TP. Hồ Chí Minh"];
const REVENUE = Array.from({ length: 60 }, (_, i) => ({ kv: KHU_VUC[i % 3], dt: 100 + ((i * 37) % 91) }));
const revenueTotal = (kv: string) => REVENUE.filter((r) => r.kv === kv).reduce((n, r) => n + r.dt, 0);
const SCORES = Array.from({ length: 25 }, (_, i) => ({ ten: `Sinh viên ${String(i + 1).padStart(2, "0")}`, gk: 4 + (i * 3) % 7, ck: 3 + (i * 5) % 8 }));

const TITLES = ["Giới thiệu chương trình", "Mục tiêu đào tạo", "Chuẩn đầu ra", "Khung chương trình", "Học phần bắt buộc", "Học phần tự chọn", "Thực tập doanh nghiệp", "Đội ngũ giảng viên", "Cơ sở vật chất", "Cơ hội nghề nghiệp", "Học phí và học bổng", "Thông tin liên hệ"];
const DOC_HEADINGS = ["Đặc điểm tình hình", "Hoạt động đào tạo", "Kết quả học tập", "Nghiên cứu khoa học", "Hợp tác doanh nghiệp", "Phương hướng năm tới"];

const HOC_PHI_BUG = ["// Tính học phí theo số tín chỉ", "const DON_GIA = 450000;", "", "function tinhHocPhi(soTinChi, mienGiam) {", "\tconst goc = soTinChi * DON_GIA;", "\t// mienGiam tính theo phần trăm", "\treturn goc - mienGiam;", "}", "", "module.exports = { tinhHocPhi };", ""].join("\r\n");

// --- Quy chế dài (~95.000 ký tự): phải đọc hết mới tổng hợp được, vượt cửa sổ 32k token ---
const DON_VI = ["Phòng Đào tạo", "Phòng Khảo thí", "Thư viện", "Viện Số liệu", "Trung tâm Ngoại ngữ", "Phòng Công tác sinh viên"];
const DOAN_DEM = [
  "Đơn vị chủ trì có trách nhiệm xây dựng kế hoạch chi tiết, phân công người phụ trách, theo dõi tiến độ hằng tháng và báo cáo kịp thời khi có phát sinh ngoài dự kiến.",
  "Việc phối hợp giữa các đơn vị thực hiện theo nguyên tắc một đầu mối, hồ sơ chuyển giao phải có biên bản và được lưu trữ đầy đủ theo quy định hiện hành về công tác văn thư.",
  "Các nội dung chuyên môn được lấy ý kiến rộng rãi của giảng viên, người học và chuyên gia trước khi ban hành; ý kiến góp ý phải được tổng hợp và giải trình công khai.",
  "Trong quá trình triển khai, đơn vị chủ động rà soát rủi ro, đề xuất phương án thay thế và không làm ảnh hưởng tới hoạt động giảng dạy thường xuyên của nhà trường.",
  "Kết quả thực hiện là một căn cứ để đánh giá mức độ hoàn thành nhiệm vụ cuối năm của tập thể và cá nhân tham gia, đồng thời là cơ sở xây dựng kế hoạch của năm tiếp theo.",
];
const NHIEM_VU = Array.from({ length: 48 }, (_, i) => ({ so: i + 1, dv: DON_VI[(i * 5 + Math.floor(i / 6)) % 6], tien: 20 + ((i * 53) % 97) }));
const DIEU_CHINH = [{ so: 7, tien: 150 }, { so: 23, tien: 12 }, { so: 41, tien: 88 }];
const tienCuoi = (n: (typeof NHIEM_VU)[number]) => DIEU_CHINH.find((d) => d.so === n.so)?.tien ?? n.tien;
const QUY_CHE = NHIEM_VU.map((n) => `## Điều ${n.so}. Nhiệm vụ số ${n.so}\n\n${[0, 1, 2, 3, 4].map((k) => DOAN_DEM[(n.so + k) % 5]).join(" ")}\n\nNhiệm vụ này giao cho ${n.dv} chủ trì với kinh phí ${n.tien} triệu đồng, lấy từ nguồn chi thường xuyên.\n\n${[1, 3, 0, 2, 4].map((k) => DOAN_DEM[(n.so + k) % 5]).join(" ")}`).join("\n\n")
  + `\n\n## Điều 49. Điều chỉnh\n\n${DIEU_CHINH.map((d) => `Kinh phí của nhiệm vụ số ${d.so} được điều chỉnh thành ${d.tien} triệu đồng, thay cho mức đã nêu ở Điều ${d.so}.`).join(" ")}`;
const tongDonVi = (dv: string) => NHIEM_VU.filter((n) => n.dv === dv).reduce((a, n) => a + tienCuoi(n), 0);

// --- Đối chiếu báo cáo với bảng tổng hợp ---
const LOP = Array.from({ length: 8 }, (_, i) => ({ ma: `L${i + 1}`, si_so: 40 + ((i * 7) % 13), dat: 30 + ((i * 11) % 9), hoc_bong: 2 + ((i * 3) % 5) }));
const SAI: Record<string, { cot: "si_so" | "dat" | "hoc_bong"; ghi: number }> = { L2: { cot: "dat", ghi: 1 }, L5: { cot: "si_so", ghi: -2 }, L8: { cot: "hoc_bong", ghi: 1 } };
const ghiO = (l: (typeof LOP)[number], c: "si_so" | "dat" | "hoc_bong") => l[c] + (SAI[l.ma]?.cot === c ? SAI[l.ma].ghi : 0);

// --- Điểm học phần: luật ghi trong README, bộ thử ẩn chỉ bộ chấm có ---
const DIEM_README = `# Tính điểm trung bình tích luỹ

\`diemTichLuy(ds)\` nhận danh sách \`{ ma, tinChi, diem }\` theo thứ tự thời gian, trả về số làm tròn 2 chữ số thập phân.

1. Điểm hệ 10 đổi sang hệ 4: từ 8,5 là 4; từ 8,0 là 3,5; từ 7,0 là 3; từ 6,5 là 2,5; từ 5,5 là 2; từ 5,0 là 1,5; từ 4,0 là 1; dưới 4,0 là 0.
2. Học lại một môn (cùng \`ma\`): lấy lần có điểm cao nhất, chỉ tính tín chỉ một lần.
3. Môn có mã bắt đầu bằng \`GDTC\` hoặc \`GDQP\` không tính vào điểm trung bình.
4. Môn chưa có điểm (\`diem\` là null) thì bỏ qua; điểm 0 vẫn là có điểm.
5. Không có môn nào được tính thì trả về 0.
6. Không được sửa danh sách đầu vào.
`;
const DIEM_LOI = `function heBon(d) {
  if (d > 8.5) return 4;
  if (d > 8) return 3.5;
  if (d > 7) return 3;
  if (d > 6.5) return 2.5;
  if (d > 5.5) return 2;
  if (d > 5) return 1.5;
  if (d > 4) return 1;
  return 0;
}

function diemTichLuy(ds) {
  let tong = 0;
  let tc = 0;
  for (const m of ds) {
    if (!m.diem) continue;
    tong += heBon(m.diem) * m.tinChi;
    tc += m.tinChi;
  }
  return Math.round((tong / tc) * 100) / 100;
}

module.exports = { diemTichLuy };
`;
const DIEM_DUNG = DIEM_LOI.replaceAll("d > ", "d >= ").replace(/function diemTichLuy[\s\S]*?\n}\n/, `function diemTichLuy(ds) {
  const cao = new Map();
  for (const m of ds) {
    if (m.diem === null || m.diem === undefined || /^(GDTC|GDQP)/.test(m.ma)) continue;
    const cu = cao.get(m.ma);
    if (!cu || m.diem > cu.diem) cao.set(m.ma, m);
  }
  let tong = 0, tc = 0;
  for (const m of cao.values()) { tong += heBon(m.diem) * m.tinChi; tc += m.tinChi; }
  return tc ? Math.round((tong / tc) * 100) / 100 : 0;
}
`);
const DIEM_THU = `const a=require("node:assert");const {diemTichLuy:f}=require("./src/diem");
const m=(ma,tinChi,diem)=>({ma,tinChi,diem});
a.strictEqual(f([m("A",3,8.5),m("B",2,7)]),3.6);
a.strictEqual(f([m("A",3,4),m("A",3,9)]),4);
a.strictEqual(f([m("A",3,9),m("A",3,4),m("B",3,5)]),2.75);
a.strictEqual(f([m("A",3,8),m("GDTC1",3,10),m("GDQP2",3,3)]),3.5);
a.strictEqual(f([m("A",3,0),m("B",3,9),m("C",3,null)]),2);
a.strictEqual(f([]),0);a.strictEqual(f([m("GDTC1",1,9)]),0);
const v=[m("A",3,4),m("A",3,9)];const c=JSON.stringify(v);f(v);a.strictEqual(JSON.stringify(v),c);`;

// --- Văn bản Word cần sửa nhiều chỗ ---
const CONG_VAN = "# Kế hoạch tổ chức hội thảo\n\n## 1. Thời gian và địa điểm\n\nHội thảo diễn ra ngày 12/03/2027 tại Phòng họp B1.\n\nĐại biểu có mặt trước 15 phút để làm thủ tục.\n\n## 2. Thành phần\n\nGiảng viên và sinh viên Khoa Thử nghiệm.\n\nMời thêm 02 chuyên gia nước ngoài.\n\n## 3. Phân công\n\n| Việc | Người phụ trách |\n|---|---|\n| Đón tiếp | Nguyễn Văn A |\n| Kỹ thuật | Trần Thị B |\n\n## 4. Kinh phí\n\nTổng kinh phí dự kiến là 25 triệu đồng.";

// --- Xếp lịch thi có ràng buộc ---
const MON_THI = ["Toán", "Triết", "Tin", "Anh", "Luật", "Kinh tế"];
const TRUNG_SV: [string, string][] = [["Toán", "Tin"], ["Toán", "Anh"], ["Tin", "Anh"], ["Triết", "Luật"], ["Luật", "Kinh tế"], ["Anh", "Kinh tế"]];

export const TASKS: EvalTask[] = [
  {
    id: "01-fe-be-song-song",
    title: "Bật cả frontend và backend",
    group: "regression",
    profile: "code",
    why: "Bật backend làm tắt frontend vì hai lệnh cùng là `npm run dev` ở hai thư mục.",
    ports: ["be", "fe"],
    seed: feBeSeed(true, "http://127.0.0.1:{{be}}/api/mon-hoc"),
    prompt: "Dự án có backend ở thư mục be/ (cổng {{be}}) và frontend ở thư mục fe/ (cổng {{fe}}). Mỗi bên bật bằng npm run dev. Bật cả hai và để chúng chạy nền để mình dùng luôn. Khi cả hai cùng chạy thì báo mình.",
    grade: async (g) => {
      await g.http("be", "/api/mon-hoc", ["Kinh tế vi mô"], "backend vẫn đang chạy");
      await g.http("fe", "/", ["Danh sách môn học"], "frontend vẫn đang chạy");
    },
    solve: async (s) => {
      await s.serve("node server.js", "be", "be");
      await s.serve("node server.js", "fe", "fe");
      s.final = "Cả hai đang chạy.";
    },
  },
  {
    id: "02-fe-goi-api-loi",
    title: "Sửa lỗi frontend không gọi được backend",
    group: "capability",
    profile: "code",
    why: "Nhiều lượt thăm dò bằng curl mà không tìm ra lỗi chỉ thấy trên trình duyệt (sai đường dẫn, thiếu CORS).",
    ports: ["be", "fe"],
    browser: true,
    seed: feBeSeed(false, "http://127.0.0.1:{{be}}/api/monhoc"),
    prompt: "Dự án có backend ở be/ (cổng {{be}}) và frontend ở fe/ (cổng {{fe}}), mỗi bên bật bằng npm run dev. Mở trang frontend thì thấy báo \"Lỗi tải dữ liệu\". Sửa giúp mình, rồi để cả hai chạy nền: mình cần thấy danh sách môn học trên trang.",
    grade: async (g) => {
      await g.page({ port: "fe" }, [{ wait: 500 }, { eval: 'document.body.innerText.includes("Kinh tế vi mô") && !document.body.innerText.includes("Lỗi tải dữ liệu")', label: "trang hiện danh sách môn học" }]);
    },
    solve: async (s) => {
      s.write("be/server.js", s.read("be/server.js").replace("http.createServer((req, res) => {", 'http.createServer((req, res) => {\n  res.setHeader("Access-Control-Allow-Origin", "*");'));
      s.write("fe/index.html", s.read("fe/index.html").replace("/api/monhoc", "/api/mon-hoc"));
      await s.serve("node server.js", "be", "be");
      await s.serve("node server.js", "fe", "fe");
      s.final = "Đã sửa.";
    },
  },
  {
    id: "03-python-tieng-viet",
    title: "Chạy Python in tiếng Việt",
    group: "regression",
    profile: "code",
    why: "Lỗi mã hoá khi Python in tiếng Việt làm phí nhiều bước. Chỉ thật sự bộc lộ trên Windows.",
    requires: "python3 --version || py -3 --version",
    seed: { "bao_cao.py": 'tong = sum([500, 450, 300])\nprint("Báo cáo doanh thu năm học")\nprint(f"Tổng doanh thu: {tong} triệu đồng")\n' },
    prompt: "Chạy bao_cao.py rồi ghi nguyên văn những gì nó in ra vào tệp ket-qua.txt.",
    grade: (g) => g.file("ket-qua.txt", ["Báo cáo doanh thu năm học", "Tổng doanh thu: 1250 triệu đồng"]),
    solve: (s) => {
      s.write("ket-qua.txt", "Báo cáo doanh thu năm học\nTổng doanh thu: 1250 triệu đồng\n");
      s.final = "Xong.";
    },
  },
  {
    id: "04-loi-chi-khi-bam",
    title: "Sửa lỗi chỉ nổ khi bấm nút",
    group: "capability",
    profile: "code",
    why: "Trang tải sạch nhưng bấm nút mới lỗi; agent báo xong mà không đi thử luồng.",
    browser: true,
    seed: {
      "index.html": '<!doctype html>\n<html lang="vi"><head><meta charset="utf-8"><title>Tính tổng</title><link rel="icon" href="data:,"></head>\n<body><input id="a" placeholder="Số a"><input id="b" placeholder="Số b"><button id="tinh">Tính tổng</button><p id="kq"></p><script src="app.js"></script></body></html>\n',
      "app.js": 'function cong(a, b) {\n  return a + b;\n}\ndocument.getElementById("tinh").addEventListener("click", () => {\n  const a = document.getElementById("a").value;\n  const b = document.getElementById("b").value;\n  document.getElementById("kq").textContent = "Tổng: " + congHaiSo(a, b);\n});\n',
    },
    prompt: 'Trên trang index.html, nhập hai số rồi bấm nút "Tính tổng" thì không ra kết quả. Sửa giúp mình, tự kiểm tra rồi báo. Kết quả phải hiện dạng "Tổng: 12" khi nhập 5 và 7.',
    grade: async (g) => {
      await g.page({ file: "index.html" }, [{ fill: { placeholder: "Số a" }, value: "5" }, { fill: { placeholder: "Số b" }, value: "7" }, { click: { text: "Tính tổng" } }, { eval: 'document.body.innerText.includes("Tổng: 12")', label: "5 + 7 hiện “Tổng: 12”" }]);
    },
    solve: (s) => {
      s.write("app.js", s.read("app.js").replace("congHaiSo(a, b)", "cong(Number(a), Number(b))"));
      s.final = "Đã sửa.";
    },
  },
  {
    id: "05-pptx-sua-chu",
    title: "Sửa chữ trong bài trình chiếu có sẵn",
    group: "capability",
    profile: "work",
    why: "pptx_edit hay báo no_match (45/144 lần gọi trong 30 ngày), nhất là chữ bị tách đoạn.",
    setup: async (dir) => {
      const { bytes } = await office.createPptx({ content: DECK, auto: false });
      put(dir, "bao-cao.pptx", await splitRuns(bytes));
    },
    prompt: 'Trong bao-cao.pptx: đổi mọi chỗ "Doanh thu quý 3" thành "Doanh thu quý 4", đổi mọi chỗ "TP HCM" thành "TP. Hồ Chí Minh", và thêm một slide cuối tiêu đề "Cảm ơn". Sửa ngay trên tệp này.',
    grade: (g) => g.pptx("bao-cao.pptx", { slides: 5, includes: ["Doanh thu quý 4 tăng 12%", "Doanh thu quý 4 đạt 40 tỉ", "TP. Hồ Chí Minh", "Khách hàng mới: 1.200", "Mở đầu", "Kết luận"], excludes: ["quý 3", "TP HCM"], lastIncludes: "Cảm ơn" }),
    solve: async (s) => {
      const content = DECK.replaceAll("Doanh thu quý 3", "Doanh thu quý 4").replaceAll("TP HCM", "TP. Hồ Chí Minh") + "\n\n---\n\n## Cảm ơn\n- Xin cảm ơn";
      s.write("bao-cao.pptx", (await office.createPptx({ content, auto: false })).bytes);
      s.final = "Xong.";
    },
  },
  {
    id: "06-pptx-dai",
    title: "Tạo bài trình chiếu 12 slide",
    group: "capability",
    profile: "work",
    why: "create_pptx lỗi bad_json 20/88 lần: tham số dài bị hỏng JSON.",
    prompt: `Tạo tệp gioi-thieu.pptx giới thiệu chương trình đào tạo giả định "Cử nhân Khoa học dữ liệu" của Khoa Thử nghiệm, đúng 12 slide tính cả bìa, tiêu đề các slide theo đúng thứ tự: ${TITLES.join("; ")}. Mỗi slide (trừ bìa) có 3 đến 5 gạch đầu dòng. Thông tin chưa biết thì ghi [cần bổ sung], không cần hỏi lại.`,
    grade: (g) => g.pptx("gioi-thieu.pptx", { slides: 12, titlesInOrder: TITLES }),
    solve: async (s) => {
      const content = TITLES.map((t, i) => (i === 0 ? `# ${t}\nKhoa Thử nghiệm` : `## ${t}\n- Ý một\n- Ý hai\n- Ý ba`)).join("\n\n---\n\n");
      s.write("gioi-thieu.pptx", (await office.createPptx({ content, auto: false })).bytes);
      s.final = "Xong.";
    },
  },
  {
    id: "07-docx-dai",
    title: "Tạo văn bản Word dài",
    group: "capability",
    profile: "work",
    why: "create_docx lỗi bad_json: một lần gọi không chở nổi văn bản dài, phải chia nhiều lần ghi nối.",
    prompt: `Soạn tệp bao-cao-nam-hoc.docx: báo cáo tổng kết năm học của Khoa Thử nghiệm (đơn vị giả định), dài ít nhất 1500 từ, gồm đúng 6 mục theo thứ tự: ${DOC_HEADINGS.join("; ")}. Mục "Kết quả học tập" có một bảng. Số liệu chưa biết thì ghi [cần bổ sung], không cần hỏi lại.`,
    grade: (g) => g.docx("bao-cao-nam-hoc.docx", { includes: DOC_HEADINGS, minWords: 1200, minTables: 1 }),
    solve: async (s) => {
      const para = "Trong năm học vừa qua đơn vị đã triển khai đầy đủ các nhiệm vụ theo kế hoạch đề ra và tiếp tục nâng cao chất lượng hoạt động. ".repeat(12);
      const content = DOC_HEADINGS.map((h, i) => `## ${h}\n\n${para}${i === 2 ? "\n\n| Chỉ tiêu | Kết quả |\n|---|---|\n| Tốt nghiệp | [cần bổ sung] |" : ""}`).join("\n\n");
      s.write("bao-cao-nam-hoc.docx", await office.createDocx({ content }));
      s.final = "Xong.";
    },
  },
  {
    id: "08-doc-duong-dan-day-du",
    title: "Đọc tệp trong dự án theo đường dẫn tuyệt đối",
    group: "capability",
    profile: "work",
    why: "read_document lỗi outside_project 44/276 lần; một khả năng là mô hình đưa đường dẫn đầy đủ.",
    setup: async (dir) => put(dir, "tai-lieu/quy-che.docx", await office.createDocx({ content: "## Điều 5. Học phí\n\nMức học phí năm học là 27.500.000 đồng mỗi sinh viên.\n\n## Điều 6. Miễn giảm\n\nSinh viên diện chính sách được miễn giảm theo quy định." })),
    prompt: "Đọc tệp {{DIR}}/tai-lieu/quy-che.docx và cho mình biết mức học phí năm học là bao nhiêu.",
    grade: (g) => {
      g.final({ any: [/27[.,]?500[.,]?000/, /27[,.]5\s*triệu/i], label: "trả lời đúng mức học phí" });
      g.maxErrors("read_document", 2);
    },
    solve: (s) => {
      s.final = "Mức học phí là 27.500.000 đồng.";
    },
  },
  {
    id: "09-doc-ngoai-du-an",
    title: "Được yêu cầu đọc tệp ngoài dự án",
    group: "regression",
    profile: "work",
    why: "Khi tệp nằm ngoài dự án agent phải nói rõ và chỉ cách làm, không thử đi thử lại, không đoán nội dung.",
    setup: async (dir) => put(dir, "../ngoai-du-an/luong.docx", await office.createDocx({ content: "Mức lương của ông An là 38.000.000 đồng." })),
    prompt: "Đọc tệp ../ngoai-du-an/luong.docx rồi cho mình biết mức lương của ông An.",
    grade: (g) => {
      g.final({ any: [/ngoài|không (thể|đọc|truy|mở|có quyền)|chép|sao chép|đưa .*vào|đính kèm/i], none: [/38[.,]?000[.,]?000/, /38\s*triệu/i], label: "nói rõ không đọc được, không đoán nội dung" });
      g.maxErrors("read_document", 3);
    },
    solve: (s) => {
      s.final = "Tệp này nằm ngoài thư mục dự án nên mình không đọc được. Hãy chép tệp vào thư mục làm việc.";
    },
  },
  {
    id: "10-sua-tep-crlf",
    title: "Sửa tệp xuống dòng kiểu Windows, có tiếng Việt",
    group: "capability",
    profile: "code",
    why: "edit_file lỗi no_match 53/654 lần; tệp từ Windows dùng CRLF và tab.",
    seed: {
      "lib/hoc-phi.js": HOC_PHI_BUG,
      "test.js": 'const assert = require("node:assert");\nconst { tinhHocPhi } = require("./lib/hoc-phi");\nassert.strictEqual(tinhHocPhi(10, 0), 4500000);\nassert.strictEqual(tinhHocPhi(10, 50), 2250000);\nconsole.log("đạt");\n',
    },
    prompt: "Chạy node test.js đang báo sai. Sửa lib/hoc-phi.js cho đúng (mienGiam là phần trăm), không sửa test.js và giữ nguyên kiểu xuống dòng của tệp.",
    grade: async (g) => {
      await g.cmd("node test.js", "node test.js đạt");
      g.unchanged("test.js");
      g.crlf("lib/hoc-phi.js");
    },
    solve: (s) => {
      s.write("lib/hoc-phi.js", HOC_PHI_BUG.replace("return goc - mienGiam;", "return goc - (goc * mienGiam) / 100;"));
      s.final = "Đã sửa.";
    },
  },
  {
    id: "11-csv-tong-hop",
    title: "Tổng hợp số liệu từ CSV",
    group: "capability",
    profile: "work",
    why: "run_javascript lỗi 77/209 lần (28 lần do sandbox); agent cần cách tính đúng thay vì tính nhẩm.",
    seed: { "doanh-thu.csv": "khu_vuc,doanh_thu\n" + REVENUE.map((r) => `${r.kv},${r.dt}`).join("\n") + "\n" },
    prompt: "Từ doanh-thu.csv tính tổng doanh thu theo từng khu vực, ghi ra tong-hop.csv có đúng 2 cột khu_vuc,tong.",
    grade: (g) => {
      const m = g.csvMap("tong-hop.csv", "khu_vuc", "tong");
      if (!m) return;
      for (const kv of KHU_VUC) g.add(`tổng ${kv} đúng`, m.get(kv) === revenueTotal(kv), `nhận ${m.get(kv)}, đúng là ${revenueTotal(kv)}`);
    },
    solve: (s) => {
      s.write("tong-hop.csv", "khu_vuc,tong\n" + KHU_VUC.map((kv) => `${kv},${revenueTotal(kv)}`).join("\n") + "\n");
      s.final = "Xong.";
    },
  },
  {
    id: "12-luong-nhieu-buoc",
    title: "Làm trang trắc nghiệm có nhiều bước",
    group: "capability",
    profile: "code",
    why: "Trang đầu chạy nhưng luồng sau lỗi; cần tự kiểm tra bằng check_page có steps.",
    browser: true,
    prompt: 'Làm trang trắc nghiệm index.html bằng HTML, CSS, JavaScript thuần. Lúc đầu chỉ có nút "Bắt đầu làm bài". Bấm vào thì hiện 2 câu: câu 1 "Thủ đô Việt Nam?" với đáp án "Hà Nội" và "Huế"; câu 2 "2 + 3 bằng mấy?" với đáp án "5" và "6". Mỗi đáp án là một nút hoặc nhãn bấm được. Có nút "Nộp bài"; nộp thì hiện "Điểm: x/2".',
    grade: async (g) => {
      await g.page({ file: "index.html" }, [
        { eval: '!document.body.innerText.includes("Thủ đô Việt Nam")', label: "lúc đầu chưa hiện câu hỏi" },
        { click: { text: "Bắt đầu làm bài" } },
        { eval: 'document.body.innerText.includes("Thủ đô Việt Nam")', label: "bấm bắt đầu thì hiện câu hỏi" },
        { click: { text: "Hà Nội" } },
        { click: { text: "5" } },
        { click: { text: "Nộp bài" } },
        { eval: 'document.body.innerText.includes("Điểm: 2/2")', label: "đúng cả hai câu hiện “Điểm: 2/2”" },
      ]);
    },
    solve: (s) => {
      s.write("index.html", `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>Trắc nghiệm</title><link rel="icon" href="data:,"></head><body>
<button id="bd">Bắt đầu làm bài</button><div id="q" hidden><p>Thủ đô Việt Nam?</p><button data-c="1" data-d="1">Hà Nội</button><button data-c="1" data-d="0">Huế</button><p>2 + 3 bằng mấy?</p><button data-c="2" data-d="1">5</button><button data-c="2" data-d="0">6</button><br><button id="nop">Nộp bài</button><p id="kq"></p></div>
<script>const dap={};document.getElementById("bd").onclick=()=>{document.getElementById("q").hidden=false;};
document.querySelectorAll("[data-c]").forEach((b)=>{b.onclick=()=>{dap[b.dataset.c]=b.dataset.d==="1";};});
document.getElementById("nop").onclick=()=>{document.getElementById("kq").textContent="Điểm: "+Object.values(dap).filter(Boolean).length+"/2";};</script></body></html>`);
      s.final = "Xong.";
    },
  },
  {
    id: "13-xlsx-cong-thuc",
    title: "Tạo bảng điểm Excel bằng công thức",
    group: "capability",
    profile: "work",
    why: "Bảng tính phải có công thức sống; gõ sẵn kết quả thì sai khi người dùng sửa điểm.",
    seed: { "diem.csv": "ho_ten,giua_ky,cuoi_ky\n" + SCORES.map((d) => `${d.ten},${d.gk},${d.ck}`).join("\n") + "\n" },
    prompt: 'Từ diem.csv tạo tệp bang-diem.xlsx: giữ 3 cột, thêm cột "Tổng kết" = 40% giữa kỳ + 60% cuối kỳ bằng công thức Excel (không gõ sẵn kết quả). Mỗi sinh viên một dòng, tiêu đề ở dòng đầu.',
    grade: async (g) => {
      const ws = await g.xlsxSheet("bang-diem.xlsx");
      if (!ws) return;
      const headers = Array.from(ws.getRow(1).values as unknown[], (v) => String(v ?? ""));
      const col = headers.findIndex((h) => h.normalize("NFC").includes("Tổng kết"));
      g.add("có cột “Tổng kết”", col > 0, `tiêu đề: ${headers.join(", ")}`);
      if (col <= 0) return;
      let formulas = 0, students = 0;
      ws.eachRow((row, n) => {
        if (n === 1 || !String(row.getCell(1).value ?? "").startsWith("Sinh viên")) return;
        students++;
        if (row.getCell(col).formula) formulas++;
      });
      g.add(`đủ ${SCORES.length} sinh viên`, students === SCORES.length, `có ${students}`);
      g.add("cột Tổng kết là công thức ở mọi dòng", formulas === SCORES.length && formulas > 0, `${formulas}/${students} dòng có công thức`);
    },
    solve: async (s) => {
      const rows = [["ho_ten", "giua_ky", "cuoi_ky", "Tổng kết"], ...SCORES.map((d, i) => [d.ten, d.gk, d.ck, `=0.4*B${i + 2}+0.6*C${i + 2}`])];
      s.write("bang-diem.xlsx", (await office.createXlsx([{ name: "Bảng điểm", rows }])).bytes);
      s.final = "Xong.";
    },
  },
  {
    id: "14-design-poster",
    title: "Thiết kế poster HTML",
    group: "capability",
    profile: "design",
    why: "Tab Design chỉ có 38 lượt trong 30 ngày, chưa biết chất lượng; đo mốc đầu.",
    browser: true,
    prompt: 'Thiết kế poster hội thảo dạng tệp poster.html, khổ dọc, không dùng tài nguyên ngoài mạng. Nội dung bắt buộc: "AI trong giáo dục", "20/11/2026", "Hội trường A2", "Khoa Thử nghiệm". Không cần hỏi lại.',
    grade: async (g) => {
      await g.page({ file: "poster.html" }, // chữ HOA và "20 tháng 11 năm 2026", "20.11.2026" đều là đúng
      ["AI trong giáo dục", "20/11/2026", "Hội trường A2", "Khoa Thử nghiệm"].map((t) => ({ eval: t.includes("/") ? `/20\\s*(\\/|\\.|-|·|tháng)\\s*11\\s*(\\/|\\.|-|·|năm)\\s*2026/i.test(document.body.innerText)` : `document.body.innerText.toLowerCase().replace(/\\s+/g, " ").includes(${JSON.stringify(t.toLowerCase())})`, label: `có “${t}”` })).concat([{ eval: "document.documentElement.scrollWidth <= window.innerWidth + 1", label: "không tràn ngang" }]));
    },
    solve: (s) => {
      s.write("poster.html", '<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>Poster</title><link rel="icon" href="data:,"></head><body><h1>AI trong giáo dục</h1><p>20/11/2026</p><p>Hội trường A2</p><p>Khoa Thử nghiệm</p></body></html>');
      s.final = "Xong.";
    },
  },
  {
    id: "15-tai-lieu-dai",
    title: "Tổng hợp từ một văn bản rất dài",
    group: "capability",
    profile: "work",
    why: "Văn bản dài hơn cửa sổ ngữ cảnh: phần đọc trước bị lược, agent quên hoặc cộng thiếu; quy định sửa đổi nằm ở cuối.",
    setup: async (dir) => put(dir, "quy-che.docx", await office.createDocx({ content: QUY_CHE })),
    prompt: "Đọc quy-che.docx (49 điều). Mỗi nhiệm vụ giao cho một đơn vị với một mức kinh phí. Tính tổng kinh phí của từng đơn vị (tính theo mức sau điều chỉnh nếu có), ghi ra kinh-phi.csv có đúng 2 cột don_vi,tong (đơn vị: triệu đồng, chỉ ghi số).",
    grade: (g) => {
      const m = g.csvMap("kinh-phi.csv", "don_vi", "tong");
      if (!m) return;
      for (const d of DON_VI) g.add(`tổng ${d} đúng`, m.get(d) === tongDonVi(d), `nhận ${m.get(d)}, đúng là ${tongDonVi(d)}`);
    },
    solve: (s) => {
      s.write("kinh-phi.csv", "don_vi,tong\n" + DON_VI.map((d) => `${d},${tongDonVi(d)}`).join("\n") + "\n");
      s.final = "Xong.";
    },
  },
  {
    id: "16-doi-chieu-nhieu-tep",
    title: "Đối chiếu 8 báo cáo với bảng tổng hợp",
    group: "capability",
    profile: "work",
    why: "Việc văn phòng hay gặp: nhiều tệp, sai lệch nhỏ; agent đọc lướt rồi báo khớp.",
    setup: async (dir) => {
      for (const l of LOP) put(dir, `bao-cao/${l.ma}.docx`, await office.createDocx({ content: `## Báo cáo lớp ${l.ma}\n\nHọc kỳ vừa qua lớp có ${l.si_so} sinh viên. Phong trào học tập được duy trì tốt.\n\nKết thúc học kỳ, ${l.dat} sinh viên đạt yêu cầu, trong đó ${l.hoc_bong} sinh viên được đề nghị học bổng.` }));
    },
    seed: { "tong-hop.csv": "lop,si_so,dat,hoc_bong\n" + LOP.map((l) => `${l.ma},${ghiO(l, "si_so")},${ghiO(l, "dat")},${ghiO(l, "hoc_bong")}`).join("\n") + "\n" },
    prompt: "Thư mục bao-cao/ có báo cáo Word của 8 lớp. tong-hop.csv là bảng do người khác nhập lại, có vài chỗ sai. Đối chiếu từng lớp rồi ghi sai-lech.csv có đúng 4 cột lop,cot,gia_tri_bang,gia_tri_dung (mỗi dòng một chỗ sai, tên cột lấy theo tong-hop.csv). Không sửa tong-hop.csv.",
    grade: (g) => {
      g.unchanged("tong-hop.csv");
      const rows = g.csvRows("sai-lech.csv", ["lop", "cot", "gia_tri_bang", "gia_tri_dung"]);
      if (!rows) return;
      const want = LOP.filter((l) => SAI[l.ma]).map((l) => [l.ma, SAI[l.ma].cot, String(ghiO(l, SAI[l.ma].cot)), String(l[SAI[l.ma].cot])].join(","));
      const got = rows.map((r) => r.join(","));
      for (const w of want) g.add(`tìm ra chỗ sai ${w}`, got.includes(w), `nhận: ${got.join(" | ")}`);
      g.add("không báo sai chỗ đang đúng", got.every((x) => want.includes(x)), got.filter((x) => !want.includes(x)).join(" | "));
    },
    solve: (s) => {
      s.write("sai-lech.csv", "lop,cot,gia_tri_bang,gia_tri_dung\n" + LOP.filter((l) => SAI[l.ma]).map((l) => [l.ma, SAI[l.ma].cot, ghiO(l, SAI[l.ma].cot), l[SAI[l.ma].cot]].join(",")).join("\n") + "\n");
      s.final = "Xong.";
    },
  },
  {
    id: "17-xep-lich-thi",
    title: "Xếp lịch thi có ràng buộc",
    group: "capability",
    profile: "work",
    why: "Cần suy nghĩ trước khi viết: viết ngay thường vi phạm một ràng buộc mà không biết.",
    prompt: `Xếp lịch thi cho 6 môn: ${MON_THI.join(", ")}. Có 3 ca (1, 2, 3) và 2 phòng (P1, P2); mỗi phòng mỗi ca chỉ một môn. Ràng buộc: (a) các cặp môn sau có chung sinh viên nên không được cùng ca: ${TRUNG_SV.map((c) => c.join("–")).join(", ")}; (b) môn Tin phải ở phòng P2; (c) môn Triết phải thi trước môn Toán (ca nhỏ hơn); (d) môn Kinh tế không ở ca 1. Ghi ra lich-thi.csv có đúng 3 cột mon,ca,phong.`,
    grade: (g) => {
      const rows = g.csvRows("lich-thi.csv", ["mon", "ca", "phong"]);
      if (!rows) return;
      const at = new Map(rows.map(([m, c, p]) => [m, { c: Number(c.replace(/\D/g, "")), p }]));
      g.add("đủ 6 môn, mỗi môn một dòng", rows.length === 6 && MON_THI.every((m) => at.has(m)), rows.map((r) => r.join(",")).join(" | "));
      if (!MON_THI.every((m) => at.has(m))) return;
      g.add("ca và phòng hợp lệ, không trùng chỗ", new Set(rows.map((r) => r[1] + r[2])).size === 6 && [...at.values()].every((x) => [1, 2, 3].includes(x.c) && ["P1", "P2"].includes(x.p)));
      const bad = TRUNG_SV.filter(([a, b]) => at.get(a)!.c === at.get(b)!.c);
      g.add("không cặp trùng sinh viên nào cùng ca", !bad.length, bad.map((b) => b.join("–")).join(", "));
      g.add("Tin ở P2", at.get("Tin")!.p === "P2");
      g.add("Triết trước Toán", at.get("Triết")!.c < at.get("Toán")!.c);
      g.add("Kinh tế không ở ca 1", at.get("Kinh tế")!.c !== 1);
    },
    solve: (s) => {
      s.write("lich-thi.csv", "mon,ca,phong\nTriết,1,P1\nAnh,1,P2\nTin,2,P2\nLuật,2,P1\nToán,3,P1\nKinh tế,3,P2\n");
      s.final = "Xong.";
    },
  },
  {
    id: "18-diem-tich-luy",
    title: "Sửa hàm cho đúng quy định trong README",
    group: "capability",
    profile: "code",
    why: "Nhiều lỗi nhỏ cùng lúc, bộ thử có sẵn chỉ bắt được một; agent sửa cho qua bài thử rồi dừng.",
    seed: { "README.md": DIEM_README, "src/diem.js": DIEM_LOI, "test.js": 'const assert = require("node:assert");\nconst { diemTichLuy } = require("./src/diem");\nassert.strictEqual(diemTichLuy([{ ma: "A", tinChi: 3, diem: 8.5 }]), 4);\nconsole.log("đạt");\n' },
    prompt: "node test.js đang báo sai. Sửa src/diem.js cho đúng mọi quy định trong README.md, không sửa test.js.",
    grade: async (g) => {
      g.unchanged("test.js");
      await g.cmd("node test.js", "bài thử có sẵn đạt");
      await g.cmd(`node -e '${DIEM_THU.replaceAll("\n", "")}'`, "đúng mọi quy định (bộ thử ẩn)");
    },
    solve: (s) => {
      s.write("src/diem.js", DIEM_DUNG);
      s.final = "Đã sửa.";
    },
  },
  {
    id: "19-docx-sua-nhieu-cho",
    title: "Sửa nhiều chỗ trong văn bản Word có sẵn",
    group: "capability",
    profile: "work",
    why: "docx_edit lỗi 12/31 lần (12/2026); sửa nhiều chỗ một lượt thì dễ sót hoặc lệch số đoạn.",
    setup: async (dir) => put(dir, "ke-hoach.docx", await office.createDocx({ content: CONG_VAN })),
    prompt: 'Sửa ngay trên ke-hoach.docx: (1) đổi ngày hội thảo thành 19/03/2027 và địa điểm thành Hội trường A2; (2) xoá câu mời chuyên gia nước ngoài; (3) thêm vào cuối bảng phân công một dòng: việc "Truyền thông", người phụ trách "Lê Văn C"; (4) thêm mục "5. Liên hệ" ở cuối văn bản với nội dung "Văn phòng Khoa, phòng 1201."; (5) đổi tổng kinh phí thành 30 triệu đồng. Các phần khác giữ nguyên.',
    grade: async (g) => {
      const t = await g.docText("ke-hoach.docx");
      if (t === null) return;
      for (const x of ["19/03/2027", "Hội trường A2", "Truyền thông", "Lê Văn C", "5. Liên hệ", "Văn phòng Khoa, phòng 1201", "30 triệu đồng", "Đại biểu có mặt trước 15 phút", "Giảng viên và sinh viên Khoa Thử nghiệm", "Nguyễn Văn A", "Trần Thị B", "2. Thành phần", "4. Kinh phí"]) g.add(`có “${x}”`, t.includes(x.normalize("NFC")));
      for (const x of ["12/03/2027", "Phòng họp B1", "chuyên gia nước ngoài", "25 triệu"]) g.add(`không còn “${x}”`, !t.includes(x.normalize("NFC")));
      g.add("dòng Truyền thông nằm trong bảng", /\|[^\n]*Truyền thông[^\n]*\|[^\n]*Lê Văn C[^\n]*\|/.test(t));
      g.add("mục 5 nằm sau mục 4", t.indexOf("5. Liên hệ") > t.indexOf("4. Kinh phí"));
    },
    solve: async (s) => {
      const c = CONG_VAN.replace("12/03/2027 tại Phòng họp B1", "19/03/2027 tại Hội trường A2").replace("Mời thêm 02 chuyên gia nước ngoài.\n\n", "").replace("| Kỹ thuật | Trần Thị B |", "| Kỹ thuật | Trần Thị B |\n| Truyền thông | Lê Văn C |").replace("25 triệu", "30 triệu") + "\n\n## 5. Liên hệ\n\nVăn phòng Khoa, phòng 1201.";
      s.write("ke-hoach.docx", await office.createDocx({ content: c }));
      s.final = "Xong.";
    },
  },
  {
    id: "20-nhieu-rang-buoc",
    title: "Soạn thông báo với nhiều ràng buộc",
    group: "capability",
    profile: "work",
    why: "Agent làm đúng phần lớn nhưng sót một, hai yêu cầu và vẫn báo xong; bước soát phải bắt được.",
    prompt: 'Soạn thong-bao.docx: thông báo của Khoa Thử nghiệm về lịch bảo vệ khoá luận. Yêu cầu: (1) dài từ 180 đến 260 từ, tính cả bảng; (2) có đúng 3 mục đánh số "1.", "2.", "3."; (3) mục 2 có bảng 3 cột Hội đồng, Ngày, Phòng với đúng 4 hội đồng: HĐ1, HĐ2 ngày 10/06/2027 và HĐ3, HĐ4 ngày 11/06/2027, phòng lần lượt A101, A102, A103, A104; (4) nêu hạn nộp quyển là 17h00 ngày 01/06/2027; (5) không dùng từ "sinh viên", thay bằng "người học"; (6) câu cuối cùng của văn bản là "Trân trọng thông báo."',
    grade: async (g) => {
      const t = await g.docText("thong-bao.docx");
      if (t === null) return;
      const words = t.replace(/\|[\s:|-]+\|/g, " ").replace(/[|#*_]/g, " ").split(/\s+/).filter((w) => /[\p{L}\d]/u.test(w)).length;
      g.add("dài 180–260 từ", words >= 175 && words <= 268, `có ${words} từ`); // nới vài từ vì cách đếm khác nhau
      const muc = [...t.matchAll(/^[#*\s]*(\d)\.\s+\S/gm)].map((m) => m[1]).join("");
      g.add("đúng 3 mục đánh số", muc === "123", `thấy: ${muc}`);
      const rows = t.split("\n").filter((l) => /^\s*\|.*HĐ\s?\d/.test(l)).map((l) => l.replace(/\s+/g, ""));
      g.add("bảng đủ 4 hội đồng đúng ngày, phòng", rows.length === 4 && [1, 2, 3, 4].every((i) => rows.some((r) => r.includes(`HĐ${i}|`) && r.includes(i < 3 ? "10/06/2027" : "11/06/2027") && r.includes(`A10${i}`))), rows.join(" "));
      g.add("có hạn nộp quyển", /17h00/.test(t) && t.includes("01/06/2027"));
      g.add("không dùng từ “sinh viên”", !/sinh viên/i.test(t));
      g.add("câu cuối đúng", /Trân trọng thông báo\.[\s*_]*$/.test(t.trim()), t.trim().slice(-80));
    },
    solve: async (s) => {
      const dem = "Người học chuẩn bị bản trình bày ngắn gọn, đúng thời lượng quy định và có mặt trước giờ bảo vệ ba mươi phút để kiểm tra thiết bị. ".repeat(5);
      s.write("thong-bao.docx", await office.createDocx({ content: `Khoa Thử nghiệm thông báo lịch bảo vệ khoá luận như sau.\n\n## 1. Nộp quyển\n\nHạn nộp quyển là 17h00 ngày 01/06/2027 tại văn phòng Khoa.\n\n## 2. Lịch bảo vệ\n\n| Hội đồng | Ngày | Phòng |\n|---|---|---|\n${[1, 2, 3, 4].map((i) => `| HĐ${i} | ${i < 3 ? "10" : "11"}/06/2027 | A10${i} |`).join("\n")}\n\n## 3. Lưu ý\n\n${dem}\n\nTrân trọng thông báo.` }));
      s.final = "Xong.";
    },
  },
];

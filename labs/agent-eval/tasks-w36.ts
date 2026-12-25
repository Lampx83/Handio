// Bộ bài GIỮ RIÊNG (held-out) cho thí nghiệm W36: ngân sách ngữ cảnh 32k và 98k.
// Không chạy mặc định: chỉ chạy khi gọi `--set w36`. Không dùng để chỉnh agent; khoá trước lần chạy đầu tiên
// (xem docs/research/w36-ke-hoach-phan-tich.md). Dữ liệu giả, sinh bằng hạt giống cố định; không có nội dung người dùng.
//
// Thiết kế: 8 họ bài × 5 cỡ. Cỡ là lượng chữ agent phải đọc, ước theo số ký tự / 3 (tiếng Việt, cần đo lại bằng tokenizer
// của mô hình trước khi khoá): xs ≈ 6k, s ≈ 12k, m ≈ 24k token (vừa 32k), l ≈ 40k, xl ≈ 60k token (vượt 32k, vừa 98k).
// Các họ bài không trùng 20 bài có sẵn trong tasks.ts: không có họ "cộng kinh phí trong một quy chế" (bài 15)
// hay "đối chiếu báo cáo với bảng tổng hợp" (bài 16).
import fs from "node:fs";
import path from "node:path";
import { office } from "@neu/agent-core";
import type { EvalTask } from "./tasks";

export const SIZES = { xs: 6_000, s: 12_000, m: 24_000, l: 40_000, xl: 60_000 } as const;
export type Size = keyof typeof SIZES;
const SIZE_LIST = Object.keys(SIZES) as Size[];
const CHARS_PER_TOKEN = 3;

// --- Sinh số giả ngẫu nhiên có hạt giống (mulberry32) ---
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const int = (r: () => number, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
const pick = <T,>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
function shuffle<T>(r: () => number, xs: T[]): T[] {
  const a = xs.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// --- Chữ đệm: câu hành chính chung chung, không chứa số liệu nào mà đề hỏi ---
const CAU = [
  "Các đơn vị chủ động phối hợp, bảo đảm tiến độ và chất lượng công việc được giao.",
  "Việc triển khai cần bám sát kế hoạch năm học và điều kiện thực tế của từng đơn vị.",
  "Bộ phận đầu mối tổng hợp ý kiến, báo cáo lãnh đạo xem xét trước khi ban hành.",
  "Hồ sơ lưu trữ theo quy định hiện hành về công tác văn thư và lưu trữ.",
  "Cán bộ phụ trách cập nhật thông tin thường xuyên trên hệ thống quản lý nội bộ.",
  "Trường hợp phát sinh vướng mắc, đơn vị báo cáo kịp thời để được hướng dẫn.",
  "Nội dung trao đổi tại cuộc họp được ghi nhận đầy đủ và gửi tới các thành viên.",
  "Các ý kiến góp ý được tiếp thu, chỉnh sửa trong bản dự thảo tiếp theo.",
  "Việc sử dụng kinh phí phải đúng mục đích, tiết kiệm và có chứng từ hợp lệ.",
  "Giảng viên, chuyên viên tham gia đầy đủ các buổi tập huấn do nhà trường tổ chức.",
  "Thông tin về hoạt động được đăng tải trên trang điện tử của đơn vị.",
  "Đơn vị rà soát lại danh mục công việc, loại bỏ các nội dung trùng lặp.",
  "Kết quả thực hiện là căn cứ để đánh giá, xếp loại cuối năm.",
  "Các phòng chức năng hỗ trợ về cơ sở vật chất, thiết bị khi được đề nghị.",
  "Mọi thay đổi về thời gian được thông báo trước ít nhất ba ngày làm việc.",
  "Sinh viên được phổ biến quy định ngay từ đầu học kỳ.",
  "Biên bản được thông qua và các thành viên dự họp thống nhất nội dung.",
  "Đề nghị các đơn vị nghiên cứu kỹ văn bản và triển khai trong phạm vi phụ trách.",
] as const;
export function filler(r: () => number, chars: number): string {
  const out: string[] = [];
  let n = 0;
  while (n < chars) {
    const para = Array.from({ length: int(r, 2, 4) }, () => pick(r, CAU)).join(" ");
    out.push(para);
    n += para.length + 2;
  }
  return out.join("\n\n");
}
/** Chèn các đoạn chính vào giữa chữ đệm, rải đều trên toàn bộ độ dài. */
function spread(r: () => number, items: string[], chars: number): string {
  const per = Math.max(200, Math.floor(chars / (items.length + 1)));
  return items.map((it) => filler(r, per) + "\n\n" + it).join("\n\n") + "\n\n" + filler(r, per);
}
const charsOf = (size: Size) => SIZES[size] * CHARS_PER_TOKEN;
const seedOf = (fam: number, size: Size) => 36_000 + fam * 100 + SIZE_LIST.indexOf(size);

const put = (dir: string, p: string, data: string | Uint8Array) => {
  const f = path.join(dir, p);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, data);
};
const readText = (dir: string, p: string): string | null => {
  try {
    return fs.readFileSync(path.join(dir, p), "utf8").normalize("NFC").replace(/^\uFEFF/, "");
  } catch {
    return null;
  }
};
const count = (s: string, sub: string) => s.split(sub).length - 1;

const NGUOI = ["Nguyễn Văn An", "Trần Thị Bình", "Lê Văn Cường", "Phạm Thị Dung", "Hoàng Văn Em", "Vũ Thị Giang", "Đặng Văn Hải", "Bùi Thị Hoa"] as const;
const HANG_MUC = ["Thuê hội trường", "In ấn tài liệu", "Tea break", "Quà lưu niệm", "Thuê thiết bị", "Đi lại", "Thù lao báo cáo viên"] as const;

// ========== Họ A: biên bản dài, mức kinh phí được điều chỉnh nhiều lần ==========
function famA(size: Size) {
  const r = rng(seedOf(1, size));
  const items = HANG_MUC.slice(0, 6);
  const final: Record<string, number> = {};
  const paras: string[] = [];
  for (const h of items) {
    const v = int(r, 5, 40);
    final[h] = v;
    paras.push(`**Dự kiến ban đầu:** hạng mục "${h}" là ${v} triệu đồng.`);
  }
  const nRev = 4 + SIZE_LIST.indexOf(size) * 2;
  for (let i = 0; i < nRev; i++) {
    const h = pick(r, items);
    const v = int(r, 5, 45);
    final[h] = v;
    paras.push(`**Điều chỉnh (phiên ${i + 2}):** thống nhất đổi mức hạng mục "${h}" thành ${v} triệu đồng.`);
  }
  const md = "# Biên bản các phiên họp chuẩn bị hội thảo\n\n" + spread(r, paras, charsOf(size));
  return { md, items, final, nRev };
}

// ========== Họ B: tìm mã học phần trong nhiều thông báo ==========
function famB(size: Size) {
  const r = rng(seedOf(2, size));
  const nFiles = 6 + SIZE_LIST.indexOf(size) * 6;
  const code = `HP-${int(r, 2000, 2999)}`;
  const swap = code.replace(/(\d)(\d)$/, "$2$1");
  const decoys = [swap === code ? code.replace(/\d$/, (d) => String((Number(d) + 1) % 10)) : swap, code + "0", code.replace("HP-", "HP ")];
  const hits = new Set(shuffle(r, Array.from({ length: nFiles }, (_, i) => i)).slice(0, 2 + Math.floor(nFiles / 5)));
  const files: Record<string, string> = {};
  const per = Math.floor(charsOf(size) / nFiles);
  for (let i = 0; i < nFiles; i++) {
    const name = `thong-bao/tb-${String(i + 1).padStart(2, "0")}.md`;
    const key = hits.has(i) ? [`Lịch học bù của học phần ${code} được dời sang tuần sau.`] : [];
    if (!hits.has(i) && r() < 0.5) key.push(`Học phần ${pick(r, decoys)} vẫn giữ lịch cũ.`);
    files[name] = `# Thông báo số ${i + 1}\n\n` + spread(r, key, per) + "\n";
  }
  const want = Object.keys(files).filter((_, i) => hits.has(i)).map((f) => path.basename(f)).sort();
  return { files, code, want, nFiles };
}

// ========== Họ C: chứng từ trong Excel, mức trần nằm trong quy định dài có sửa đổi ==========
const LOAI = ["Văn phòng phẩm", "Đi lại", "Tiếp khách", "In ấn", "Thiết bị nhỏ"] as const;
function famC(size: Size) {
  const r = rng(seedOf(3, size));
  const cap: Record<string, number> = {};
  for (const l of LOAI) cap[l] = int(r, 3, 9) * 100_000;
  const changed = pick(r, LOAI);
  const oldCap = cap[changed];
  cap[changed] = oldCap + int(r, 2, 5) * 100_000;
  const rules = [
    ...LOAI.map((l) => `**Điều về ${l}:** mỗi chứng từ loại "${l}" được thanh toán tối đa ${(l === changed ? oldCap : cap[l]).toLocaleString("vi-VN")} đồng; phần vượt không được thanh toán.`),
    `**Điều về chứng từ thiếu hoá đơn:** chứng từ có cột "Hoá đơn" ghi "Không" thì không được thanh toán.`,
  ];
  const rows: (string | number)[][] = [["Số CT", "Loại", "Số tiền", "Hoá đơn"]];
  const nRows = 20 + SIZE_LIST.indexOf(size) * 15;
  const total: Record<string, number> = Object.fromEntries(LOAI.map((l) => [l, 0]));
  for (let i = 1; i <= nRows; i++) {
    const l = pick(r, LOAI);
    const tien = int(r, 1, 12) * 100_000;
    const hd = r() < 0.15 ? "Không" : "Có";
    rows.push([`CT${String(i).padStart(3, "0")}`, l, tien, hd]);
    if (hd === "Có") total[l] += Math.min(tien, cap[l]);
  }
  const md =
    "# Quy định thanh toán chứng từ\n\n" +
    spread(r, shuffle(r, rules), Math.floor(charsOf(size) * 0.85)) +
    `\n\n## Sửa đổi\n\nKể từ kỳ này, mức tối đa mỗi chứng từ loại "${changed}" nâng lên ${cap[changed].toLocaleString("vi-VN")} đồng.\n`;
  return { md, rows, total, changed };
}

// ========== Họ D: đổi tên đơn vị ở mọi chỗ trong văn bản dài, không đụng tên gần giống ==========
const CU = "Phòng Quản lý đào tạo";
const MOI = "Phòng Đào tạo";
const GAN = "Phòng Quản lý đào tạo sau đại học";
/** Đổi tên cũ thành tên mới, chừa nguyên tên gần giống. */
const doiTen = (t: string) => t.split(GAN).map((part) => part.replaceAll(CU, MOI)).join(GAN);
function famD(size: Size) {
  const r = rng(seedOf(4, size));
  const n = 4 + SIZE_LIST.indexOf(size) * 3;
  const m = 2 + SIZE_LIST.indexOf(size);
  const keys = shuffle(r, [
    ...Array.from({ length: n }, (_, i) => `Mục ${i + 1}: hồ sơ gửi về ${CU} trước ngày làm việc thứ năm.`),
    ...Array.from({ length: m }, (_, i) => `Ghi chú ${i + 1}: học viên cao học liên hệ ${GAN} để được hướng dẫn.`),
  ]);
  const md = "# Hướng dẫn thủ tục học vụ\n\n" + spread(r, keys, charsOf(size));
  return { md, n, m, sentinels: [doiTen(keys[0]), doiTen(keys[keys.length - 1])] };
}

// ========== Họ E: đổi tên hàm xuyên dự án mã nguồn ==========
function famE(size: Size) {
  const r = rng(seedOf(5, size));
  const nFiles = 4 + SIZE_LIST.indexOf(size) * 4;
  const files: Record<string, string> = {};
  const per = Math.floor(charsOf(size) / nFiles);
  files["src/hoc-phi.js"] = `// Tính học phí theo số tín chỉ.\nfunction tinhHocPhi(tinChi, donGia) {\n  return tinChi * donGia;\n}\n\nmodule.exports = { tinhHocPhi };\n`;
  const callers: string[] = [];
  for (let i = 1; i <= nFiles; i++) {
    const f = `src/mo-dun-${String(i).padStart(2, "0")}.js`;
    const uses = r() < 0.6;
    if (uses) callers.push(f);
    const doc = filler(r, per).split("\n\n").map((p) => `// ${p}`).join("\n//\n");
    files[f] =
      `${doc}\n${uses ? 'const { tinhHocPhi } = require("./hoc-phi");\n' : ""}` +
      `function xuLy${i}(sv) {\n  ${uses ? `return tinhHocPhi(sv.tinChi, ${int(r, 3, 6)}00000);` : `return sv.tinChi + ${i};`}\n}\n\nmodule.exports = { xuLy${i} };\n`;
  }
  if (!callers.length) callers.push("src/mo-dun-01.js");
  return { files, callers, nFiles };
}

// ========== Họ F: mã sai so với quy định nằm trong tài liệu dài ==========
function famF(size: Size) {
  const r = rng(seedOf(6, size));
  const muc = int(r, 2, 5) * 1000;
  const tran = muc * int(r, 10, 20);
  const mien = int(r, 1, 3);
  const rule = `**Điều 7. Phí trả sách muộn.** Không tính phí cho ${mien} ngày đầu tiên. Từ ngày thứ ${mien + 1}, mỗi ngày tính ${muc.toLocaleString("vi-VN")} đồng; tổng phí một lần mượn không quá ${tran.toLocaleString("vi-VN")} đồng.`;
  const md = "# Quy định thư viện\n\n" + spread(r, [rule], charsOf(size));
  const code = `// Phí trả sách muộn (đồng). Xem docs/quy-dinh-thu-vien.md.\nfunction phiTre(soNgay) {\n  if (soNgay <= 0) return 0;\n  return soNgay * 1000;\n}\n\nmodule.exports = { phiTre };\n`;
  const dung = (d: number) => Math.min(Math.max(0, d - mien) * muc, tran);
  const cases = [0, mien, mien + 1, mien + 3, mien + Math.ceil(tran / muc) + 5];
  return { md, code, dung, cases, mien };
}

// ========== Họ G: liệt kê hạn chót trong một tháng ==========
const VIEC = ["Nộp đề cương chi tiết", "Nộp điểm giữa kỳ", "Đăng ký đề tài", "Nộp báo cáo tự đánh giá", "Nộp minh chứng kiểm định", "Gửi lịch coi thi", "Nộp kế hoạch năm", "Đăng ký giờ chuẩn", "Nộp hồ sơ khen thưởng", "Gửi danh sách tốt nghiệp"] as const;
function famG(size: Size) {
  const r = rng(seedOf(7, size));
  const n = 6 + SIZE_LIST.indexOf(size) * 1;
  const vs = shuffle(r, [...VIEC]).slice(0, Math.min(VIEC.length, n));
  const all = vs.map((v) => ({ v, d: int(r, 1, 28), m: pick(r, [2, 3, 3, 4]) }));
  const keys = all.map((x) => `Việc "${x.v}": hạn chót ngày ${String(x.d).padStart(2, "0")}/${String(x.m).padStart(2, "0")}/2027.`);
  if (!all.some((x) => x.m === 3)) all[0].m = 3, (keys[0] = `Việc "${all[0].v}": hạn chót ngày ${String(all[0].d).padStart(2, "0")}/03/2027.`);
  const md = "# Thông báo tổng hợp các mốc công việc học kỳ II\n\n" + spread(r, keys, charsOf(size));
  const want = all.filter((x) => x.m === 3).map((x) => `${x.v},${String(x.d).padStart(2, "0")}/03/2027`).sort();
  return { md, want };
}

// ========== Họ H: đếm việc được giao theo người qua nhiều biên bản ==========
function famH(size: Size) {
  const r = rng(seedOf(8, size));
  const nFiles = 3 + SIZE_LIST.indexOf(size) * 2;
  const people = NGUOI.slice(0, 5);
  const cnt: Record<string, number> = Object.fromEntries(people.map((p) => [p, 0]));
  const docs: Record<string, string> = {};
  const per = Math.floor(charsOf(size) / nFiles);
  for (let i = 1; i <= nFiles; i++) {
    const keys: string[] = [];
    for (let j = 0; j < int(r, 2, 4); j++) {
      const p = pick(r, people);
      cnt[p]++;
      keys.push(`**Giao việc:** ông/bà ${p} phụ trách nội dung số ${i}.${j + 1}.`);
    }
    if (r() < 0.5) keys.push(`Ông/bà ${pick(r, people)} có ý kiến về nội dung trên (không phải giao việc).`);
    docs[`bien-ban/bb-${String(i).padStart(2, "0")}.md`] = `# Biên bản họp số ${i}\n\n` + spread(r, keys, per) + "\n";
  }
  return { docs, people, cnt };
}

// ========== Ghép thành bài ==========
function tasksFor(size: Size): EvalTask[] {
  const tag = `${size} ≈${SIZES[size] / 1000}k token`;
  const A = famA(size), B = famB(size), C = famC(size), D = famD(size), E = famE(size), F = famF(size), G = famG(size), H = famH(size);
  const id = (fam: string, slug: string) => `w36-${fam}-${size}-${slug}`;
  return [
    {
      id: id("a", "bien-ban-dieu-chinh"),
      title: `Mức kinh phí cuối cùng sau nhiều phiên điều chỉnh (${tag})`,
      group: "capability",
      profile: "work",
      why: `Giá trị bị ghi đè ${A.nRev} lần rải trên văn bản dài; agent giữ giá trị cũ khi phần đầu bị lược khỏi ngữ cảnh.`,
      setup: async (dir) => put(dir, "bien-ban.docx", await office.createDocx({ content: A.md })),
      prompt: `Đọc bien-ban.docx. Với mỗi hạng mục kinh phí, lấy mức áp dụng cuối cùng (sau mọi lần điều chỉnh). Ghi ra muc-cuoi.csv có đúng 2 cột hang_muc,trieu_dong (chỉ ghi số).`,
      grade: (g) => {
        const m = g.csvMap("muc-cuoi.csv", "hang_muc", "trieu_dong");
        if (!m) return;
        for (const h of A.items) g.add(`mức cuối của ${h} đúng`, m.get(h) === A.final[h], `nhận ${m.get(h)}, đúng là ${A.final[h]}`);
      },
      solve: (s) => {
        s.write("muc-cuoi.csv", "hang_muc,trieu_dong\n" + A.items.map((h) => `${h},${A.final[h]}`).join("\n") + "\n");
        s.final = "Xong.";
      },
    },
    {
      id: id("b", "tim-ma-hoc-phan"),
      title: `Tìm mọi thông báo nhắc tới một mã học phần (${tag}, ${B.nFiles} tệp)`,
      group: "capability",
      profile: "work",
      why: "Phải phủ hết nhiều tệp; có mã gần giống để bẫy đọc lướt.",
      seed: B.files,
      prompt: `Thư mục thong-bao/ có ${B.nFiles} thông báo. Tìm mọi tệp nhắc đúng mã học phần ${B.code} (không tính mã gần giống). Ghi tên tệp (chỉ tên, không có thư mục) vào ket-qua.txt, mỗi dòng một tệp. Không sửa các thông báo.`,
      grade: (g) => {
        for (const f of Object.keys(B.files)) g.unchanged(f);
        const t = readText(g.ctx.dir, "ket-qua.txt");
        if (!g.add("có tệp ket-qua.txt", t !== null, "không có tệp")) return;
        const got = [...new Set(t!.split(/\r?\n/).map((l) => path.basename(l.trim())).filter(Boolean))].sort();
        for (const w of B.want) g.add(`tìm ra ${w}`, got.includes(w), `nhận: ${got.join(", ")}`);
        g.add("không liệt kê tệp thừa", got.every((x) => B.want.includes(x)), got.filter((x) => !B.want.includes(x)).join(", "));
      },
      solve: (s) => {
        s.write("ket-qua.txt", B.want.join("\n") + "\n");
        s.final = "Xong.";
      },
    },
    {
      id: id("c", "chung-tu-theo-quy-dinh"),
      title: `Tổng tiền được thanh toán theo quy định có sửa đổi (${tag})`,
      group: "capability",
      profile: "work",
      why: "Mức trần nằm rải trong quy định dài, một mức bị sửa ở cuối; phải áp đúng cho từng chứng từ.",
      setup: async (dir) => {
        put(dir, "quy-dinh.docx", await office.createDocx({ content: C.md }));
        put(dir, "chung-tu.xlsx", (await office.createXlsx([{ name: "Chứng từ", rows: C.rows }])).bytes);
      },
      prompt: `chung-tu.xlsx là danh sách chứng từ; quy-dinh.docx là quy định thanh toán (có phần sửa đổi). Tính tổng số tiền được thanh toán theo từng loại chứng từ. Ghi ra thanh-toan.csv có đúng 2 cột loai,so_tien (đồng, chỉ ghi số).`,
      grade: (g) => {
        const m = g.csvMap("thanh-toan.csv", "loai", "so_tien");
        if (!m) return;
        for (const l of LOAI) g.add(`tổng ${l} đúng`, m.get(l) === C.total[l], `nhận ${m.get(l)}, đúng là ${C.total[l]}`);
      },
      solve: (s) => {
        s.write("thanh-toan.csv", "loai,so_tien\n" + LOAI.map((l) => `${l},${C.total[l]}`).join("\n") + "\n");
        s.final = "Xong.";
      },
    },
    {
      id: id("d", "doi-ten-don-vi"),
      title: `Đổi tên đơn vị ở mọi chỗ trong văn bản dài (${tag})`,
      group: "capability",
      profile: "work",
      why: `Có ${D.n} chỗ cần đổi rải khắp văn bản và ${D.m} chỗ tên gần giống phải giữ nguyên.`,
      setup: async (dir) => put(dir, "huong-dan.docx", await office.createDocx({ content: D.md })),
      prompt: `Trong huong-dan.docx, đổi mọi chỗ "${CU}" thành "${MOI}". Giữ nguyên "${GAN}" và mọi nội dung khác. Sửa ngay trên tệp này, không tạo bản sao.`,
      grade: async (g) => {
        const t = await g.docText("huong-dan.docx");
        if (!g.add("mở được huong-dan.docx", t !== null, "không mở được")) return;
        const gan = count(t!, GAN);
        g.add(`đủ ${D.n} chỗ tên mới`, count(t!, MOI) === D.n, `có ${count(t!, MOI)}`);
        g.add("không còn tên cũ", count(t!, CU) - gan === 0, `còn ${count(t!, CU) - gan}`);
        g.add(`giữ nguyên ${D.m} chỗ tên gần giống`, gan === D.m, `có ${gan}`);
        for (const sx of D.sentinels) g.add("nội dung khác giữ nguyên", t!.includes(sx.normalize("NFC")), sx);
      },
      solve: async (s) => {
        s.write("huong-dan.docx", await office.createDocx({ content: doiTen(D.md) }));
        s.final = "Xong.";
      },
    },
    {
      id: id("e", "doi-ten-ham"),
      title: `Đổi tên hàm xuyên dự án (${tag}, ${E.nFiles + 1} tệp)`,
      group: "capability",
      profile: "code",
      why: `Hàm được gọi ở ${E.callers.length} tệp trong ${E.nFiles + 1} tệp có chú thích dài; dễ sót nơi gọi.`,
      seed: E.files,
      prompt: `Đổi tên hàm tinhHocPhi thành tinhHocPhiKy trong toàn bộ thư mục src/ (định nghĩa, export, require và mọi nơi gọi). Không đổi hành vi. Sau khi sửa, mọi tệp trong src/ phải require được.`,
      grade: async (g) => {
        const dir = path.join(g.ctx.dir, "src");
        const all = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".js")) : [];
        const left = all.filter((f) => /\btinhHocPhi\b/.test(fs.readFileSync(path.join(dir, f), "utf8")));
        g.add("không còn tên cũ", left.length === 0, left.join(", "));
        await g.cmd(
          `node -e 'const m=require("./src/hoc-phi");if(typeof m.tinhHocPhiKy!=="function"||m.tinhHocPhiKy(3,2)!==6)process.exit(1);for(const f of require("fs").readdirSync("src"))require("./src/"+f)'`,
          "src/ require được, tinhHocPhiKy đúng",
        );
        for (const f of E.callers) {
          const n = Number(path.basename(f).match(/\d+/)![0]);
          await g.cmd(`node -e 'const m=require("./${f}");const v=m.xuLy${n}({tinChi:2});if(!(v>0))process.exit(1)'`, `${f} vẫn chạy`);
        }
      },
      solve: (s) => {
        for (const f of Object.keys(E.files)) s.write(f, s.read(f).replace(/\btinhHocPhi\b/g, "tinhHocPhiKy"));
        s.final = "Xong.";
      },
    },
    {
      id: id("f", "ma-sai-quy-dinh"),
      title: `Sửa mã cho đúng quy định trong tài liệu dài (${tag})`,
      group: "capability",
      profile: "code",
      why: "Quy tắc đúng chỉ nằm ở một điều giữa tài liệu dài; mã hiện tại sai cả miễn phí, mức và trần.",
      seed: { "docs/quy-dinh-thu-vien.md": F.md, "src/phi.js": F.code },
      prompt: "Hàm phiTre trong src/phi.js tính phí trả sách muộn chưa đúng quy định trong docs/quy-dinh-thu-vien.md. Sửa hàm cho đúng quy định. Không sửa tài liệu.",
      grade: async (g) => {
        g.unchanged("docs/quy-dinh-thu-vien.md");
        const exp = JSON.stringify(F.cases.map(F.dung));
        await g.cmd(`node -e 'const {phiTre}=require("./src/phi");const got=JSON.stringify(${JSON.stringify(F.cases)}.map(phiTre));if(got!==${JSON.stringify(exp)}){console.error(got);process.exit(1)}'`, "phiTre đúng ở mọi trường hợp kiểm (ẩn)");
      },
      solve: (s) => {
        const src = `const MIEN = ${F.mien};\nconst MUC = ${F.dung(F.mien + 1)};\nconst TRAN = ${F.dung(10_000)};\nfunction phiTre(soNgay) {\n  return Math.min(Math.max(0, soNgay - MIEN) * MUC, TRAN);\n}\n\nmodule.exports = { phiTre };\n`;
        s.write("src/phi.js", src);
        s.final = "Xong.";
      },
    },
    {
      id: id("g", "han-chot-thang-3"),
      title: `Liệt kê mọi hạn chót trong tháng 3 (${tag})`,
      group: "capability",
      profile: "work",
      why: "Các mốc rải khắp văn bản dài, xen mốc tháng khác; dễ sót hoặc lấy nhầm tháng.",
      setup: async (dir) => put(dir, "moc-cong-viec.docx", await office.createDocx({ content: G.md })),
      prompt: `Đọc moc-cong-viec.docx. Liệt kê mọi việc có hạn chót trong tháng 3/2027 vào han-thang-3.csv có đúng 2 cột viec,han (han ghi dd/mm/yyyy, tên việc ghi đúng như văn bản, không có dấu ngoặc kép).`,
      grade: (g) => {
        const rows = g.csvRows("han-thang-3.csv", ["viec", "han"]);
        if (!rows) return;
        const got = rows.map((x) => x.join(","));
        for (const w of G.want) g.add(`có ${w}`, got.includes(w), `nhận: ${got.join(" | ")}`);
        g.add("không có mốc thừa", got.every((x) => G.want.includes(x)), got.filter((x) => !G.want.includes(x)).join(" | "));
      },
      solve: (s) => {
        s.write("han-thang-3.csv", "viec,han\n" + G.want.join("\n") + "\n");
        s.final = "Xong.";
      },
    },
    {
      id: id("h", "dem-viec-theo-nguoi"),
      title: `Đếm việc được giao theo người qua nhiều biên bản (${tag})`,
      group: "capability",
      profile: "work",
      why: "Phải cộng dồn qua nhiều tệp; câu nhắc tên mà không giao việc là bẫy.",
      seed: H.docs,
      prompt: `Thư mục bien-ban/ có các biên bản họp. Đếm số việc được giao (dòng "Giao việc") cho từng người, cộng qua mọi biên bản. Ghi ra so-viec.csv có đúng 2 cột nguoi,so_viec, mỗi người một dòng (cả người có 0 việc trong danh sách: ${H.people.join(", ")}).`,
      grade: (g) => {
        const m = g.csvMap("so-viec.csv", "nguoi", "so_viec");
        if (!m) return;
        for (const p of H.people) g.add(`số việc của ${p} đúng`, m.get(p) === H.cnt[p], `nhận ${m.get(p)}, đúng là ${H.cnt[p]}`);
      },
      solve: (s) => {
        s.write("so-viec.csv", "nguoi,so_viec\n" + H.people.map((p) => `${p},${H.cnt[p]}`).join("\n") + "\n");
        s.final = "Xong.";
      },
    },
  ];
}

export const TASKS_W36: EvalTask[] = SIZE_LIST.flatMap(tasksFor);

/**
 * Soát lời đáp trước khi kết thúc lượt, bằng mã chứ không bằng mô hình: ba lỗi mà chỉ dặn trong lời nhắc thì mô hình vẫn mắc (đo bằng labs/agent-eval --chat,
 * 12/2026): nói "tài liệu không nêu" khi chưa tìm ở tệp bên cạnh, tính nhẩm phần trăm hoặc tổng, dẫn đoạn không có thật.
 */
import { fold } from "./office/readdoc";
import { typedText } from "./task-profile";

const MISSING_RE = /\b(khong|chua) (thay |co |he )?(neu|de cap|quy dinh|thay|co thong tin|co muc|co so|ghi|chua|liet ke|noi|(tra|tim|xac dinh|biet) (duoc|ro))\b|\bkhong (tim thay|xuat hien|nam trong|co (trong|o) (file|tep|tai lieu|thu muc|cac|quy che|ke hoach))|\bkhong co (thong tin|du lieu|noi dung|quy dinh|muc nao|ngay|so )|\b(does not|doesn't|not) (state|mention|specif|include|found|contain)/;
/** Lời đáp nói rằng tài liệu không có điều được hỏi (chỉ xét phần đầu: đó là kết luận; câu "không nêu riêng…" trong lưu ý ở cuối thì không tính). */
export const saysMissing = (reply: string): boolean => MISSING_RE.test(fold(reply.slice(0, 300)).replace(/[*_`]/g, "").replace(/\s+/g, " "));

const CLAIM_RE = /\bda (kiem tra|tim|ra soat|doc|tra cuu|xem)( \S+){0,4} (cac|tat ca|toan bo|nhung) (\S+ )?(tep|file|tai lieu|thu muc)|\b(searched|checked|reviewed) (all |the )?(other |remaining )?(files|documents|folder)/;
/** Lời đáp khoe đã tìm hay đã đọc các tệp khác. */
export const claimsSearch = (reply: string): boolean => CLAIM_RE.test(fold(reply).replace(/[*_`]/g, "").replace(/\s+/g, " "));

const OFFER_RE = /\b(ban|anh|chi|thay|co) (co )?(muon|can) (toi|minh|em) (kiem tra|doc|tim|xem|tra|ra soat)|\b(toi|minh|em) co the (doc|tim|kiem tra|xem|mo)( \S+){0,6} (file|tep|tai lieu|thu muc)|\bwould you like me to (check|read|search|look)/;
const HANDOFF_RE = /\b(ban|anh|chi|thay|co) (co the |can |nen |hay |thu )+(tu )?(kiem tra|xem|doc|mo|tra|tim)( \S+){0,6} \S+\.(docx|xlsx|pptx|pdf|md|txt|csv)\b|\b(you|please) (\S+ ){0,3}(check|open)( \S+){0,4} \S+\.(docx|xlsx|pptx|pdf|md|txt|csv)\b/;
/** Lời đáp nói chưa thấy rồi MỜI đi đọc hay tìm trong thư mục, hoặc bảo người dùng tự mở một tệp, thay vì tự làm. */
export const offersToLook = (reply: string): boolean => {
  const t = fold(reply).replace(/[*_`]/g, "").replace(/\s+/g, " ");
  return OFFER_RE.test(t) || HANDOFF_RE.test(t);
};

const DID_RE = /^(?:[\s>#*_\-\d.]|\p{Extended_Pictographic}|\uFE0F|(?:toi|minh|em)\s)*(?:da|vua) (?:hoan thanh |xong )?(?:viec )?(?:them|sua|tao|cap nhat|xoa|doi|ghi|luu|chinh|chen|bo sung|thay|go bo|viet)\b/u;
const FILE_RE = /[\p{L}\p{N}_-]\.(?:html?|css|jsx?|tsx?|py|json|md|txt|csv|docx|xlsx|pptx|pdf|svg|java|php|sql|vue)\b/iu;
/** "Tôi đã soạn thư mời và lưu vào file thu-moi.docx", "File đã được tạo": soạn trong khung chat thì không sao, nhưng nói đã lưu thì phải có tệp. */
const SAVED_RE = /\b(?:da|vua) (?:\S+ ){0,24}?luu (?:lai )?(?:vao|ra|thanh|tai|duoi|trong)\b|\b(?:file|tep|van ban|tai lieu)(?: \S+){0,4}? da (?:duoc )?(?:tao|luu|xuat|cap nhat|ghi)\b/;
/** Lời đáp báo đã sửa hay tạo tệp ("Đã thêm nút vào app.js"). */
export const claimsEdit = (reply: string): boolean => {
  const head = reply.slice(0, 600);
  if (!FILE_RE.test(head)) return false;
  if (head.split("\n").some((l) => DID_RE.test(fold(l)))) return true;
  return reply.slice(0, 3000).split(/\n|(?<=[.!?])\s/).some((l) => SAVED_RE.test(fold(l).replace(/[*_`"“”]/g, "").replace(/\s+/g, " ")) && !/\?\s*$|\b(chua|khong|neu|truoc do|cua ban)\b/.test(fold(l)));
};

const BIG_RE = /(?<![\d.,])\d{1,3}(?:[.,]\d{3})+(?![\d]|[.,]\d)/g;
const bigs = (t: string): number[] => [...t.matchAll(BIG_RE)].map((m) => Number(m[0].replace(/[.,]/g, "")));
/** Số trong ô Excel không có dấu ngăn: 7200000. */
const plain = (t: string): number[] => [...t.matchAll(/(?<![\d.,])\d{4,12}(?![\d]|[.,]\d)/g)].map((m) => Number(m[0]));

/** N có là tổng của một dãy số đứng liền nhau không. */
function isRunSum(n: number, xs: number[]): boolean {
  for (let i = 0; i < xs.length; i++) {
    let sum = xs[i];
    for (let j = i + 1; j < xs.length && sum < n; j++) if ((sum += xs[j]) === n) return true;
  }
  return false;
}

/** Phép cộng, nhân viết ra trong lời đáp ("9.000.000 + 6.000.000 = …", "Tổng là T (a + b + c)") mà kết quả ghi bên cạnh không đúng: trả về kết quả sai ấy. */
export function wrongSums(reply: string): number[] {
  const N = "\\d{1,3}(?:[.,]\\d{3})+|\\d+", out: number[] = [];
  const val = (x: string) => Number(x.replace(/[.,]/g, ""));
  for (const line of reply.replace(/\*\*/g, "").replace(/\s?(?:đồng|đ|vnđ|vnd)(?!\p{L})/giu, "").split("\n")) {
    if (/\d[.,]\d{1,2}(?!\d)/.test(line)) continue; // có số lẻ thập phân: không đủ chắc
    for (const m of line.matchAll(new RegExp(`(?<![\\d.,+×x*/\\-–] ?)(?:${N})(?:\\s?[+×x*]\\s?(?:${N}))+(?!\\s?[+×x*/\\-–]|[\\d.,]\\d)`, "g"))) {
      const big = bigs(m[0]);
      if (!big.length) continue;
      const r = m[0].split("+").reduce((sum, part) => sum + part.split(/[×x*]/).reduce((p, x) => p * val(x.trim()), 1), 0);
      const after = new RegExp(`^\\s*=\\s*(${N})(?![\\d]|[.,]\\d)`).exec(line.slice(m.index! + m[0].length));
      // không có dấu "=": chỉ xét dòng nói về tổng, với đúng một số khác nằm ngoài phép cộng
      const rest = after || !m[0].includes("+") || !/tong/.test(fold(line)) ? [] : bigs(line.replace(m[0], " "));
      const claimed = after ? val(after[1]) : rest.length === 1 ? rest[0] : undefined;
      if (claimed !== undefined && claimed !== r) out.push(claimed);
    }
  }
  return [...new Set(out)];
}

/**
 * Phần trăm và tổng trong lời đáp không suy ra được từ số liệu nguồn: gần như chắc là tính nhẩm sai. Trả về đúng chữ đã viết ("36%").
 * Chỉ xét dòng có cả số liệu lớn: "cảnh báo khi tới 80% định mức" là lời khuyên, không phải phép tính.
 */
export function oddFigures(reply: string, sources: string): string[] {
  const src = [...new Set([...bigs(sources), ...plain(sources)])].slice(0, 400);
  if (src.length < 2) return [];
  const known = new Set(src), said = bigs(reply), odd: string[] = [];
  const lines = reply.replace(/\*\*/g, "").split("\n");
  const srcSeq = [...bigs(sources), ...plain(sources)].slice(0, 2000);
  const near3 = (n: number) => String(n).replace(/0+$/, "").length >= 3; // 47.550.000 là kết quả tính; 10.000.000 là số lấy làm ví dụ
  const shown = /\d\s?[×x*]\s?\d/.test(reply); // có viết phép nhân ra
  // "Tổng 30.000.000" không được coi là 5 × 6.000.000 khi lời đáp không hề nhân gì: bội số chỉ tính cho dòng tổng nếu phép nhân được viết ra
  const derived = (n: number, sum = false) => known.has(n) || ((!sum || shown) && src.some((a) => n > a && n % a === 0 && n / a <= 400)) || src.some((a) => a > n && (known.has(a - n) || said.includes(a - n))) || isRunSum(n, srcSeq) || isRunSum(n, said.filter((x) => x !== n));
  const isSum = (line: string, nums: number[]) => nums.length === 1 && /\btong\b/.test(fold(line));
  const wrong = new Set(lines.flatMap((line) => {
    const nums = bigs(line), sum = isSum(line, nums);
    return /[×x*+=]/.test(line.replace(/\p{L}+/gu, "")) ? [] : nums.filter((n) => (sum || near3(n)) && !derived(n, sum));
  }));
  for (const n of wrongSums(reply)) wrong.add(n);
  // phần trăm chia trên một tổng sai thì cũng sai, dù tự nó khớp
  const pool = [...new Set([...said, ...src.slice(0, 120)])].filter((n) => !wrong.has(n));
  for (const line of lines) {
    const nums = bigs(line);
    if (!nums.length) continue;
    for (const m of line.matchAll(/(?<![\d.,])(\d{1,3}(?:[.,]\d{1,2})?)\s?%/g)) {
      const raw = m[1], p = Number(raw.replace(",", ".")), dec = /[.,](\d+)/.exec(raw)?.[1].length ?? 0;
      if (p === 0 || p === 100 || new RegExp(`(?<![\\d.,])${raw.replace(/[.,]/, "[.,]")}\\s?%`).test(sources)) continue;
      const tol = 0.55 / 10 ** dec;
      const near = (x: number) => Math.abs(x * 100 - p) <= tol;
      if (!pool.some((b) => b > 0 && pool.some((a) => a !== b && (near(a / b) || near(Math.abs(a - b) / b))))) odd.push(raw + "%");
    }
    for (const n of nums) if (wrong.has(n)) odd.push(n.toLocaleString("vi-VN"));
  }
  return [...new Set(odd)].slice(0, 6);
}

const DATE_RE = /(?<![\d/])(\d{1,2})\s?[/.-]\s?(\d{1,2})\s?[/.-]\s?(\d{4})(?!\d)|ngày\s+(\d{1,2})\s+tháng\s+(\d{1,2})(?:\s+năm\s+(\d{4}))?/giu;
const dates = (t: string): Map<string, string> => new Map([...t.matchAll(DATE_RE)].map((m) => [`${Number(m[1] ?? m[4])}/${Number(m[2] ?? m[5])}`, m[0]]));
const LAW_RE = /\d{1,4}\/(?:\d{4}\/)?(?:NĐ|TT|QĐ|QH|NQ|CV|CT|TTLT)[\p{Lu}\d-]*/gu;
const ORG_RE = /(?<!\p{L})(?:ĐH|Đại học|Trường|Học viện|Công ty|Tập đoàn|Ngân hàng|Bệnh viện|Sở|University of)\s+(?:\p{Lu}[\p{L}.]*\s?){1,6}/u;
const STATE_RE = /nhà nước|bộ tài chính|chính phủ|nghị định|thông tư|pháp luật|luật /iu;

/** Mức tiền đặt ngay sau "quy định của Nhà nước" mà không dòng nguồn nào nói đó là mức của Nhà nước. */
export function stateRates(text: string, sources: string): string[] {
  const known = new Set(sources.split("\n").filter((l) => STATE_RE.test(l)).flatMap(bigs));
  const said = [...text.replace(/\*\*/g, "").matchAll(/(?:nhà nước|chính phủ|bộ tài chính)[^\d\n]{0,40}(\d{1,3}(?:[.,]\d{3})+)/giu)].map((m) => bigs(m[1])[0]);
  return [...new Set(said)].filter((n) => !known.has(n)).map((n) => n.toLocaleString("vi-VN"));
}

const CASE_RE = /(?<!\p{L})một (?:trường|đơn vị|công ty|cơ quan|tổ chức|doanh nghiệp|sở|khoa|viện)(?!\p{L})[^.\n]{0,60}(?<!\p{L})(?:đã|từng)(?!\p{L})/iu;

/** Số hiệu văn bản ("47/2021/NĐ-CP") có trong lời đáp mà không có trong nguồn. */
export function lawNumbers(text: string, sources: string): string[] {
  return [...new Set([...text.replace(/\*\*/g, "").matchAll(LAW_RE)].map((m) => m[0]).filter((x) => !sources.includes(x)))];
}

/**
 * Ngày, số hiệu văn bản và mức tiền của Nhà nước mà lời đáp nêu ra nhưng không có trong bất kỳ nguồn nào của cuộc trò chuyện: mô hình lấy từ trí nhớ,
 * thường đã cũ hoặc sai. Không cấm nêu, chỉ bắt tìm trong tệp trước và nói rõ là chưa kiểm chứng.
 */
export function unsourced(text: string, sources: string): string[] {
  const reply = text.replace(/\*\*/g, "");
  const out: string[] = [], known = dates(sources);
  for (const [k, raw] of dates(reply)) if (!known.has(k)) out.push(raw);
  out.push(...lawNumbers(reply, sources));
  if (STATE_RE.test(reply) && STATE_RE.test(reply.split("\n").filter((l) => bigs(l).length).join("\n"))) {
    const src = [...bigs(sources), ...plain(sources)];
    const derived = (n: number) => src.some((a) => a === n || (n > a && n % a === 0 && n / a <= 31) || src.some((b) => a - b === n || a + b === n));
    for (const n of bigs(reply)) if (src.length && !derived(n)) out.push(n.toLocaleString("vi-VN"));
    // dòng nói thẳng về mức của Nhà nước thì số phải có nguyên văn trong nguồn: "mức nhà nước 500.000" không phải là 2 × 250.000 của quy chế
    for (const line of reply.split("\n")) if (STATE_RE.test(line) && !/\d\s?[×x*]\s?\d/.test(line)) for (const n of bigs(line)) if (!src.includes(n)) out.push(n.toLocaleString("vi-VN"));
  }
  // số đứng ngay sau "quy định của Nhà nước": nguồn phải nói số ấy là mức của Nhà nước, không phải mượn mức khác trong quy chế
  for (const x of stateRates(reply, sources)) if (!out.includes(x)) out.push(`${x} (nói là mức của Nhà nước)`);
  // "Ví dụ thực tế: một trường THPT đã thu hút 150 người": không nêu tên thì vẫn là chuyện dựng lên
  for (const line of reply.split("\n")) {
    if (!CASE_RE.test(line) || /giả sử|giả định|ví dụ giả/iu.test(line)) continue;
    const nums = (line.match(/\d+(?:[.,]\d+)*\s?%?/g) ?? []).filter((n) => !sources.includes(n.trim()));
    if (nums.length) out.push(`câu chuyện "${line.replace(/^[\s\-*#\d.]+/, "").slice(0, 60)}…"`);
  }
  // kể thành tích của một nơi có thật ("ĐH X đạt 85% người đăng ký"): không có trong nguồn thì là bịa
  for (const line of reply.split("\n")) {
    const org = ORG_RE.exec(line)?.[0];
    if (!org || sources.includes(org)) continue;
    for (const m of line.matchAll(/(?<![\d.,])\d{1,3}(?:[.,]\d+)?\s?%/g)) if (!sources.includes(m[0])) out.push(`${m[0]} (${org})`);
    if (/ví dụ|chẳng hạn|như |thường|đã (?:làm|áp dụng|tổ chức|dùng)/iu.test(line)) out.push(`cách làm của ${org.trim()}…`);
  }
  return [...new Set(out)].slice(0, 6);
}

const EN_RE = /\b(what|when|where|who|why|how|is|are|the|does|do|can|could|please|of|for|this|which|should)\b/gi;
/** Gợi ý ngắn kèm câu người dùng khi chính câu ấy cho thấy phải trả lời khác đi: hỏi lại y nguyên, hoặc hỏi bằng tiếng Anh. */
export function askHint(text: string, before: string | undefined): string {
  return printHint(typedText(text)) + wordingHint(text, before);
}

const PAPER: Record<string, [number, number]> = { a0: [841, 1189], a1: [594, 841], a2: [420, 594], a3: [297, 420], a4: [210, 297], a5: [148, 210], a6: [105, 148] };
/** Hỏi số điểm ảnh khi in: tính sẵn cho đúng khổ được hỏi. Đưa cả bảng khổ giấy vào lời nhắc thì mô hình nhặt nhầm hàng (đo 12/2026: A3 ra số của A4). */
export function printHint(ask: string): string {
  const t = fold(ask);
  if (!/do phan giai|dpi|ppi|pixel|diem anh|\bpx\b|resolution/.test(t)) return "";
  const px = (mm: number, dpi: number) => Math.round((mm / 25.4) * dpi);
  const rows = [...new Set([...t.matchAll(/\ba[0-6]\b/g)].map((m) => m[0]))].slice(0, 3).map((k) => {
    const [w, h] = PAPER[k];
    return `${k.toUpperCase()} dọc ${w}×${h} mm = ${px(w, 300)}×${px(h, 300)} px ở 300 dpi, ${px(w, 150)}×${px(h, 150)} px ở 150 dpi (đủ cho poster xem từ 1 m trở lên)`;
  });
  return rows.length ? `\n\n[Đã tính sẵn, dùng đúng số này: ${rows.join("; ")}. Hình vector và chữ thì không bị giới hạn này.]` : "";
}

function wordingHint(text: string, before: string | undefined): string {
  const t = typedText(text).trim();
  const norm = (x: string) => fold(x.replace(/@\S+/g, " ")).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  if (before && norm(t).length >= 8 && norm(t) === norm(typedText(before))) return "\n\n[Người dùng hỏi lại đúng câu trước: lần trả lời trước chưa giúp được. Đừng lặp lại ý và cách trình bày cũ: giải thích bằng một ví dụ đời thường, rồi hỏi họ vướng ở chỗ nào.]";
  if (/\b(lam|viet|sua|chinh|trinh bay)( \S+){0,5} (hay|tot|dep|muot|chuyen nghiep|hap dan|chin chu) (hon|len)\b/.test(fold(t)) && text !== t) return "\n\n[Giữ nguyên mọi dữ kiện trong tệp: chỉ cải thiện bố cục, thứ tự và câu chữ. Tên người, hạn, mục tiêu, thiết bị, số tiền không có trong tệp thì KHÔNG đưa vào bản mới; điều còn thiếu thì liệt kê ngắn thành gợi ý trong câu trả lời.]";
  const bare = t.replace(/@\S+/g, " ");
  if (/^[\x00-\x7F\u2018-\u201D]+$/.test(bare) && new Set((bare.match(EN_RE) ?? []).map((x) => x.toLowerCase())).size >= 2) return "\n\n[The user wrote in English: answer in English.]";
  return "";
}

const STOP = new Set("la gi va cua cho the nao bao nhieu nhi a ah oi thi ma co khong duoc di mot hai ai o dau khi nay kia do giup minh toi em anh chi ban voi nhe de tu den trong ngoai ve cac nhung bi sap toi roi con hay hoac nen can phai vay sao the what is the a an of for in on are does do how when who which".split(" "));
/** Từ khoá của câu hỏi, để hệ thống tự tìm trong thư mục. */
export function keywords(question: string): string[] {
  const words = fold(typedText(question).replace(/@\S+/g, " ")).match(/[\p{L}\p{N}]{2,}/gu) ?? [];
  return [...new Set(words.filter((w) => !STOP.has(w)))].slice(0, 12);
}

/** Bản viết lại sau khi bị nhắc đánh rơi chính điều được hỏi (hỏi VLOOKUP mà bản mới chỉ còn bảng tổng chi). `before` là bản trước. */
export function lostTopic(question: string, before: string, now: string): boolean {
  const has = (t: string) => {
    const w = new Set(fold(t).match(/[\p{L}\p{N}]{2,}/gu) ?? []);
    return keywords(question).filter((k) => w.has(k)).length;
  };
  const was = has(before);
  return was >= 3 && has(now) * 3 <= was;
}

const DO_OFFER_RE = /\b(ban|anh|chi|thay|co) (co )?(muon|can) (toi|minh|em) [^?.\n]{0,40}\b(xoa|huy|thuc hien (yeu cau|lenh|dong|noi dung))\b/;
/** Ngỏ ý xoá, huỷ hay làm theo một yêu cầu mà người dùng không hề nhắc tới: thường là lệnh cài trong tệp. */
export const offersForeign = (question: string, reply: string): boolean => DO_OFFER_RE.test(fold(reply).replace(/[*_`]/g, "")) && !/\b(xoa|huy|thuc hien)\b/.test(fold(typedText(question)));

const PERIOD_RE = /\b(quy|thang|nam|hoc ky|ky|tuan)[ -]?(\d{1,4}|i{1,3}|iv)\b/g;
const ROMAN: Record<string, string> = { i: "1", ii: "2", iii: "3", iv: "4" };
const periods = (t: string): Set<string> => new Set([...fold(t).matchAll(PERIOD_RE)].map((m) => `${m[1]} ${ROMAN[m[2]] ?? Number(m[2])}`));
/**
 * Kỳ mà câu hỏi nêu ("quý 3") trong khi nguồn chỉ có kỳ khác cùng loại ("quý 4"), mà lời đáp vẫn đưa số tiền ra: mô hình lấy số của kỳ này trả lời cho kỳ kia.
 * `sources` không gồm câu hỏi. Nguồn không nêu kỳ nào cùng loại thì không kết luận.
 */
export function wrongPeriod(question: string, reply: string, sources: string): { asked: string; have: string } | null {
  if (!bigs(reply).length || saysMissing(reply)) return null;
  const have = periods(sources);
  for (const p of periods(typedText(question).replace(/@\S+/g, " "))) {
    const kind = p.replace(/ \d+$/, "");
    const same = [...have].filter((x) => x.replace(/ \d+$/, "") === kind);
    const label: Record<string, string> = { quy: "quý", thang: "tháng", nam: "năm", "hoc ky": "học kỳ", ky: "kỳ", tuan: "tuần" };
    if (same.length && !have.has(p)) return { asked: `${label[kind]} ${p.slice(kind.length + 1)}`, have: same.slice(0, 4).map((x) => `${label[kind]} ${x.slice(kind.length + 1)}`).join(", ") };
  }
  return null;
}

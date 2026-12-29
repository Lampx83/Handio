/**
 * Soát lời đáp trước khi kết thúc lượt, bằng mã chứ không bằng mô hình: ba lỗi mà chỉ dặn trong lời nhắc thì mô hình vẫn mắc (đo bằng labs/agent-eval --chat,
 * 12/2026): nói "tài liệu không nêu" khi chưa tìm ở tệp bên cạnh, tính nhẩm phần trăm hoặc tổng, dẫn đoạn không có thật.
 */
import { fold } from "./office/readdoc";
import { typedText } from "./task-profile";

const MISSING_RE = /\b(khong|chua) (thay |co |he )?(neu|de cap|quy dinh|thay|co thong tin|co muc|co so|ghi|chua|liet ke|noi)\b|\bkhong co (thong tin|du lieu|noi dung|quy dinh|muc nao|ngay|so )|\b(does not|doesn't|not) (state|mention|specif|include|found|contain)/;
/** Lời đáp nói rằng tài liệu không có điều được hỏi (chỉ xét phần đầu: đó là kết luận). */
export const saysMissing = (reply: string): boolean => MISSING_RE.test(fold(reply.slice(0, 900)).replace(/[*_`]/g, "").replace(/\s+/g, " "));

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

/**
 * Phần trăm và tổng trong lời đáp không suy ra được từ số liệu nguồn: gần như chắc là tính nhẩm sai. Trả về đúng chữ đã viết ("36%").
 * Chỉ xét dòng có cả số liệu lớn: "cảnh báo khi tới 80% định mức" là lời khuyên, không phải phép tính.
 */
export function oddFigures(reply: string, sources: string): string[] {
  const src = [...new Set([...bigs(sources), ...plain(sources)])].slice(0, 400);
  if (src.length < 2) return [];
  const known = new Set(src), said = bigs(reply), odd: string[] = [];
  const pool = [...new Set([...said, ...src.slice(0, 120)])];
  const srcSeq = [...bigs(sources), ...plain(sources)].slice(0, 2000);
  for (const line of reply.split("\n")) {
    const nums = bigs(line);
    if (!nums.length) continue;
    for (const m of line.matchAll(/(?<![\d.,])(\d{1,3}(?:[.,]\d{1,2})?)\s?%/g)) {
      const raw = m[1], p = Number(raw.replace(",", ".")), dec = /[.,](\d+)/.exec(raw)?.[1].length ?? 0;
      if (p === 0 || p === 100 || new RegExp(`(?<![\\d.,])${raw.replace(/[.,]/, "[.,]")}\\s?%`).test(sources)) continue;
      const tol = 0.55 / 10 ** dec;
      const near = (x: number) => Math.abs(x * 100 - p) <= tol;
      if (!pool.some((b) => b > 0 && pool.some((a) => a !== b && (near(a / b) || near(Math.abs(a - b) / b))))) odd.push(raw + "%");
    }
    if (nums.length === 1 && !known.has(nums[0]) && /\btong\b/.test(fold(line)) && !/[×x*+=]/.test(line.replace(/\p{L}+/gu, "")) && !isRunSum(nums[0], srcSeq) && !isRunSum(nums[0], said.filter((x) => x !== nums[0])))
      odd.push(nums[0].toLocaleString("vi-VN"));
  }
  return [...new Set(odd)].slice(0, 6);
}

const DATE_RE = /(?<![\d/])(\d{1,2})\s?[/.-]\s?(\d{1,2})\s?[/.-]\s?(\d{4})(?!\d)|ngày\s+(\d{1,2})\s+tháng\s+(\d{1,2})(?:\s+năm\s+(\d{4}))?/giu;
const dates = (t: string): Map<string, string> => new Map([...t.matchAll(DATE_RE)].map((m) => [`${Number(m[1] ?? m[4])}/${Number(m[2] ?? m[5])}`, m[0]]));
const LAW_RE = /\d{1,4}\/(?:\d{4}\/)?(?:NĐ|TT|QĐ|QH|NQ|CV|CT|TTLT)[\p{Lu}\d-]*/gu;
const STATE_RE = /nhà nước|bộ tài chính|chính phủ|nghị định|thông tư|pháp luật|luật /iu;

/**
 * Ngày, số hiệu văn bản và mức tiền của Nhà nước mà lời đáp nêu ra nhưng không có trong bất kỳ nguồn nào của cuộc trò chuyện: mô hình lấy từ trí nhớ,
 * thường đã cũ hoặc sai. Không cấm nêu, chỉ bắt tìm trong tệp trước và nói rõ là chưa kiểm chứng.
 */
export function unsourced(reply: string, sources: string): string[] {
  const out: string[] = [], known = dates(sources);
  for (const [k, raw] of dates(reply)) if (!known.has(k)) out.push(raw);
  for (const m of reply.matchAll(LAW_RE)) if (!sources.includes(m[0])) out.push(m[0]);
  if (STATE_RE.test(reply) && STATE_RE.test(reply.split("\n").filter((l) => bigs(l).length).join("\n"))) {
    const src = [...bigs(sources), ...plain(sources)];
    const derived = (n: number) => src.some((a) => a === n || (n > a && n % a === 0 && n / a <= 31) || src.some((b) => a - b === n || a + b === n));
    for (const n of bigs(reply)) if (src.length && !derived(n)) out.push(n.toLocaleString("vi-VN"));
  }
  return [...new Set(out)].slice(0, 6);
}

const EN_RE = /\b(what|when|where|who|why|how|is|are|the|does|do|can|could|please|of|for|this|which|should)\b/gi;
/** Gợi ý ngắn kèm câu người dùng khi chính câu ấy cho thấy phải trả lời khác đi: hỏi lại y nguyên, hoặc hỏi bằng tiếng Anh. */
export function askHint(text: string, before: string | undefined): string {
  const t = typedText(text).trim();
  const norm = (x: string) => fold(x.replace(/@\S+/g, " ")).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  if (before && norm(t).length >= 8 && norm(t) === norm(typedText(before))) return "\n\n[Người dùng hỏi lại đúng câu trước: lần trả lời trước chưa giúp được. Đừng lặp lại ý và cách trình bày cũ: giải thích bằng một ví dụ đời thường, rồi hỏi họ vướng ở chỗ nào.]";
  const bare = t.replace(/@\S+/g, " ");
  if (/^[\x00-\x7F\u2018-\u201D]+$/.test(bare) && new Set((bare.match(EN_RE) ?? []).map((x) => x.toLowerCase())).size >= 2) return "\n\n[The user wrote in English: answer in English.]";
  return "";
}

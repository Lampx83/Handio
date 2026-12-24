/**
 * Tính tổng, trung bình, đếm, nhỏ nhất, lớn nhất theo nhóm và điều kiện trên một bảng. Mô hình ngôn ngữ cộng nhẩm hàng chục số là sai
 * (bộ đo: tổng 20 số sai 2/3 lần mà vẫn báo đã kiểm tra), nên mọi con số tổng hợp phải do mã tính.
 */
import { fold } from "./readdoc";

export type Agg = "sum" | "avg" | "count" | "min" | "max";
export type WhereOp = "=" | "!=" | ">" | ">=" | "<" | "<=" | "contains";
export interface StatsQuery {
  group_by?: string[];
  values: { column?: string; agg: Agg }[];
  where?: { column: string; op: WhereOp; value: string | number }[];
  sort?: "asc" | "desc";
  limit?: number;
}
export interface StatsResult {
  headers: string[];
  rows: string[][];
  total: string[] | null;
  /** Số dòng dữ liệu khớp điều kiện / tổng số dòng. */
  matched: number;
  all: number;
  groups: number;
  notes: string[];
}

const AGGS: Agg[] = ["sum", "avg", "count", "min", "max"];
const OPS: WhereOp[] = ["=", "!=", ">", ">=", "<", "<=", "contains"];
const LABEL: Record<Agg, string> = { sum: "tổng", avg: "trung bình", count: "số dòng", min: "nhỏ nhất", max: "lớn nhất" };
const key = (s: unknown): string => fold(String(s ?? "")).replace(/[\s_]+/g, " ").trim();
/** So GIÁ TRỊ: chỉ bỏ qua hoa thường và khoảng trắng. Không bỏ dấu: "Hùng" và "Hưng" là hai người. */
const val = (s: unknown): string => String(s ?? "").normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();
/** Nhãn chắc chắn là dòng tổng khi chỉ có một trong cột. */
const TOTAL_RE = /^(tổng|tổng số|tổng cộng|total|grand total)\s*:?$/iu;
/** Nhãn CÓ THỂ là dòng tổng ("Cộng nhóm A", "Tổng tiền") nhưng cũng có thể là dữ liệu ("Tổng công ty", loại "Cộng"/"Trừ"): chỉ loại khi khớp số. */
const MAYBE_RE = /^(tổng|cộng|total|grand total|sum)(?![\p{L}\p{N}])/iu;
/** Bỏ sai số dấu phẩy động (0,1 + 0,2) mà không làm tròn dữ liệu thật. */
const num = (n: number): string => String(Number(n.toPrecision(14)));

/** Số kiểu Việt (1.234,5) hay quốc tế (1,234.5)? Xét cả cột: một ô "1.234" đứng một mình thì mơ hồ. */
export function columnLocale(cells: string[]): "vi" | "en" {
  let vi = 0;
  let en = 0;
  for (const c of cells) {
    const t = c.replace(/[\s₫đ%]/gi, "");
    if (/^-?\d{1,3}(\.\d{3}){2,}(,\d+)?$|^-?\d{1,3}(\.\d{3})+,\d+$|^-?\d+,(\d{1,2}|\d{4,})$/.test(t)) vi++;
    else if (/^-?\d{1,3}(,\d{3}){2,}(\.\d+)?$|^-?\d{1,3}(,\d{3})+\.\d+$|^-?\d+\.(\d{1,2}|\d{4,})$/.test(t)) en++;
  }
  if (vi || en) return vi >= en ? "vi" : "en";
  return cells.some((c) => /^-?\d{1,3},\d{3}$/.test(c.trim())) ? "en" : "vi";
}

export function toNumber(cell: string, loc: "vi" | "en"): number | null {
  let t = cell.replace(/(vnđ|vnd|đồng|₫|đ|%)\s*$/i, "").replace(/[\s\u00a0]/g, "");
  t = loc === "vi" ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, "");
  return /^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(t) ? Number(t) : null;
}

/** `typed`: ô đã là số thật (Excel) nên dấu chấm luôn là dấu thập phân. */
export function tableStats(table: string[][], q: StatsQuery, typed = false): StatsResult {
  if (!Array.isArray(q.values) || !q.values.length) throw new Error("Thiếu values: cần ít nhất một phép tính, ví dụ [{column:'so_tien', agg:'sum'}].");
  for (const v of q.values) {
    if (!AGGS.includes(v?.agg)) throw new Error(`agg không hợp lệ “${String(v?.agg)}” (dùng ${AGGS.join(", ")}).`);
    if (!v.column && v.agg !== "count") throw new Error(`Phép ${v.agg} cần có column.`);
  }
  const where = q.where ?? [];
  for (const w of where) if (!OPS.includes(w?.op)) throw new Error(`op không hợp lệ “${String(w?.op)}” (dùng ${OPS.join(", ")}).`);
  const wanted = [...(q.group_by ?? []), ...q.values.map((v) => v.column).filter((c): c is string => !!c), ...where.map((w) => w.column)].map(key);
  // dòng tiêu đề cột: dòng đầu tiên chứa đủ các cột được hỏi (bảng Excel hay có tên bảng, ngày lập ở trên)
  const hi = table.slice(0, 20).findIndex((r) => wanted.every((w) => r.some((c) => key(c) === w)));
  if (hi < 0) {
    const head = table.slice(0, 20).find((r) => r.filter((c) => c.trim()).length >= Math.min(2, Math.max(...table.slice(0, 20).map((x) => x.length)))) ?? table[0] ?? [];
    const have = head.map((c) => c.trim()).filter(Boolean);
    const miss = [...(q.group_by ?? []), ...q.values.map((v) => v.column ?? ""), ...where.map((w) => w.column)].filter((c) => c && !have.some((h) => key(h) === key(c)));
    throw new Error(`Không có cột ${miss.map((m) => `“${m}”`).join(", ") || "được hỏi"}. Các cột đang có: ${have.join(", ")}.`);
  }
  const headers = table[hi].map((c) => c.trim());
  const at = (c: string): number => {
    const exact = headers.findIndex((h) => val(h) === val(c)); // "Mục thu" và "Mức thu" là hai cột: đúng dấu trước, không có mới bỏ dấu
    if (exact >= 0) return exact;
    const near = headers.map((h, i) => (key(h) === key(c) ? i : -1)).filter((i) => i >= 0);
    if (new Set(near.map((i) => val(headers[i]))).size > 1) throw new Error(`Tên cột “${c}” khớp nhiều cột: ${near.map((i) => headers[i]).join(", ")}. Hãy ghi đúng dấu.`);
    return near[0] ?? -1;
  };
  const filled = table.slice(hi + 1).filter((r) => r.some((c) => (c ?? "").trim() !== ""));
  const cell = (r: string[], i: number): string => (r[i] ?? "").trim();
  const locs = new Map<number, "vi" | "en">();
  const loc = (i: number): "vi" | "en" => {
    if (typed) return "en";
    if (!locs.has(i)) locs.set(i, columnLocale(filled.map((r) => cell(r, i))));
    return locs.get(i)!;
  };
  const askedTotal = where.some((w) => (w.op === "=" || w.op === "contains") && MAYBE_RE.test(String(w.value).normalize("NFC").trim()));
  const labelAt = (r: string[], re: RegExp): number => r.findIndex((c) => re.test((c ?? "").normalize("NFC").trim()));
  const labelOf = (r: string[]): string => cell(r, labelAt(r, MAYBE_RE));
  const totals = new Set<string[]>();
  if (!askedTotal) {
    const asked = q.values.filter((v) => v.column && v.agg !== "count").map((v) => at(v.column!));
    const cols = asked.length ? asked : headers.map((_, i) => i);
    let since: string[][] = []; // các dòng từ sau dòng tổng gần nhất
    const all: string[][] = [];
    const fits = (r: string[], above: string[][]): boolean =>
      above.length > 1 &&
      cols.some((i) => {
        const n = toNumber(cell(r, i), loc(i));
        const s = above.reduce((a, x) => a + (toNumber(cell(x, i), loc(i)) ?? 0), 0);
        return !!n && Math.abs(n - s) <= Math.max(1e-6, Math.abs(s) * 1e-9);
      });
    for (const r of filled) {
      const i = labelAt(r, TOTAL_RE);
      const sure = i >= 0 && filled.filter((x) => val(cell(x, i)) === val(cell(r, i))).length === 1;
      if (sure || (labelAt(r, MAYBE_RE) >= 0 && (fits(r, since) || fits(r, all)))) {
        totals.add(r);
        since = [];
      } else {
        since.push(r);
        all.push(r);
      }
    }
  }
  const data = filled.filter((r) => !totals.has(r));
  const test = (r: string[], w: NonNullable<StatsQuery["where"]>[number]): boolean => {
    const i = at(w.column);
    const raw = cell(r, i);
    if (w.op === "contains") return val(raw).includes(val(w.value));
    const a = toNumber(raw, loc(i));
    const b = typeof w.value === "number" ? w.value : toNumber(String(w.value), /^-?\d+\.\d+$/.test(String(w.value).trim()) ? "en" : loc(i));
    if (w.op === "=" || w.op === "!=") return (a !== null && b !== null ? a === b : val(raw) === val(w.value)) === (w.op === "=");
    // ngày yyyy-mm-dd so theo chữ được; còn lại phải là số
    const iso = /^\d{4}-\d{2}(-\d{2})?/;
    const [x, y]: [number | string, number | string] | [null, null] = a !== null && b !== null ? [a, b] : iso.test(raw) && iso.test(String(w.value)) ? [raw, String(w.value)] : [null, null];
    if (x === null || y === null) return false;
    return w.op === ">" ? x > y : w.op === ">=" ? x >= y : w.op === "<" ? x < y : x <= y;
  };
  const rows = data.filter((r) => where.every((w) => test(r, w)));
  const gi = (q.group_by ?? []).map(at);
  const groups = new Map<string, { label: string[]; rows: string[][] }>();
  for (const r of rows) {
    const label = gi.map((i) => cell(r, i) || "(trống)");
    const k = label.map(val).join("\u0001");
    const g = groups.get(k);
    if (g) g.rows.push(r);
    else groups.set(k, { label, rows: [r] });
  }
  const calc = (rs: string[][], v: StatsQuery["values"][number]): number | null => {
    if (!v.column) return rs.length;
    const i = at(v.column);
    if (v.agg === "count") return rs.filter((r) => cell(r, i) !== "").length;
    const ns = rs.map((r) => toNumber(cell(r, i), loc(i))).filter((n): n is number => n !== null);
    if (!ns.length) return v.agg === "sum" ? 0 : null;
    const s = ns.reduce((a, b) => a + b, 0);
    return v.agg === "sum" ? s : v.agg === "avg" ? s / ns.length : v.agg === "min" ? ns.reduce((a, b) => Math.min(a, b)) : ns.reduce((a, b) => Math.max(a, b));
  };
  const show = (n: number | null): string => (n === null ? "(không có số)" : num(n));
  let list = [...groups.values()].map((g) => ({ label: g.label, vals: q.values.map((v) => calc(g.rows, v)) }));
  if (q.sort) list.sort((a, b) => ((a.vals[0] ?? -Infinity) - (b.vals[0] ?? -Infinity)) * (q.sort === "asc" ? 1 : -1));
  const nGroups = list.length;
  if (gi.length) list = list.slice(0, Math.max(1, Math.min(Math.floor(Number(q.limit) || 200), 200)));
  const notes: string[] = [];
  const names = (list: string[][]) => [...new Set(list.map(labelOf))].slice(0, 4).map((x) => `“${x}”`).join(", ");
  if (totals.size) notes.push(`Đã bỏ ${totals.size} dòng tổng có sẵn trong bảng (${names([...totals])}) để không cộng trùng.`);
  const unsure = askedTotal ? [] : rows.filter((r) => labelAt(r, MAYBE_RE) >= 0);
  if (unsure.length) notes.push(`⚠ ${unsure.length} dòng có nhãn ${names(unsure)} vẫn được tính vì không chắc là dòng tổng. Nếu đó là dòng tổng thì loại bằng where (op "!=").`);
  if (!rows.length && data.length)
    for (const w of where.filter((x) => x.op === "=" || x.op === "contains")) {
      const seen = [...new Set(data.map((r) => cell(r, at(w.column))).filter(Boolean))];
      if (!data.some((r) => test(r, w))) notes.push(`Không có dòng nào có ${w.column} ${w.op} “${w.value}”. Các giá trị đang có: ${seen.slice(0, 12).join(", ")}${seen.length > 12 ? "…" : ""}.`);
    }
  for (const i of new Set(q.values.filter((v) => v.column && v.agg !== "count").map((v) => at(v.column!)))) {
    const cells = rows.map((r) => cell(r, i));
    const empty = cells.filter((c) => c === "").length;
    const bad = cells.filter((c) => c !== "" && toNumber(c, loc(i)) === null);
    if (empty) notes.push(`Cột ${headers[i]}: bỏ qua ${empty} ô trống.`);
    if (bad.length) notes.push(`Cột ${headers[i]}: bỏ qua ${bad.length} ô không phải số (ví dụ “${bad[0].slice(0, 40)}”).`);
    if (!typed && loc(i) === "vi" && cells.some((c) => /^\-?\d{1,3}(\.\d{3})+$/.test(c))) notes.push(`Cột ${headers[i]}: dấu chấm được hiểu là phân cách hàng nghìn.`);
  }
  const vh = q.values.map((v) => `${LABEL[v.agg]}${v.column ? ` ${headers[at(v.column)]}` : ""}`);
  return {
    headers: [...gi.map((i) => headers[i]), ...vh],
    rows: gi.length ? list.map((g) => [...g.label, ...g.vals.map(show)]) : [],
    total: [...(gi.length ? ["TẤT CẢ", ...gi.slice(1).map(() => "")] : []), ...q.values.map((v) => show(calc(rows, v)))],
    matched: rows.length,
    all: data.length,
    groups: nGroups,
    notes,
  };
}

export function formatStats(r: StatsResult): string {
  const lines = [r.headers.join(" | "), ...r.rows.map((x) => x.join(" | ")), ...(r.total ? [r.total.join(" | ")] : [])];
  if (r.groups > r.rows.length && r.rows.length) lines.push(`… (hiện ${r.rows.length}/${r.groups} nhóm; dòng TẤT CẢ tính trên mọi nhóm)`);
  return `Đã tính trên ${r.matched}/${r.all} dòng dữ liệu. Số dưới đây do máy tính, dùng nguyên, không tính lại.\n${lines.join("\n")}${r.notes.length ? "\n" + r.notes.join("\n") : ""}`;
}

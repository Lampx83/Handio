import { colorHex } from "./colors";
import { cellText, decodeXml, encodeXml, loadZip, paragraphText, pieces, type Piece } from "./docx-read";
import { splitCells } from "./mdblocks";

/**
 * Sửa tài liệu Word CÓ SẴN theo từng đoạn (số đoạn ¶N lấy từ read_document): thay chữ cả đoạn, xoá, chèn đoạn/bảng, định dạng
 * (đậm, nghiêng, gạch chân, màu, cỡ, phông, nền chữ, căn lề), sửa bảng (ô, thêm/xoá hàng). Giữ nguyên phần còn lại của tệp.
 * Số đoạn/bảng theo tài liệu TRƯỚC lần gọi này.
 */
export interface DocxFormat {
  /** Số đoạn, danh sách số đoạn, "all" (mọi đoạn) hoặc "headings" (mọi tiêu đề). */
  para?: number | number[] | "all" | "headings";
  /** Chỉ định dạng các đoạn có chứa chuỗi này. */
  match?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  color?: string;
  /** Màu nền của chữ. */
  shade?: string;
  size?: number;
  font?: string;
  align?: "left" | "center" | "right" | "justify";
}

export interface DocxEditOptions {
  replace_paragraph?: { para: number; text: string }[];
  delete?: number[];
  insert_after?: { para: number; text: string; style?: "normal" | "heading1" | "heading2" | "heading3" | "bullet" | "numbered"; bold?: boolean; italic?: boolean; align?: DocxFormat["align"] }[];
  format?: DocxFormat[];
  table?: { table: number; op: "set_cell" | "add_row" | "delete_row"; row: number; col?: number; text?: string; cells?: string[] }[];
}

export interface DocxEditResult {
  bytes: Uint8Array;
  changes: string[];
  /** Nội dung đã đúng như yêu cầu từ trước: không có gì để ghi. */
  unchanged: boolean;
  /** Có chèn hoặc xoá: số ¶ đã đổi. */
  renumbered: boolean;
}

interface Seg {
  kind: "p" | "tbl";
  start: number;
  end: number;
  /** Đoạn (¶) đầu và cuối mà phần tử này chiếm trong read_document; 0 = không chiếm (đoạn trống). */
  b1: number;
  b2: number;
  tbl: number;
}

const blank = (s: string) => !s.trim();

function segments(body: string): Seg[] {
  const out: Seg[] = [];
  let i = 0;
  let block = 0;
  let tbl = 0;
  while (i < body.length) {
    const t = Math.min(...[body.indexOf("<w:tbl>", i), body.indexOf("<w:tbl ", i)].filter((x) => x >= 0), Infinity);
    const pm = /<w:p[\s>/]/g;
    pm.lastIndex = i;
    const pRes = pm.exec(body);
    const pStart = pRes ? pRes.index : -1;
    if (t === Infinity && pStart < 0) break;
    if (t !== Infinity && (pStart < 0 || t < pStart)) {
      let depth = 0;
      const re = /<w:tbl[\s>]|<\/w:tbl>/g;
      re.lastIndex = t;
      let m: RegExpExecArray | null;
      let end = body.length;
      while ((m = re.exec(body))) {
        depth += m[0].startsWith("</") ? -1 : 1;
        if (depth === 0) {
          end = m.index + m[0].length;
          break;
        }
      }
      const hasText = /<w:t[\s>]/.test(body.slice(t, end));
      out.push({ kind: "tbl", start: t, end, b1: hasText ? ++block : 0, b2: hasText ? block : 0, tbl: ++tbl });
      i = end;
    } else {
      const self = /^<w:p\s*\/>/.exec(body.slice(pStart));
      const end = self ? pStart + self[0].length : (() => { const c = body.indexOf("</w:p>", pStart); return c < 0 ? body.length : c + 6; })();
      const text = self ? "" : paragraphText(body.slice(pStart, end));
      const lines = text.split("\n").filter((l) => !blank(l)).length;
      out.push({ kind: "p", start: pStart, end, b1: lines ? block + 1 : 0, b2: lines ? block + lines : 0, tbl: 0 });
      block += lines;
      i = end;
    }
  }
  return out;
}

/** pPr của chính đoạn này (không lấy pPr trong pPrChange hay trong hộp chữ nằm sâu hơn). */
const pPrOf = (p: string): string => {
  const at = pieces(p, "pPr")[0];
  return at && /^<w:p(?:\s[^>]*)?>\s*$/.test(p.slice(0, at.start)) ? at.xml : "";
};
const firstRPr = (p: string): string => /<w:r\b[^>]*>\s*(<w:rPr>[\s\S]*?<\/w:rPr>)/.exec(p)?.[1] ?? "";
/** Một đoạn chữ; `**đậm**` kiểu Markdown (mô hình chép từ read_document) thành chữ đậm thật, không để lọt dấu sao vào văn bản. */
const run = (text: string, rPr: string): string =>
  text
    .split(/(\*\*[^\s*](?:[^*\n]*[^\s*])?\*\*)/)
    .filter(Boolean)
    .map((t) => (/^\*\*.+\*\*$/.test(t) ? `<w:r>${addRPr(rPr, { bold: true })}<w:t xml:space="preserve">${encodeXml(t.slice(2, -2))}</w:t></w:r>` : `<w:r>${rPr}<w:t xml:space="preserve">${encodeXml(t)}</w:t></w:r>`))
    .join("");
/** Dấu đầu dòng kiểu Markdown: "## Mục" → tiêu đề cấp 2, "- ý" → gạch đầu dòng. */
function mdMark(line: string): { text: string; style?: "heading1" | "heading2" | "heading3" | "bullet" } {
  const h = /^\s*(#{1,6})\s+(.*)$/.exec(line);
  if (h) return { text: h[2], style: `heading${Math.min(3, h[1].length)}` as "heading1" };
  const b = /^\s*[-•]\s+(.*)$/.exec(line);
  return b ? { text: b[1], style: "bullet" } : { text: line };
}
/** Các hàng của một bảng Markdown; chỉ bỏ dòng kẻ |---| ngay dưới hàng đầu (hàng trống và hàng "-" là dữ liệu). */
const mdRows = (text: string): string[][] =>
  text
    .split("\n")
    .filter((l) => /\|/.test(l))
    .map(splitCells)
    .filter((r, i) => i !== 1 || !r.every((c) => /^:?-{2,}:?$/.test(c)));
const para = (text: string, pPr: string, rPr: string): string => `<w:p>${pPr}${text ? run(text, rPr) : ""}</w:p>`;

function withChild(xml: string, tag: "pPr" | "rPr", child: string, key: string): string {
  const open = `<w:${tag}>`;
  const re = new RegExp(`<${key}\\b[^>]*/>|<${key}\\b[^>]*>[\\s\\S]*?</${key}>`);
  if (xml.startsWith(open)) {
    const inner = xml.slice(open.length, -`</w:${tag}>`.length).replace(re, "");
    return `${open}${inner}${child}</w:${tag}>`;
  }
  if (/^<w:pPr\s*\/>$/.test(xml)) return `<w:pPr>${child}</w:pPr>`;
  return `${open}${child}</w:${tag}>`;
}

function addRPr(rpr: string, f: DocxFormat & { colorHex?: string; shadeHex?: string }): string {
  let r = rpr;
  const put = (key: string, child: string) => (r = withChild(r || "<w:rPr></w:rPr>", "rPr", child, key));
  if (f.bold !== undefined) put("w:b", f.bold ? "<w:b/><w:bCs/>" : '<w:b w:val="0"/><w:bCs w:val="0"/>');
  if (f.italic !== undefined) put("w:i", f.italic ? "<w:i/><w:iCs/>" : '<w:i w:val="0"/><w:iCs w:val="0"/>');
  if (f.underline !== undefined) put("w:u", f.underline ? '<w:u w:val="single"/>' : '<w:u w:val="none"/>');
  if (f.colorHex) put("w:color", `<w:color w:val="${f.colorHex}"/>`);
  if (f.size !== undefined) {
    const hp = Math.round(Math.min(400, Math.max(4, f.size)) * 2);
    put("w:sz", `<w:sz w:val="${hp}"/><w:szCs w:val="${hp}"/>`);
  }
  if (f.font) {
    const n = encodeXml(f.font).replace(/"/g, "&quot;");
    put("w:rFonts", `<w:rFonts w:ascii="${n}" w:hAnsi="${n}" w:cs="${n}" w:eastAsia="${n}"/>`);
  }
  if (f.shadeHex) put("w:shd", `<w:shd w:val="clear" w:color="auto" w:fill="${f.shadeHex}"/>`);
  return r;
}

const JC = { left: "left", center: "center", right: "right", justify: "both" } as const;

function formatParagraph(p: string, f: DocxFormat & { colorHex?: string; shadeHex?: string }): string {
  let out = p;
  if (f.align) {
    const jc = `<w:jc w:val="${JC[f.align]}"/>`;
    const cur = pPrOf(out);
    if (cur) {
      const stripped = cur.replace(/<w:jc\b[^>]*\/>/, "");
      const base = /^<w:pPr\s*\/>$/.test(stripped) ? "<w:pPr></w:pPr>" : stripped;
      const next = /<w:rPr>|<w:sectPr|<w:pPrChange/.test(base) ? base.replace(/(<w:rPr>|<w:sectPr|<w:pPrChange)/, `${jc}$1`) : base.replace("</w:pPr>", `${jc}</w:pPr>`);
      out = out.replace(cur, next);
    } else out = out.replace(/^(<w:p\b[^>]*>)/, `$1<w:pPr>${jc}</w:pPr>`);
  }
  if (f.bold !== undefined || f.italic !== undefined || f.underline !== undefined || f.colorHex || f.size !== undefined || f.font || f.shadeHex) {
    out = out.replace(/<w:r\b([^>]*)>([\s\S]*?)<\/w:r>/g, (_m, attrs: string, body: string) => {
      const rpr = /^<w:rPr>[\s\S]*?<\/w:rPr>|^<w:rPr\s*\/>/.exec(body)?.[0] ?? "";
      const rest = rpr ? body.slice(rpr.length) : body;
      return `<w:r${attrs}>${addRPr(/^<w:rPr\s*\/>$/.test(rpr) ? "" : rpr, f)}${rest}</w:r>`;
    });
  }
  return out;
}

const isHeading = (p: string): boolean => /<w:pStyle\s+w:val="(?:Heading|heading|Title|Tiêu)[^"]*"/.test(p) || /<w:outlineLvl\b/.test(p);

/** Số numId của danh sách chấm tròn / đánh số có sẵn trong numbering.xml (null nếu không có). */
function listNumId(numbering: string | null, ordered: boolean): string | null {
  if (!numbering) return null;
  const abs = new Map<string, boolean>();
  for (const m of numbering.matchAll(/<w:abstractNum\b[^>]*w:abstractNumId="(\d+)"[^>]*>([\s\S]*?)<\/w:abstractNum>/g)) {
    const lvl0 = /<w:lvl\b[^>]*w:ilvl="0"[^>]*>([\s\S]*?)<\/w:lvl>/.exec(m[2])?.[1] ?? "";
    abs.set(m[1], !/<w:numFmt\s+w:val="(bullet|none)"/.test(lvl0));
  }
  for (const m of numbering.matchAll(/<w:num\b[^>]*w:numId="(\d+)"[^>]*>[\s\S]*?<w:abstractNumId\s+w:val="(\d+)"/g)) if (abs.get(m[2]) === ordered) return m[1];
  return null;
}

function tableXml(lines: string[], accent: string): string {
  const rows = mdRows(lines.join("\n"));
  const cols = Math.max(1, ...rows.map((r) => r.length));
  const b = (c: string) => `<w:top w:val="single" w:sz="4" w:space="0" w:color="${c}"/><w:left w:val="single" w:sz="4" w:space="0" w:color="${c}"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="${c}"/><w:right w:val="single" w:sz="4" w:space="0" w:color="${c}"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="${c}"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="${c}"/>`;
  const cell = (t: string, head: boolean) =>
    `<w:tc><w:tcPr><w:tcW w:w="${Math.floor(5000 / cols)}" w:type="pct"/>${head ? `<w:shd w:val="clear" w:color="auto" w:fill="${accent}"/>` : ""}</w:tcPr><w:p><w:pPr><w:spacing w:after="0"/></w:pPr>${run(t, head ? '<w:rPr><w:b/><w:color w:val="FFFFFF"/></w:rPr>' : "")}</w:p></w:tc>`;
  return `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${b("BFBFBF")}</w:tblBorders><w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${Array.from({ length: cols }, () => `<w:gridCol w:w="${Math.floor(9000 / cols)}"/>`).join("")}</w:tblGrid>${rows
    .map((r, i) => `<w:tr>${i === 0 ? "<w:trPr><w:tblHeader/></w:trPr>" : ""}${Array.from({ length: cols }, (_, c) => cell(r[c] ?? "", i === 0)).join("")}</w:tr>`)
    .join("")}</w:tbl>`;
}

/** Thay chữ trong một ô, giữ khung và định dạng của ô. */
function setCell(cell: string, text: string): string {
  if (/<w:tbl[\s>]/.test(cell)) throw new Error("ô này chứa một bảng con nên không ghi đè cả ô được. Sửa chữ bên trong bằng docx_replace.");
  const ps = pieces(cell, "p").map((x) => x.xml);
  const p0 = ps[0] ?? "<w:p></w:p>";
  const tcPr = /<w:tcPr>[\s\S]*?<\/w:tcPr>/.exec(cell)?.[0] ?? "";
  // ô có từ hai đoạn chữ: read_document in các đoạn cách nhau " / ", viết lại thì tách ra như cũ
  const parts = ps.filter((x) => !blank(paragraphText(x))).length > 1 ? text.split(" / ") : [text];
  return `${/^<w:tc[^>]*>/.exec(cell)![0]}${tcPr}${parts.map((t) => para(t, pPrOf(p0), firstRPr(p0))).join("")}</w:tc>`;
}
/** Sửa từng ô của một hàng theo vị trí. */
const mapCells = (rowXml: string, f: (cell: string, i: number) => string): string => pieces(rowXml, "tc").reduceRight((x, c, i) => splice(x, c, f(c.xml, i)), rowXml);
/** Hàng mới cùng định dạng với hàng mẫu (không nhân bản dấu "hàng tiêu đề"). */
const cloneRow = (rowXml: string, vals: string[]): string => mapCells(rowXml, (cell, i) => setCell(cell, String(vals[i] ?? ""))).replace(/<w:trPr>\s*<w:tblHeader\s*\/>\s*<\/w:trPr>/, "");

/** Ngắt phần gắn trong một đoạn (mỗi đoạn tối đa một; lấy tới thẻ đóng cuối vì sectPrChange chứa một sectPr cũ bên trong). */
const SECT_RE = /<w:sectPr\b[^>]*\/>|<w:sectPr\b[\s\S]*<\/w:sectPr>/;
const sectPara = (p: string): string => {
  const sect = SECT_RE.exec(pPrOf(p))?.[0];
  return sect ? `<w:p><w:pPr>${sect}</w:pPr></w:p>` : "";
};
/** Các thẻ có đóng mở khớp nhau không. Chốt cuối trước khi lưu: tệp lệch thẻ thì Word không mở được. */
function balanced(xml: string): boolean {
  const open: string[] = [];
  for (const m of xml.matchAll(/<(\/?)([\w:.-]+)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g)) {
    if (m[1]) {
      if (open.pop() !== m[2]) return false;
    } else if (!m[3].endsWith("/")) open.push(m[2]);
  }
  return !open.length;
}
const splice = (xml: string, at: Piece, to: string): string => xml.slice(0, at.start) + to + xml.slice(at.end);

export async function editDocx(bytes: Uint8Array, o: DocxEditOptions): Promise<DocxEditResult> {
  const zip = await loadZip(bytes);
  const f = zip.file("word/document.xml");
  if (!f) throw new Error("Không tìm thấy nội dung Word (word/document.xml).");
  const xml = await f.async("string");
  const numbering = (await zip.file("word/numbering.xml")?.async("string")) ?? null;
  const bm = /<w:body>([\s\S]*)<\/w:body>/.exec(xml);
  if (!bm) throw new Error("Cấu trúc tệp Word không như dự kiến (thiếu w:body).");
  const bodyStart = bm.index + "<w:body>".length;
  const body = bm[1];
  const segs = segments(body);
  const maxBlock = Math.max(0, ...segs.map((s) => s.b2));
  const changes: string[] = [];
  const note = (s: string) => changes.length < 40 && changes.push(s);
  const segOf = (n: unknown, what: string): Seg => {
    if (!Number.isInteger(n) || (n as number) < 1 || (n as number) > maxBlock) {
      const last = segs.filter((s) => s.b1 > 0).slice(-3).map((s) => `¶${s.b1} ${s.kind === "tbl" ? "(bảng)" : `“${preview(paragraphText(body.slice(s.start, s.end)))}”`}`);
      throw new Error(`${what}: không có đoạn ${String(n)} (tài liệu có ${maxBlock} đoạn; số ¶ lấy từ read_document). Các đoạn cuối: ${last.join("; ")}.`);
    }
    return segs.find((s) => s.b1 <= (n as number) && (n as number) <= s.b2)!;
  };
  const text = new Map<Seg, string>(segs.map((s) => [s, body.slice(s.start, s.end)]));
  const after = new Map<Seg, string[]>();
  const removed = new Set<Seg>();
  const preview = (s: string) => decodeXml(s).slice(0, 50);

  const tables = segs.filter((s) => s.kind === "tbl");
  const describeTable = (s: Seg): string => {
    const rows = pieces(text.get(s)!, "tr");
    const head = rows.length ? pieces(rows[0].xml, "tc").map((c) => preview(paragraphText(c.xml))) : [];
    return `bảng ${tables.indexOf(s) + 1} (¶${s.b1}, ${rows.length} hàng × ${head.length} cột, hàng đầu: ${head.join(" | ")})`;
  };

  /** Dựng các đoạn/bảng mới từ chữ (mỗi dòng một đoạn, dòng "|" thành bảng), lấy định dạng thân văn bản từ đoạn tham chiếu. */
  const accent = "1F3864";
  const build = (seg: Seg, ref: string, ins: Omit<NonNullable<DocxEditOptions["insert_after"]>[number], "para">): string[] => {
    const refP = seg.kind === "p" ? ref : /<w:p\b[\s\S]*?<\/w:p>/.exec(ref)?.[0] ?? "";
    const lines = String(ins.text ?? "").split("\n");
    const out: string[] = [];
    for (let i = 0; i < lines.length; i++) {
      if (/^\s*\|/.test(lines[i])) {
        const tbl: string[] = [];
        while (i < lines.length && /^\s*\|/.test(lines[i])) tbl.push(lines[i++]);
        i--;
        out.push(tableXml(tbl, accent), "<w:p/>");
        continue;
      }
      if (blank(lines[i])) continue;
      let pPr = seg.kind === "p" ? pPrOf(ref).replace(/<w:rPr>[\s\S]*?<\/w:rPr>/, "").replace(/<w:numPr>[\s\S]*?<\/w:numPr>/, "").replace(SECT_RE, "") : "";
      const md = ins.style && ins.style !== "normal" ? { ...mdMark(lines[i]), style: undefined } : mdMark(lines[i]);
      const style = md.style ?? ins.style ?? "normal";
      if (/^heading[123]$/.test(style)) pPr = `<w:pPr><w:pStyle w:val="Heading${style.slice(-1)}"/></w:pPr>`;
      else if (style === "bullet" || style === "numbered") {
        const id = listNumId(numbering, style === "numbered");
        if (id) pPr = `<w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="${id}"/></w:numPr></w:pPr>`;
      }
      let t = md.text;
      if ((style === "bullet" || style === "numbered") && !/<w:numPr>/.test(pPr)) t = (style === "bullet" ? "• " : "") + t;
      let rPr = (style === "normal" || style === "bullet" || style === "numbered") && !isHeading(refP) ? firstRPr(refP) : ""; // sau tiêu đề thì không thừa hưởng màu/cỡ tiêu đề
      rPr = addRPr(rPr, { bold: ins.bold, italic: ins.italic });
      let p = para(t, pPr, rPr);
      if (ins.align) p = formatParagraph(p, { align: ins.align });
      out.push(p);
    }
    return out;
  };
  /** Viết lại cả bảng từ các hàng Markdown: sửa chữ từng ô, thêm/bớt hàng ở cuối, giữ khung và định dạng bảng. */
  const rewriteTable = (seg: Seg, want: string[][]): string => {
    let tx = text.get(seg)!;
    const rows = pieces(tx, "tr");
    const width = pieces(rows[0]?.xml ?? "", "tc").length;
    // bảng có cấu trúc riêng: ghép lại từ chữ sẽ làm mất nội dung hoặc hỏng tệp, nên chỉ cho sửa từng ô
    if (/<w:tbl[\s>]/.test(tx.slice(6)) || /<w:sdt[\s>]|<w:gridSpan\b|<w:vMerge\b/.test(tx) || rows.some((r) => pieces(r.xml, "tc").length !== width))
      throw new Error(`replace_paragraph: ${describeTable(seg)} có ô gộp hoặc bảng lồng nhau nên không viết lại cả bảng được. Sửa từng ô bằng table: [{table:${tables.indexOf(seg) + 1}, op:'set_cell', row, col, text}].`);
    const bad = want.findIndex((r) => r.length !== width);
    if (!want.length || bad >= 0) throw new Error(`replace_paragraph: hàng ${bad + 1} có ${want[bad]?.length ?? 0} ô nhưng ${describeTable(seg)}.`);
    const same = (cell: string, v: string) => cellText(cell).replace(/\\\|/g, "|") === v.replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
    const last = rows[rows.length - 1];
    if (want.length > rows.length) tx = tx.slice(0, last.end) + want.slice(rows.length).map((v) => cloneRow(last.xml, v)).join("") + tx.slice(last.end);
    for (let r = rows.length - 1; r >= 0; r--) {
      const vals = want[r];
      tx = splice(tx, rows[r], vals ? mapCells(rows[r].xml, (cell, i) => (same(cell, vals[i]) ? cell : setCell(cell, vals[i]))) : "");
    }
    text.set(seg, tx);
    // ít hàng hơn trước: nói rõ hàng nào không còn, để lộ ra khi mô hình chỉ gửi một phần của bảng dài
    if (want.length >= rows.length) return "";
    const kept = new Set(want.map((r) => r.join("|").toLowerCase()));
    const gone = rows.map((r) => pieces(r.xml, "tc").map((c) => cellText(c.xml))).filter((r) => !kept.has(r.join("|").toLowerCase()));
    return `; bảng từ ${rows.length} còn ${want.length} hàng, đã bỏ ${rows.length - want.length} hàng (không còn: ${gone.slice(0, 6).map((r) => `“${r.join(" | ").slice(0, 60)}”`).join(", ")}${gone.length > 6 ? "…" : ""}). Nếu không định bỏ thì thêm lại bằng add_row`;
  };

  // 1) thay chữ cả đoạn
  for (const r of o.replace_paragraph ?? []) {
    const seg = segOf(r.para, "replace_paragraph");
    if (seg.kind !== "p" && /^\s*\|.*\|/m.test(String(r.text ?? ""))) {
      const lost = rewriteTable(seg, mdRows(String(r.text)));
      note(`¶${r.para}: đã viết lại bảng ${tables.indexOf(seg) + 1}${lost}`);
      continue;
    }
    if (seg.kind !== "p") throw new Error(`replace_paragraph: ¶${r.para} là ${describeTable(seg)}. Sửa ô bằng table: [{table:${tables.indexOf(seg) + 1}, op:'set_cell', row, col, text}].`);
    const old = text.get(seg)!;
    const [first = "", ...rest] = String(r.text ?? "").split("\n").filter((l, i, all) => all.length === 1 || !blank(l));
    const typedDash = /^\s*[-–•]\s/.test(paragraphText(old)); // gạch đầu dòng gõ tay (văn bản hành chính): giữ nguyên kiểu đoạn, giữ cả dấu gạch
    const md = typedDash && /^\s*[-–•]\s/.test(first) ? { text: first } : mdMark(/<w:numPr>/.test(old) ? first.replace(/^\s*\d{1,3}[.)]\s+/, "") : first); // Word tự đánh số: bỏ "2. " chép từ read_document
    const style = "style" in md ? md.style : undefined;
    const keep = !style || (style === "bullet" ? /<w:numPr>/.test(old) : isHeading(old)); // đoạn đã đúng kiểu: chỉ thay chữ, giữ định dạng
    const asTable = /^\s*\|.*\|\s*$/.test(first) && rest.some((l) => /^\s*\|/.test(l));
    if (keep && !rest.length) text.set(seg, para(md.text, pPrOf(old), firstRPr(old)));
    else {
      const bare = pPrOf(old) ? old.replace(pPrOf(old), (x) => x.replace(SECT_RE, "")) : old;
      const made = asTable || !keep ? build(seg, bare, { text: [first, ...rest].join("\n") }) : [para(md.text, pPrOf(bare), firstRPr(bare)), ...(rest.length ? build(seg, bare, { text: rest.join("\n") }) : [])];
      text.set(seg, made.join("") + sectPara(old)); // ngắt phần gắn vào đoạn này: dời xuống sau phần vừa thay
    }
    note(`¶${r.para}: “${preview(paragraphText(old))}” → “${preview(String(r.text))}”`);
  }
  // 2) định dạng
  for (const fm of o.format ?? []) {
    const spec = { ...fm, colorHex: fm.color ? colorHex(fm.color) ?? undefined : undefined, shadeHex: fm.shade ? colorHex(fm.shade) ?? undefined : undefined };
    if ((fm.color && !spec.colorHex) || (fm.shade && !spec.shadeHex)) throw new Error(`format: không hiểu màu “${fm.color && !spec.colorHex ? fm.color : fm.shade}”. Dùng #RRGGBB hoặc tên màu thông dụng.`);
    let targets: Seg[];
    if (fm.para === "all" || fm.para === undefined) targets = segs.filter((s) => s.kind === "p" && s.b1 > 0);
    else if (fm.para === "headings") targets = segs.filter((s) => s.kind === "p" && isHeading(text.get(s)!));
    else targets = (Array.isArray(fm.para) ? fm.para : [fm.para]).map((n) => segOf(n, "format"));
    if (fm.match) targets = targets.filter((s) => paragraphText(text.get(s)!).includes(fm.match!));
    let n = 0;
    for (const s of targets) {
      if (s.kind === "tbl") {
        text.set(s, text.get(s)!.replace(/<w:p\b[\s\S]*?<\/w:p>/g, (p) => formatParagraph(p, spec)));
      } else text.set(s, formatParagraph(text.get(s)!, spec));
      n++;
    }
    note(`Đã định dạng ${n} đoạn${fm.match ? ` chứa “${fm.match.slice(0, 30)}”` : ""}`);
  }
  // 3) sửa bảng
  for (const t of o.table ?? []) {
    const seg = tables[(t.table ?? 0) - 1];
    if (!seg) throw new Error(`table: không có bảng ${t.table} (tài liệu có ${tables.length} bảng${tables.length ? ": " + tables.slice(0, 5).map(describeTable).join("; ") : ""}).`);
    let tx = text.get(seg)!;
    const rows = pieces(tx, "tr");
    if (!Number.isInteger(t.row) || t.row < 1 || t.row > rows.length) throw new Error(`table ${t.table}: không có hàng ${t.row} (${describeTable(seg)}; hàng 1 là hàng đầu của bảng).`);
    const rowAt = rows[t.row - 1];
    const rowXml = rowAt.xml;
    if (t.op === "set_cell") {
      const cells = pieces(rowXml, "tc");
      if (!Number.isInteger(t.col) || t.col! < 1 || t.col! > cells.length) throw new Error(`table ${t.table}: không có cột ${t.col} (hàng ${t.row} có ${cells.length} ô: ${cells.map((c) => preview(paragraphText(c.xml)) || "(trống)").join(" | ")}).`);
      const cell = cells[t.col! - 1].xml;
      const newCell = setCell(cell, String(t.text ?? ""));
      // ghép theo VỊ TRÍ, không thay chuỗi: ô/hàng trống giống hệt nhau thì thay chuỗi sẽ rơi vào ô đầu tiên (và "$&" trong chữ bị hiểu là mẫu)
      tx = splice(tx, rowAt, splice(rowXml, cells[t.col! - 1], newCell));
      note(`Bảng ${t.table}, hàng ${t.row}, cột ${t.col}: đã sửa ô`);
    } else if (t.op === "add_row") {
      // mô hình hay gửi cả hàng trong text ("a | b"): nhận luôn. Không có nội dung thì báo, đừng lặng lẽ chèn một hàng trống
      const vals = t.cells?.length ? t.cells : t.text?.trim() ? mdRows(t.text.includes("|") ? t.text : t.text + "|")[0] ?? [] : [];
      const width = pieces(rowXml, "tc").length;
      if (vals.length !== width) throw new Error(`table ${t.table}, add_row: cần cells gồm đúng ${width} ô (đang có ${vals.length}); ${describeTable(seg)}.`);
      tx = splice(tx, rowAt, rowXml + cloneRow(rowXml, vals));
      note(`Bảng ${t.table}: đã thêm hàng sau hàng ${t.row}`);
    } else if (t.op === "delete_row") {
      if (rows.length <= 1) throw new Error(`table ${t.table}: không xoá được hàng cuối cùng (hãy xoá cả bảng bằng delete).`);
      tx = splice(tx, rowAt, "");
      note(`Bảng ${t.table}: đã xoá hàng ${t.row}`);
    } else throw new Error(`table: op không hợp lệ “${String(t.op)}” (set_cell, add_row, delete_row).`);
    text.set(seg, tx);
  }
  // 4) chèn đoạn/bảng
  for (const ins of o.insert_after ?? []) {
    const seg = segOf(ins.para, "insert_after");
    const out = build(seg, text.get(seg)!, ins);
    after.set(seg, [...(after.get(seg) ?? []), ...out]);
    note(`Đã chèn ${out.filter((x) => x.startsWith("<w:p>")).length || out.length} phần sau ¶${ins.para}`);
  }
  // 5) xoá
  for (const n of o.delete ?? []) {
    const seg = segOf(n, "delete");
    removed.add(seg);
    note(`Đã xoá ¶${n}${seg.kind === "tbl" ? " (bảng)" : ""}: “${preview(paragraphText(body.slice(seg.start, seg.end)))}”`);
  }
  if (removed.size && removed.size >= segs.filter((s) => s.b1 > 0).length) throw new Error("Không thể xoá hết nội dung tài liệu.");

  // dựng lại body: giữ nguyên mọi thứ nằm giữa các phần tử (sectPr, bookmark…)
  let out = "";
  let cur = 0;
  for (const s of segs) {
    out += body.slice(cur, s.start);
    out += removed.has(s) ? (s.kind === "p" ? sectPara(body.slice(s.start, s.end)) : "") : text.get(s)!; // xoá đoạn mang ngắt phần thì vẫn giữ khổ giấy của phần đó
    out += (after.get(s) ?? []).join("");
    cur = s.end;
  }
  out += body.slice(cur);
  if (out === body) return { bytes, changes, unchanged: true, renumbered: false };
  if (!balanced(out) && balanced(body)) throw new Error("Đoạn hoặc bảng này có cấu trúc đặc biệt (hộp chữ, đối tượng nhúng…), sửa kiểu này sẽ làm hỏng tệp nên không lưu. Hãy dùng docx_replace để thay đúng phần chữ cần đổi.");
  const blocks = (x: string) => Math.max(0, ...segments(x).map((s) => s.b2));
  const renumbered = removed.size > 0 || after.size > 0 || segs.some((s) => text.get(s) !== body.slice(s.start, s.end) && blocks(text.get(s)!) !== (s.b1 ? s.b2 - s.b1 + 1 : 0));
  zip.file("word/document.xml", xml.slice(0, bodyStart) + out + xml.slice(bodyStart + body.length));
  return { bytes: await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" }), changes, unchanged: false, renumbered };
}

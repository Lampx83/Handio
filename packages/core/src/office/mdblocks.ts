/** Markdown → khối cấu trúc, dùng chung cho Word và PowerPoint. Chỉ hỗ trợ phần Markdown văn phòng cần. */

export interface Run {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  link?: string;
}
export type Align = "left" | "center" | "right" | "justify";
export interface ListItem {
  level: number;
  ordered: boolean;
  /** Số người viết ghi ("3." → 3). */
  n?: number;
  runs: Run[];
}
export type Block =
  | { t: "heading"; level: number; runs: Run[] }
  | { t: "para"; runs: Run[]; align?: Align; /** Các dòng gốc khi đoạn gồm nhiều dòng liền nhau (không có dòng trống). */ lines?: string[] }
  | { t: "list"; items: ListItem[] }
  | { t: "table"; header: Run[][]; rows: Run[][][]; align: Align[] }
  | { t: "code"; text: string; lang?: string; info?: string }
  | { t: "quote"; runs: Run[] }
  | { t: "hr" }
  | { t: "pagebreak" };

export function parseInline(src: string): Run[] {
  const runs: Run[] = [];
  const push = (r: Run) => {
    if (!r.text) return;
    const last = runs[runs.length - 1];
    if (last && !last.link && !r.link && !!last.bold === !!r.bold && !!last.italic === !!r.italic && !!last.code === !!r.code) last.text += r.text;
    else runs.push(r);
  };
  const re = /(`[^`\n]+`)|(\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))|(\*\*\*[^*\n]+\*\*\*)|(\*\*[^*\n]+\*\*)|(__[^_\n]+__)|(\*[^*\s][^*\n]*\*)|((?<![\w])_[^_\n]+_(?![\w]))/g;
  let i = 0;
  for (const m of src.matchAll(re)) {
    push({ text: src.slice(i, m.index) });
    const t = m[0];
    if (m[1]) push({ text: t.slice(1, -1), code: true });
    else if (m[2]) {
      const mm = /^\[([^\]]+)\]\((.+)\)$/.exec(t)!;
      push({ text: mm[1], link: mm[2] });
    } else if (m[3]) push({ text: t.slice(3, -3), bold: true, italic: true });
    else if (m[4] || m[5]) push({ text: t.slice(2, -2), bold: true });
    else push({ text: t.slice(1, -1), italic: true });
    i = m.index! + t.length;
  }
  push({ text: src.slice(i) });
  return runs.length ? runs : [{ text: "" }];
}

const isSep = (l: string) => l.includes("-") && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(l) && (l.includes("|") || /^\s*:?-{3,}:?\s*$/.test(l));
/** Các ô của một dòng bảng Markdown; `\|` là dấu | nằm trong chữ. */
export const splitCells = (l: string): string[] => l.trim().replace(/^\||(?<!\\)\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));

export function parseBlocks(md: string): Block[] {
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const fence = /^\s*```\s*([\w-]*)[ \t]*(.*)$/.exec(line);
    if (fence) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i++]);
      i++;
      out.push({ t: "code", text: code.join("\n"), ...(fence[1] ? { lang: fence[1].toLowerCase(), info: fence[2].trim() } : {}) });
      continue;
    }
    if (/^\s*(<<<\s*(pagebreak|page-break)\s*>>>|\\pagebreak|<pagebreak\s*\/?>)\s*$/i.test(line)) {
      out.push({ t: "pagebreak" });
      i++;
      continue;
    }
    const hd = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (hd) {
      out.push({ t: "heading", level: hd[1].length, runs: parseInline(hd[2]) });
      i++;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      out.push({ t: "hr" });
      i++;
      continue;
    }
    const al = /^\s*<(center|right|left|justify)>([\s\S]*?)<\/\1>\s*$/i.exec(line);
    if (al) {
      out.push({ t: "para", runs: parseInline(al[2]), align: al[1].toLowerCase() as Align });
      i++;
      continue;
    }
    if (/^\s*>/.test(line)) {
      const q: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) q.push(lines[i++].replace(/^\s*>\s?/, ""));
      out.push({ t: "quote", runs: parseInline(q.join(" ")) });
      continue;
    }
    if (line.includes("|") && i + 1 < lines.length && isSep(lines[i + 1])) {
      const header = splitCells(line).map(parseInline);
      const align = splitCells(lines[i + 1]).map((c): Align => (/^:-+:$/.test(c) ? "center" : /^-+:$/.test(c) ? "right" : "left"));
      i += 2;
      const rows: Run[][][] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) rows.push(splitCells(lines[i++]).map(parseInline));
      out.push({ t: "table", header, rows, align });
      continue;
    }
    const li = /^(\s*)([-*+•]|\d+[.)])\s+(.*)$/.exec(line);
    if (li) {
      const items: ListItem[] = [];
      while (i < lines.length) {
        const m = /^(\s*)([-*+•]|\d+[.)])\s+(.*)$/.exec(lines[i]);
        if (m) {
          const indent = m[1].replace(/\t/g, "    ").length;
          items.push({ level: Math.min(Math.floor(indent / 2), 3), ordered: /\d/.test(m[2]), ...(/\d/.test(m[2]) ? { n: parseInt(m[2], 10) } : {}), runs: parseInline(m[3]) });
          i++;
        } else if (/^\s{2,}\S/.test(lines[i]) && items.length && !/^\s*(```|#)/.test(lines[i])) {
          items[items.length - 1].runs.push(...parseInline(" " + lines[i++].trim()));
        } else if (!lines[i].trim()) {
          // "1. a", dòng trống, "2. b" (hoặc "1." mãi) vẫn là một danh sách đánh số
          let k = i;
          while (k < lines.length && !lines[k].trim()) k++;
          const nx = Number(/^(\d+)[.)]\s/.exec(lines[k] ?? "")?.[1]);
          const lastN = items.filter((it) => it.ordered && it.level === 0).pop()?.n;
          if (!lastN || !(nx === lastN + 1 || (nx === 1 && lastN === 1))) break;
          i = k;
        } else break;
      }
      out.push({ t: "list", items });
      continue;
    }
    const para: string[] = [line.trim()];
    i++;
    while (i < lines.length && lines[i].trim() && !/^\s*(```|#{1,6}\s|>|([-*+•]|\d+[.)])\s|<(center|right|left|justify)>)/.test(lines[i]) && !/^\s*([-*_])(\s*\1){2,}\s*$/.test(lines[i]) && !(lines[i].includes("|") && lines[i + 1] && isSep(lines[i + 1]))) para.push(lines[i++].trim());
    out.push({ t: "para", runs: parseInline(para.join(" ")), ...(para.length > 1 ? { lines: para } : {}) });
  }
  return out;
}

/**
 * Danh sách đánh số nào nối tiếp danh sách trước ("1. …", đoạn văn hay bảng xen giữa, rồi "2. …") thì dùng chung bộ đếm, để Word không đánh lại từ 1.
 * `make(start)` tạo bộ đếm mới bắt đầu từ `start`.
 */
export function numberingChain(make: (start: number) => string): (items: ListItem[]) => string {
  let ref = "";
  let last = 0;
  return (items) => {
    const top = Math.min(...items.filter((it) => it.ordered).map((it) => it.level));
    const mine = items.filter((it) => it.ordered && it.level === top);
    const first = mine[0]?.n ?? 1;
    if (!ref || first !== last + 1 || first === 1) ref = make(first);
    last = first + mine.length - 1;
    return ref;
  };
}

/** Số đo của một văn bản (Markdown), đếm bằng máy vì mô hình đếm sai. Từ = cụm có chữ hoặc số; số thứ tự tự động của danh sách không tính (như Word). */
export function measure(md: string): { words: number; headings: number; numbered: number; bullets: number; tables: number; rows: number } {
  const lines = md.split("\n").map((l) => l.replace(/^¶\d+ ?/, ""));
  const n = (re: RegExp) => lines.filter((l) => re.test(l)).length;
  const sep = /^\s*\|[\s|:-]+\|\s*$/;
  const tables = n(sep);
  const words = lines.filter((l) => !sep.test(l)).map((l) => l.replace(/^\s*\d+[.)]\s+/, "")).join("\n").replace(/<\/?(?:center|right|left|justify)>/g, " ").replace(/[|#*_`]/g, " ").split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  return { words, headings: n(/^#{1,6}\s/), numbered: n(/^\d+[.)]\s/), bullets: n(/^\s*[-*•]\s/), tables, rows: n(/^\s*\|.*\|\s*$/) - 2 * tables };
}

export const runsText = (runs: Run[]): string => runs.map((r) => r.text).join("");

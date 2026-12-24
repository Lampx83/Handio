/** Cộng bằng máy các số bắt được trong ngoặc ( ) của grep: mô hình nhỏ cộng nhẩm mấy chục số từ văn bản dài hầu như luôn sai. */

/** "1.200.000", "1 200", "12,5", "3.5", "450" → số (kiểu Việt Nam: dấu chấm + đúng 3 chữ số là phân nhóm). */
export function vnNumber(raw: string): number | null {
  const t = raw.replace(/[\s\u00a0]/g, "").replace(/(vnđ|vnd|đồng|₫|đ|%)$/i, "");
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) return Number(t.replace(/\./g, "").replace(",", "."));
  if (/^-?\d{1,3}(,\d{3}){2,}(\.\d+)?$/.test(t)) return Number(t.replace(/,/g, ""));
  if (/^-?\d+([.,]\d+)?$/.test(t)) return Number(t.replace(",", "."));
  return null;
}

export class GroupSum {
  private rx: RegExp;
  readonly on: boolean;
  private sums = new Map<string, { n: number; total: number }>();
  private odd = 0;
  private matches = 0;
  private numeric = false;
  constructor(rx: RegExp) {
    this.rx = new RegExp(rx.source, rx.flags.replace("g", "") + "g");
    this.on = (new RegExp(rx.source + "|", rx.flags.replace("g", "")).exec("")?.length ?? 1) > 1;
  }
  add(line: string): void {
    if (!this.on) return;
    for (const m of line.matchAll(this.rx)) {
      const g = m.slice(1).filter((x): x is string => x !== undefined && x.trim() !== "").map((x) => x.trim());
      if (!g.length) continue;
      this.matches++;
      let at = -1; // số để cộng = nhóm cuối cùng đọc được thành số
      for (let i = g.length - 1; i >= 0 && at < 0; i--) if (vnNumber(g[i]) !== null) at = i;
      if (at >= 0) this.numeric = true;
      else this.odd++;
      const key = g.filter((_, i) => i !== at).join(" | ");
      const cur = this.sums.get(key) ?? { n: 0, total: 0 };
      cur.n++;
      if (at >= 0) cur.total += vnNumber(g[at])!;
      this.sums.set(key, cur);
    }
  }
  /** Rỗng khi mẫu không có ngoặc hoặc không khớp gì. */
  text(): string {
    if (!this.matches) return "";
    const show = (x: number) => String(Number(x.toPrecision(14)));
    const all = [...this.sums].sort((a, b) => b[1].n - a[1].n);
    const rows = all.slice(0, 40).map(([k, v]) => `- ${k || "(tất cả)"}: ${v.n} chỗ${this.numeric ? `, tổng ${show(v.total)}` : ""}`);
    const total = all.reduce((a, [, v]) => a + v.total, 0);
    return `\n[Máy ${this.numeric ? "cộng" : "đếm"} trên TẤT CẢ ${this.matches} chỗ khớp, theo nội dung trong ngoặc; dùng số này, đừng cộng nhẩm]\n${rows.join("\n")}${all.length > 40 ? `\n… còn ${all.length - 40} nhóm` : ""}${this.numeric && all.length > 1 ? `\nTổng chung: ${show(total)}` : ""}${this.numeric && this.odd ? `\n⚠ ${this.odd} chỗ khớp không có số nên không cộng.` : ""}`;
  }
}

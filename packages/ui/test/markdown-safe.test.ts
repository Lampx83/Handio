// Nội dung do mô hình sinh ra không được chèn thuộc tính/thẻ lạ qua các cú pháp Markdown lồng nhau.
import { describe, expect, it } from "vitest";
import { renderMarkdown } from "../src/markdown";

/** Mọi thẻ mở trong HTML phải đúng một trong các dạng mà bộ dựng tự viết ra. */
const OK_TAG = /^<(a href="https?:\/\/[^"<>\s]*" target="_blank" rel="noopener noreferrer"|img class="md-img" data-path="[^"<>]*" alt="[^"<>]*"|p|br|strong|em|code|\/[a-z]+)>$/;
const badTags = (html: string) => (html.replace(/<(math|span)[\s\S]*?<\/\1>/g, "").match(/<[^>]*>?/g) ?? []).filter((t) => !OK_TAG.test(t));

describe("Markdown lồng nhau", () => {
  it("ảnh/liên kết/công thức nằm trong địa chỉ hay mô tả không thoát được ra ngoài dấu nháy", () => {
    for (const s of [
      "[a](https://x.vn/![b](https://e.vn/style=position:fixed;inset:0))",
      "![a](https://x.vn/$x$)",
      "[a](https://x.vn/$x$onmouseover=alert(1))",
      "![$x$ onerror=alert(1)](anh.png)",
      "https://x.vn/![b](https://e.vn/onclick=alert)",
      "https://x.vn/$x$",
      "[a](https://x.vn/\u00000\u0000) ![b](https://e.vn/onfocus=1)",
    ])
      expect(badTags(renderMarkdown(s)), s + " → " + renderMarkdown(s)).toEqual([]);
  });
  it("liên kết, ảnh, địa chỉ trần bình thường vẫn dựng đúng", () => {
    expect(renderMarkdown("[NEU](https://neu.edu.vn/a?b=1&c=2)")).toContain('<a href="https://neu.edu.vn/a?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">NEU</a>');
    expect(renderMarkdown("![Biểu đồ](kq/bieu-do.png)")).toContain('<img class="md-img" data-path="kq/bieu-do.png" alt="Biểu đồ">');
    expect(renderMarkdown("xem https://neu.edu.vn/tin.")).toContain('<a href="https://neu.edu.vn/tin"');
  });
});

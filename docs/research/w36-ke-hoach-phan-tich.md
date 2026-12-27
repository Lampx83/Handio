# W36: kế hoạch phân tích lập trước (bản nháp, chưa khoá)

**Câu hỏi:** với cùng một mô hình mở chạy trên một GPU, ngân sách ngữ cảnh của agent là 98k token thay vì 32k có làm agent làm xong việc văn phòng và lập trình nhiều hơn không? Lợi ích có tăng theo lượng chữ mà việc đó đòi hỏi không?

Tài liệu này được viết **trước** mọi lần chạy bộ bài giữ riêng. Bản chính thức là commit được gắn thẻ `w36-prereg-v1`; mọi thay đổi về sau phải ghi ở mục "Thay đổi so với bản khoá".

## 1. Thiết kế

- **Can thiệp (một yếu tố, hai mức):** ngân sách ngữ cảnh phía agent là 32.768 hoặc 98.304 token. Máy chủ giữ cố định ở `--max-model-len 98304` (cấu hình từ 02:06 ngày 25/12/2026). Hai nhánh vì vậy chạy trên **cùng một máy chủ, cùng trọng số, cùng tham số giải mã**; chỉ khác giới hạn mà agent tự áp (mức nén ngữ cảnh, cắt kết quả công cụ).
- **Cách đặt hai mức trong mã (`packages/core/src/session.ts`, `ctxLimit()`):** giá trị cài đặt `contextTokens = 32768` bị coi là "tự động" và đi theo cửa sổ máy chủ. Vì vậy nhánh 32k phải đặt một số khác 32768 (ví dụ 32.767), còn nhánh 98k đặt 98.304. Ngoài ra, khi ngân sách ≥ 60.000 thì `toolCharLimit()` cho mỗi kết quả công cụ dài gấp đôi. Đây là một phần của can thiệp; bài báo phải nêu rõ, không gọi là chỉ đổi kích thước cửa sổ. Cần xác nhận với luồng Handio bộ chạy truyền cài đặt này thế nào trước khi khoá.
- **Mức người dùng thật đang chạy:** ở chế độ tự động, `AUTO_CTX_MAX = 65536`, nên từ 25/12/2026 người dùng mặc định chạy 64k; trước đó máy chủ chỉ có 32k. Số liệu hiện trường trước và sau 25/12 vì vậy thuộc hai cấu hình khác nhau, không phải 98k.
- **Tỉ lệ ký tự/token:** mã đo được khoảng 2,6–2,9 ký tự/token cho phần mới thêm vào ngữ cảnh. Với tỉ lệ này, các cỡ ở dưới (ước theo 3 ký tự/token) thực ra lớn hơn khoảng 5–15%.
- **Đối tượng:** 40 bài giữ riêng trong `labs/agent-eval/tasks-w36.ts`. Có 8 họ bài (A–H), mỗi họ 5 cỡ: xs ≈ 6k, s ≈ 12k, m ≈ 24k, l ≈ 40k, xl ≈ 60k token chữ phải đọc. Ba cỡ đầu vừa 32k; hai cỡ sau vượt 32k nhưng vừa 98k. Cỡ hiện ước bằng số ký tự chia 3; trước khi khoá phải đo lại bằng tokenizer của mô hình và ghi số thật vào mục 6.
- **Lặp:** mỗi bài × mỗi nhánh chạy k = 5 lần, tổng 400 lần chạy. Thứ tự chạy xáo trộn theo hạt giống `36036`, xen kẽ hai nhánh để trôi tải máy chủ không dồn vào một nhánh.
- **Thời gian chạy:** ban ngày trên máy 232, chỉ sau khi W19 báo xong. Không chạy 22:00–06:30. Mỗi lần tối đa 15 phút.
- **Không dùng người chấm.** Mọi kiểm tra đều bằng bộ chấm tự động, đã kiểm bằng `--self-test`.

## 2. Biến kết quả

| Biến | Định nghĩa |
|---|---|
| **Đạt (chính)** | Lần chạy đạt khi mọi kiểm tra của bộ chấm đạt |
| Tỉ lệ kiểm tra đạt | Số kiểm tra đạt / tổng số kiểm tra của lần chạy |
| Kết thúc bất thường | `step_limit`, `loop`, `context_overflow`, quá thời gian |
| Số bước, số lần gọi mô hình, lỗi công cụ | Đọc từ bản ghi của bộ chạy |
| Token prompt (tổng, lớn nhất một lần gọi), số lần nén ngữ cảnh | Đọc từ bản ghi của bộ chạy |
| Thời gian thực | Giây, từ lúc gửi đề đến lời cuối |

## 3. Giả thuyết

- **H1:** tỉ lệ Đạt của nhánh 98k cao hơn nhánh 32k.
- **H2 (chính):** chênh lệch Đạt giữa 98k và 32k ở cỡ l và xl lớn hơn ở cỡ xs và s. Tức là có tương tác giữa ngân sách và cỡ.
- **H3:** ở cỡ xs và s, hai nhánh không khác nhau quá ±10 điểm phần trăm (kiểm tương đương, TOST).
- **H4 (thăm dò):** nhánh 98k có thời gian và token prompt cao hơn; ghi mức tăng, không kiểm giả thuyết.

## 4. Phân tích

- **Mô hình chính:** hồi quy logistic hỗn hợp. `Đạt ~ nhánh × cỡ_bậc + (1 | họ) + (1 | bài)`; cỡ mã hoá thứ bậc 0–4. Kiểm H1 bằng hệ số nhánh, H2 bằng hệ số tương tác, một phía, α = 0,05.
- **Phụ:** McNemar theo cặp (bài, lần lặp) giữa hai nhánh; báo cáo tỉ lệ Đạt kèm khoảng tin cậy Wilson theo họ × cỡ.
- **Bội số:** H1 và H2 là hai kiểm định chính, dùng Holm. Phân tích theo họ chỉ để mô tả.
- **Loại lần chạy:** chỉ loại lần chạy có lỗi hạ tầng không do agent: máy chủ trả 5xx liên tục, mất mạng, bộ chạy hỏng. Loại thì chạy lại đúng lần đó **một** lần. Mọi lần loại phải ghi lý do.
- **Không loại** lần chạy vì agent làm sai, lặp hay hết bước. Đó là kết quả.

## 5. Bằng chứng hiện trường (mô tả, không làm biến kết quả)

Số liệu chẩn đoán Handio (giả danh HMAC, không nội dung) 08/10–25/12/2026: khoảng 71 người, ~1.200 lượt, ~80% từ một học phần. Dùng để nêu tần suất `ctx_high`, `compactions`, `context_overflow`, `step_limit` ngoài thực tế, tức là lý do bài toán đáng đo. Không suy rộng ra hành vi người học.

**Quy tắc dữ liệu thu trước 23/12/2026 (áp dụng trước mọi lần trích):** số liệu thu trước 23/12/2026 được thu khi chính sách còn hứa giữ 90 ngày. Từ 23/12/2026, chính sách mới ghi là giữ lâu dài và áp dụng cả số liệu cũ. Bài này **chỉ dùng một bản ghi thu trước 23/12/2026 khi ngày trích chưa quá 90 ngày kể từ ngày thu bản ghi đó**. Quy tắc áp dụng **kể cả ở dạng số gộp**, ví dụ bảng đếm theo ngày hay tỉ lệ tín hiệu.
- Mỗi lần trích phải ghi: ngày trích, khoảng ngày thu được dùng, số bản ghi bị loại vì quá hạn.
- Bản ghi thu từ 23/12/2026 trở đi theo chính sách mới.
- Có xoá phần quá hạn khỏi máy chủ hay không là quyết định của thầy Lâm. Bài này không xoá gì và không dựa vào việc phần đó còn hay mất.
- Hệ quả: nếu trích vào 05/2027 thì toàn bộ số liệu 10–12/2026 (trước 23/12) đã quá 90 ngày, nên **không dùng được**. Muốn dùng phần 08/10–22/12 thì phải trích (số gộp) trước khi từng ngày quá hạn: ngày 08/10 hết hạn ngày 06/01/2027, ngày 22/12 hết hạn ngày 22/03/2027. Mục 5 vì vậy có thể chỉ còn số liệu từ 23/12/2026.

## 6. Ranh giới với bộ bài chính

- 20 bài trong `tasks.ts` là bộ dùng để **cải tiến** agent. Kết quả 70/100 rồi 92/100 ngày 24/12/2026 thuộc bộ này, nên không dùng làm kết quả của W36.
- Bộ W36 không được dùng để chỉnh prompt hay công cụ của agent. Sau khi khoá, không sửa đề, dữ liệu hay bộ chấm. Nếu phát hiện lỗi bộ chấm: sửa, ghi vào mục 7, chấm lại mọi lần chạy bằng bộ chấm đã sửa, báo cả hai kết quả.
- Phiên bản agent được cố định bằng commit; ghi commit vào báo cáo.

**Cỡ đo lại (điền trước khi khoá):** chưa đo bằng tokenizer.

## 7. Thay đổi so với bản khoá

(chưa có)

## Sửa sau phản biện thiết kế 27/12/2026 (chưa khoá, chưa chạy)

Kế hoạch chưa có lần chạy nào trên bộ bài giữ riêng, nên các thay đổi dưới đây hợp lệ. Mỗi mục ghi rõ phần nào đã sửa trong mã.

1. **Bộ bài (A1).** Chữ đệm phải cùng chủ đề và có số, tên, mã gây nhiễu. Câu đáp án diễn đạt nhiều cách, không in đậm, có tham chiếu chéo. Mỗi họ sinh 2 hạt giống, thành 80 bài.
   - Chưa sửa trong `tasks-w36.ts`.
2. **Kiểm tra can thiệp (A2).** Chạy các cỡ xs, m, xl của bài nháp, dùng hạt giống ngoài bộ giữ riêng. Đo prompt lớn nhất, số lần lược, số lần nén.
   - Ở cỡ l và xl, nhánh 32k phải lược hoặc nén ở phần lớn số lần chạy; nếu không thì dừng.
   - Ngưỡng ở nhánh 32k: lược khoảng 14,7k token (0,45L), nén khoảng 24,6k (0,75L).
3. **Can thiệp (A3).** L điều khiển các cơ chế sau, và bài báo cáo tác động gộp của tất cả:
   - lược kết quả công cụ ở 0,45L; nén ở 0,75L;
   - trần kết quả công cụ 12.000 hoặc 24.000 ký tự;
   - phần tệp đã đọc được giữ lại: min(48.000 ký tự, 0,25L);
   - cắt đề dài quá 0,5L;
   - đầu vào của bước tự soát.
4. **Công suất (A4).** Mô phỏng ở `Research/W36-Handio-ngan-sach-ngu-canh/phan-tich/w36_cong_suat.py` (seed 36036). Kiểm hoán vị theo bài cho H2, công suất theo mức tương tác 15/20/25 điểm:
   - 40 bài × 5 lần: 0,32 / 0,54 / 0,68;
   - 80 bài × 5 lần: 0,58 / 0,82 / 0,93;
   - 160 bài × 3 lần: 0,68 / 0,90 / 0,98.
   - Chọn 80 bài × 5 lần (800 lần chạy). Bỏ giả thuyết tương đương (TOST); với cỡ nhỏ chỉ báo khoảng tin cậy.
   - Tính lại công suất theo tỉ lệ đạt của bộ phát triển trước khi khoá.
5. **Phân tích chính (A5).** Kiểm hoán vị, đơn vị là bài, trên hiệu số tỉ lệ đạt giữa 98k và 32k, so nhóm cỡ xs–s với nhóm l–xl. Mô hình hỗn hợp, với cỡ là biến phân loại, chỉ là phân tích phụ. Bỏ McNemar.
6. **Bộ chạy (A6).** Cần:
   - script lập lịch xen nhánh qua `HANDIO_EVAL_SETTINGS='{"contextTokens":32767}'` hoặc 98304;
   - ghi số lần nén, số lần lược, prompt lớn nhất, số lần gọi subagent;
   - cố định nhiệt độ.
   - Chưa sửa trong mã.
7. **Môi trường (A7).**
   - Bỏ chữ "pre-registered"; kế hoạch được commit và gắn thẻ trên kho công khai trước khi chạy.
   - Đóng băng cấu hình vLLM trong cửa sổ chạy; dùng khoá riêng cho việc chạy hàng loạt; tránh 22:00–06:30.
8. **Dữ liệu hiện trường (B1).** Bỏ khỏi bài.

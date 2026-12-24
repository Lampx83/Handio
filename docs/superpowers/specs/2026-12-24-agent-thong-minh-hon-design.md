# Nâng agent Handio thông minh hơn (phương án A)

Ngày 24/12/2026. Đã được duyệt: phương án A, gồm khởi động lại mô hình dùng chung vào ban đêm.

## Vì sao

Mô hình Qwen3.5 35B có khả năng suy luận và ngữ cảnh dài, nhưng Handio chạy nó ở chế độ yếu nhất: không suy luận, cửa sổ 32k token,
tự chấm bài của chính mình. Bộ đo cho thấy lỗi cụ thể: cộng số liệu CSV sai 2/3 lần mà vẫn báo "đã kiểm tra, số liệu đúng".

## Mục tiêu, và điều không làm

- Tăng tỉ lệ đạt trên `labs/agent-eval` (20 bài). Phần nào không làm điểm tăng thì bỏ.
- Câu hỏi ngắn vẫn trả lời nhanh như cũ.
- Không đổi mô hình, không thêm phụ thuộc, không nới quyền hay hạn mức, không gửi nội dung ra ngoài.

## Các cách đã cân nhắc

- **A (chọn):** dùng hết khả năng của mô hình đang có, sửa cả Handio lẫn giới hạn ngữ cảnh trên máy chủ.
- **B:** đổi sang mô hình lớn hơn. GPU đang chia với dịch vụ khác, không đủ chỗ.
- **C:** chỉ sửa trong Handio. Ít rủi ro hơn nhưng vẫn kẹt ở 32k token.

## Thiết kế

1. **Suy luận khi cần** (`effort.ts`, hàm thuần). Bật ở bước đầu của việc tạo, sửa, chữa lỗi, tra cứu; sau hai lỗi liên tiếp; và khi soát.
   Không bật cho câu chào, câu nối tiếp, câu hỏi ngắn. Có trần token suy luận (`thinking_token_budget`) và trần số lần mỗi lượt.
   Máy chủ không hiểu tham số này thì gửi lại không có nó. `/effort high | auto | low`; mặc định `auto`.
2. **Ngữ cảnh theo máy chủ.** Đọc `max_model_len` từ `/models`. Giá trị 32768 đã lưu ở máy người dùng coi là "tự động":
   dùng min(máy chủ, 65536). Không đọc được thì giữ 32768. Người dùng tự đặt số khác thì tôn trọng.
3. **Người soát độc lập** (`reviewer.ts`). Trước khi báo xong một lượt có tạo hoặc sửa tệp, một lần gọi riêng, không thấy hội thoại, nhận
   yêu cầu gốc + nội dung thật của tệp + dữ liệu nguồn đã đọc, trả danh sách lỗi. Có lỗi thì agent sửa, tối đa một vòng. Soát hỏng thì bỏ qua,
   không chặn người dùng.
4. **Công cụ.** `table_stats`: tính tổng, trung bình, đếm, min, max theo nhóm và điều kiện trên CSV/Excel, để mô hình không tự nhẩm.
   `read_file` gặp Word/Excel/PowerPoint/PDF thì đọc luôn. Lỗi `docx_edit` nói rõ đoạn nào đang có và cách sửa.
5. **Máy 232.** `--max-model-len` 98304 trong `run_vllm.sh`, giữ bản cũ để quay lại, làm ban đêm, giữ nguyên địa chỉ.

## Đo

Trước và sau: 20 bài × 5 lần, cùng máy, cùng mô hình. Bật tắt từng phần bằng `HANDIO_EVAL_SETTINGS` để biết phần nào có tác dụng.
Ngoài điểm, theo dõi số token và thời gian mỗi bài.

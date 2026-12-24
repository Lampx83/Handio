# Agent thông minh hơn: kế hoạch làm

**Goal:** agent đạt nhiều bài hơn trên `labs/agent-eval` mà câu hỏi ngắn vẫn nhanh.
**Spec:** `docs/superpowers/specs/2026-12-24-agent-thong-minh-hon-design.md`. Làm tuần tự trong một phiên, TDD, mỗi việc một commit.

## Ràng buộc chung

- Không thêm phụ thuộc; chuỗi hiển thị tiếng Việt; `npm run typecheck && npx vitest run` xanh trước mỗi commit.
- Mỗi phần tắt được bằng một cài đặt để đo riêng: `autoThink`, `review`, `contextTokens`.

## Chỗ dễ hỏng

- Máy chủ không biết `thinking_token_budget`: gửi lại không có nó, không báo lỗi cho người dùng.
- `/models` lỗi hoặc không có `max_model_len`: giữ 32768.
- Người soát trả văn bản không phải JSON, lỗi mạng, hoặc chê sai: bỏ qua hoặc tối đa một vòng sửa, không lặp vô hạn.
- Người dùng bấm Dừng lúc đang soát: dừng ngay.
- CSV có số kiểu Việt (`1.234,5`), ô trống, chữ lẫn số: tính đúng và nói rõ bỏ qua mấy ô.

## Việc 1. `table_stats` (`office/table-stats.ts`, công cụ trong `office/work-tools.ts`)

- `tableStats(rows: string[][] | (string|number|null)[][], q: StatsQuery): StatsResult`, với
  `StatsQuery = { group_by?: string[]; values: {column?: string; agg: "sum"|"avg"|"count"|"min"|"max"}[]; where?: {column; op: "="|"!="|">"|">="|"<"|"<="|"contains"; value}[]; sort?: "asc"|"desc"; limit? }`.
- Công cụ `table_stats {path, sheet?, group_by?, values, where?, sort?, limit?}`, chỉ đọc, luôn hiện ở tab Work. Kết quả là số thô.
- Bài thử: tổng theo nhóm CSV; điều kiện; số kiểu Việt; ô trống và ô chữ; tên cột sai thì liệt kê cột đang có; Excel có công thức.
- Lời nhắc tab Work: mọi tổng, trung bình, đếm phải lấy từ công cụ, không tự nhẩm.

## Việc 2. `read_file` và `docx_edit`

- `read_file` gặp docx/xlsx/pptx/pdf thì trả như `read_document` (khi tab có công cụ đó).
- `docx_edit`: ¶ ngoài phạm vi, ¶ là bảng, hàng/cột sai: lỗi loại `not_found`/`bad_args`, nêu phạm vi đúng và nội dung lân cận.

## Việc 3. Suy luận khi cần (`effort.ts`, `llm.ts`, `session.ts`, `settings.ts`, `/effort`)

- `thinkBudget(i: {forced: boolean; auto: boolean; first: boolean; kind: TaskKind; chars: number; failing: boolean; used: number}): number` (0 = không).
- `ChatOptions.thinkingBudget?: number` → `thinking_token_budget`; `max_tokens` cộng thêm phần này nếu còn chỗ.
- `Settings.autoThink?: boolean` (mặc định bật).

## Việc 4. Ngữ cảnh theo máy chủ (`llm.ts`, `session.ts`)

- `LlmClient.contextWindow(): Promise<number>` nhớ theo địa chỉ + mô hình; `Session.ctxLimit()` dùng min(máy chủ, 65536) khi cài đặt là 32768.

## Việc 5. Người soát (`reviewer.ts`, `session.ts`)

- `reviewPrompt(i): ChatMessage[]`, `parseReview(text): string[]` (danh sách lỗi, rỗng = đạt).
- Gọi ở cuối lượt chính khi có tệp vừa tạo hoặc sửa; tối đa một lần mỗi lượt; `Settings.review?: boolean`.

## Việc 6. Máy 232 (ban đêm), đo lại, CHANGELOG, README bộ đo, PR

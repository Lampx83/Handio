/**
 * Khi nào cho mô hình suy luận trước khi trả lời, và tối đa bao nhiêu token. Suy luận làm việc khó đúng hơn nhưng chậm hơn (hàng chục giây khi máy
 * chủ bận) và tốn hạn mức, nên chỉ bật ở chỗ đáng: bước đầu của một việc thật sự, lúc đang kẹt vì lỗi, và lúc sửa theo góp ý của người soát.
 */
import type { TaskKind } from "./task-profile";

/** Trần khi người dùng tự bật suy luận sâu (/effort high, ultrathink). */
export const THINK_FORCED = 4096;
export const THINK_AUTO = 1024;
/** Số lần tự bật tối đa trong một lượt. */
export const THINK_MAX_AUTO = 5;

export interface ThinkInput {
  /** Người dùng bật suy luận sâu cho mọi bước. */
  forced: boolean;
  auto: boolean;
  /** Lần gọi mô hình đầu tiên của lượt. */
  first: boolean;
  kind: TaskKind;
  /** Người dùng nói kết quả trước chưa đạt. */
  redo: boolean;
  /** Độ dài yêu cầu (ký tự). */
  chars: number;
  /** Câu hỏi phải tính hoặc so sánh số. */
  counts?: boolean;
  /** Hai thao tác gần nhất đều lỗi, hoặc đang làm lại y nguyên một thao tác. */
  failing: boolean;
  /** Vừa bị nhắc sửa kết quả (người soát, tệp thiếu). */
  fixing: boolean;
  /** Số lần đã tự bật trong lượt này. */
  used: number;
}

/** Số token suy luận cho lần gọi sắp tới; 0 = trả lời thẳng. */
export function thinkBudget(i: ThinkInput): number {
  if (i.forced) return THINK_FORCED;
  if (!i.auto || i.used >= THINK_MAX_AUTO) return 0;
  if (i.fixing || i.failing) return THINK_AUTO;
  if (!i.first) return 0;
  if (i.redo) return THINK_AUTO;
  if (i.kind === "followup") return 0;
  if (i.kind === "explain" || i.kind === "other") return i.chars >= 160 || i.counts ? THINK_AUTO : 0;
  return i.chars >= 40 ? THINK_AUTO : 0; // "sửa tiêu đề": khỏi nghĩ
}

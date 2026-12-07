/** 이 봇의 버튼·모달 customId는 모두 'iv-' 접두사를 사용해요. */
export const ID_PREFIX = 'iv-';

export const APPLY_BUTTON_ID = 'iv-apply';
export const APPLY_MODAL_ID = 'iv-apply-modal';
export const APPROVE_PREFIX = 'iv-approve:';
export const REJECT_PREFIX = 'iv-reject:';
export const REJECT_MODAL_PREFIX = 'iv-reject-modal:';
export const REJECT_REASON_INPUT_ID = 'reason';

/** 지원 모달의 답변 입력 customId (질문 ID 기반) */
export function questionInputId(questionId: number): string {
  return `q:${questionId}`;
}

/** 'prefix:123' 형태에서 양의 정수 ID를 꺼내요. 형식이 맞지 않으면 null. */
export function parseIdSuffix(customId: string, prefix: string): number | null {
  if (!customId.startsWith(prefix)) return null;
  const raw = customId.slice(prefix.length);
  if (!/^\d{1,15}$/.test(raw)) return null;
  const id = Number(raw);
  return id > 0 ? id : null;
}

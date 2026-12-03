import type { WowWorkCard } from '../../../storage/types';
import type { WorkMoveRef } from './wowWorkApi';

// ============================================================
// 박스 나누기 — 계산만 하는 부분 (화면 · 서버 호출 없음)
//
//   박스에 다 안 들어갈 때, 지금 카드를 기준으로 박스를 둘로 나눈다 (로켓 한국 모바일의 [박스 나누기] 와 같은 규칙)
//     · 앞 카드       : 지금 박스에 그대로 남는다
//     · 지금 카드     : 입력한 수량(keep)만 지금 박스에 남고, 나머지는 새 박스로
//     · 뒤 카드       : 전부 새 박스로 (표시한 "찾음" · 메모도 같이 간다)
//   몫이 0 인 카드(표시한 "여기엔 없음")는 옮길 것이 없어 보내지 않는다.
//
//   여기서 막는 것은 화면에서 바로 알 수 있는 것뿐이다. 마지막 확인은 구매 DB 함수가 한다
//   (ft_wow_box_split_commit — 몫이 저장된 값과 같은지 · 박스에 1개 이상 남는지 · 서류가 없는지)
// ============================================================

export interface SplitPlan {
  /** 지금 카드의 몫 */
  share: number;
  /** 지금 박스에 남길 수량 (null = 아직 넣지 않았거나 0 ~ share 밖) */
  keep: number | null;
  /** 지금 카드에서 넘어가는 수량 */
  curMove: number;
  /** 통째로 넘어가는 뒤 카드 — 장 수 · 수량 합 */
  laterCards: number;
  laterQty: number;
  /** 나눈 뒤 지금 박스에 남는 수량 (앞 카드 + 남길 수량) · 새 박스로 넘어가는 수량 */
  stayQty: number;
  moveQty: number;
  /** 서버에 보낼 카드 */
  moves: WorkMoveRef[];
}

/** 나눌 수 없는 까닭 (null = 나눌 수 있다) */
export type SplitProblem = 'needKeep' | 'nothing' | 'whole' | null;

const share = (card: WowWorkCard): number => Math.max(0, card.plan_qty);

const moveRef = (card: WowWorkCard, moveQty: number): WorkMoveRef => ({
  product_id: card.product_id,
  location_id: card.location_id,
  plan_qty: card.plan_qty,
  move_qty: moveQty,
});

// ── 계획 — index = 지금 카드 자리 · keep = 지금 박스에 남길 수량 (null = 아직 넣지 않음) ──
export function buildSplitPlan(cards: WowWorkCard[], index: number, keep: number | null): SplitPlan | null {
  const card = cards[index];
  if (!card) return null;

  const total = share(card);
  const valid = keep !== null && Number.isInteger(keep) && keep >= 0 && keep <= total;
  const curMove = valid ? total - (keep as number) : 0;
  const later = cards.slice(index + 1).filter((c) => share(c) > 0);
  const laterQty = later.reduce((s, c) => s + share(c), 0);
  const beforeQty = cards.slice(0, index).reduce((s, c) => s + share(c), 0);

  return {
    share: total,
    keep: valid ? keep : null,
    curMove,
    laterCards: later.length,
    laterQty,
    stayQty: beforeQty + (valid ? (keep as number) : 0),
    moveQty: curMove + laterQty,
    moves: [...(curMove > 0 ? [moveRef(card, curMove)] : []), ...later.map((c) => moveRef(c, share(c)))],
  };
}

// ── 나눌 수 없는 까닭 (먼저 걸리는 것 하나) ──
export function splitProblem(plan: SplitPlan): SplitProblem {
  if (plan.keep === null) return 'needKeep';
  if (plan.moveQty <= 0) return 'nothing';
  if (plan.stayQty <= 0) return 'whole';
  return null;
}

// ── 새로 받은 카드가 "보낸 대로 나뉜 뒤" 의 모습인가 ──
//   응답을 받지 못했을 때(연결 끊김 · 시간 초과) 실제로 나뉘었는지 알아내는 데 쓴다.
//   옮긴 카드마다: 전부 옮겼으면 그 카드가 없어졌고(또는 몫 0), 일부만 옮겼으면 몫이 그만큼 줄어 있다
export function isSplitApplied(fresh: WowWorkCard[], moves: WorkMoveRef[]): boolean {
  if (moves.length === 0) return false;
  return moves.every((m) => {
    const now = fresh.find((c) => c.product_id === m.product_id && c.location_id === m.location_id);
    return (now ? share(now) : 0) === m.plan_qty - m.move_qty;
  });
}

'use client';

import { useCallback, useRef, useState } from 'react';
import type { WowWorkCard, WowWorkDeck } from '../../../storage/types';
import type { WowSizeChoice } from '../../../storage/utils/wowBoxSize';
import { fetchWorkDeck, postWork, SAVE_RETRIES, WowWorkError, type WorkCardRef, type WorkMoveRef } from '../utils/wowWorkApi';

// ============================================================
// useWowDeck — 박스 하나의 카드 + 저장
//
//   · reload   : 서버에서 카드를 새로 받는다. 받을 때마다 loadSeq 가 1 늘어난다
//                (화면이 "지금 보던 카드 자리" 를 다시 맞추는 신호).
//                받는 동안에는 가지고 있던 카드를 그대로 둔다 — 응답이 오면 바꿔 끼운다 (화면이 비지 않는다)
//   · find     : [찾음] · [부족] · 취소(null) 를 서버에 저장만 한다.
//                위치 카드에서 몫보다 적게 꺼내면 나머지가 다른 카드로 다시 나오므로,
//                저장한 뒤에는 부르는 쪽이 reload 로 카드를 새로 받는다 (여기서 카드를 고쳐 넣지 않는다)
//   · saveMemo : 메모 저장 ('' = 지움). 메모는 카드 구성을 바꾸지 않아 그 카드만 고쳐 넣는다
//   · changeSize : 담는 박스의 크기 변경 (실제 치수 또는 비닐). 카드는 그대로라 박스의 크기만 고쳐 넣는다.
//                등급(극소 ~ 대2)은 서버가 치수로 정해 돌려준다 — 등급이 바뀌었으면 박스 라벨을 다시 뽑아야 한다 (relabel)
//   · complete : [작업완료]
//   · splitBox : [박스 나누기] — 고른 카드를 새 박스로 넘긴다 (새 박스 번호는 서버가 로켓에서 받아 온다).
//                카드 구성이 바뀌므로 끝난 뒤에는 부르는 쪽이 reload 로 카드를 새로 받는다.
//                두 번 보내면 박스가 두 번 나뉘므로 다시 보내지 않는다
//
//   보내는 몫(plan_qty)은 항상 받은 카드의 값 그대로다 (표시한 "여기엔 없음" 카드는 0 일 수 있다).
//   실패는 그대로 던진다 (WowWorkError).
// ============================================================

/**
 * 박스 크기 변경 결과 — prev · prevDims = 바꾸기 전 등급 · 치수(없었으면 null) · size · dims = 저장된 등급 · 치수
 * changed = 실제로 바뀌었는지 · relabel = 등급이 바뀌어 박스 라벨을 다시 뽑아야 하는지
 */
export interface SizeChange {
  prev: string | null;
  prevDims: string | null;
  size: string;
  dims: string | null;
  changed: boolean;
  relabel: boolean;
}

/** 박스 나누기 결과 — 새 박스의 번호 · 크기(등급 · 치수 — 치수는 비닐이거나 적지 못했으면 null) · 넘어간 수량 */
export interface SplitDone {
  newBoxNo: number;
  boxSize: string;
  boxDims: string | null;
  movedQty: number;
}

const textOrNull = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

const cardRef = (card: WowWorkCard): WorkCardRef => ({
  product_id: card.product_id,
  location_id: card.location_id,
  plan_qty: card.plan_qty,
});

export function useWowDeck(boxId: string, operatorName: string) {
  const [deck, setDeck] = useState<WowWorkDeck | null>(null);
  const [loadSeq, setLoadSeq] = useState(0);
  const latestRef = useRef<WowWorkDeck | null>(null);
  const requestRef = useRef(0);

  const commit = useCallback((next: WowWorkDeck) => {
    latestRef.current = next;
    setDeck(next);
  }, []);

  // ── 서버에서 새로 받기 (요청이 겹치면 마지막 것만 쓴다) ──
  const reload = useCallback(async (): Promise<WowWorkDeck> => {
    requestRef.current += 1;
    const my = requestRef.current;
    const data = await fetchWorkDeck(boxId);
    if (my === requestRef.current) {
      commit(data);
      setLoadSeq((n) => n + 1);
    }
    return data;
  }, [boxId, commit]);

  // ── 박스에 들어옴 (신규 → 작업중) ──
  const open = useCallback(async (): Promise<void> => {
    await postWork(boxId, operatorName, { action: 'open' });
  }, [boxId, operatorName]);

  // ── 찾음 · 부족 · 취소 (저장만 — 카드는 부르는 쪽이 새로 받는다) ──
  const find = useCallback(async (card: WowWorkCard, foundQty: number | null): Promise<void> => {
    await postWork(boxId, operatorName, { action: 'find', ...cardRef(card), found_qty: foundQty }, SAVE_RETRIES);
  }, [boxId, operatorName]);

  // ── 메모 (서버가 앞뒤 빈칸을 다듬어 돌려준 값으로 그 카드만 고친다) ──
  const saveMemo = useCallback(async (card: WowWorkCard, memo: string): Promise<void> => {
    const res = await postWork(boxId, operatorName, { action: 'memo', ...cardRef(card), memo }, SAVE_RETRIES);
    const saved = typeof res.memo === 'string' && res.memo ? res.memo : null;
    const cur = latestRef.current;
    if (!cur) return;
    const patch: Partial<WowWorkCard> = {
      memo: saved,
      memo_by: saved ? operatorName : null,
      memo_at: saved ? new Date().toISOString() : null,
    };
    commit({ ...cur, cards: cur.cards.map((c) => (c.key === card.key ? { ...c, ...patch } : c)) });
  }, [boxId, operatorName, commit]);

  // ── 박스 크기 변경 (서버가 돌려준 등급 · 치수로 머리의 크기만 고친다) ──
  const changeSize = useCallback(async (choice: WowSizeChoice): Promise<SizeChange> => {
    const res = await postWork(boxId, operatorName, { action: 'size', box_size: choice.size, box_dims: choice.dims }, SAVE_RETRIES);
    const size = textOrNull(res.size) ?? choice.size;
    const dims = 'dims' in res ? textOrNull(res.dims) : choice.dims;
    const cur = latestRef.current;
    if (cur) commit({ ...cur, box: { ...cur.box, box_size: size, box_dims: dims } });
    return {
      prev: textOrNull(res.prev), prevDims: textOrNull(res.prev_dims), size, dims,
      changed: res.changed === true, relabel: res.relabel === true,
    };
  }, [boxId, operatorName, commit]);

  // ── 작업완료 ──
  const complete = useCallback(async (): Promise<void> => {
    await postWork(boxId, operatorName, { action: 'complete' });
  }, [boxId, operatorName]);

  // ── 박스 나누기 (결과를 읽을 수 없으면 "됐는지 모름" 으로 던진다 — 부르는 쪽이 카드를 새로 받아 확인한다) ──
  const splitBox = useCallback(async (choice: WowSizeChoice, moves: WorkMoveRef[]): Promise<SplitDone> => {
    const res = await postWork(boxId, operatorName, { action: 'split', box_size: choice.size, box_dims: choice.dims, cards: moves });
    const { new_box_no: newBoxNo, box_size: size, moved_qty: movedQty } = res;
    if (typeof newBoxNo !== 'number' || !Number.isInteger(newBoxNo)
      || typeof size !== 'string' || typeof movedQty !== 'number' || !Number.isInteger(movedQty)) {
      throw new WowWorkError('', { network: true });
    }
    return { newBoxNo, boxSize: size, boxDims: textOrNull(res.box_dims), movedQty };
  }, [boxId, operatorName]);

  return { deck, loadSeq, reload, open, find, saveMemo, changeSize, complete, splitBox };
}

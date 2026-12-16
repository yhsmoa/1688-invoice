'use client';

import { useEffect, useState } from 'react';
import type { LedgerRow, MovementKind } from '../types';

// ============================================================
// useShelfLedger — 처리 로그 창의 "배치" 기록 (상품 1개)
//
//   [배치] 열 = 지금 재고 선반에 있는 수량 (재고 원장 ft_storage_movements 의 합).
//   처리 로그에는 그 수량이 어떻게 생겼는지 보이도록 원장에서 선반 수량을 바꾼 기록을 같이 보여 준다.
//     · 배치(PUTAWAY)        선반에 올림      +
//     · 포장 철회 복귀(UNPACK) 꺼냈던 선반으로   +
//     · 조정(ADJUST)         재고 수량 정정    ±
//   꺼냄(PICK)은 넣지 않는다 — 같은 일이 포장 기록으로 이미 보인다 (선반 −n = 포장 +n).
//   위치 이동(MOVE)도 넣지 않는다 — 상품의 선반 수량 합은 그대로다.
//
//   GET /api/ft/storage/ledger (재고 화면의 상품 상세와 같은 조회) — 창을 열 때 한 번,
//   refreshKey 가 바뀌면(기록 철회 뒤 재조회 등) 다시 읽는다. 읽지 못하면 빈 목록 (기록만 남긴다).
// ============================================================

const SHELF_LOG_KINDS: ReadonlySet<MovementKind> = new Set<MovementKind>(['PUTAWAY', 'UNPACK', 'ADJUST']);

/** 처리 로그의 유형 글자 — 창고 화면(storage.kind.*)과 같은 이름 */
export const SHELF_LOG_LABEL: Partial<Record<MovementKind, string>> = {
  PUTAWAY: '배치',
  UNPACK: '포장 철회 복귀',
  ADJUST: '조정',
};

/** 부호 붙인 수량 — +30 / -5 */
export const signedQty = (delta: number): string => (delta > 0 ? `+${delta}` : String(delta));

export function useShelfLedger(
  userId: string | null | undefined,
  productId: string | null | undefined,
  enabled: boolean,
  refreshKey?: unknown,
): LedgerRow[] {
  const [rows, setRows] = useState<LedgerRow[]>([]);

  useEffect(() => {
    if (!enabled || !userId || !productId) {
      setRows([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `/api/ft/storage/ledger?user_id=${encodeURIComponent(userId)}&product_id=${encodeURIComponent(productId)}`,
          { cache: 'no-store' },
        );
        const json = await res.json();
        if (cancelled) return;
        if (!json.success) throw new Error(json.error);
        setRows((json.data as LedgerRow[]).filter((r) => SHELF_LOG_KINDS.has(r.kind)));
      } catch (err) {
        if (cancelled) return;
        console.error('배치 기록 조회 오류:', err);
        setRows([]);
      }
    })();
    return () => { cancelled = true; };
  }, [userId, productId, enabled, refreshKey]);

  return rows;
}

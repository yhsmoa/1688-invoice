import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { agingLinkQuery, parseAgingLink, type AgingLink } from '../../../lib/orderAging';

// ============================================================
// useAgingFilter — 홈 경과일 표에서 넘어온 상품만 보기
//
//   주소: /order-status-v2?aging=arrived&user=BO&day=8  (lib/orderAging 의 AgingLink)
//     → /api/ft/order-aging/items 로 상품 id 목록을 받고, 그 사업자를 선택한다 (onUserResolved)
//   · 주소가 기준이다 — 새로고침 · 뒤로가기에도 같은 목록이 열린다
//   · clear() 는 주소의 조건을 지운다 (사용자 변경 · [✕])
// ============================================================

type AgingState =
  | { status: 'idle' | 'loading' | 'error' }
  | { status: 'ready'; userId: string; itemIds: Set<string> };

const PAGE_PATH = '/order-status-v2';

export function useAgingFilter(selectedUserId: string, onUserResolved: (userId: string) => void) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const link = useMemo<AgingLink | null>(() => parseAgingLink(searchParams), [searchParams]);
  const query = link ? agingLinkQuery(link) : null;

  const [state, setState] = useState<AgingState>({ status: 'idle' });
  // 마지막 요청만 반영 — 조건이 바뀌거나 해제된 뒤 늦게 온 응답은 버린다
  const requestSeq = useRef(0);
  const onUserResolvedRef = useRef(onUserResolved);
  onUserResolvedRef.current = onUserResolved;

  // ── 주소의 조건 → 상품 목록 조회 + 사업자 선택 ──
  useEffect(() => {
    const seq = ++requestSeq.current;
    if (!query) {
      setState({ status: 'idle' });
      return;
    }
    setState({ status: 'loading' });
    (async () => {
      try {
        const res = await fetch(`/api/ft/order-aging/items?${query}`, { cache: 'no-store' });
        const json = await res.json();
        if (seq !== requestSeq.current) return;
        if (!json.success) throw new Error(json.error);
        setState({ status: 'ready', userId: json.user_id, itemIds: new Set(json.item_ids as string[]) });
        onUserResolvedRef.current(json.user_id);
      } catch (err) {
        if (seq !== requestSeq.current) return;
        console.error('경과일 상품 목록 조회 오류:', err);
        setState({ status: 'error' });
      }
    })();
  }, [query]);

  // ── 해제 ──
  const clear = useCallback(() => {
    if (!query) return;
    requestSeq.current += 1;
    setState({ status: 'idle' });
    router.replace(PAGE_PATH, { scroll: false });
  }, [query, router]);

  return {
    /** 지금 걸린 조건 (표시용) — 없으면 null */
    link: state.status === 'idle' ? null : link,
    /** 보여 줄 상품 id — 조건이 없으면 null (전체) */
    itemIds: state.status === 'ready' && state.userId === selectedUserId ? state.itemIds : null,
    loading: state.status === 'loading',
    failed: state.status === 'error',
    clear,
  };
}

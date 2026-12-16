import { useState, useEffect, useCallback, useMemo } from 'react';

// ============================================================
// 타입 정의
// ============================================================
export interface FtUser {
  id: string;
  full_name: string;
  user_code: string;
  brand: string | null;
  vender_name: string | null;
  // /api/ft/users 는 ft_users 의 나머지 컬럼도 그대로 내려준다(비밀번호만 제외).
  // 라벨 계정 정보 바인딩(lib/labelTypes.ts ACCOUNT_FIELDS)에서 쓴다.
  username?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  /** 여러 서브 계정을 묶는 상위 계정 식별자 (예: BZ/BR/BO 가 전부 "immong") */
  master_account?: string | null;
}

export interface FtOrderItem {
  id: string;
  /** ft_users.id — FT_ORDER_ITEMS_DISPLAY_SELECT 에 포함 (V3 저장 시 사용자 일치 검증) */
  user_id?: string | null;
  order_no: string | null;
  item_no: string | null;
  item_name: string | null;
  option_name: string | null;
  order_qty: number | null;
  barcode: string | null;
  china_option1: string | null;
  china_option2: string | null;
  price_cny: number | null;
  price_total_cny: number | null;
  img_url: string | null;
  coupang_shipment_size: string | null;
  status: string | null;
  composition: string | null;
  recommanded_age: string | null;
  set_total: number | null;
  set_seq: number | null;
  product_no: string | null;
  product_id: string | null;
  site_url: string | null;
  '1688_order_id': string | null;
  '1688_offer_id': string | null;
  shipment_type: string | null;
  /** 입고 후 경로 — SHIPMENT(바로 쉽먼트) / STOCK(재고 보관) */
  arrival_route?: string | null;
  customs_category: string | null;
  created_at?: string | null;
  note_notice?: string | null;
  note_cn?: string | null;
  personal_order_no?: string | null;
  // 라벨 바인딩용으로 추가 조회하는 컬럼 (lib/ftOrderItemsSelect.ts) — 화면 표시엔 안 쓴다
  note_kr?: string | null;
  kc?: boolean | null;
  kc_type?: string | null;
  vendor_option_id?: string | null;
  price_krw?: number | null;
  price_total_krw?: number | null;
  price_delivery_cny?: number | null;
  price_delivery_kr?: number | null;
  item_seq?: number | null;
  arrival_qty?: number | null;
  shipped_qty?: number | null;
  cancel_qty?: number | null;
  requested_date?: string | null;
}

// ============================================================
// useFtUsers — ft_users 목록 조회
// ============================================================
export function useFtUsers() {
  const [users, setUsers] = useState<FtUser[]>([]);
  const [loading, setLoading] = useState(false);

  const fetchUsers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/ft/users');
      const json = await res.json();
      if (json.success) {
        setUsers(json.data);
      } else {
        console.error('ft_users 조회 실패:', json.error);
      }
    } catch (err) {
      console.error('ft_users fetch 오류:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  // 컴포넌트 마운트 시 자동 fetch
  useEffect(() => {
    fetchUsers();
  }, [fetchUsers]);

  return { users, loading, refetch: fetchUsers };
}

// ============================================================
// useFtOrderItems — ft_order_items 조회 (user_id + status)
// ============================================================
export function useFtOrderItems() {
  const [items, setItems] = useState<FtOrderItem[]>([]);
  const [loading, setLoading] = useState(false);

  const fetchItems = useCallback(async (userId: string, status: string = 'PROCESSING') => {
    if (!userId) {
      setItems([]);
      return;
    }

    setLoading(true);
    try {
      const res = await fetch(`/api/ft/order-items?user_id=${userId}&status=${status}`);
      const json = await res.json();
      if (json.success) {
        setItems(json.data);
      } else {
        console.error('ft_order_items 조회 실패:', json.error);
      }
    } catch (err) {
      console.error('ft_order_items fetch 오류:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  const clearItems = useCallback(() => {
    setItems([]);
  }, []);

  return { items, loading, fetchItems, clearItems };
}

// ============================================================
// useFtSearch — 클라이언트 필터링
//   - 일반검색: item_name, option_name, barcode, order_no, item_no
//   - 주문번호: 1688_order_id 단독 검색
//   - 비고검색: note_cn 단독 검색 (다른 배송번호가 메모된 경우 등)
// ============================================================
export function useFtSearch(items: FtOrderItem[], searchType: string = '일반검색') {
  const [searchTerm, setSearchTerm] = useState('');

  // 검색어 기반 필터링 (메모이제이션)
  const filteredItems = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    if (!term) return items;

    // 주문번호 모드: 1688_order_id 로만 필터
    if (searchType === '주문번호') {
      return items.filter((item) =>
        (item['1688_order_id'] || '').toLowerCase().includes(term)
      );
    }

    // 비고검색 모드: note_cn 로만 필터
    if (searchType === '비고검색') {
      return items.filter((item) =>
        (item.note_cn || '').toLowerCase().includes(term)
      );
    }

    // 일반검색 모드: 상품명, 옵션, 바코드, 주문번호, 글번호
    return items.filter((item) => {
      const name = (item.item_name || '').toLowerCase();
      const option = (item.option_name || '').toLowerCase();
      const barcode = (item.barcode || '').toLowerCase();
      const orderNo = (item.order_no || '').toLowerCase();
      const itemNo = (item.item_no || '').toLowerCase();

      return (
        name.includes(term) ||
        option.includes(term) ||
        barcode.includes(term) ||
        orderNo.includes(term) ||
        itemNo.includes(term)
      );
    });
  }, [items, searchTerm, searchType]);

  const clearSearch = useCallback(() => {
    setSearchTerm('');
  }, []);

  return { searchTerm, setSearchTerm, filteredItems, clearSearch };
}

// ============================================================
// useFtFulfillmentSummary — ARRIVAL / CANCEL / RETURN / PACKED / SHIPMENT 합산
//
// items가 변경될 때마다 ft_fulfillments를 일괄 조회 (1회 fetch)
// type별로 order_item_id → quantity 합계 Map을 각각 반환
//
// arrivalMap     : type=ARRIVAL                → 입고 열
// cancelMap      : type=CANCEL                 → 취소 (주문 취소)
// returnMap      : type=RETURN                 → 반품 (입고 후 돌려보냄)
// packedMap      : type=PACKED                 → 포장 (전체)
// shipmentMap    : type=SHIPMENT               → 출고
// exportMap      : PACKED+shipment_id IS NOT NULL (product_id 기준) — 출고완료 표시용
// shippedItemMap : PACKED+shipment_id IS NOT NULL (order_item_id 기준) — 진행 공식용
// shelfMap       : 배치 = 지금 재고 선반에 있는 수량 (product_id 기준, 보관(S) 상품만) — 배치 열
//                  (재고 원장의 합 — supabase/perf/002_lookup_shelf.sql)
// ============================================================
export type FulfillmentRow = {
  id: string;
  order_item_id: string;
  quantity: number;
  type: string;
  created_at: string;
  operator_name: string | null;
  product_id?: string | null;
  shipment_id?: string | null;
};

type FulfillmentMaps = {
  arrivalMap: Map<string, number>;
  packedMap: Map<string, number>;
  cancelMap: Map<string, number>;
  returnMap: Map<string, number>;
  shipmentMap: Map<string, number>;
  exportMap: Map<string, number>;
  shippedItemMap: Map<string, number>;
  /** product_id → 배치(지금 재고 선반에 있는 수량) */
  shelfMap: Map<string, number>;
  /** 원본 fulfillment 데이터 (로그 모달 표시용) */
  rawFulfillments: FulfillmentRow[];
};

const EMPTY_MAPS: FulfillmentMaps = {
  arrivalMap: new Map(),
  packedMap: new Map(),
  cancelMap: new Map(),
  returnMap: new Map(),
  shipmentMap: new Map(),
  exportMap: new Map(),
  shippedItemMap: new Map(),
  shelfMap: new Map(),
  rawFulfillments: [],
};

export function useFtFulfillmentSummary(items: FtOrderItem[], userId: string) {
  const [maps, setMaps] = useState<FulfillmentMaps>(EMPTY_MAPS);
  const [loadingFulfillments, setLoadingFulfillments] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  // 외부에서 호출하여 강제 re-fetch
  const refreshFulfillments = useCallback(() => setRefreshKey((k) => k + 1), []);

  // items id 목록이 실제로 바뀔 때 또는 refreshKey 변경 시 fetch
  const itemIdsKey = items.map((i) => i.id).join(',');
  // outbound 조회용 — 동일 product_id 공유 행의 PACKED 이력 누락 방지
  const productIdsKey = Array.from(
    new Set(items.map((i) => i.product_id).filter((v): v is string => !!v))
  ).join(',');

  useEffect(() => {
    if (!itemIdsKey) {
      setMaps(EMPTY_MAPS);
      return;
    }

    let cancelled = false;

    const fetchSummary = async () => {
      setLoadingFulfillments(true);
      try {
        // POST body로 전송 — GET 쿼리 파라미터는 ID 수가 많으면 414 URI Too Long 발생
        const res = await fetch('/api/ft/fulfillments', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            order_item_ids: itemIdsKey.split(',').filter(Boolean),
            product_ids: productIdsKey ? productIdsKey.split(',').filter(Boolean) : undefined,
            user_id: userId || undefined,
          }),
        });
        const json = await res.json();

        if (cancelled) return;

        if (json.success) {
          // ── 타입별 클라이언트 집계 ──────────────────────────
          const arrival  = new Map<string, number>();
          const packed   = new Map<string, number>();
          const cancel   = new Map<string, number>();
          const ret      = new Map<string, number>();   // RETURN
          const shipment = new Map<string, number>();
          const exportMap = new Map<string, number>();      // PACKED + shipment_id NOT NULL → product_id 기준
          const shippedItem = new Map<string, number>();    // PACKED + shipment_id NOT NULL → order_item_id 기준 (진행 공식용)

          for (const row of json.data as FulfillmentRow[]) {
            const { order_item_id, quantity, type, product_id, shipment_id } = row;
            const qty = quantity ?? 0;

            if (type === 'ARRIVAL') {
              arrival.set(order_item_id, (arrival.get(order_item_id) ?? 0) + qty);
            } else if (type === 'PACKED') {
              // 출고 기준과 동일하게 product_id 기준 합산 (sibling order_item_id 의 PACKED 도 포함)
              if (product_id) {
                packed.set(product_id, (packed.get(product_id) ?? 0) + qty);
              }
              // PACKED + shipment_id NOT NULL → 출고완료
              if (shipment_id != null) {
                shippedItem.set(order_item_id, (shippedItem.get(order_item_id) ?? 0) + qty);
                if (product_id) {
                  exportMap.set(product_id, (exportMap.get(product_id) ?? 0) + qty);
                }
              }
            } else if (type === 'CANCEL') {
              cancel.set(order_item_id, (cancel.get(order_item_id) ?? 0) + qty);
            } else if (type === 'RETURN') {
              ret.set(order_item_id, (ret.get(order_item_id) ?? 0) + qty);
            } else if (type === 'SHIPMENT') {
              shipment.set(order_item_id, (shipment.get(order_item_id) ?? 0) + qty);
            }
          }

          // 배치 = 지금 재고 선반에 있는 수량 (product_id 기준 — 재고 원장의 합, 보관(S) 상품만 값이 있다)
          const shelf = new Map<string, number>();
          for (const s of (json.shelf ?? []) as { product_id: string; qty: number }[]) {
            shelf.set(s.product_id, s.qty);
          }

          setMaps({
            arrivalMap: arrival,
            packedMap: packed,
            cancelMap: cancel,
            returnMap: ret,
            shipmentMap: shipment,
            exportMap,
            shippedItemMap: shippedItem,
            shelfMap: shelf,
            rawFulfillments: json.data as FulfillmentRow[],
          });
        } else {
          console.error('fulfillment 조회 실패:', json.error, json.details);
        }
      } catch (err) {
        if (!cancelled) console.error('fulfillment fetch 오류:', err);
      } finally {
        if (!cancelled) setLoadingFulfillments(false);
      }
    };

    fetchSummary();

    // cleanup: race condition 방지
    return () => { cancelled = true; };
  }, [itemIdsKey, productIdsKey, userId, refreshKey]);

  return { ...maps, loadingFulfillments, refreshFulfillments };
}

// ============================================================
// 검색 결과 전체 표시 상한
//   검색(배송번호·일반·주문번호·비고)했을 때는 페이지 없이 결과 전체를 보여 준다.
//   단, 결과가 이 건수를 넘으면 행 렌더·이미지 로딩이 무거워져 페이지 표시를 유지한다.
//   상품입고 V2 · 주문상태 V2 공용
// ============================================================
export const SEARCH_SHOW_ALL_MAX = 500;

// ============================================================
// 상품입고 V2 — 검색했을 때 한 페이지에 보여줄 건수
//   작업자 요청: 검색 결과는 페이지를 넘기지 않고 보고 싶다. 다만 처음 접속(검색 전)에
//   전체를 그리면 무거우므로 검색 중에만 100건 단위로 넓힌다 (100건 이하면 사실상 한 화면).
// ============================================================
export const SEARCH_PAGE_SIZE = 100;

// ============================================================
// useFtPagination — 간단한 페이지네이션
//   showAll=true 면 페이지 없이 전체 (검색 결과 표시용)
//   [처음] [끝] 이동: goToFirstPage / goToLastPage
//   breakKeyOf 를 주면 같은 키(그룹)의 행은 페이지를 넘기지 않고 한 페이지에 둔다
//     — itemsPerPage 는 "최소 건수" 가 되고, 그룹이 끝나는 곳에서 페이지를 끊는다
//     (한 세트·한 옵션 그룹이 두 페이지에 걸쳐 헷갈리는 일이 없도록)
// ============================================================
export function useFtPagination(
  data: FtOrderItem[],
  itemsPerPage = 20,
  showAll = false,
  breakKeyOf?: (item: FtOrderItem) => string | undefined
) {
  const [currentPage, setCurrentPage] = useState(1);

  // 페이지 경계 계산 — 그룹 키가 있으면 그룹이 끝나는 곳까지 페이지를 늘린다
  const pages = useMemo<FtOrderItem[][]>(() => {
    if (showAll) return [data];
    if (data.length === 0) return [];
    const out: FtOrderItem[][] = [];
    let page: FtOrderItem[] = [];
    for (let i = 0; i < data.length; i++) {
      page.push(data[i]);
      if (page.length < itemsPerPage) continue;
      const next = data[i + 1];
      if (next && breakKeyOf) {
        const key = breakKeyOf(data[i]);
        if (key !== undefined && breakKeyOf(next) === key) continue;   // 같은 그룹 → 이어서
      }
      out.push(page);
      page = [];
    }
    if (page.length > 0) out.push(page);
    return out;
  }, [data, itemsPerPage, showAll, breakKeyOf]);

  const totalPages = Math.max(1, pages.length);

  // 데이터 변경 시 첫 페이지로 리셋
  useEffect(() => {
    setCurrentPage(1);
  }, [data.length]);

  // 전체 표시 ↔ 페이지 표시 전환, 페이지 크기(20 ↔ 검색 100) 전환 시에도 첫 페이지로
  useEffect(() => {
    setCurrentPage(1);
  }, [showAll, itemsPerPage]);

  const paginatedData = useMemo(
    () => pages[Math.min(currentPage, totalPages) - 1] ?? [],
    [pages, currentPage, totalPages]
  );

  const goToNextPage = useCallback(() => {
    setCurrentPage((p) => Math.min(p + 1, totalPages));
  }, [totalPages]);

  const goToPrevPage = useCallback(() => {
    setCurrentPage((p) => Math.max(p - 1, 1));
  }, []);

  const goToFirstPage = useCallback(() => setCurrentPage(1), []);
  const goToLastPage = useCallback(() => setCurrentPage(totalPages), [totalPages]);

  return {
    currentPage,
    setCurrentPage,
    paginatedData,
    totalPages,
    goToNextPage,
    goToPrevPage,
    goToFirstPage,
    goToLastPage,
  };
}

'use client';

import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import TopsideMenu from '../../component/TopsideMenu';
import LeftsideMenu from '../../component/LeftsideMenu';
import {
  useFtUsers,
  useFtOrderItems,
  useFtFulfillmentSummary,
  use1688DeliveryStatus,
  use1688OrderXlsx,
  useOrderStatusPagination,
  type FtOrderItem,
} from './hooks/useOrderStatusData';
import { useAgingFilter } from './hooks/useAgingFilter';
import FulfillmentLogModal, { type DeliveryTracking } from './components/FulfillmentLogModal';
import DeliveryStatusTools from './components/DeliveryStatusTools';
import NewOrderStatusButton from './components/NewOrderStatusButton';
import TypeBadge from '../../component/TypeBadge';
import AccountBadge from '../../component/AccountBadge';
import AlertCriteriaPopover from './components/AlertCriteriaPopover';
import { evaluateDeliveryAlert, type DeliveryAlert } from './utils/deliveryAlerts';
import { evaluateOrderMissing, type OrderMissing } from './utils/orderMissing';
import TypeChangePopup, { type TypeCode } from './components/TypeChangePopup';
import V2CancelModal from '../import-product-v2/components/V2CancelModal';
import { SEARCH_SHOW_ALL_MAX } from '../import-product-v2/hooks/useFtData';
import ImportUploadButtons, { V2MigrationButton } from '../import-product-v2/components/ImportUploadButtons';
import { useWorkers } from '../import-product-v2/hooks/useWorkers';
import { useLoginWorker } from '../login/hooks/useLoginWorker';
import { useImportUploads } from '../import-product-v2/hooks/useImportUploads';
import {
  DELIVERY_STATUS_KR,
  formatDeliveryDisplay,
  getDeliveryStatusMeaning,
  mergeDeliveryCodes,
} from './utils/deliveryStatusMap';
import { useLanguage } from '../../contexts/LanguageContext';
import { AGING_MAX_DAY } from '../../lib/orderAging';
import './OrderStatusV2.css';

// ============================================================
// 주문상태 V2
//
// 데이터 로직은 /import-product-v2 와 기능적으로 동일하되,
// 훅/컴포넌트/스타일은 전부 독립 (os-v2-* 네임스페이스).
// 두 페이지의 기능 분화 시 서로 영향 없도록 설계.
// ============================================================

// ── 세트 그룹 키: 같은 세트(set_total > 1 + 같은 order_no + product_id) 이면 동일 key,
//    그 외는 null. 연속 행이 같은 key면 행 사이 border 제거 대상.
function getSetGroupKey(item: FtOrderItem): string | null {
  if (item.set_total == null || item.set_total <= 1) return null;
  if (!item.product_id) return null;
  return `${item.order_no ?? ''}|${item.product_id}`;
}

const OrderStatusV2: React.FC = () => {
  // 현재 언어 (배송 상태 표시 — zh 면 원본 중국어 그대로)
  const { language } = useLanguage();
  const { t } = useTranslation();

  // ============================================================
  // 1) 사용자 드롭박스 (ft_users)
  // ============================================================
  const { users: ftUsers } = useFtUsers();
  const [selectedUserId, setSelectedUserId] = useState('');

  // ============================================================
  // 2) 데이터 조회 (order-status-v2 전용 훅)
  // ============================================================
  const { items, loading, fetchItems, clearItems, patchItem } = useFtOrderItems();
  const {
    arrivalMap,
    packedMap,
    cancelMap,
    returnMap,
    exportMap,
    shippedItemMap,
    shelfMap,
    rawFulfillments,
    refreshFulfillments,
  } = useFtFulfillmentSummary(items, selectedUserId);

  // ── [배치] 열 — 보관(S) 상품이 있는 사업자에서만 보인다 (그 밖의 사업자는 늘 빈 열이라 뺀다) ──
  //   배치 = 지금 재고 선반에 있는 수량. 열 순서는 실제 흐름 그대로 — 진행 → 입고 → 취소 → 배치 → 포장(박스에 담음) → 출고
  const showShelf = useMemo(
    () => shelfMap.size > 0 || items.some((i) => i.arrival_route === 'STOCK'),
    [items, shelfMap]
  );

  // 배송 상태 (im_1688_orders_delivery_status)
  const { statusMap: deliveryStatusMap, reload: reloadDeliveryStatus } = use1688DeliveryStatus(items);

  // [1688 XLSX] 정보 (1688_invoice_deliveryInfo_check) — 계정 배지 N / Y · 1688 주문상태(주문누락? 판정)
  const { xlsxMap: orderXlsxMap, reload: reloadOrderXlsx } = use1688OrderXlsx(items);

  // 상태 필터 (PROCESSING 기본 / ALL 전체)
  const [statusMode, setStatusMode] = useState<'PROCESSING' | 'ALL'>('PROCESSING');

  // ── 홈 경과일 표에서 넘어온 조건 — 그 칸의 상품만 표시 (사업자도 자동 선택) ──
  const aging = useAgingFilter(selectedUserId, (userId) => {
    setSelectedUserId(userId);
    fetchItems(userId, statusMode);
  });

  // ============================================================
  // 2-1) 주문 데이터 업로드·다운로드 — [V2 이전] [1688 XLSX] [XLSX 다운] [주문 ID]
  //      상품입고 V3 에서 옮겨 온 버튼. 핸들러는 import-product-v2/hooks/useImportUploads.ts
  //      (V2 이전은 N열 입고 데이터의 담당자 저장에 Worker 가 필요)
  //      [배송상황 csv] 는 이 페이지의 DeliveryStatusTools 가 이미 있어 숨긴다.
  // ============================================================
  const workers = useWorkers();
  const [selectedWorker, setSelectedWorker] = useState('');
  useLoginWorker(workers, (w) => setSelectedWorker(`${w.name} ${w.name_kr}`));
  const refetchForUploads = useCallback(
    (userId: string) => fetchItems(userId, statusMode),
    [fetchItems, statusMode]
  );
  const uploads = useImportUploads({
    selectedUserId,
    selectedWorker,
    workers,
    fetchItems: refetchForUploads,
    onDeliveryExcelUploaded: reloadOrderXlsx,
  });

  // 검색 state — filteredItems 계산 전에 선언 (TDZ 회피)
  const [searchInput, setSearchInput] = useState('');
  // null = 필터 비활성(전체), Set = 해당 id 만 표시
  const [searchFilteredIds, setSearchFilteredIds] = useState<Set<string> | null>(null);
  const [searching, setSearching] = useState(false);

  // ── ALL 모드 시 역순 정렬 (API는 item_no ASC 고정이므로 클라이언트에서 처리) ──
  const sortedItems = useMemo(() => {
    if (statusMode === 'ALL') return [...items].reverse();
    return items;
  }, [items, statusMode]);

  // ============================================================
  // 배송 경고 — 판매자/담당자 확인이 필요한 항목 (규칙: utils/deliveryAlerts.ts)
  //   배송상태·입고 집계는 이미 불러와 있으므로 화면에서 계산
  // ============================================================
  // ── 마지막 입고 시각 (order_item_id 기준) — "입고 완료 후 포장 지연" 판정용 ──
  // ── 마지막 포장 시각 (product_id 기준, 세트 sibling 공유) — "포장 완료 후 출고 지연" 판정용 ──
  const { lastArrivalMap, lastPackedMap } = useMemo(() => {
    const arrival = new Map<string, string>();
    const packed = new Map<string, string>();
    for (const f of rawFulfillments) {
      if (!f.created_at) continue;
      if (f.type === 'ARRIVAL') {
        const cur = arrival.get(f.order_item_id);
        if (!cur || f.created_at > cur) arrival.set(f.order_item_id, f.created_at);
      } else if (f.type === 'PACKED' && f.product_id) {
        const cur = packed.get(f.product_id);
        if (!cur || f.created_at > cur) packed.set(f.product_id, f.created_at);
      }
    }
    return { lastArrivalMap: arrival, lastPackedMap: packed };
  }, [rawFulfillments]);

  const deliveryAlertMap = useMemo(() => {
    const m = new Map<string, DeliveryAlert>();
    const now = new Date();
    for (const item of items) {
      const oid = item['1688_order_id'];
      const alert = evaluateDeliveryAlert({
        now,
        info: oid ? deliveryStatusMap.get(oid) : undefined,
        itemStatus: item.status,
        orderQty: item.order_qty,
        arrivalQty: arrivalMap.get(item.id) ?? 0,
        cancelQty: cancelMap.get(item.id) ?? 0,
        returnQty: returnMap.get(item.id) ?? 0,
        lastArrivalAt: lastArrivalMap.get(item.id) ?? null,
        packedQty: packedMap.get(item.product_id ?? '') ?? 0,
        lastPackedAt: lastPackedMap.get(item.product_id ?? '') ?? null,
        shipmentQty: exportMap.get(item.product_id ?? '') ?? 0,
        arrivalRoute: item.arrival_route,
      });
      if (alert) m.set(item.id, alert);
    }
    return m;
  }, [items, deliveryStatusMap, arrivalMap, cancelMap, returnMap, lastArrivalMap, packedMap, lastPackedMap, exportMap]);

  // ── 주문누락? — 1688 에서는 交易关闭 · 退款中 인데 입고·취소 안 된 수량이 남은 항목 ──
  //    (utils/orderMissing — 판정 기준)
  const orderMissingMap = useMemo(() => {
    const m = new Map<string, OrderMissing>();
    for (const item of items) {
      const oid = item['1688_order_id'];
      const missing = evaluateOrderMissing({
        statuses: oid ? orderXlsxMap.get(oid)?.statuses : undefined,
        itemStatus: item.status,
        orderQty: item.order_qty,
        arrivalQty: arrivalMap.get(item.id) ?? 0,
        cancelQty: cancelMap.get(item.id) ?? 0,
        returnQty: returnMap.get(item.id) ?? 0,
      });
      if (missing) m.set(item.id, missing);
    }
    return m;
  }, [items, orderXlsxMap, arrivalMap, cancelMap, returnMap]);

  // [⚠️ 확인필요] / [❓ 주문누락?] 모아보기 — 한 번에 하나만 켠다 (null = 끔)
  //   alert   : 경고 항목만, 경과일 많은 순
  //   missing : 주문누락? 항목만, 원래 순서
  const [listFilter, setListFilter] = useState<'alert' | 'missing' | null>(null);
  const toggleListFilter = useCallback((mode: 'alert' | 'missing') => {
    setListFilter((cur) => (cur === mode ? null : mode));
  }, []);
  // [⚠️ 확인필요] hover 중 커서 위치 — 판정 기준 팝업(AlertCriteriaPopover) 표시용
  const [alertCriteriaCursor, setAlertCriteriaCursor] = useState<{ x: number; y: number } | null>(null);

  // ── 경과일 조건 → 검색 필터 (없으면 sortedItems 전체) → 모아보기 필터 ──
  const agingIds = aging.itemIds;
  const filteredItems = useMemo(() => {
    const base = agingIds === null ? sortedItems : sortedItems.filter((i) => agingIds.has(i.id));
    const searched = searchFilteredIds === null
      ? base
      : base.filter((i) => searchFilteredIds.has(i.id));
    if (listFilter === 'missing') return searched.filter((i) => orderMissingMap.has(i.id));
    if (listFilter !== 'alert') return searched;
    return searched
      .filter((i) => deliveryAlertMap.has(i.id))
      .sort((a, b) => (deliveryAlertMap.get(b.id)?.days ?? 0) - (deliveryAlertMap.get(a.id)?.days ?? 0));
  }, [sortedItems, agingIds, searchFilteredIds, listFilter, deliveryAlertMap, orderMissingMap]);

  // ── 페이지네이션 (100개/page) — filteredItems 기준 ──
  //    검색했을 때는 결과 전체를 한 화면에 (SEARCH_SHOW_ALL_MAX 초과 시엔 페이지 유지)
  const isSearchActive = searchFilteredIds !== null || agingIds !== null;
  const showAllResults = isSearchActive && filteredItems.length <= SEARCH_SHOW_ALL_MAX;
  const {
    currentPage,
    setCurrentPage,
    paginatedData,
    totalPages,
    goToFirstPage,
    goToLastPage,
  } = useOrderStatusPagination(filteredItems, 100, showAllResults);

  // ── 세트 그룹 키 배열 (paginatedData 순서 기준) ──
  //    렌더 시 thisKey === nextKey 인 행에 '--same-group' 클래스 부여 → 행 사이 border 제거
  const setGroupRowKeys = useMemo(
    () => paginatedData.map(getSetGroupKey),
    [paginatedData]
  );



  const clearAging = aging.clear;
  const handleUserChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      const userId = e.target.value;
      clearAging();
      setSelectedUserId(userId);
      if (userId) fetchItems(userId, statusMode);
      else clearItems();
    },
    [fetchItems, clearItems, statusMode, clearAging]
  );

  // statusMode 변경 시 재조회 (유저가 선택된 경우에만)
  useEffect(() => {
    if (!selectedUserId) return;
    setSearchInput('');
    setSearchFilteredIds(null);
    fetchItems(selectedUserId, statusMode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusMode]);

  // ============================================================
  // 3) 검색 — 5개 필드 OR 매칭
  //    · 주문번호(item_no) / 상품정보(item_name+option_name) / CN옵션명(china_option1+2)
  //      / 1688_order_id  → 로컬 contains(대소문자 무관)
  //    · delivery_code   → 서버 조회 (/api/ft/order-items/by-delivery-code)
  //    · 동적 필터 X — Enter 또는 [검색] 클릭 시에만 실행
  //    · 빈 값으로 실행 → 필터 해제 (전체 표시)
  //    · state 선언은 상단(filteredItems 계산 전)에 위치
  // ============================================================
  const handleSearchInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => setSearchInput(e.target.value),
    []
  );

  const executeSearch = useCallback(async () => {
    const rawTerm = searchInput.trim();
    // 빈 값 → 필터 해제
    if (!rawTerm) {
      setSearchFilteredIds(null);
      setEditingCell(null);
      return;
    }

    const lowered = rawTerm.toLowerCase();
    setSearching(true);
    setEditingCell(null);

    // ── 1) 로컬 4개 필드 매칭 (contains, 대소문자 무관) ──
    const matched = new Set<string>();
    for (const it of items) {
      const hay = [
        it.item_no,
        it.item_name,
        it.option_name,
        it.china_option1,
        it.china_option2,
        it['1688_order_id'],
      ]
        .filter(Boolean)
        .join('\n')
        .toLowerCase();
      if (hay.includes(lowered)) matched.add(it.id);
    }

    // ── 2) delivery_code 서버 조회 + 현재 items와 교집합 ──
    try {
      const res = await fetch(
        `/api/ft/order-items/by-delivery-code?delivery_code=${encodeURIComponent(rawTerm)}`,
      );
      const json = await res.json();
      if (json.success && Array.isArray(json.data)) {
        const serverIds = new Set<string>(json.data.map((r: { id: string }) => r.id));
        for (const it of items) {
          if (serverIds.has(it.id)) matched.add(it.id);
        }
      }
    } catch (err) {
      console.error('delivery_code 검색 오류:', err);
    } finally {
      setSearching(false);
    }

    setSearchFilteredIds(matched);
  }, [searchInput, items]);

  const handleSearchKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        executeSearch();
      }
    },
    [executeSearch],
  );

  // 사용자 변경 시 검색 필터 해제
  useEffect(() => {
    setSearchFilteredIds(null);
    setSearchInput('');
  }, [selectedUserId]);

  // ============================================================
  // 4) 체크박스 선택
  // ============================================================
  const [selectedRows, setSelectedRows] = useState<Set<string>>(new Set());

  // 사용자 변경 시 선택 초기화
  useEffect(() => {
    setSelectedRows(new Set());
  }, [selectedUserId]);

  // 현재 페이지 기준 전체 선택 여부 / 전체 선택 토글 (페이지 전환 시 이전 선택은 유지)
  const isAllSelected = useMemo(
    () => paginatedData.length > 0 && paginatedData.every((item) => selectedRows.has(item.id)),
    [paginatedData, selectedRows]
  );

  const handleSelectAll = useCallback(
    (checked: boolean) => {
      setSelectedRows((prev) => {
        const next = new Set(prev);
        paginatedData.forEach((item) => {
          if (checked) next.add(item.id);
          else next.delete(item.id);
        });
        return next;
      });
    },
    [paginatedData]
  );

  const handleSelectRow = useCallback((id: string, checked: boolean) => {
    setSelectedRows((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  // ============================================================
  // 5) 처리 로그 모달 + 주문번호 컨텍스트 팝업
  //    주문번호 셀 클릭 → 컨텍스트 팝업 (1688_order_no 복사 / 페이지 방문)
  //    상품정보 셀 클릭 → 처리 로그 드로워 직접 오픈
  // ============================================================
  const [logModalItem, setLogModalItem] = useState<FtOrderItem | null>(null);
  const [logDeliveryCodes, setLogDeliveryCodes] = useState<string[]>([]);
  const [logDeliveryCodesLoading, setLogDeliveryCodesLoading] = useState(false);

  // 처리 로그 — 배송 추적 (배송상황 CSV: 택배사·송장번호·최신 물류 위치)
  const logTracking = useMemo<DeliveryTracking | null>(() => {
    const oid = logModalItem?.['1688_order_id'];
    const info = oid ? deliveryStatusMap.get(oid) : undefined;
    if (!info) return null;
    // 상세내용이 상태 원문과 같으면(예: 待揽收) 위치 정보가 아니므로 표시하지 않는다
    const description = (info.description ?? '').trim();
    return {
      courier: info.courier ?? '',
      trackingNo: info.tracking_no ?? '',
      statusLabel: DELIVERY_STATUS_KR[info.delivery_status] ?? info.delivery_status,
      location: description === info.delivery_status ? '' : description,
    };
  }, [logModalItem, deliveryStatusMap]);

  // 주문번호 셀 옆 팝업: { item, x, y } | null
  const [orderPopup, setOrderPopup] = useState<{
    item: FtOrderItem;
    x: number;
    y: number;
  } | null>(null);

  // 처리 로그 드로워 열기 (기존 동작)
  const openLogDrawer = useCallback((item: FtOrderItem) => {
    setLogModalItem(item);
    setLogDeliveryCodes([]);
    const orderId = item['1688_order_id'];
    if (orderId) {
      setLogDeliveryCodesLoading(true);
      fetch(`/api/ft/delivery-codes?order_id=${encodeURIComponent(orderId)}`)
        .then((res) => res.json())
        .then((json) => {
          if (json.success) setLogDeliveryCodes(json.data);
        })
        .catch(() => {})
        .finally(() => setLogDeliveryCodesLoading(false));
    }
  }, []);

  // 주문번호 셀 클릭 → 마우스 위치에 팝업 오픈
  const handleOrderCellClick = useCallback((e: React.MouseEvent, item: FtOrderItem) => {
    setOrderPopup({ item, x: e.clientX, y: e.clientY });
  }, []);

  // 팝업 → [1688_order_no 복사]
  //   · HTTPS / localhost: navigator.clipboard 사용
  //   · HTTP LAN 등 비보안 컨텍스트: textarea + execCommand('copy') fallback
  const handlePopupCopyOrderNo = useCallback(async () => {
    if (!orderPopup) return;
    const orderId = orderPopup.item['1688_order_id'];
    setOrderPopup(null);
    if (!orderId) return;

    let copied = false;

    // ── 1) 모던 API (보안 컨텍스트) ──
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(orderId);
        copied = true;
      } catch (err) {
        console.error('clipboard.writeText 실패:', err);
      }
    }

    // ── 2) 레거시 fallback (HTTP + LAN IP 지원) ──
    if (!copied) {
      try {
        const ta = document.createElement('textarea');
        ta.value = orderId;
        ta.style.position = 'fixed';
        ta.style.top = '0';
        ta.style.left = '0';
        ta.style.width = '1px';
        ta.style.height = '1px';
        ta.style.opacity = '0';
        ta.style.pointerEvents = 'none';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        copied = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch (err) {
        console.error('execCommand copy 실패:', err);
      }
    }

    if (!copied) {
      alert('클립보드 복사에 실패했습니다. 브라우저 설정을 확인해주세요.');
    }
  }, [orderPopup]);

  // 팝업 → [페이지 방문] (site_url 새 탭 오픈)
  const handlePopupVisitPage = useCallback(() => {
    if (!orderPopup) return;
    const item = orderPopup.item;
    setOrderPopup(null);
    const url = item.site_url?.trim();
    if (!url) return;
    const normalized = /^https?:\/\//i.test(url) ? url : `https://${url}`;
    window.open(normalized, '_blank', 'noopener,noreferrer');
  }, [orderPopup]);

  const handleLogModalClose = useCallback(() => {
    setLogModalItem(null);
    setLogDeliveryCodes([]);
  }, []);

  // ============================================================
  // 6) 타입 배지 변경 팝업 (A/B/C/X)
  //    타입 셀 클릭 → 컨텍스트 팝업 → 선택 시 ft_order_items PATCH
  // ============================================================
  const [typePopup, setTypePopup] = useState<{
    item: FtOrderItem;
    x: number;
    y: number;
  } | null>(null);

  const handleTypeCellClick = useCallback((e: React.MouseEvent, item: FtOrderItem) => {
    setTypePopup({ item, x: e.clientX, y: e.clientY });
  }, []);

  // ── 타입 코드 → DB 필드 매핑 (X 는 쿠팡 사이즈를 비운다 — 화면과 DB 가 같게) ──
  const TYPE_FIELD_MAP: Record<string, { shipment_type: string; coupang_shipment_size: string | null }> = {
    A: { shipment_type: 'COUPANG', coupang_shipment_size: 'Small' },
    B: { shipment_type: 'COUPANG', coupang_shipment_size: 'Medium' },
    C: { shipment_type: 'COUPANG', coupang_shipment_size: 'Large' },
    X: { shipment_type: 'DIRECT', coupang_shipment_size: null },
  };

  // ── 타입 변경 — 상품(세트 구성품 전체) 단위, 서버가 실제로 바꾼 행만 로컬 반영 ──
  //   A~X : 포장 타입 기록 + 경로 SHIPMENT (재고가 남아 있으면 서버 409 — 트리거)
  //   S   : 경로 STOCK + shipment_type 비움 (쿠팡사이즈·P번호는 보존 → 꺼낼 때 바로 A/B/C)
  const handleTypeChange = useCallback(async (code: TypeCode) => {
    if (!typePopup) return;
    const { item } = typePopup;
    setTypePopup(null);

    const body = code === 'S'
      ? { arrival_route: 'STOCK', fields: { shipment_type: null } }
      : { arrival_route: 'SHIPMENT', fields: TYPE_FIELD_MAP[code] };
    if (!body.fields) return;

    try {
      const res = await fetch('/api/ft/order-items/arrival-route', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: selectedUserId, item_id: item.id, ...body }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        alert('타입 변경 실패: ' + (json.error || '알 수 없는 오류'));
        return;
      }
      const patch = json.patch as Partial<FtOrderItem>;
      for (const id of (json.ids as string[]) ?? []) patchItem(id, patch);
    } catch (err) {
      alert('타입 변경 중 오류: ' + (err instanceof Error ? err.message : ''));
    }
  }, [typePopup, patchItem, selectedUserId]);

  // ============================================================
  // 7) 비고 KR/CN 인라인 편집 (contentEditable + blur 저장)
  // ============================================================
  type NoteField = 'note_notice' | 'note_cn';

  const [editingCell, setEditingCell] = useState<{ id: string; field: NoteField } | null>(null);
  const editingCellRef = useRef<HTMLTableCellElement | null>(null);

  // 편집 시작 시 해당 셀에 focus + 커서 맨 뒤로
  useEffect(() => {
    if (!editingCell) return;
    const el = editingCellRef.current;
    if (!el) return;
    el.focus();
    // 커서를 컨텐츠 끝으로 이동
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  }, [editingCell]);

  const handleStartEditNote = useCallback((id: string, field: NoteField) => {
    setEditingCell({ id, field });
  }, []);

  const handleFinishEditNote = useCallback(async (
    id: string,
    field: NoteField,
    rawValue: string,
  ) => {
    // contentEditable innerText 를 그대로 사용 (줄바꿈 \n 보존)
    const next = rawValue ?? '';
    const current = items.find((i) => i.id === id)?.[field] ?? '';
    setEditingCell(null);

    // 동일값 → 네트워크 호출 skip
    if (next === (current ?? '')) return;

    // ── optimistic 로컬 업데이트 ──
    const nextValue = next === '' ? null : next;
    patchItem(id, { [field]: nextValue });

    // ── PATCH ──
    try {
      const res = await fetch('/api/ft/order-items', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, fields: { [field]: nextValue } }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        // 실패 → 롤백
        patchItem(id, { [field]: current });
        alert('비고 저장 실패: ' + (json.error || '알 수 없는 오류'));
      }
    } catch (err) {
      patchItem(id, { [field]: current });
      alert('비고 저장 중 오류: ' + (err instanceof Error ? err.message : ''));
    }
  }, [items, patchItem]);

  const handleFulfillmentDelete = useCallback(async (fulfillmentId: string) => {
    const res = await fetch(`/api/ft/fulfillments?id=${fulfillmentId}`, { method: 'DELETE' });
    const result = await res.json();
    if (!result.success) {
      alert(result.error || '삭제 실패');
      return;
    }
    refreshFulfillments();
  }, [refreshFulfillments]);

  // ============================================================
  // 8) 액션 버튼 UI 상태
  // ============================================================
  const checkedCount = selectedRows.size;

  // ============================================================
  // 8-1) 반품 모달 — /import-product-v2 의 V2CancelModal 재사용
  //   체크된 행 있으면 해당 항목, 없으면 전체 items — 기존 import-product-v2 패턴 동일
  // ============================================================
  const [isCancelModalOpen, setIsCancelModalOpen] = useState(false);

  const cancelItems = useMemo(
    () => (selectedRows.size > 0
      ? items.filter((item) => selectedRows.has(item.id))
      : items),
    [items, selectedRows]
  );

  // ── 테이블 총 colSpan (14열: 기존 12 + 비고 KR + 비고 CN, 배치 열이 보이면 +1) ──
  const TOTAL_COLS = showShelf ? 15 : 14;

  // ============================================================
  // 렌더링
  // ============================================================
  return (
    <div className="order-status-v2-layout">
      <TopsideMenu />
      <div className="order-status-v2-main-content">
        <LeftsideMenu />
        <main className="order-status-v2-content">
          <div className="order-status-v2-container">

            {/* ── 타이틀 + 사용자 드롭다운 ── */}
            <div className="order-status-v2-header">
              <div className="order-status-v2-header-left">
                <h1 className="order-status-v2-title">주문상태 V2 😈</h1>
                {/* [V2 이전] — Worker 선택 후 활성화 */}
                <select
                  className="order-status-v2-user-dropdown os-v2-worker-dropdown"
                  value={selectedWorker}
                  onChange={(e) => setSelectedWorker(e.target.value)}
                >
                  <option value="">Worker</option>
                  {workers.map((w) => (
                    <option key={w.id} value={`${w.name} ${w.name_kr}`}>
                      {w.name} {w.name_kr}
                    </option>
                  ))}
                </select>
                <V2MigrationButton
                  uploads={uploads}
                  selectedUserId={selectedUserId}
                  selectedWorker={selectedWorker}
                  className="os-v2-delivery-tool-btn"
                />
              </div>
              <div className="order-status-v2-header-right">
                {items.length > 0 && (
                  <span className="order-status-v2-count">
                    {isSearchActive || listFilter !== null
                      ? `${filteredItems.length} / ${items.length}건`
                      : `총 ${items.length}건`}
                  </span>
                )}
                {/* 신규주문 상황 — auto-1688-order "신규주문건" 보드와 같은 집계 (ft_carts ORDER) */}
                <NewOrderStatusButton />
                {/* 배송상황 갱신 — [배송상황 콘솔] 스크립트 복사 / [배송상황 csv] 업로드 */}
                <DeliveryStatusTools onUploaded={reloadDeliveryStatus} />
                {/* 1688 XLSX / XLSX 다운 / 주문 ID */}
                <div className="os-v2-delivery-tools">
                  <ImportUploadButtons
                    uploads={uploads}
                    selectedUserId={selectedUserId}
                    buttonClassName="os-v2-delivery-tool-btn"
                    hideCsv
                  />
                </div>
                <select
                  className="order-status-v2-user-dropdown"
                  value={selectedUserId}
                  onChange={handleUserChange}
                >
                  <option value="">사용자 선택</option>
                  {ftUsers.map((user) => (
                    <option key={user.id} value={user.id}>
                      {user.vender_name || user.full_name} {user.user_code}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* ── 검색 폼 ── */}
            <div className="order-status-v2-search-bar">
              <input
                type="text"
                className="order-status-v2-search-input"
                placeholder="검색어를 입력하세요"
                value={searchInput}
                onChange={handleSearchInputChange}
                onKeyDown={handleSearchKeyDown}
              />
              <button
                className="order-status-v2-search-btn"
                onClick={executeSearch}
                disabled={searching}
              >
                {searching ? '검색 중...' : '검색'}
              </button>
            </div>

            {/* ── 액션 바: 상태 필터 (왼쪽) / 반품 버튼 (오른쪽) ── */}
            <div className="order-status-v2-action-bar">
              <div className="order-status-v2-action-left">
                <select
                  className="order-status-v2-status-select"
                  value={statusMode}
                  onChange={(e) => setStatusMode(e.target.value as 'PROCESSING' | 'ALL')}
                  disabled={!selectedUserId}
                >
                  <option value="PROCESSING">PROCESSING</option>
                  <option value="ALL">ALL</option>
                </select>
                {/* 배송 경고 모아보기 — 선택한 사용자 항목 중 확인 필요한 것만 */}
                {/*   hover 는 감싼 span 에서 받는다 (disabled 버튼은 마우스 이벤트가 없음) */}
                <span
                  className="os-v2-alert-btn-wrap"
                  onMouseMove={(e) => setAlertCriteriaCursor({ x: e.clientX, y: e.clientY })}
                  onMouseLeave={() => setAlertCriteriaCursor(null)}
                >
                  <button
                    type="button"
                    className={`os-v2-alert-btn ${listFilter === 'alert' ? 'active' : ''}`}
                    onClick={() => toggleListFilter('alert')}
                    disabled={!selectedUserId || (deliveryAlertMap.size === 0 && listFilter !== 'alert')}
                  >
                    ⚠️ 확인필요 {deliveryAlertMap.size}
                  </button>
                </span>
                {alertCriteriaCursor && <AlertCriteriaPopover x={alertCriteriaCursor.x} y={alertCriteriaCursor.y} />}
                {/* 주문누락? 모아보기 — 1688 에서 交易关闭 · 退款中 인데 입고·취소 안 된 수량이 남은 항목 */}
                <button
                  type="button"
                  className={`os-v2-alert-btn os-v2-missing-btn ${listFilter === 'missing' ? 'active' : ''}`}
                  onClick={() => toggleListFilter('missing')}
                  disabled={!selectedUserId || (orderMissingMap.size === 0 && listFilter !== 'missing')}
                  title={'1688 주문상태가 交易关闭(거래 종료) · 退款中(환불 중) 인데\n입고·취소·반품 처리 안 된 수량이 남은 항목 ([1688 XLSX] 기준)'}
                >
                  ❓ 주문누락? {orderMissingMap.size}
                </button>
                {/* 홈 경과일 표에서 넘어온 조건 — [✕] 로 해제하면 전체 목록 */}
                {aging.link && (
                  <span className="os-v2-aging-chip">
                    {aging.link.userCode} · {t(`orderAging.${aging.link.kind}`)}{' '}
                    {aging.link.day === null
                      ? t('orderAging.total')
                      : t(aging.link.day === AGING_MAX_DAY ? 'orderAging.dayOver' : 'orderAging.day', { day: aging.link.day })}
                    <button
                      type="button"
                      className="os-v2-aging-chip-clear"
                      onClick={aging.clear}
                      title={t('orderAging.clear')}
                      aria-label={t('orderAging.clear')}
                    >
                      ✕
                    </button>
                  </span>
                )}
              </div>
              <div className="order-status-v2-action-right">
                <button
                  className="order-status-v2-move-btn"
                  disabled={!selectedUserId || items.length === 0}
                  onClick={() => setIsCancelModalOpen(true)}
                >
                  반품
                </button>
              </div>
            </div>

            {/* ============================================================ */}
            {/* 테이블 (12열: 체크/주문번호/상품정보/옵션명/개수/진행/입고/포장/취소/출고/타입/배송) */}
            {/* ============================================================ */}
            <div className="order-status-v2-table-board">
              <table className="order-status-v2-table">
                <thead>
                  <tr>
                    <th className="os-v2-col-check">
                      <input
                        type="checkbox"
                        checked={isAllSelected}
                        onChange={(e) => handleSelectAll(e.target.checked)}
                      />
                    </th>
                    <th>주문번호</th>
                    <th>상품정보</th>
                    <th>cn 옵션명</th>
                    <th className="os-v2-col-num">개수</th>
                    <th className="os-v2-col-num">진행</th>
                    <th className="os-v2-col-num">입고</th>
                    <th className="os-v2-col-num">취소</th>
                    {showShelf && <th className="os-v2-col-num">배치</th>}
                    <th className="os-v2-col-num">포장</th>
                    <th className="os-v2-col-num">출고</th>
                    <th className="os-v2-col-type">타입</th>
                    <th className="os-v2-col-delivery">배송</th>
                    <th className="os-v2-col-note">공유 비고</th>
                    <th className="os-v2-col-note">비고 CN</th>
                  </tr>
                </thead>
                <tbody>
                  {aging.failed ? (
                    <tr><td colSpan={TOTAL_COLS} className="order-status-v2-empty">{t('orderAging.error')}</td></tr>
                  ) : loading || aging.loading ? (
                    <tr><td colSpan={TOTAL_COLS} className="order-status-v2-empty">로딩 중...</td></tr>
                  ) : !selectedUserId ? (
                    <tr><td colSpan={TOTAL_COLS} className="order-status-v2-empty">사용자를 선택해주세요.</td></tr>
                  ) : items.length === 0 ? (
                    <tr><td colSpan={TOTAL_COLS} className="order-status-v2-empty">데이터 없음</td></tr>
                  ) : filteredItems.length === 0 ? (
                    <tr><td colSpan={TOTAL_COLS} className="order-status-v2-empty">검색 결과가 없습니다.</td></tr>
                  ) : (
                    paginatedData.map((item, idx) => {
                      // ── 수량 계산 (import-product-v2 ItemTableRow 로직 1:1) ──
                      const arrivalQty = arrivalMap.get(item.id) ?? 0;
                      const packedQty = packedMap.get(item.product_id ?? '') ?? 0;
                      const cancelQty = cancelMap.get(item.id) ?? 0;
                      const returnQty = returnMap.get(item.id) ?? 0;
                      const shippedItemQty = shippedItemMap.get(item.id) ?? 0;
                      const shipmentQty = exportMap.get(item.product_id ?? '') ?? 0;
                      const shelfQty = shelfMap.get(item.product_id ?? '') ?? 0;
                      // 진행 = order_qty - 취소(order_item_id) - 반품(order_item_id) - 출고완료PACKED(product_id)
                      const progressQty =
                        (item.order_qty ?? 0) - cancelQty - returnQty - shipmentQty;
                      // 취소 컬럼 표시 — CANCEL + RETURN 합산 (단일 컬럼)
                      const cancelDisplayQty = cancelQty + returnQty;

                      const isChecked = selectedRows.has(item.id);

                      // ── 세트 그룹: 다음 행과 같은 그룹이면 현재 행의 행 사이 border 제거 ──
                      const thisKey = setGroupRowKeys[idx];
                      const nextKey = idx < paginatedData.length - 1 ? setGroupRowKeys[idx + 1] : null;
                      const sameGroupAsNext = thisKey !== null && thisKey === nextKey;

                      const rowClassName = [
                        isChecked ? 'order-status-v2-row--checked' : '',
                        sameGroupAsNext ? 'order-status-v2-row--same-group' : '',
                      ].filter(Boolean).join(' ');

                      return (
                        <tr
                          key={item.id}
                          className={rowClassName}
                        >
                          <td className="os-v2-col-check">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={(e) => handleSelectRow(item.id, e.target.checked)}
                            />
                          </td>
                          {/* 주문번호 (item_no) — 클릭 → 컨텍스트 팝업 (1688 복사 / 페이지 방문)
                              드래그로 텍스트 선택한 경우(복사 의도)는 팝업 skip */}
                          <td
                            className="os-v2-clickable os-v2-col-orderno"
                            onClick={(e) => {
                              if ((window.getSelection()?.toString().length ?? 0) > 0) return;
                              handleOrderCellClick(e, item);
                            }}
                          >
                            {item.item_no || '-'}
                            {/* 주문누락? — 1688 에서 끝난 주문인데 입고·취소 안 된 수량 남음 */}
                            {orderMissingMap.has(item.id) && (
                              <span
                                className="os-v2-missing-mark"
                                title={orderMissingMap.get(item.id)?.message}
                              >
                                ❓
                              </span>
                            )}
                          </td>
                          {/* 상품정보 (item_name + option_name) — 클릭 시 처리 로그 드로워 오픈
                              드래그 복사 시 클릭 액션 skip
                              오른쪽 끝: 1688 구매 계정 배지 (N 초록 / Y 핑크, [1688 XLSX] 매칭) */}
                          <td
                            className="os-v2-clickable"
                            onClick={() => {
                              if ((window.getSelection()?.toString().length ?? 0) > 0) return;
                              openLogDrawer(item);
                            }}
                          >
                            <div className="os-v2-product-cell">
                              <span className="os-v2-product-text">
                                {[item.item_name, item.option_name].filter(Boolean).join(', ') || '-'}
                              </span>
                              {item['1688_order_id'] && orderXlsxMap.get(item['1688_order_id'])?.accounts.map((a) => (
                                <AccountBadge
                                  key={a.account}
                                  className="os-v2-account-badge"
                                  badge={a.badge}
                                  title={`1688 계정 ${a.account}`}
                                />
                              ))}
                            </div>
                          </td>
                          {/* cn 옵션명 (china_option1 + china_option2) */}
                          <td>
                            {[item.china_option1, item.china_option2].filter(Boolean).join(', ') || '-'}
                          </td>
                          <td className="os-v2-col-num">{item.order_qty ?? ''}</td>
                          <td className="os-v2-col-num os-v2-cell-progress">
                            {progressQty > 0 ? progressQty : ''}
                          </td>
                          <td className="os-v2-col-num os-v2-cell-arrival">
                            {arrivalQty > 0 ? arrivalQty : ''}
                          </td>
                          <td className="os-v2-col-num os-v2-cell-cancel">
                            {cancelDisplayQty > 0 ? cancelDisplayQty : ''}
                          </td>
                          {showShelf && (
                            <td className="os-v2-col-num os-v2-cell-shelf">
                              {shelfQty !== 0 ? shelfQty : ''}
                            </td>
                          )}
                          <td className="os-v2-col-num os-v2-cell-packed">
                            {packedQty > 0 ? packedQty : ''}
                          </td>
                          <td className="os-v2-col-num os-v2-cell-shipment">
                            {shipmentQty > 0 ? shipmentQty : ''}
                          </td>
                          {/* 타입 배지 + 보관 [S] — 클릭 시 A/B/C/X · 보관 변경 팝업 */}
                          <td
                            className="os-v2-col-type os-v2-clickable"
                            onClick={(e) => handleTypeCellClick(e, item)}
                          >
                            <TypeBadge item={item} />
                          </td>
                          {/* 배송 (im_1688_orders_delivery_status 조인) */}
                          {/*   · 마우스를 올리면 배송 상태의 뜻 (한국어 화면만 — 중국어 화면은 원문 자체가 뜻) */}
                          {/*   · 경고 항목은 ⚠️ + 노란 배경, 툴팁에 경고 이유 */}
                          {(() => {
                            const oid = item['1688_order_id'];
                            const info = oid ? deliveryStatusMap.get(oid) : undefined;
                            const alert = deliveryAlertMap.get(item.id);
                            // 배송 정보가 없어도 "포장 지연 / 출고 지연" 경고는 있을 수 있다
                            if (!info && !alert) return <td className="os-v2-col-delivery" />;
                            const meaning = info && language !== 'zh' ? getDeliveryStatusMeaning(info.delivery_status) : null;
                            const title = alert ? alert.message : meaning ?? undefined;
                            const fallbackText = alert?.kind === 'packing' ? '포장 지연' : alert?.kind === 'outbound' ? '출고 지연' : '';
                            return (
                              <td className={`os-v2-col-delivery ${alert ? 'is-alert' : ''}`} title={title}>
                                {alert && <span className="os-v2-alert-mark">⚠️</span>}
                                {info ? formatDeliveryDisplay(info, language) : fallbackText}
                              </td>
                            );
                          })()}
                          {/* ── 비고 KR (note_notice) — 인라인 편집 ── */}
                          {(() => {
                            const isEditing = editingCell?.id === item.id && editingCell?.field === 'note_notice';
                            return (
                              <td
                                className="os-v2-col-note"
                                ref={isEditing ? editingCellRef : undefined}
                                contentEditable={isEditing}
                                suppressContentEditableWarning
                                onClick={() => !isEditing && handleStartEditNote(item.id, 'note_notice')}
                                onBlur={isEditing
                                  ? (e) => handleFinishEditNote(item.id, 'note_notice', e.currentTarget.innerText)
                                  : undefined}
                              >
                                {item.note_notice || ''}
                              </td>
                            );
                          })()}
                          {/* ── 비고 CN (note_cn) — 인라인 편집 ── */}
                          {(() => {
                            const isEditing = editingCell?.id === item.id && editingCell?.field === 'note_cn';
                            return (
                              <td
                                className="os-v2-col-note"
                                ref={isEditing ? editingCellRef : undefined}
                                contentEditable={isEditing}
                                suppressContentEditableWarning
                                onClick={() => !isEditing && handleStartEditNote(item.id, 'note_cn')}
                                onBlur={isEditing
                                  ? (e) => handleFinishEditNote(item.id, 'note_cn', e.currentTarget.innerText)
                                  : undefined}
                              >
                                {item.note_cn || ''}
                              </td>
                            );
                          })()}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* ============================================================ */}
            {/* 페이지네이션 (100개/page) */}
            {/* ============================================================ */}
            {/* 검색 결과 전체 표시 중 — 페이지 버튼 대신 건수만 */}
            {!loading && showAllResults && filteredItems.length > 0 && (
              <div className="order-status-v2-pagination">
                <span className="order-status-v2-page-info">검색 결과 {filteredItems.length}건 (전체 표시)</span>
              </div>
            )}

            {!loading && !showAllResults && filteredItems.length > 0 && (
              <div className="order-status-v2-pagination">
                {isSearchActive && (
                  <span className="order-status-v2-page-info">
                    검색 결과 {filteredItems.length}건 — {SEARCH_SHOW_ALL_MAX}건을 넘어 페이지로 나눠 표시합니다
                  </span>
                )}
                <button
                  onClick={goToFirstPage}
                  disabled={currentPage === 1}
                  className="order-status-v2-pagination-button"
                >
                  처음
                </button>

                <div className="order-status-v2-page-numbers">
                  {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
                    let pageNum: number;
                    if (totalPages <= 5) {
                      pageNum = i + 1;
                    } else if (currentPage <= 3) {
                      pageNum = i + 1;
                    } else if (currentPage >= totalPages - 2) {
                      pageNum = totalPages - 4 + i;
                    } else {
                      pageNum = currentPage - 2 + i;
                    }

                    return (
                      <button
                        key={pageNum}
                        onClick={() => setCurrentPage(pageNum)}
                        className={`order-status-v2-page-number ${currentPage === pageNum ? 'active' : ''}`}
                      >
                        {pageNum}
                      </button>
                    );
                  })}
                </div>

                <button
                  onClick={goToLastPage}
                  disabled={currentPage === totalPages}
                  className="order-status-v2-pagination-button"
                >
                  끝
                </button>

                <span className="order-status-v2-page-info">
                  {currentPage} / {totalPages} 페이지 (총 {filteredItems.length}개)
                </span>
              </div>
            )}

          </div>
        </main>
      </div>

      {/* ============================================================ */}
      {/* 반품 모달 (V2CancelModal 재사용) — /import-product-v2 와 동일 */}
      {/* ============================================================ */}
      <V2CancelModal
        isOpen={isCancelModalOpen}
        onClose={() => setIsCancelModalOpen(false)}
        items={cancelItems}
        selectedUserId={selectedUserId}
        selectedOperator={selectedWorker}
        arrivalMap={arrivalMap}
        cancelMap={cancelMap}
        returnMap={returnMap}
        onSaveComplete={() => {
          setIsCancelModalOpen(false);
          setSelectedRows(new Set());
          refreshFulfillments();
          if (selectedUserId) fetchItems(selectedUserId);
        }}
      />

      {/* ============================================================ */}
      {/* 처리 로그 모달 (주문번호/상품정보 클릭 시 오픈)                */}
      {/* ============================================================ */}
      <FulfillmentLogModal
        isOpen={logModalItem !== null}
        item={logModalItem}
        userId={selectedUserId}
        shelfQty={shelfMap.get(logModalItem?.product_id ?? '') ?? 0}
        rawFulfillments={rawFulfillments}
        onClose={handleLogModalClose}
        onDelete={handleFulfillmentDelete}
        /* delivery code = 1688_invoice_deliveryInfo_check + 배송상황 CSV 송장번호 (중복 제거) */
        deliveryCodes={mergeDeliveryCodes(
          logDeliveryCodes,
          logModalItem?.['1688_order_id']
            ? deliveryStatusMap.get(logModalItem['1688_order_id'])?.tracking_no
            : null
        )}
        deliveryCodesLoading={logDeliveryCodesLoading}
        tracking={logTracking}
      />

      {/* ============================================================ */}
      {/* 주문번호 컨텍스트 팝업 — 1688_order_no 복사 / 페이지 방문         */}
      {/* ============================================================ */}
      {orderPopup && (
        <>
          {/* 뒷배경(투명) 클릭 시 팝업 닫힘 */}
          <div
            className="os-v2-popup-overlay"
            onClick={() => setOrderPopup(null)}
          />
          <div
            className="os-v2-popup-menu"
            style={{ left: orderPopup.x + 4, top: orderPopup.y + 4 }}
          >
            <button
              className="os-v2-popup-item os-v2-popup-item--primary"
              onClick={handlePopupCopyOrderNo}
              disabled={!orderPopup.item['1688_order_id']}
              title={orderPopup.item['1688_order_id'] ? '클릭하여 복사' : '1688_order_no 없음'}
            >
              {orderPopup.item['1688_order_id'] || '(1688_order_no 없음)'}
            </button>
            <button
              className="os-v2-popup-item"
              onClick={handlePopupVisitPage}
              disabled={!orderPopup.item.site_url?.trim()}
            >
              페이지 방문
            </button>
          </div>
        </>
      )}

      {/* ============================================================ */}
      {/* 타입 변경 팝업 — A/B/C/X/S 선택 (상품 단위)                     */}
      {/* ============================================================ */}
      {typePopup && (
        <TypeChangePopup
          item={typePopup.item}
          x={typePopup.x}
          y={typePopup.y}
          onClose={() => setTypePopup(null)}
          onSelect={handleTypeChange}
        />
      )}
    </div>
  );
};

export default OrderStatusV2;

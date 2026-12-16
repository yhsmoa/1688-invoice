'use client';

import React, { useMemo, useCallback, useState } from 'react';
import type { FtOrderItem, FulfillmentRow } from '../hooks/useFtData';
import type { LedgerRow } from '../../storage/types';
import { SHELF_LOG_LABEL, signedQty, useShelfLedger } from '../../storage/hooks/useShelfLedger';

// ============================================================
// FulfillmentLogModal — 상품명 클릭 시 오른쪽 슬라이드 모달
// ft_fulfillments 처리 로그를 시간순으로 표시 + 삭제 기능
// 보관(S) 상품은 배치 기록(재고 원장)도 같은 표에 시간순으로 섞어 보여 준다 — [배치] 열의 수량이 어떻게 생겼는지.
//   배치 기록은 여기서 지울 수 없다 (재고 화면에서 조정한다).
// ============================================================

interface FulfillmentLogModalProps {
  isOpen: boolean;
  item: FtOrderItem | null;
  /** 지금 고른 사업자 — 배치 기록(재고 원장) 조회용 */
  userId: string;
  /** 이 상품의 [배치] 열 수량 (지금 재고 선반에 있는 수량) */
  shelfQty: number;
  rawFulfillments: FulfillmentRow[];
  onClose: () => void;
  onDelete: (fulfillmentId: string) => Promise<void>;
  /** 해당 아이템의 delivery_code 목록 */
  deliveryCodes?: string[];
  deliveryCodesLoading?: boolean;
}

/** type → 한글 라벨 */
const TYPE_LABEL: Record<string, string> = {
  ARRIVAL: '입고',
  PACKED: '포장',
  CANCEL: '취소',
  RETURN: '반품',
  SHIPMENT: '출고',
};

/** type → 배지 CSS 클래스 (CANCEL/RETURN 동일 스타일 — 사용자 결정: 단일 컬럼 통합) */
const TYPE_BADGE_CLASS: Record<string, string> = {
  ARRIVAL: 'v2-import-qty',
  PACKED: 'v2-packed-qty',
  CANCEL: 'v2-cancel-qty',
  RETURN: 'v2-cancel-qty',
  SHIPMENT: 'v2-export-qty',
};

/** 로그 한 줄 — 입출고 기록(log) 또는 배치 기록(shelf) */
type TimelineEntry = { at: string; log?: FulfillmentRow; shelf?: LedgerRow };

/** 로그 시각 표시 */
const formatLogTime = (at: string): string =>
  new Date(at).toLocaleString('ko-KR', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

/** type → 철회/삭제 액션 라벨 (cancel-like 두 type 은 '철회', 기타는 '삭제') */
const TYPE_DELETE_LABEL: Record<string, string> = {
  CANCEL: '주문 취소 철회',
  RETURN: '반품 철회',
};

const FulfillmentLogModal: React.FC<FulfillmentLogModalProps> = ({
  isOpen,
  item,
  userId,
  shelfQty,
  rawFulfillments,
  onClose,
  onDelete,
  deliveryCodes = [],
  deliveryCodesLoading = false,
}) => {
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // ── 해당 아이템의 fulfillment 로그 (시간순 정렬) ──
  //   inbound (ARRIVAL/CANCEL/RETURN): order_item_id 기준 (행 단위 이벤트)
  //   outbound (PACKED/SHIPMENT): product_id 기준 (동일 product 의 sibling 행 이력 포함)
  const logs = useMemo(() => {
    if (!item) return [];
    return rawFulfillments
      .filter((f) => {
        if (f.type === 'ARRIVAL' || f.type === 'CANCEL' || f.type === 'RETURN') {
          return f.order_item_id === item.id;
        }
        if (f.type === 'PACKED' || f.type === 'SHIPMENT') {
          return item.product_id ? f.product_id === item.product_id : false;
        }
        return false;
      })
      .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
  }, [item, rawFulfillments]);

  // ── 배치 기록 (재고 원장) — 보관(S) 상품이거나 선반에 수량이 있을 때만 읽는다 ──
  //   rawFulfillments 가 바뀌면(기록 철회 뒤 재조회) 다시 읽는다 — 포장 철회는 선반으로 복귀 기록을 남긴다
  const shelfLogs = useShelfLedger(
    userId,
    item?.product_id,
    isOpen && !!item && (item.arrival_route === 'STOCK' || shelfQty !== 0),
    rawFulfillments
  );

  // ── 처리 로그 + 배치 기록을 시간순으로 한 줄씩 ──
  const timeline = useMemo<TimelineEntry[]>(
    () =>
      [
        ...logs.map((log): TimelineEntry => ({ at: log.created_at, log })),
        ...shelfLogs.map((shelf): TimelineEntry => ({ at: shelf.created_at, shelf })),
      ].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime()),
    [logs, shelfLogs]
  );

  // ── 삭제 핸들러 ──
  // CANCEL/RETURN 타입: ft_cancel_details 연동 삭제 + ft_order_items status 복구 포함
  const handleDelete = useCallback(
    async (fulfillmentId: string, logType: string) => {
      const isCancelLike = logType === 'CANCEL' || logType === 'RETURN';
      const actionName = logType === 'CANCEL' ? '주문 취소' : logType === 'RETURN' ? '반품 접수' : '기록';
      const confirmMsg = isCancelLike
        ? `${actionName} 기록을 철회하시겠습니까?\n(ft_fulfillment_inbounds + ft_cancel_details 동시 삭제, DONE 상태였다면 PROCESSING 으로 복구됩니다)`
        : '이 기록을 삭제하시겠습니까?';

      if (!confirm(confirmMsg)) return;
      setDeletingId(fulfillmentId);
      try {
        await onDelete(fulfillmentId);
      } finally {
        setDeletingId(null);
      }
    },
    [onDelete]
  );

  if (!isOpen || !item) return null;

  return (
    <div className="v2-drawer-overlay" onClick={onClose}>
      <div className="v2-log-drawer" onClick={(e) => e.stopPropagation()}>
        {/* ── 헤더 ── */}
        <div className="v2-drawer-header">
          <h2 style={{ fontSize: 16 }}>처리 로그</h2>
          <button className="v2-close-btn" onClick={onClose}>×</button>
        </div>

        {/* ── 상품 정보 요약 ── */}
        <div className="v2-log-item-summary">
          <div style={{ fontWeight: 600, fontSize: 14 }}>
            {[item.item_name, item.option_name].filter(Boolean).join(', ')}
          </div>
          <div style={{ fontSize: 13, color: '#999', marginTop: 4 }}>
            {item.item_no || '-'} | {item.order_qty ?? 0}
          </div>
          <div style={{ fontSize: 12, color: '#888', marginTop: 4 }}>
            1688 order no: {item['1688_order_id'] || '-'}
          </div>
          <div style={{ fontSize: 12, color: '#888', marginTop: 2 }}>
            delivery code: {deliveryCodesLoading ? '조회 중...' : (deliveryCodes.length > 0 ? deliveryCodes.join(', ') : '-')}
          </div>
        </div>

        {/* ── 로그 테이블 ── */}
        <div className="v2-drawer-content">
          {timeline.length === 0 ? (
            <div style={{ textAlign: 'center', padding: 40, color: '#999', fontSize: 14 }}>
              처리 로그가 없습니다.
            </div>
          ) : (
            <table className="v2-log-table">
              <thead>
                <tr>
                  <th style={{ width: 60 }}>유형</th>
                  <th style={{ width: 45, textAlign: 'center' }}>수량</th>
                  <th style={{ width: 50 }}>작업자</th>
                  <th>시간</th>
                  <th style={{ width: 36, textAlign: 'center' }}>삭제</th>
                </tr>
              </thead>
              <tbody>
                {timeline.map(({ log, shelf }) =>
                  shelf ? (
                    // ── 배치 기록 (재고 원장) — 수량은 선반 수량의 증감, 위치는 유형 아래 작은 글씨 ──
                    <tr key={`shelf-${shelf.id}`}>
                      <td>
                        <span className="v2-qty-badge v2-shelf-qty">
                          {SHELF_LOG_LABEL[shelf.kind] || shelf.kind}
                        </span>
                        <div className="v2-log-shelf-loc">{shelf.location_code}</div>
                      </td>
                      <td style={{ textAlign: 'center' }}>{signedQty(shelf.delta)}</td>
                      <td>{shelf.operator_name || '-'}</td>
                      <td style={{ color: '#555', whiteSpace: 'nowrap' }}>{formatLogTime(shelf.created_at)}</td>
                      <td />
                    </tr>
                  ) : log ? (
                    <tr key={log.id}>
                      {/* 유형 배지 */}
                      <td>
                        <span className={`v2-qty-badge ${TYPE_BADGE_CLASS[log.type] || ''}`}>
                          {TYPE_LABEL[log.type] || log.type}
                        </span>
                      </td>
                      {/* 수량 — 가운데 정렬 */}
                      <td style={{ textAlign: 'center' }}>{log.quantity}</td>
                      {/* 작업자 */}
                      <td>{log.operator_name || '-'}</td>
                      {/* 시간 */}
                      <td style={{ color: '#555', whiteSpace: 'nowrap' }}>{formatLogTime(log.created_at)}</td>
                      {/* 🗑️ 삭제 버튼 (CANCEL/RETURN: 철회, 기타: 단순 삭제) */}
                      <td style={{ textAlign: 'center' }}>
                        <button
                          className="v2-log-delete-btn"
                          onClick={() => handleDelete(log.id, log.type)}
                          disabled={deletingId === log.id}
                          title={TYPE_DELETE_LABEL[log.type] || '삭제'}
                        >
                          {deletingId === log.id ? '...' : '🗑️'}
                        </button>
                      </td>
                    </tr>
                  ) : null
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};

export default FulfillmentLogModal;

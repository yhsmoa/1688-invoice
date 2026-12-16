'use client';

import React, { useMemo, useCallback, useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import type { FtOrderItem, FulfillmentRow } from '../hooks/useOrderStatusData';
import type { LedgerRow } from '../../storage/types';
import { SHELF_LOG_LABEL, signedQty, useShelfLedger } from '../../storage/hooks/useShelfLedger';

// ============================================================
// FulfillmentLogModal (order-status-v2 전용 복제본)
//
// 상품명(또는 주문번호) 클릭 시 오른쪽 슬라이드 드로워.
// ft_fulfillments 처리 로그를 시간순으로 표시 + 삭제 기능.
// 보관(S) 상품은 배치 기록(재고 원장)도 같은 표에 시간순으로 섞어 보여 준다 — [배치] 열의 수량이 어떻게 생겼는지.
//   배치 기록은 여기서 지울 수 없다 (재고 화면에서 조정한다).
// 스타일 클래스는 os-v2-* 로 네임스페이스 분리 (import-product-v2와 독립).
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
  deliveryCodes?: string[];
  deliveryCodesLoading?: boolean;
  /** 배송 추적 — im_1688_orders_delivery_status (배송상황 CSV) */
  tracking?: DeliveryTracking | null;
}

export interface DeliveryTracking {
  /** 택배사 (예: 中通快递(ZTO)) */
  courier: string;
  /** 송장번호 — 여러 개면 'A / B' */
  trackingNo: string;
  /** 배송 상태 한글 표시명 (예: 운송중) */
  statusLabel: string;
  /** 최신 물류 위치/이력 문구 (CSV 상세내용) */
  location: string;
}

// ── type → 한글 라벨 ──
const TYPE_LABEL: Record<string, string> = {
  ARRIVAL: '입고',
  PACKED: '포장',
  CANCEL: '취소',
  RETURN: '반품',
  SHIPMENT: '출고',
};

// ── type → 배지 컬러 클래스 (CANCEL/RETURN 동일 — 사용자 결정: 단일 컬럼 통합) ──
const TYPE_BADGE_CLASS: Record<string, string> = {
  ARRIVAL: 'os-v2-badge-arrival',
  PACKED: 'os-v2-badge-packed',
  CANCEL: 'os-v2-badge-cancel',
  RETURN: 'os-v2-badge-cancel',
  SHIPMENT: 'os-v2-badge-shipment',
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

// ── type → 철회/삭제 액션 라벨 ──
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
  tracking = null,
}) => {
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // ── SSR 대응: 클라이언트 마운트 후에만 portal 사용 ──
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  // ── 해당 아이템의 로그 (시간순 오름차순) ──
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

  // ── 삭제 핸들러 (CANCEL/RETURN: 철회 안내) ──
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

  if (!isOpen || !item || !mounted) return null;

  // ============================================================
  // 렌더링 — createPortal 로 document.body 에 직접 마운트
  // (부모 레이아웃/stacking-context 영향 차단)
  // ============================================================
  return createPortal(
    <div className="os-v2-drawer-overlay" onClick={onClose}>
      <div className="os-v2-log-drawer" onClick={(e) => e.stopPropagation()}>
        {/* 헤더 */}
        <div className="os-v2-drawer-header">
          <h2 style={{ fontSize: 16 }}>처리 로그</h2>
          <button className="os-v2-close-btn" onClick={onClose}>×</button>
        </div>

        {/* 상품 요약 */}
        <div className="os-v2-log-item-summary">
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

          {/* ── 배송 추적 (배송상황 CSV) — 송장번호 + 최신 물류 위치 ── */}
          {tracking && (tracking.trackingNo || tracking.location) && (
            <div className="os-v2-log-tracking">
              <div className="os-v2-log-tracking-head">
                <span className="os-v2-log-tracking-label">tracking</span>
                {tracking.statusLabel && (
                  <span className="os-v2-log-tracking-status">{tracking.statusLabel}</span>
                )}
                <span className="os-v2-log-tracking-no">
                  {[tracking.courier, tracking.trackingNo].filter(Boolean).join(' ') || '-'}
                </span>
              </div>
              {tracking.location && (
                <div className="os-v2-log-tracking-location">{tracking.location}</div>
              )}
            </div>
          )}
        </div>

        {/* ── 상품 이미지 (300x300, 가로 중앙) — image-proxy 경유로 CDN 처리 ── */}
        {item.img_url && (
          <div className="os-v2-log-image-wrap">
            <img
              className="os-v2-log-image"
              src={`/api/image-proxy?url=${encodeURIComponent(item.img_url)}`}
              alt={item.item_name || '상품 이미지'}
              width={300}
              height={300}
              onError={(e) => {
                (e.target as HTMLImageElement).src = '/placeholder.svg';
              }}
            />
          </div>
        )}

        {/* 로그 테이블 */}
        <div className="os-v2-drawer-content">
          {timeline.length === 0 ? (
            <div style={{ textAlign: 'center', padding: 40, color: '#999', fontSize: 14 }}>
              처리 로그가 없습니다.
            </div>
          ) : (
            <table className="os-v2-log-table">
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
                        <span className="os-v2-log-badge os-v2-badge-shelf">
                          {SHELF_LOG_LABEL[shelf.kind] || shelf.kind}
                        </span>
                        <div className="os-v2-log-shelf-loc">{shelf.location_code}</div>
                      </td>
                      <td style={{ textAlign: 'center' }}>{signedQty(shelf.delta)}</td>
                      <td>{shelf.operator_name || '-'}</td>
                      <td style={{ color: '#555', whiteSpace: 'nowrap' }}>{formatLogTime(shelf.created_at)}</td>
                      <td />
                    </tr>
                  ) : log ? (
                    <tr key={log.id}>
                      <td>
                        <span className={`os-v2-log-badge ${TYPE_BADGE_CLASS[log.type] || ''}`}>
                          {TYPE_LABEL[log.type] || log.type}
                        </span>
                      </td>
                      <td style={{ textAlign: 'center' }}>{log.quantity}</td>
                      <td>{log.operator_name || '-'}</td>
                      <td style={{ color: '#555', whiteSpace: 'nowrap' }}>{formatLogTime(log.created_at)}</td>
                      <td style={{ textAlign: 'center' }}>
                        <button
                          className="os-v2-log-delete-btn"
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
    </div>,
    document.body
  );
};

export default FulfillmentLogModal;

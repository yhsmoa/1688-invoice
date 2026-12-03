'use client';

import React, { useState } from 'react';
import type { ShipmentV2Row } from '../types';
import { SHIPMENT_DATE_DIGITS, shipDateOffsetDays, shipDigitsToDate } from '../../../lib/shipmentNo';

// ============================================================
// ShipModal — 출고 처리 (ShipmentV2.tsx 에서 분리, 동작 동일)
//
//   쉽먼트 번호 = 'SH' + user_code + 출고일 6자리(YYMMDD) — 출고일은 이 6자리가 기준이다 (lib/shipmentNo)
//   출고일이 오늘에서 SHIP_DATE_CONFIRM_DAYS 일보다 멀면 한 번 더 묻는다 (오타 방지)
//   저장: POST /api/ft/shipments { user_id, shipment_no, fulfillment_ids, box_codes }
//     → 출고일(ft_shipments.date)은 서버가 출고번호에서 꺼내 저장한다
//     → 출고된 행의 미처리 이동요청은 서버가 CANCELLED(shipped) 로 닫는다
//     → 쉽먼트 작업도 서버가 끝낸다 (응답 work_ended — 끝내지 못했으면 false)
// ============================================================
interface ShipModalProps {
  userId: string;
  userCode: string;
  /** 체크된 행 */
  rows: ShipmentV2Row[];
  /** 처리 담당자 — 쉽먼트 작업을 끝낸 사람으로 남는다 */
  operatorName: string;
  onClose: () => void;
  /** 출고 성공 — 부모가 체크 해제 + 재조회. workEnded = 쉽먼트 작업까지 끝났는가 */
  onShipped: (workEnded: boolean) => void;
}

const SHIP_INPUT_LENGTH = SHIPMENT_DATE_DIGITS;
/** 출고일이 오늘에서 이 일수보다 멀면 한 번 더 묻는다 — 6자리 오타로 통계 · 출고 기록 날짜가 틀어지지 않게 */
const SHIP_DATE_CONFIRM_DAYS = 7;

const ShipModal: React.FC<ShipModalProps> = ({ userId, userCode, rows, operatorName, onClose, onShipped }) => {
  const [shipInput, setShipInput] = useState('');
  const [isShipping, setIsShipping] = useState(false);

  /** 입력한 6자리의 출고일 — 6자리를 다 채웠는데 없는 날짜면 null */
  const shipDate = shipInput.length === SHIP_INPUT_LENGTH ? shipDigitsToDate(shipInput) : null;
  const invalidDate = shipInput.length === SHIP_INPUT_LENGTH && !shipDate;

  const handleConfirm = async () => {
    if (!shipDate) {
      alert('출고일 6자리(YYMMDD)를 입력해주세요. 예) 261202');
      return;
    }
    if (!userCode) {
      alert('사용자를 먼저 선택해주세요.');
      return;
    }
    if (isShipping) return;

    const offset = shipDateOffsetDays(shipDate);
    if (Math.abs(offset) > SHIP_DATE_CONFIRM_DAYS) {
      const when = offset > 0 ? `${offset}일 뒤` : `${-offset}일 전`;
      if (!window.confirm(`출고일 ${shipDate} 은 오늘보다 ${when}입니다. 이 날짜로 출고할까요?`)) return;
    }

    const shipmentNo = `SH${userCode}${shipInput}`;
    const fulfillmentIds = rows.map((r) => r.id);
    const boxCodes = [...new Set(rows.map((r) => r.box_code).filter(Boolean))];

    setIsShipping(true);
    try {
      const res = await fetch('/api/ft/shipments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: userId,
          shipment_no: shipmentNo,
          fulfillment_ids: fulfillmentIds,
          box_codes: boxCodes,
          operator_name: operatorName || null,
        }),
      });
      const json = await res.json();

      if (json.success) {
        alert(`출고 완료: ${shipmentNo}\n(${json.updated_fulfillments}건 처리)`);
        onShipped(json.work_ended !== false);
      } else {
        alert('출고 실패: ' + (json.error || ''));
      }
    } catch {
      alert('출고 처리 중 오류가 발생했습니다.');
    } finally {
      setIsShipping(false);
    }
  };

  return (
    <div className="shipment-v2-modal-overlay" onClick={() => !isShipping && onClose()}>
      <div className="shipment-v2-modal" onClick={(e) => e.stopPropagation()}>
        <h3 className="shipment-v2-modal-title">출고 처리</h3>
        <p className="shipment-v2-modal-desc">선택된 {rows.length}개 항목을 출고합니다.</p>
        <div className="shipment-v2-modal-field">
          <label>쉽먼트 번호 (출고일 6자리 YYMMDD)</label>
          <div className="shipment-v2-ship-preview">
            SH{userCode || '??'}{shipInput || '______'}
          </div>
          <p className={`shipment-v2-ship-date ${invalidDate ? 'shipment-v2-ship-date--error' : ''}`}>
            {shipDate ? `출고일 ${shipDate}` : invalidDate ? '없는 날짜입니다' : ' '}
          </p>
          <input
            type="text"
            className="shipment-v2-ship-input"
            placeholder="000000"
            value={shipInput}
            onChange={(e) => setShipInput(e.target.value.replace(/\D/g, '').slice(0, SHIP_INPUT_LENGTH))}
            maxLength={SHIP_INPUT_LENGTH}
            autoFocus
            onKeyDown={(e) => {
              if (e.key === 'Enter' && shipDate) handleConfirm();
            }}
          />
        </div>
        <div className="shipment-v2-modal-actions">
          <button className="shipment-v2-modal-cancel" onClick={onClose} disabled={isShipping}>취소</button>
          <button
            className="shipment-v2-modal-confirm shipment-v2-modal-confirm--danger"
            onClick={handleConfirm}
            disabled={!shipDate || isShipping}
          >
            {isShipping ? '처리 중...' : '출고'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default ShipModal;

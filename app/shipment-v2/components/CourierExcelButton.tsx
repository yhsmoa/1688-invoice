'use client';

import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { todayYYMMDD } from '../../../lib/boxLabelPdf';
import { downloadPost } from '../../storage/utils/downloadPost';
import type { ShipmentV2Row } from '../types';
import { DEST_METHOD_LOTTE } from '../utils/shipmentCodes';

// ============================================================
// CourierExcelButton — 액션 바 [운송장 출력] ([마킹라벨] 옆)
//
//   고객(purchase-agent)이 [출고지 등록] 에서 처리 방식을 '롯데택배' 로 고른 박스의
//   택배 접수 엑셀을 받는다 (POST /api/ft/shipment-v2/courier).
//   박스 하나 = 한 행, 박스코드 순. 받는 곳 = 고객이 넣은 주소명 · 연락처 · 주소, 상품명 = 마킹번호 - 박스크기
//
//   대상 박스 = [마킹라벨] · [부착문서] 와 같은 기준 — 체크된 행이 있으면 그 박스, 없으면 화면에 보이는 행의 박스.
//   그중 롯데택배 박스만 센다 (다른 처리 방식 · 출고지 없는 박스는 서버도 건너뛴다). 0개면 버튼이 잠긴다
// ============================================================
interface CourierExcelButtonProps {
  /** 출력 후보 행 — 체크된 행 또는 화면에 보이는 행 */
  targetRows: ShipmentV2Row[];
  userCode: string;
  disabled: boolean;
}

const CourierExcelButton: React.FC<CourierExcelButtonProps> = ({ targetRows, userCode, disabled }) => {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);

  // ── 롯데택배 박스 (box_info_id 고유, 박스코드 순 — 번호는 숫자 순: BZ-A-99 → BZ-A-100) ──
  const boxIds = useMemo(() => {
    const boxes = new Map<string, string>(); // box_info_id → box_code
    for (const r of targetRows) {
      if (r.dest_method === DEST_METHOD_LOTTE && r.box_info_id && r.box_code) boxes.set(r.box_info_id, r.box_code);
    }
    return Array.from(boxes.entries())
      .sort((a, b) => a[1].localeCompare(b[1], undefined, { numeric: true }))
      .map(([id]) => id);
  }, [targetRows]);

  const count = boxIds.length;

  const handleDownload = async () => {
    if (count === 0 || busy) return;
    setBusy(true);
    try {
      const name = [userCode, t('shipmentV2.courier.file'), todayYYMMDD()].filter(Boolean).join('_');
      await downloadPost('/api/ft/shipment-v2/courier', { box_ids: boxIds }, `${name}.xlsx`, t('shipmentV2.courier.error'));
    } catch (err) {
      console.error('운송장 엑셀 받기 오류:', err);
      alert(err instanceof Error ? err.message : t('shipmentV2.courier.error'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      className="sv2-btn"
      title={count > 0 ? t('shipmentV2.courier.hint', { count }) : t('shipmentV2.courier.none')}
      onClick={handleDownload}
      disabled={disabled || count === 0 || busy}
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M1 4h14v12H1zM15 9h4l4 4v3h-8z" />
        <circle cx="6" cy="18.5" r="2" />
        <circle cx="18.5" cy="18.5" r="2" />
      </svg>
      {t('shipmentV2.buttons.courier')}
      {count > 0 && <span className="sv2-btn-count">{count}</span>}
    </button>
  );
};

export default CourierExcelButton;

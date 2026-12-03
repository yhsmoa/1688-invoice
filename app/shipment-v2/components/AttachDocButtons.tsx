'use client';

import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { todayYYMMDD } from '../../../lib/boxLabelPdf';
import { downloadPost } from '../../storage/utils/downloadPost';
import type { ShipmentV2Row } from '../types';
import { SHIPMENT_SIZE_CODES, getBoxType, type ShipmentSizeCode } from '../utils/shipmentCodes';

// ============================================================
// AttachDocButtons — 액션 바 [부착문서 | A | B | C]
//
//   고객(purchase-agent)이 [출고지 등록] 으로 올린 부착문서 PDF 를 박스 타입별로 모아 받는다.
//   박스 하나 = 한 장, 박스코드 순. 장마다 오른쪽 아래에 마킹번호가 찍혀 나온다
//   (POST /api/ft/shipment-v2/attach-docs).
//
//   대상 박스 = [마킹라벨] 과 같은 기준 — 체크된 행이 있으면 그 박스, 없으면 화면에 보이는 행의 박스.
//   A · B · C 는 늘 보이고, P · X 는 부착문서가 등록된 박스가 있을 때만 보인다.
// ============================================================
interface AttachDocButtonsProps {
  /** 출력 후보 행 — 체크된 행 또는 화면에 보이는 행 */
  targetRows: ShipmentV2Row[];
  userCode: string;
  disabled: boolean;
}

/** 늘 보이는 타입 (쿠팡 사이즈 박스) */
const ALWAYS_SHOWN: readonly ShipmentSizeCode[] = ['A', 'B', 'C'];

const AttachDocButtons: React.FC<AttachDocButtonsProps> = ({ targetRows, userCode, disabled }) => {
  const { t } = useTranslation();
  const [busyType, setBusyType] = useState<ShipmentSizeCode | null>(null);

  // ── 타입별 부착문서 박스 (box_info_id 고유, 박스코드 순) ──
  const boxIdsByType = useMemo(() => {
    const boxes = new Map<string, string>(); // box_info_id → box_code
    for (const r of targetRows) {
      if (r.has_attach_doc && r.box_info_id && r.box_code) boxes.set(r.box_info_id, r.box_code);
    }
    // 번호는 숫자 순 (BZ-A-99 → BZ-A-100)
    const sorted = Array.from(boxes.entries()).sort((a, b) => a[1].localeCompare(b[1], undefined, { numeric: true }));
    const byType = new Map<string, string[]>();
    for (const [id, code] of sorted) {
      const type = getBoxType(code);
      byType.set(type, [...(byType.get(type) ?? []), id]);
    }
    return byType;
  }, [targetRows]);

  const shownTypes = SHIPMENT_SIZE_CODES.filter(
    (code) => ALWAYS_SHOWN.includes(code) || (boxIdsByType.get(code)?.length ?? 0) > 0
  );

  const handleDownload = async (type: ShipmentSizeCode) => {
    const boxIds = boxIdsByType.get(type) ?? [];
    if (boxIds.length === 0 || busyType) return;
    setBusyType(type);
    try {
      await downloadPost(
        '/api/ft/shipment-v2/attach-docs',
        { box_ids: boxIds },
        `${t('shipmentV2.buttons.attachDoc')}_${userCode || 'BOX'}_${type}_${todayYYMMDD()}.pdf`,
        t('shipmentV2.attachDoc.error'),
      );
    } catch (err) {
      console.error('부착문서 받기 오류:', err);
      alert(err instanceof Error ? err.message : t('shipmentV2.attachDoc.error'));
    } finally {
      setBusyType(null);
    }
  };

  return (
    <div className="sv2-btn-group" role="group" aria-label={t('shipmentV2.buttons.attachDoc')}>
      <span className="sv2-btn-group-label">{t('shipmentV2.buttons.attachDoc')}</span>
      {shownTypes.map((type) => {
        const count = boxIdsByType.get(type)?.length ?? 0;
        return (
          <button
            key={type}
            className="sv2-btn sv2-btn--type"
            title={t('shipmentV2.attachDoc.hint', { type, count })}
            onClick={() => handleDownload(type)}
            disabled={disabled || count === 0 || busyType !== null}
          >
            {type}
            {count > 0 && <span className="sv2-btn-count">{count}</span>}
          </button>
        );
      })}
    </div>
  );
};

export default AttachDocButtons;

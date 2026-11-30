'use client';

import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { nextLocationCodes, type LocationGroup } from '../utils/locationCodes';

// ============================================================
// LocationGroupCard — [위치라벨] 창의 등록된 위치 한 묶음 (앞부분이 같은 번호들: BR-01 ~ BR-80)
//
//   · 번호 칩을 눌러 하나씩 담고 뺀다 / [모두 선택] 으로 묶음째
//   · [다음 번호 n개 담기] — 가장 큰 번호 다음부터 새 번호를 만든다 (BR-80 → BR-81 ~ BR-90)
//     끝 숫자가 없는 묶음(그 밖의 번호)에는 없다
// ============================================================

/** [다음 번호] 의 기본 개수 · 한 번에 만들 수 있는 최대 개수 */
const DEFAULT_NEXT_COUNT = 10;
const NEXT_COUNT_MAX = 100;

interface LocationGroupCardProps {
  group: LocationGroup;
  selected: Set<string>;
  /** 위치 번호 → 지금 들어 있는 수량 (칩 설명) */
  qtyByCode: Map<string, number>;
  disabled: boolean;
  onToggle: (code: string) => void;
  /** 묶음의 번호를 모두 담거나(on) 뺀다 */
  onSetAll: (codes: string[], on: boolean) => void;
  /** 새 번호 담기 */
  onAddNew: (codes: string[]) => void;
}

const LocationGroupCard: React.FC<LocationGroupCardProps> = ({
  group, selected, qtyByCode, disabled, onToggle, onSetAll, onAddNew,
}) => {
  const { t } = useTranslation();
  const [countText, setCountText] = useState(String(DEFAULT_NEXT_COUNT));

  const allOn = group.codes.every((c) => selected.has(c));
  const count = Number(countText);
  const countValid = Number.isInteger(count) && count >= 1 && count <= NEXT_COUNT_MAX;
  const nextCodes = countValid ? nextLocationCodes(group, count) : [];

  return (
    <div className="storage-loc-group">
      <div className="storage-loc-group-head">
        <strong className="storage-loc-group-title">
          {!group.numbered
            ? t('storage.locLabel.groupOther')
            : group.codes.length === 1
              ? group.codes[0]
              : t('storage.locLabel.groupRange', { from: group.codes[0], to: group.codes[group.codes.length - 1] })}
        </strong>
        <span className="storage-hint">{t('storage.locLabel.groupCount', { count: group.codes.length })}</span>
        <button type="button" className="storage-link-btn" onClick={() => onSetAll(group.codes, !allOn)} disabled={disabled}>
          {allOn ? t('storage.locLabel.clearAll') : t('storage.locLabel.selectAll')}
        </button>

        {/* ── 다음 번호 (새 위치) ── */}
        {group.numbered && (
          <span className="storage-loc-next">
            <span className="storage-hint">{t('storage.locLabel.nextLabel')}</span>
            <input
              type="number"
              className={`storage-input storage-loc-count ${countValid ? '' : 'is-invalid'}`}
              min={1}
              max={NEXT_COUNT_MAX}
              value={countText}
              onChange={(e) => setCountText(e.target.value)}
              onFocus={(e) => e.target.select()}
              disabled={disabled}
            />
            <span className="storage-hint">{t('storage.locLabel.nextUnit')}</span>
            <button
              type="button"
              className="storage-btn storage-loc-next-btn"
              onClick={() => onAddNew(nextCodes)}
              disabled={disabled || nextCodes.length === 0}
              title={nextCodes.length > 0 ? `${nextCodes[0]} ~ ${nextCodes[nextCodes.length - 1]}` : ''}
            >
              {t('storage.locLabel.nextAdd')}
            </button>
          </span>
        )}
      </div>

      <div className="storage-loc-chips">
        {group.codes.map((code) => (
          <button
            key={code}
            type="button"
            className={`storage-loc-chip ${selected.has(code) ? 'is-on' : ''}`}
            title={t('storage.locLabel.chipQty', { qty: qtyByCode.get(code) ?? 0 })}
            onClick={() => onToggle(code)}
            disabled={disabled}
          >
            {code}
          </button>
        ))}
      </div>
    </div>
  );
};

export default LocationGroupCard;

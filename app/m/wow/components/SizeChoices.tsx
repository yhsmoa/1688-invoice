'use client';

import React from 'react';
import { useTranslation } from 'react-i18next';
import { BOX_SIZE_PRESETS } from '../../../../lib/boxSize';
import {
  WOW_VINYL_CHOICE, WOW_VINYL_SIZE, wowChoiceOfDims, wowDimsText, type WowSizeChoice,
} from '../../../storage/utils/wowBoxSize';
import './WowSheet.css';

// ============================================================
// SizeChoices — 박스 크기 고르는 단추 줄 (SizeSheet · SplitSheet 가 같이 쓴다)
//
//   [비닐] · 자주 쓰는 치수(쉽먼트 V2 와 같은 목록 — lib/boxSize.ts) · 맨 오른쪽 끝 [직접 입력] (두 칸 너비)
//   · 비닐 · 자주 쓰는 치수는 누르면 바로 고른 것이다 (onPick)
//   · [직접 입력] 은 숫자판을 열게 한다 (onCustom — 숫자판은 DimsPad, 부르는 쪽이 띄운다)
//   · 지금 크기는 색으로 표시한다. 목록에 없는 치수가 적혀 있으면 [직접 입력] 에 그 치수를 같이 보여 준다
//     (치수 없이 등급만 있는 박스 — 로켓이 정해 준 그대로 — 는 비닐일 때만 표시가 붙는다)
// ============================================================

interface SizeChoicesProps {
  /** 지금 크기 — 등급 · 치수 (없으면 null) */
  size: string | null;
  dims: string | null;
  /** 저장 중 — 단추를 잠근다 */
  busy: boolean;
  onPick: (choice: WowSizeChoice) => void;
  onCustom: () => void;
}

const SizeChoices: React.FC<SizeChoicesProps> = ({ size, dims, busy, onPick, onCustom }) => {
  const { t } = useTranslation();
  const isVinyl = !dims && size === WOW_VINYL_SIZE;
  const isCustom = !!dims && !BOX_SIZE_PRESETS.some((p) => p.value === dims);

  return (
    <div className="mwow-size-grid">
      <button type="button" className={isVinyl ? 'is-current' : ''} disabled={busy} onClick={() => onPick(WOW_VINYL_CHOICE)}>
        <b>{t('mobile.wow.size.names.vinyl')}</b>
      </button>
      {BOX_SIZE_PRESETS.map((p) => (
        <button
          key={p.value}
          type="button"
          className={dims === p.value ? 'is-current' : ''}
          disabled={busy}
          onClick={() => onPick(wowChoiceOfDims(p.value))}
        >
          <b>{p.label}</b>
          <small>{wowDimsText(p.value)}</small>
        </button>
      ))}
      <button type="button" className={`is-wide${isCustom ? ' is-current' : ''}`} disabled={busy} onClick={onCustom}>
        <b>{t('mobile.wow.size.custom')}</b>
        {isCustom && dims && <small>{wowDimsText(dims)}</small>}
      </button>
    </div>
  );
};

export default SizeChoices;

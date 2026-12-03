'use client';

import React from 'react';
import { useTranslation } from 'react-i18next';
import { WOW_BOX_SIZES } from '../../../storage/utils/wowStage';
import { boxSizeName } from '../utils/boxSize';
import './WowSheet.css';

// ============================================================
// SizeSheet — 담는 박스의 크기 변경
//   (예: 극소 상자에 안 들어가 중 상자로 바꿔 담았을 때 폰에서 바로 고친다)
//
//   · 크기마다 큰 버튼 하나 — 지금 크기는 색으로 표시한다. 누르면 바로 저장한다
//   · 크기 목록은 PC 와 같은 WOW_BOX_SIZES (app/storage/utils/wowStage.ts).
//     보이는 이름만 창고에서 쓰는 이름이다 (비닐 · 100 ~ 160 이하 박스 — ../utils/boxSize.ts). 저장되는 값은 그대로다
//   · 저장은 부르는 쪽(DeckScreen)이 한다 — 끝나면 창을 닫아 준다
//   · 큰 상자로도 안 되면 [박스 나누기] — 지금 보는 카드부터 새 박스로 넘긴다 (SplitSheet).
//     기준이 되는 카드가 있어야 하므로 정리 카드에서 열었을 때는 잠근다
// ============================================================

interface SizeSheetProps {
  /** 발주번호-박스번호 */
  label: string;
  /** 지금 크기 (null = 크기 없음) */
  current: string | null;
  /** 저장 중 — 버튼을 잠근다 */
  busy: boolean;
  onPick: (size: string) => void;
  /** 지금 보는 카드를 기준으로 박스를 나눌 수 있는가 (정리 카드에서는 false) */
  canSplit: boolean;
  onSplit: () => void;
  onClose: () => void;
}

const SizeSheet: React.FC<SizeSheetProps> = ({ label, current, busy, onPick, canSplit, onSplit, onClose }) => {
  const { t } = useTranslation();

  return (
    <div className="mob-sheet-back" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="mob-sheet" role="dialog" aria-label={t('mobile.wow.size.title')}>
        <h2>{t('mobile.wow.size.title')}</h2>
        <p className="mwow-sheet-info">
          <span><b>{label}</b> · {t('mobile.wow.size.current', { size: boxSizeName(current, t) })}</span>
        </p>

        <div className="mwow-size-grid">
          {WOW_BOX_SIZES.map((size) => (
            <button
              key={size}
              type="button"
              className={size === current ? 'is-current' : ''}
              disabled={busy}
              onClick={() => onPick(size)}
            >
              {boxSizeName(size, t)}
            </button>
          ))}
        </div>

        {/* 박스 나누기 */}
        <div className="mwow-size-split">
          <span>{canSplit ? t('mobile.wow.size.splitHint') : t('mobile.wow.size.splitNoCard')}</span>
          <button type="button" className="mob-btn secondary" disabled={busy || !canSplit} onClick={onSplit}>
            {t('mobile.wow.size.split')}
          </button>
        </div>

        <button type="button" className="mob-sheet-close" onClick={onClose}>{t('mobile.wow.size.close')}</button>
      </div>
    </div>
  );
};

export default SizeSheet;

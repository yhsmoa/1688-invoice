'use client';

import React from 'react';
import { useTranslation } from 'react-i18next';
import { boxSizeName } from '../utils/boxSize';
import './WowSheet.css';

// ============================================================
// SplitDoneSheet — 박스를 나눈 뒤의 안내
//
//   새 박스 번호는 작업자가 꼭 알아야 한다 (새 상자에 붙일 라벨 · 목록에서 이어서 작업할 박스)
//   → 잠깐 떴다 사라지는 안내가 아니라 [확인] 을 눌러야 닫히는 창으로 보여 준다.
//   · newLabel 이 없으면 응답을 받지 못했지만 나뉜 것이 확인된 경우다 — 번호는 목록에서 보라고 알린다
//   · 박스 수가 바뀌어 그 발주서의 박스 라벨(n/총 박스 수)을 다시 뽑아야 한다는 것도 같이 알린다
// ============================================================

interface SplitDoneSheetProps {
  /** 새 박스 (발주번호-박스번호). null = 번호를 받지 못함 */
  newLabel: string | null;
  /** 새 박스의 등급 · 적힌 치수 (비닐이거나 치수를 적지 못했으면 null — 그때는 등급의 이름으로 보인다) */
  boxSize: string;
  boxDims: string | null;
  movedQty: number;
  onClose: () => void;
}

const SplitDoneSheet: React.FC<SplitDoneSheetProps> = ({ newLabel, boxSize, boxDims, movedQty, onClose }) => {
  const { t } = useTranslation();
  const sizeName = boxSizeName(boxSize, t, boxDims);

  return (
    <div className="mob-sheet-back">
      <div className="mob-sheet" role="alertdialog" aria-label={t('mobile.wow.split.doneTitle')}>
        <h2>{t('mobile.wow.split.doneTitle')}</h2>
        {newLabel && (
          <div className="mwow-split-new">
            <b>{newLabel}</b>
            <span>{t('mobile.wow.split.doneBox', { size: sizeName, qty: movedQty })}</span>
          </div>
        )}
        <p className="mwow-sheet-text">
          {newLabel ? t('mobile.wow.split.doneText') : t('mobile.wow.split.doneTextNoLabel', { size: sizeName, qty: movedQty })}
        </p>
        <div className="mwow-sheet-row">
          <button type="button" className="mob-btn accent" onClick={onClose}>{t('mobile.wow.split.doneOk')}</button>
        </div>
      </div>
    </div>
  );
};

export default SplitDoneSheet;

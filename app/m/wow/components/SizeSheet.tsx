'use client';

import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BOX_SIZE_PRESETS } from '../../../../lib/boxSize';
import { wowChoiceOfDims, type WowSizeChoice } from '../../../storage/utils/wowBoxSize';
import { boxSizeName } from '../utils/boxSize';
import SizeChoices from './SizeChoices';
import DimsPad from './DimsPad';
import './WowSheet.css';

// ============================================================
// SizeSheet — 담는 박스의 크기 변경
//   (실제로 담은 상자를 폰에서 바로 적는다 — 예: 비닐에 안 들어가 60×50×40 상자로 바꿔 담았을 때)
//
//   · 고르는 단추: [비닐] · 자주 쓰는 치수 · 맨 끝 [직접 입력] (SizeChoices). 지금 크기는 색으로 표시한다
//       비닐 · 자주 쓰는 치수는 누르면 바로 저장한다
//       [직접 입력] 은 숫자판으로 가로 × 세로 × 높이(cm)를 넣고 [저장] (DimsPad)
//   · 저장되는 값은 실제 치수다. 한국(로켓)이 쓰는 등급(극소 ~ 대2)은 서버가 치수로 정한다 (app/storage/utils/wowBoxSize.ts)
//   · 저장은 부르는 쪽(DeckScreen)이 한다 — 끝나면 창을 닫아 준다
//   · 큰 상자로도 안 되면 [박스 나누기] — 지금 보는 카드부터 새 박스로 넘긴다 (SplitSheet).
//     기준이 되는 카드가 있어야 하므로 정리 카드에서 열었을 때는 잠근다
// ============================================================

interface SizeSheetProps {
  /** 발주번호-박스번호 */
  label: string;
  /** 지금 크기 — 등급 (null = 크기 없음) · 적어 둔 치수 (없으면 null) */
  size: string | null;
  dims: string | null;
  /** 저장 중 — 버튼을 잠근다 */
  busy: boolean;
  onPick: (choice: WowSizeChoice) => void;
  /** 지금 보는 카드를 기준으로 박스를 나눌 수 있는가 (정리 카드에서는 false) */
  canSplit: boolean;
  onSplit: () => void;
  onClose: () => void;
}

const SizeSheet: React.FC<SizeSheetProps> = ({ label, size, dims, busy, onPick, canSplit, onSplit, onClose }) => {
  const { t } = useTranslation();
  /** [직접 입력] 숫자판을 보는 중 */
  const [custom, setCustom] = useState(false);
  /** 숫자판에 채워 둘 값 — 목록에 없는 치수가 적혀 있을 때만 (그 치수를 고치는 것이다) */
  const customDims = dims && !BOX_SIZE_PRESETS.some((p) => p.value === dims) ? dims : null;

  return (
    <div className="mob-sheet-back" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="mob-sheet" role="dialog" aria-label={t('mobile.wow.size.title')}>
        <h2>{t('mobile.wow.size.title')}</h2>

        {custom ? (
          <>
            {/* ── 직접 입력 ── */}
            <div className="mwow-split-label">{t('mobile.wow.size.dimsLabel')}</div>
            <DimsPad
              initial={customDims}
              busy={busy}
              confirmLabel={t('mobile.wow.size.save')}
              onConfirm={(value) => onPick(wowChoiceOfDims(value))}
              onBack={() => setCustom(false)}
            />
          </>
        ) : (
          <>
            <p className="mwow-sheet-info">
              <span><b>{label}</b> · {t('mobile.wow.size.current', { size: boxSizeName(size, t, dims) })}</span>
            </p>

            <SizeChoices size={size} dims={dims} busy={busy} onPick={onPick} onCustom={() => setCustom(true)} />

            {/* 박스 나누기 */}
            <div className="mwow-size-split">
              <span>{canSplit ? t('mobile.wow.size.splitHint') : t('mobile.wow.size.splitNoCard')}</span>
              <button type="button" className="mob-btn secondary" disabled={busy || !canSplit} onClick={onSplit}>
                {t('mobile.wow.size.split')}
              </button>
            </div>

            <button type="button" className="mob-sheet-close" onClick={onClose}>{t('mobile.wow.size.close')}</button>
          </>
        )}
      </div>
    </div>
  );
};

export default SizeSheet;

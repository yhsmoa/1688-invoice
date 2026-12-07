'use client';

import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { playErrorSound } from '../../../storage/utils/storageFormat';
import { isWowDim, joinWowDims, splitWowDims } from '../../../storage/utils/wowBoxSize';
import './WowSheet.css';

// ============================================================
// DimsPad — 상자 크기 직접 입력 (가로 × 세로 × 높이 cm · 숫자판)
//   SizeSheet(박스 크기 변경) · SplitSheet(새 박스 크기)가 같이 쓴다
//
//   · 칸 셋 중 하나가 "지금 칸" 이다 — 칸을 누르거나 [다음] 으로 옮긴다
//   · 칸에 들어가서 처음 누른 숫자는 있던 값을 바꿔 쓴다 (고칠 때 지우지 않아도 된다). 그다음부터는 이어 붙는다
//   · 한 변은 1 ~ 999 — 넘치거나 맨 앞 0 은 받지 않는다 (칸이 흔들리고 경고음)
//   · 세 칸이 다 차야 [확인] 이 열린다. 저장은 부르는 쪽이 한다 (onConfirm 에 "60x50x40" 을 넘긴다)
// ============================================================

/** 숫자판 배열 — clear = 지금 칸 지우기 · next = 다음 칸으로 */
const PAD_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clear', '0', 'next'] as const;
type PadKey = (typeof PAD_KEYS)[number];

/** 칸 순서 = 저장되는 순서 (가로 x 세로 x 높이) — 이름은 상자 만들기와 같은 문구를 쓴다 */
const DIM_KEYS = ['width', 'depth', 'height'] as const;

/** 빈 칸에 두는 표시 */
const EMPTY_DIM = '–';

interface DimsPadProps {
  /** 처음 채워 둘 치수 "60x50x40" (없으면 빈 칸) */
  initial: string | null;
  /** 저장 중 — 숫자판 · 버튼을 잠근다 */
  busy: boolean;
  /** 오른쪽 버튼 문구 (저장 · 확인) */
  confirmLabel: string;
  onConfirm: (dims: string) => void;
  onBack: () => void;
}

const DimsPad: React.FC<DimsPadProps> = ({ initial, busy, confirmLabel, onConfirm, onBack }) => {
  const { t } = useTranslation();
  const [vals, setVals] = useState<string[]>(() => splitWowDims(initial));
  const [active, setActive] = useState(0);
  /** 지금 칸에 들어온 뒤 아직 숫자를 누르지 않았다 — 다음 숫자가 있던 값을 바꿔 쓴다 */
  const [fresh, setFresh] = useState(true);
  /** 흔들기를 다시 시작시키는 번호 */
  const [shakeSeq, setShakeSeq] = useState(0);

  const valid = vals.every(isWowDim);

  const select = (index: number) => {
    setActive(index);
    setFresh(true);
  };

  const setCurrent = (value: string) => {
    setVals((prev) => prev.map((v, i) => (i === active ? value : v)));
    setFresh(false);
  };

  // ── 숫자판 누름 ──
  const press = (key: PadKey) => {
    if (key === 'clear') { setCurrent(''); return; }
    if (key === 'next') { select((active + 1) % DIM_KEYS.length); return; }
    const next = (fresh ? '' : vals[active]) + key;
    if (!isWowDim(next)) {
      setShakeSeq((n) => n + 1);
      playErrorSound();
      return;
    }
    setCurrent(next);
  };

  const keyLabel = (key: PadKey) =>
    key === 'clear' ? t('mobile.wow.split.clear') : key === 'next' ? t('mobile.wow.size.next') : key;

  return (
    <>
      {/* ── 칸 셋 (누르면 그 칸을 고친다) ── */}
      <div key={shakeSeq} className={`mwow-dims${shakeSeq > 0 ? ' is-shake' : ''}`}>
        {DIM_KEYS.map((dim, i) => (
          <React.Fragment key={dim}>
            {i > 0 && <span aria-hidden="true">×</span>}
            <button
              type="button"
              className={`${i === active ? 'is-active' : ''}${vals[i] === '' ? ' is-empty' : ''}`}
              disabled={busy}
              onClick={() => select(i)}
            >
              <small>{t(`exportProduct.box.${dim}`)}</small>
              <b>{vals[i] === '' ? EMPTY_DIM : vals[i]}</b>
            </button>
          </React.Fragment>
        ))}
      </div>

      <div className="mwow-pad is-compact">
        {PAD_KEYS.map((key) => (
          <button
            key={key}
            type="button"
            className={key === 'clear' || key === 'next' ? 'is-fn' : ''}
            disabled={busy}
            onClick={() => press(key)}
          >
            {keyLabel(key)}
          </button>
        ))}
      </div>
      <div className="mwow-sheet-note">{valid ? '' : t('mobile.wow.size.needDims')}</div>

      <div className="mwow-sheet-row is-confirm">
        <button type="button" className="mob-btn secondary" disabled={busy} onClick={onBack}>
          {t('mobile.wow.split.back')}
        </button>
        <button type="button" className="mob-btn accent" disabled={busy || !valid} onClick={() => onConfirm(joinWowDims(vals))}>
          {confirmLabel}
        </button>
      </div>
    </>
  );
};

export default DimsPad;

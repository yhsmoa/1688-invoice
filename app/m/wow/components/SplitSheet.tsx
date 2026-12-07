'use client';

import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { WowWorkCard } from '../../../storage/types';
import { playErrorSound } from '../../../storage/utils/storageFormat';
import { BOX_SIZE_PRESETS } from '../../../../lib/boxSize';
import { wowChoiceOfDims, type WowSizeChoice } from '../../../storage/utils/wowBoxSize';
import { buildSplitPlan, splitProblem, type SplitProblem } from '../utils/splitPlan';
import type { WorkMoveRef } from '../utils/wowWorkApi';
import SheetCardInfo from './SheetCardInfo';
import SizeChoices from './SizeChoices';
import DimsPad from './DimsPad';
import './WowSheet.css';

// ============================================================
// SplitSheet — 박스 나누기 (박스에 다 안 들어갈 때)
//
//   지금 카드를 기준으로 나눈다 (계산은 ../utils/splitPlan.ts)
//     앞 카드 = 지금 박스에 남음 · 지금 카드 = 넣은 수량만 남음 · 뒤 카드 = 전부 새 박스로
//   단계를 나눈다 — 한 화면에 다 넣으면 폰에서 아래 버튼이 가려진다
//     1) 수량  : 이 상품을 지금 박스에 몇 개 담는지 숫자판으로 넣는다 (0 = 하나도 안 담음 · [전부] = 몫 전체).
//                넣는 대로 "지금 박스에 남음 | 새 박스로 넘어감" 을 보여 주고, 나눌 수 없으면 그 까닭을 보여 주고 [다음] 을 잠근다
//     2) 새 박스 : 무엇이 넘어가는지 다시 보여 주고 새 박스 크기를 고르게 한다 → [새 박스 만들기]
//                되돌리는 버튼이 없는 일이라 여기서 한 번 더 확인하는 셈이다
//                크기는 박스 크기 변경과 같은 단추다 (SizeChoices — 비닐 · 자주 쓰는 치수 · 직접 입력)
//     2-1) 직접 입력 : 숫자판으로 가로 × 세로 × 높이를 넣고 [확인] → 2) 로 돌아온다 (DimsPad)
//   · 새 박스 번호는 미리 보여 주지 않는다. 번호는 로켓이 정하고(한국 박스와 같이 쓴다) 끝난 뒤에 알려 준다
//   · 요청은 부르는 쪽(DeckScreen)이 보낸다 — 끝나면 이 창을 닫는다. 보내는 동안에는 창을 닫을 수 없다
// ============================================================

/** 숫자판 배열 — clear = 전부 지우기 · all = 이 카드의 몫 전부 */
const PAD_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clear', '0', 'all'] as const;
type PadKey = (typeof PAD_KEYS)[number];

/** 나눌 수 없는 까닭 → 문구 */
const PROBLEM_KEY: Record<Exclude<SplitProblem, null>, string> = {
  needKeep: 'mobile.wow.split.needKeep',
  nothing: 'mobile.wow.split.nothing',
  whole: 'mobile.wow.split.whole',
};

/** 아직 수량을 넣지 않았을 때 미리 보기 칸에 두는 표시 */
const EMPTY_QTY = '–';

type Step = 'qty' | 'box' | 'dims';

interface SplitSheetProps {
  /** 지금 박스 (발주번호-박스번호) */
  label: string;
  cards: WowWorkCard[];
  /** 기준 카드의 자리 */
  index: number;
  /** 요청 중 — 버튼을 잠근다 */
  busy: boolean;
  onSplit: (choice: WowSizeChoice, moves: WorkMoveRef[]) => void;
  onClose: () => void;
  notify: (text: string) => void;
}

const SplitSheet: React.FC<SplitSheetProps> = ({ label, cards, index, busy, onSplit, onClose, notify }) => {
  const { t } = useTranslation();
  const [step, setStep] = useState<Step>('qty');
  const [value, setValue] = useState('');
  /** 새 박스 크기 (아직 고르지 않았으면 null) */
  const [choice, setChoice] = useState<WowSizeChoice | null>(null);
  /** 흔들기를 다시 시작시키는 번호 */
  const [shakeSeq, setShakeSeq] = useState(0);

  const plan = useMemo(
    () => buildSplitPlan(cards, index, value === '' ? null : Number(value)),
    [cards, index, value],
  );
  const card = cards[index];
  if (!card || !plan) return null;

  const problem = splitProblem(plan);
  /** 보여 줄 단계 — 나눌 수 없는 수량이면 수량 단계에 머문다 */
  const view: Step = problem ? 'qty' : step;
  /** 숫자판에 채워 둘 값 — 직접 넣은 치수를 고칠 때만 */
  const customDims = choice?.dims && !BOX_SIZE_PRESETS.some((p) => p.value === choice.dims) ? choice.dims : null;
  const qtyText = (qty: number) => t('mobile.wow.split.value', { qty });

  // ── 숫자판 누름 ──
  const press = (key: PadKey) => {
    if (key === 'clear') { setValue(''); return; }
    if (key === 'all') { setValue(String(plan.share)); return; }
    const next = Number((value === '0' ? '' : value) + key);
    if (next > plan.share) {
      setShakeSeq((n) => n + 1);
      playErrorSound();
      notify(t('mobile.wow.split.over', { qty: plan.share }));
      return;
    }
    setValue(String(next));
  };

  const keyLabel = (key: PadKey) =>
    key === 'clear' ? t('mobile.wow.split.clear') : key === 'all' ? t('mobile.wow.split.all') : key;

  /** 수량 단계의 아래 한 줄 — 나눌 수 없는 까닭, 없으면 무엇이 넘어가는지 */
  const qtyNote = problem
    ? t(PROBLEM_KEY[problem])
    : plan.laterCards > 0
      ? t('mobile.wow.split.moveDetail', { cur: plan.curMove, cards: plan.laterCards, qty: plan.laterQty })
      : t('mobile.wow.split.moveDetailCur', { cur: plan.curMove });

  const close = () => { if (!busy) onClose(); };

  return (
    <div className="mob-sheet-back" onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="mob-sheet" role="dialog" aria-label={t('mobile.wow.split.title')}>
        <h2>{t('mobile.wow.split.title')}</h2>

        {view === 'dims' && (
          <>
            {/* 2-1) 새 박스 크기 직접 입력 */}
            <div className="mwow-split-label">{t('mobile.wow.size.dimsLabel')}</div>
            <DimsPad
              initial={customDims}
              busy={busy}
              confirmLabel={t('mobile.wow.size.apply')}
              onConfirm={(value) => { setChoice(wowChoiceOfDims(value)); setStep('box'); }}
              onBack={() => setStep('box')}
            />
          </>
        )}
        {view === 'box' && (
          <>
            {/* 2) 새 박스 — 무엇이 넘어가는지 + 크기 */}
            <p className="mwow-sheet-text">
              {t('mobile.wow.split.confirmText', { label, stay: plan.stayQty, move: plan.moveQty, cards: plan.moves.length })}
            </p>
            <div className="mwow-split-label">{t('mobile.wow.split.sizeLabel')}</div>
            <SizeChoices
              size={choice?.size ?? null}
              dims={choice?.dims ?? null}
              busy={busy}
              onPick={setChoice}
              onCustom={() => setStep('dims')}
            />
            <div className="mwow-sheet-note">{choice ? '' : t('mobile.wow.split.needSize')}</div>

            <div className="mwow-sheet-row is-confirm">
              <button type="button" className="mob-btn secondary" disabled={busy} onClick={() => setStep('qty')}>
                {t('mobile.wow.split.back')}
              </button>
              <button
                type="button"
                className="mob-btn accent"
                disabled={busy || !choice}
                onClick={() => { if (choice) onSplit(choice, plan.moves); }}
              >
                {busy ? t('mobile.wow.split.working') : t('mobile.wow.split.create')}
              </button>
            </div>
          </>
        )}
        {view === 'qty' && (
          <>
            {/* 1) 수량 — 이 상품을 지금 박스에 몇 개 담는가 */}
            <div className="mwow-split-label">{t('mobile.wow.split.keepLabel')}</div>
            <SheetCardInfo card={card} />
            <div key={shakeSeq} className={`mwow-num is-plain${value === '' ? ' is-empty' : ''}${shakeSeq > 0 ? ' is-shake' : ''}`}>
              <span>{value === '' ? t('mobile.wow.split.placeholder') : t('mobile.wow.split.value', { qty: value })}</span>
              <small>{t('mobile.wow.split.of', { qty: plan.share })}</small>
            </div>
            <div className="mwow-pad is-compact">
              {PAD_KEYS.map((key) => (
                <button
                  key={key}
                  type="button"
                  className={key === 'clear' || key === 'all' ? 'is-fn' : ''}
                  onClick={() => press(key)}
                >
                  {keyLabel(key)}
                </button>
              ))}
            </div>

            {/* 나눈 결과 미리 보기 */}
            <div className={`mwow-split-sum${plan.keep === null ? ' is-empty' : ''}`}>
              <div>
                <span>{t('mobile.wow.split.stay')}</span>
                <b>{plan.keep === null ? EMPTY_QTY : qtyText(plan.stayQty)}</b>
              </div>
              <div>
                <span>{t('mobile.wow.split.move')}</span>
                <b>{plan.keep === null ? EMPTY_QTY : qtyText(plan.moveQty)}</b>
              </div>
            </div>
            <div className="mwow-sheet-note">{qtyNote}</div>

            <div className="mwow-sheet-row is-confirm">
              <button type="button" className="mob-btn secondary" onClick={close}>{t('mobile.wow.split.cancel')}</button>
              <button type="button" className="mob-btn accent" disabled={problem !== null} onClick={() => setStep('box')}>
                {t('mobile.wow.split.next')}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default SplitSheet;

'use client';

import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { WOW_BOX_SIZES } from '../utils/wowStage';
import ProductCell from './ProductCell';
import type { WowBox } from './WowTable';

// ============================================================
// WowSplitModal — [박스 나누기] : 작업완료한 박스 하나를 같은 발주서의 새 박스와 둘로 나눈다
//
//   표의 칸: 상품 | 요청 | 담음 | 기존 (이 박스에 남는 수량) | 새박스 (보낼 수량 입력 · [전부])
//   상품마다 새 박스로 보낼 수량을 적는다. 적지 않은 상품은 이 박스에 남는다
//   새 박스 크기를 고른다 (처음 값 = 지금 박스의 크기)
//   아래 요약에서 이 박스에 남는 수량 · 새 박스 수량을 바로 본다. 이 박스에 1개 이상 남아야 나눌 수 있다
//   나누면 두 박스 모두 작업완료 그대로다. 새 박스 번호는 로켓이 정한다 (supabase/storage/022_wow_box_split_picked.sql)
//   한 상품에 부족한 수량이 있으면 실제로 담은 것부터 새 박스로 넘어간다 (서버가 정한다 — app/api/ft/storage/wow/wowSplit.ts)
// ============================================================

/** 서버에 보내는 상품별 수량 — qty = 화면이 본 요청 수량 (그사이 바뀌었으면 서버가 거절한다) */
export interface WowSplitProduct {
  product_id: string;
  qty: number;
  move_qty: number;
}

interface WowSplitModalProps {
  /** 나눌 박스 (작업완료 · 서류 전) */
  box: WowBox;
  /** 나누기 요청 — 끝나면(성공 · 실패 모두) 부르는 쪽이 창을 닫고 결과를 화면 위에 알린다 */
  onSave: (boxSize: string, products: WowSplitProduct[]) => Promise<void>;
  onClose: () => void;
}

const WowSplitModal: React.FC<WowSplitModalProps> = ({ box, onSave, onClose }) => {
  const { t } = useTranslation();
  const head = box.lines[0];
  /** 상품 id → 새 박스로 보낼 수량 */
  const [moves, setMoves] = useState<Readonly<Record<string, number>>>({});
  const [size, setSize] = useState(head.box_size && WOW_BOX_SIZES.includes(head.box_size) ? head.box_size : '');
  const [saving, setSaving] = useState(false);

  // ── 줄마다 보낼 수량 (목록이 다시 읽혀 요청 수량이 줄었으면 그 안으로 맞춘다) ──
  const rows = useMemo(() => box.lines.map((line) => {
    const move = Math.min(moves[line.product_id] ?? 0, line.qty);
    return { line, move, stay: line.qty - move };
  }), [box.lines, moves]);

  const moveTotal = rows.reduce((s, r) => s + r.move, 0);
  const stayTotal = rows.reduce((s, r) => s + r.stay, 0);
  const hasShort = box.lines.some((l) => (l.picked_qty ?? 0) < l.qty);

  // ── 나눌 수 없는 까닭 (없으면 '') ──
  let problem = '';
  if (moveTotal === 0) problem = t('storage.wow.split.needMove');
  else if (stayTotal === 0) problem = t('storage.wow.split.needStay');
  else if (!size) problem = t('storage.wow.split.needSize');

  const setMove = (productId: string, qty: number, max: number) => {
    const next = Math.max(0, Math.min(max, Number.isFinite(qty) ? Math.trunc(qty) : 0));
    setMoves((prev) => ({ ...prev, [productId]: next }));
  };

  const handleSave = async () => {
    if (problem || saving) return;
    setSaving(true);
    await onSave(size, rows.filter((r) => r.move > 0)
      .map((r) => ({ product_id: r.line.product_id, qty: r.line.qty, move_qty: r.move })));
    setSaving(false);
  };

  return (
    <div className="storage-modal-overlay">
      <div className="storage-modal storage-modal--wide" role="dialog" aria-label={t('storage.wow.split.title')}>
        <div className="storage-modal-head">
          <h3>
            {t('storage.wow.split.title')}
            <span className="wow-modal-sub">
              {[`${head.order_number}-${head.box_no}`, head.center, head.box_size].filter(Boolean).join(' · ')}
            </span>
          </h3>
          <button type="button" className="storage-modal-x" onClick={onClose} disabled={saving}>✕</button>
        </div>

        <div className="wow-muted">{t('storage.wow.split.guide')}</div>

        {/* ── 상품별 보낼 수량 ── */}
        <div className="wow-split-list">
          <table className="wow-lines wow-split-lines">
            <thead>
              <tr>
                <th>{t('storage.col.product')}</th>
                <th className="col-qty">{t('storage.wow.requested')}</th>
                <th className="col-qty">{t('storage.wow.picked')}</th>
                <th className="col-qty">{t('storage.wow.split.colStay')}</th>
                <th className="col-move">{t('storage.wow.split.colMove')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ line, move, stay }) => {
                const picked = line.picked_qty ?? 0;
                return (
                  <tr key={line.item_id} className={move > 0 ? 'is-on' : ''}>
                    <td><ProductCell info={line} /></td>
                    <td className="col-qty">{line.qty}</td>
                    <td className={`col-qty ${picked < line.qty ? 'is-short' : ''}`}>{picked}</td>
                    <td className="col-qty">{stay}</td>
                    <td className="col-move">
                      <div className="wow-split-move">
                        <input className="storage-input wow-split-input" type="text" inputMode="numeric" autoComplete="off"
                          value={move === 0 ? '' : move} placeholder="0" disabled={saving}
                          aria-label={t('storage.wow.split.colMove')}
                          onChange={(e) => setMove(line.product_id, Number(e.target.value.replace(/\D/g, '')), line.qty)} />
                        <button type="button" className="wow-split-all" disabled={saving || move === line.qty}
                          onClick={() => setMove(line.product_id, line.qty, line.qty)}>{t('storage.wow.split.all')}</button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* ── 새 박스 크기 ── */}
        <div className="storage-modal-field">
          <label>{t('storage.wow.split.size')}</label>
          <div className="wow-pack-targets">
            {WOW_BOX_SIZES.map((s) => (
              <button key={s} type="button" className={`wow-pack-target ${size === s ? 'is-on' : ''}`}
                onClick={() => setSize(s)} disabled={saving}>{s}</button>
            ))}
          </div>
        </div>

        {/* ── 요약 · 안내 ── */}
        <div className="wow-split-summary">
          <span>{t('storage.wow.split.stay')}<strong>{stayTotal}</strong></span>
          <span className="wow-split-arrow" aria-hidden="true">→</span>
          <span>{t('storage.wow.split.move')}<strong>{moveTotal}</strong></span>
        </div>
        <div className="wow-muted wow-split-note">
          {t('storage.wow.split.note')}
          {hasShort && ` ${t('storage.wow.split.shortNote')}`}
        </div>

        <div className="storage-modal-actions">
          {problem && <span className="wow-split-problem">{problem}</span>}
          <button type="button" className="storage-btn" onClick={onClose} disabled={saving}>{t('storage.close')}</button>
          <button type="button" className="storage-btn storage-btn--primary" onClick={handleSave} disabled={saving || !!problem}>
            {saving ? t('storage.wow.split.saving') : t('storage.wow.split.save')}
          </button>
        </div>
      </div>
    </div>
  );
};

export default WowSplitModal;

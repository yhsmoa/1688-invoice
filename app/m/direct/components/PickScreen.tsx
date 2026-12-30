'use client';

import React, { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import BoxCreateModal, { type CreatedBox } from '../../../../component/BoxCreateModal';
import type { DirectBox, DirectRequest, DirectWork } from '../../../storage/types';
import { formatDateTime, joinOptions, playErrorSound } from '../../../storage/utils/storageFormat';
import ProductThumb from '../../putaway/components/ProductThumb';
import ConfirmSheet from '../../wow/components/ConfirmSheet';
import { playOkSound } from '../../utils/sound';
import { postDirectPick } from '../utils/directApi';

// ============================================================
// PickScreen — 담기 화면 (요청 하나를 선반에서 꺼내 X 박스에 담는다)
//
//   상품(+ 요청 수량) → 위치별 꺼낼 수량(처음 값 = 먼저 넣은 위치부터 요청 수량만큼) → X 박스 → 아래 [담기]
//   · 합계는 요청 수량을 넘을 수 없다. 적게 담으면 그 요청은 끝나므로 한 번 더 묻는다
//   · 박스는 열린 X 박스 중 하나 또는 [+ 새 박스]. 와우출고 상자는 고를 수 없다
//   · 거절 · 저장 여부 모름 → 목록을 새로 받아, 요청이 없어졌으면(이미 처리됨) 목록으로 돌아간다.
//     남아 있으면 담기지 않은 것이라 다시 누르면 된다 (서버가 같은 요청을 두 번 담지 않는다)
// ============================================================

/** 다이렉트 상품을 담는 박스 타입 */
const BOX_TYPE = 'X';

interface PickScreenProps {
  request: DirectRequest;
  /** 이 사업자의 열린 X 박스 (와우출고 상자 포함 — 새 번호를 정할 때 쓴다) */
  boxes: DirectBox[];
  boxId: string;
  operatorName: string;
  userCode: string;
  onSelectBox: (boxId: string) => void;
  onBoxCreated: (box: DirectBox) => void;
  /** 목록을 새로 받는다 — 실패하면 null */
  onReload: () => Promise<DirectWork | null>;
  /** 이 요청이 끝남 — 목록으로 */
  onDone: (requestId: string, message: string) => void;
  onExit: () => void;
  notify: (text: string) => void;
}

const PickScreen: React.FC<PickScreenProps> = ({
  request, boxes, boxId, operatorName, userCode, onSelectBox, onBoxCreated, onReload, onDone, onExit, notify,
}) => {
  const { t } = useTranslation();

  // ── 위치별 수량 — 먼저 넣은 위치부터 요청 수량만큼 ──
  const [qtyByLoc, setQtyByLoc] = useState<Record<string, number>>(() => {
    let left = request.qty;
    const init: Record<string, number> = {};
    for (const c of request.cells) {
      init[c.location_id] = Math.min(c.qty, left);
      left -= init[c.location_id];
    }
    return init;
  });
  const [creating, setCreating] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const lockRef = useRef(false);

  const total = request.cells.reduce((s, c) => s + (qtyByLoc[c.location_id] ?? 0), 0);
  const usable = useMemo(() => boxes.filter((b) => !b.is_wow), [boxes]);
  const box = usable.find((b) => b.id === boxId) ?? null;
  const options = joinOptions(request.option_name, request.china_option1, request.china_option2);

  const step = (locationId: string, delta: number) =>
    setQtyByLoc((prev) => ({ ...prev, [locationId]: (prev[locationId] ?? 0) + delta }));

  // ── 새 박스 — 창에서 다른 타입을 골라 만들었으면 여기에는 담을 수 없다 ──
  const handleCreated = (created: CreatedBox) => {
    setCreating(false);
    if (created.type !== BOX_TYPE) {
      playErrorSound();
      notify(t('mobile.direct.notXBox', { box: created.box_code }));
      return;
    }
    onBoxCreated({
      id: created.id, user_id: request.user_id, box_code: created.box_code,
      type: created.type, no: created.no, size: created.size, is_wow: false,
    });
  };

  // ============================================================
  // 담기
  // ============================================================
  const save = async () => {
    setConfirming(false);
    if (lockRef.current || !box || total < 1) return;
    lockRef.current = true;
    setSaving(true);
    try {
      const result = await postDirectPick({
        request_id: request.request_id,
        order_item_id: request.order_item_id,
        picks: request.cells
          .map((c) => ({ location_id: c.location_id, qty: qtyByLoc[c.location_id] ?? 0 }))
          .filter((p) => p.qty > 0),
        box_info_id: box.id,
        operator_name: operatorName,
      });
      if (result.kind === 'saved') {
        playOkSound();
        onDone(request.request_id, t('mobile.direct.done', { box: box.box_code, qty: total }));
        return;
      }

      playErrorSound();
      const text = result.kind === 'rejected' && result.message ? result.message : t('mobile.wow.error.network');
      const fresh = await onReload();
      if (fresh && !fresh.requests.some((r) => r.request_id === request.request_id)) {
        onDone(request.request_id, t('mobile.direct.alreadyDone'));
      } else {
        notify(text);
      }
    } finally {
      lockRef.current = false;
      setSaving(false);
    }
  };

  const handleSubmit = () => {
    if (total < request.qty) setConfirming(true);
    else save();
  };

  // ============================================================
  // 화면
  // ============================================================
  return (
    <div className="mob-page mput-place">
      {/* 머리 */}
      <header className="mob-head">
        <button type="button" className="mob-back mput-head-btn" disabled={saving} onClick={onExit}>
          ‹ {t('mobile.wow.deck.toList')}
        </button>
        <div className="mob-head-title">{t('mobile.direct.pickTitle')}</div>
      </header>

      <main className="mob-body">
        {/* 상품 */}
        <section className="mob-card mput-product">
          <ProductThumb url={request.img_url} large />
          <div className="mput-product-text">
            <div className="mput-product-no">{request.product_no ?? '-'}</div>
            {options && <div className="mput-product-opt">{options}</div>}
            <div className="mput-product-foot">
              <span className="mput-product-code">
                {[request.requested_by, formatDateTime(request.requested_at)].filter(Boolean).join(' · ')}
              </span>
              <span className="mput-unplaced-badge">
                <small>{t('mobile.direct.requestQty')}</small>
                <b>{request.qty}</b>
              </span>
            </div>
          </div>
        </section>

        {/* 위치별 꺼낼 수량 */}
        <div className="mob-field">
          <span>{t('mobile.direct.pickFrom')}</span>
          {request.cells.map((c) => {
            const qty = qtyByLoc[c.location_id] ?? 0;
            return (
              <div key={c.location_id} className="mdir-cell">
                <span className="mdir-cell-loc">
                  <b>{c.location_code}</b>
                  <small>{t('mobile.wow.card.stock', { qty: c.qty })}</small>
                </span>
                <button
                  type="button"
                  className="mdir-step"
                  disabled={saving || qty <= 0}
                  onClick={() => step(c.location_id, -1)}
                  aria-label={`${c.location_code} ${t('mobile.putaway.place.minus')}`}
                >
                  −
                </button>
                <span className="mdir-cell-qty" aria-live="polite">{qty}</span>
                <button
                  type="button"
                  className="mdir-step"
                  disabled={saving || qty >= c.qty || total >= request.qty}
                  onClick={() => step(c.location_id, 1)}
                  aria-label={`${c.location_code} ${t('mobile.putaway.place.plus')}`}
                >
                  +
                </button>
              </div>
            );
          })}
        </div>

        {/* X 박스 */}
        <div className="mob-field">
          <span className="mput-qty-head">
            {t('mobile.direct.box')}
            <button type="button" className="mob-text-btn" disabled={saving || !userCode} onClick={() => setCreating(true)}>
              {t('storage.pick.newBox')}
            </button>
          </span>
          {usable.length === 0 ? (
            <div className="mob-hint">{t('mobile.direct.noBox')}</div>
          ) : (
            <div className="mput-chips">
              {usable.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  className={`mput-chip${b.id === box?.id ? ' is-on' : ''}`}
                  aria-pressed={b.id === box?.id}
                  disabled={saving}
                  onClick={() => onSelectBox(b.id)}
                >
                  {b.box_code}
                </button>
              ))}
            </div>
          )}
        </div>
      </main>

      {/* 아래 버튼 — [담기] */}
      <div className="mput-bottom">
        <button type="button" className="mob-btn accent" disabled={saving || !box || total < 1} onClick={handleSubmit}>
          {saving ? t('storage.saving')
            : box && total > 0 ? t('mobile.direct.submit', { box: box.box_code, qty: total })
            : t(box ? 'mobile.direct.needQty' : 'storage.pick.selectBox')}
        </button>
      </div>

      {/* 요청보다 적게 담을 때 */}
      {confirming && (
        <ConfirmSheet
          title={t('mobile.direct.lessTitle')}
          text={t('mobile.direct.lessText', { req: request.qty, qty: total })}
          yesLabel={t('mobile.direct.lessYes')}
          noLabel={t('mobile.numpad.cancel')}
          onYes={() => { save(); }}
          onNo={() => setConfirming(false)}
        />
      )}

      {creating && (
        <BoxCreateModal
          userId={request.user_id}
          userCode={userCode}
          existingBoxes={boxes}
          initialType={BOX_TYPE}
          onClose={() => setCreating(false)}
          onCreated={handleCreated}
        />
      )}
    </div>
  );
};

export default PickScreen;

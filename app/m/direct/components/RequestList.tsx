'use client';

import React from 'react';
import { useTranslation } from 'react-i18next';
import type { DirectRequest } from '../../../storage/types';
import { joinOptions } from '../../../storage/utils/storageFormat';
import ProductThumb from '../../putaway/components/ProductThumb';

// ============================================================
// RequestList — 목록 화면 (담아야 할 다이렉트 X 요청)
//   줄 = 사진 · 꺼낼 위치 · 주문번호 · 옵션 · 요청 수량. 줄을 누르면 담기 화면으로 간다
//   꺼낼 재고가 없는 요청은 맨 아래에 "재고 없음" 으로 보이고 누를 수 없다
// ============================================================

interface RequestListProps {
  operatorName: string;
  /** null = 아직 받지 못함 */
  requests: DirectRequest[] | null;
  refreshing: boolean;
  loadFailed: boolean;
  /** 여러 사업자의 요청이 섞여 있을 때만 — 줄마다 사업자를 보여 준다 */
  userCodeOf: ((userId: string) => string) | null;
  onPick: (request: DirectRequest) => void;
  onRefresh: () => void;
  onChangeWorker: () => void;
}

const RequestList: React.FC<RequestListProps> = ({
  operatorName, requests, refreshing, loadFailed, userCodeOf, onPick, onRefresh, onChangeWorker,
}) => {
  const { t } = useTranslation();

  const emptyText =
    requests === null ? (loadFailed ? t('storage.loadError') : t('storage.loading'))
    : requests.length === 0 ? t('mobile.direct.empty')
    : null;

  return (
    <main className="mob-body">
      {/* 담당자 */}
      <div className="mob-worker-row">
        <span>{t('mobile.wow.worker.current')} <b>{operatorName}</b></span>
        <button type="button" className="mob-text-btn" onClick={onChangeWorker}>{t('mobile.wow.worker.change')}</button>
      </div>

      {/* 목록 머리 — 요약 · 새로고침 */}
      <div className="mob-list-head">
        <span className="mob-list-sum">
          {requests && t('mobile.direct.summary', { count: requests.length, qty: requests.reduce((s, r) => s + r.qty, 0) })}
          {refreshing && <span className="mob-busy">{t('mobile.wow.list.refreshing')}</span>}
        </span>
        <span className="mob-list-tools">
          <button
            type="button"
            className="mob-icon-btn"
            disabled={refreshing}
            onClick={onRefresh}
            aria-label={t('storage.refresh')}
            title={t('storage.refresh')}
          >
            ↻
          </button>
        </span>
      </div>

      {/* 요청 목록 */}
      <div className="mob-list">
        {emptyText && <div className="mob-empty">{emptyText}</div>}
        {requests?.map((r) => {
          const options = joinOptions(r.option_name, r.china_option1, r.china_option2);
          return (
            <button key={r.request_id} type="button" className="mput-row" disabled={r.cells.length === 0} onClick={() => onPick(r)}>
              <ProductThumb url={r.img_url} />
              <span className="mput-row-body">
                <span className="mdir-locs">
                  {r.cells.length > 0
                    ? r.cells.map((c) => <span key={c.location_id} className="mdir-loc">{c.location_code}</span>)
                    : <span className="mdir-loc is-none">{t('mobile.wow.card.noStock')}</span>}
                </span>
                <span className="mput-row-no">
                  {r.product_no ?? '-'}
                  {userCodeOf && <span className="mob-chip">{userCodeOf(r.user_id)}</span>}
                </span>
                {options && <span className="mput-row-opt">{options}</span>}
              </span>
              <span className="mput-row-qty">
                <b>{r.qty}</b>
                <small>{t('mobile.direct.requestQty')}</small>
              </span>
            </button>
          );
        })}
      </div>
    </main>
  );
};

export default RequestList;

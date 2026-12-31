'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useTranslation } from 'react-i18next';
import {
  AGING_KINDS,
  AGING_MAX_DAY,
  agingDayDate,
  agingLinkQuery,
  agingTone,
  type AgingKind,
  type OrderAgingResponse,
  type UserAging,
} from '../lib/orderAging';
import './OrderAgingBoard.css';

// ============================================================
// 홈 — 사업자별 경과일 표
//   사업자마다 두 줄: 배송완료 후 N일째(입고 대기) / 입고 후 N일째(포장 · 배치 대기)
//   머리글: 날짜(월/일) + N일째 — 날짜는 서버가 집계한 기준일(base_date)에서 센다
//   칸: 상품 건수 (아래 작은 글씨는 수량) — 누르면 주문상태 V2 에서 그 상품만 보여 준다
//   새 탭으로 연다 — 홈으로 돌아올 때마다 표를 다시 불러오지 않게
//   집계 기준은 lib/orderAging.ts
// ============================================================

const DAY_INDEXES = Array.from({ length: AGING_MAX_DAY + 1 }, (_, day) => day);

type LoadState = 'loading' | 'error' | 'ready';

/** 일수별 색 — oa-warn(노란색) / oa-alert(빨간색), 기준은 lib/orderAging agingTone */
const toneClass = (day: number): string | undefined => {
  const tone = agingTone(day);
  return tone ? `oa-${tone}` : undefined;
};

/** N일째 칸의 날짜 표시 — '12/31', 마지막 칸은 그 날과 그 이전이라 '~12/17' */
const dayDateLabel = (baseDate: string, day: number): string => {
  const [, month, date] = agingDayDate(baseDate, day).split('-').map(Number);
  return `${day === AGING_MAX_DAY ? '~' : ''}${month}/${date}`;
};

const OrderAgingBoard: React.FC = () => {
  const { t } = useTranslation();
  const [users, setUsers] = useState<UserAging[]>([]);
  const [baseDate, setBaseDate] = useState('');
  const [state, setState] = useState<LoadState>('loading');

  // ── 조회 (홈에 들어올 때 1회) ──
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/ft/order-aging', { cache: 'no-store' });
        const json = (await res.json()) as OrderAgingResponse;
        if (!json.success || !json.data || !json.base_date) throw new Error(json.error);
        if (cancelled) return;
        setUsers(json.data);
        setBaseDate(json.base_date);
        setState('ready');
      } catch (err) {
        if (cancelled) return;
        console.error('경과일 조회 오류:', err);
        setState('error');
      }
    })();
    return () => { cancelled = true; };
  }, []);

  if (state !== 'ready') {
    return <p className="oa-message">{t(`orderAging.${state}`)}</p>;
  }

  // ── 머리글 날짜 (모든 사업자 표가 같이 쓴다) ──
  const dayDates = DAY_INDEXES.map((day) => dayDateLabel(baseDate, day));

  // ── 한 줄 (배송완료 후 / 입고 후) ──
  const renderRow = (user: UserAging, kind: AgingKind) => (
    <tr key={kind}>
      <th scope="row" className="oa-label" title={t(`orderAging.${kind}Hint`)}>{t(`orderAging.${kind}`)}</th>
      {/* 첫 칸은 합계(day = null), 그다음부터 0일째 */}
      {[user[kind].total, ...user[kind].days].map((cell, i) => {
        const day = i === 0 ? null : i - 1;
        return (
          <td key={i} className={day === null ? 'oa-total' : toneClass(day)}>
            {cell.items === 0 ? (
              <span className="oa-zero">0</span>
            ) : (
              <Link
                className="oa-link"
                href={`/order-status-v2?${agingLinkQuery({ userCode: user.user_code, kind, day })}`}
                target="_blank"
                rel="noopener"
              >
                <span className="oa-items">{cell.items.toLocaleString()}</span>
                <span className="oa-qty">{t('orderAging.qty', { qty: cell.qty.toLocaleString() })}</span>
              </Link>
            )}
          </td>
        );
      })}
    </tr>
  );

  return (
    <section className="oa-board">
      <p className="oa-note">{t('orderAging.note')}</p>

      {users.map((user) => (
        <div key={user.user_code} className="oa-card">
          {/* ── 사업자 + 재고에 배치된 상품 안내 ── */}
          <div className="oa-card-head">
            <h2 className="oa-user">{user.user_code}</h2>
            {user.stored.items > 0 && (
              <span className="oa-stored">
                {t('orderAging.stored', {
                  items: user.stored.items.toLocaleString(),
                  qty: user.stored.qty.toLocaleString(),
                })}
              </span>
            )}
          </div>

          {/* ── 경과일 표 ── */}
          <div className="oa-table-wrap">
            <table className="oa-table">
              <thead>
                <tr>
                  <th className="oa-label" />
                  <th className="oa-total">{t('orderAging.total')}</th>
                  {DAY_INDEXES.map((day) => (
                    <th key={day} className={toneClass(day)}>
                      <span className="oa-date">{dayDates[day]}</span>
                      <span className="oa-day">
                        {t(day === AGING_MAX_DAY ? 'orderAging.dayOver' : 'orderAging.day', { day })}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {AGING_KINDS.map((kind) => renderRow(user, kind))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </section>
  );
};

export default OrderAgingBoard;

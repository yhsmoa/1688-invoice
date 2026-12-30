'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useStorage } from '../hooks/StorageContext';
import StockTable, { stockKey } from '../components/StockTable';
import StockDetailModal from '../components/StockDetailModal';
import StockMoveModal from '../components/StockMoveModal';
import StockAdjustModal from '../components/StockAdjustModal';
import PickToShipmentModal from '../components/PickToShipmentModal';
import LocationLabelModal from '../components/LocationLabelModal';
import SearchBox from '../components/SearchBox';
import { isValidLocationCode } from '../utils/locationCodes';
import type { StockRow } from '../types';
import './Stock.css';

// ============================================================
// [재고] — 위치별 재고 → 쉽먼트 / 위치 이동
//
//   · 검색: 상품명 · 옵션 · 중국어옵션 · 바코드 · 주문번호 · 위치 — [검색] 을 눌렀을 때만 거른다 (SearchBox)
//   · 위쪽 요약 카드 [쉽먼트 요청] 을 누르면 미처리 요청이 있는 상품만 남긴다 (검색과 같이 걸린다)
//   · 체크 → [쉽먼트] (여러 칸·여러 상품 가능, 한 사업자만) / [위치 이동] · [수량 수정] (1칸만)
//     체크는 검색을 바꿔도 남는다 (상품을 하나씩 찾아 모아서 쉽먼트) — 화면에 안 보이는 체크는 안내에 수를 적는다
//     음수 칸(원장 이상)은 [수량 수정] 으로만 고칠 수 있다 — 체크는 되지만 [위치 이동] · [쉽먼트] 는 막는다
//   · [위치라벨] → 위치 번호 + 바코드 라벨 인쇄 (체크한 칸의 위치가 미리 담긴다)
//   · 행 클릭 → 상세(원장 타임라인)
//   모달에는 열 때의 행을 넘긴다 — 저장 후 재조회로 목록이 바뀌어도 모달 내용은 유지
// ============================================================
const Stock: React.FC = () => {
  const { t } = useTranslation();
  const { tab, stock, requests, requestedOnly, reloadAll } = useStorage();

  /** 적용된 검색어 — 치는 중인 글자는 SearchBox 안에만 있다 */
  const [search, setSearch] = useState('');
  const [checked, setChecked] = useState<Set<string>>(new Set());
  /** [위치라벨] 창에 미리 담을 위치 번호 (null = 닫힘) */
  const [labelCodes, setLabelCodes] = useState<string[] | null>(null);
  const [detailRow, setDetailRow] = useState<StockRow | null>(null);
  const [moveRow, setMoveRow] = useState<StockRow | null>(null);
  const [adjustRow, setAdjustRow] = useState<StockRow | null>(null);
  const [pickRows, setPickRows] = useState<StockRow[] | null>(null);

  // ── 사업자 탭이 바뀌면 체크 해제 ──
  useEffect(() => { setChecked(new Set()); }, [tab]);

  // ── 재조회 뒤 사라진 칸의 체크는 정리 ──
  useEffect(() => {
    const keys = new Set(stock.rows.map(stockKey));
    setChecked((prev) => {
      const next = new Set(Array.from(prev).filter((k) => keys.has(k)));
      return next.size === prev.size ? prev : next;
    });
  }, [stock.rows]);

  // ── 요청 상품만 보기 ──
  const inScope = useMemo(() => {
    if (!requestedOnly) return stock.rows;
    const requested = new Set(requests.filter((q) => q.status === 'REQUESTED').map((q) => q.product_id));
    return stock.rows.filter((r) => requested.has(r.product_id));
  }, [stock.rows, requests, requestedOnly]);

  // ── 검색 ──
  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    if (!q) return inScope;
    return inScope.filter((r) =>
      [r.location_code, r.product_no, r.item_no, r.item_name, r.option_name, r.china_option1, r.china_option2, r.barcode]
        .some((v) => v?.toLowerCase().includes(q))
    );
  }, [inScope, search]);

  const checkedRows = useMemo(
    () => stock.rows.filter((r) => checked.has(stockKey(r))),
    [stock.rows, checked]
  );
  // 박스는 사업자별 → 전체 탭에서 두 사업자를 함께 쉽먼트로 보낼 수 없다
  const mixedUsers = checkedRows.some((r) => r.user_id !== checkedRows[0].user_id);
  // 음수 칸은 꺼내거나 옮길 재고가 없다
  const hasNegative = checkedRows.some((r) => r.qty <= 0);
  // 검색으로 가려진 체크 (그대로 [쉽먼트] 에 들어가므로 수를 알려 준다)
  const hiddenChecked = useMemo(() => {
    const visible = new Set(filtered.map(stockKey));
    return checkedRows.filter((r) => !visible.has(stockKey(r))).length;
  }, [filtered, checkedRows]);

  // ============================================================
  // 체크
  // ============================================================
  const toggle = useCallback((key: string) => {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }, []);

  // 머리 체크박스는 화면에 보이는 칸만 다룬다 — 검색으로 가려진 체크는 건드리지 않는다
  const toggleAll = useCallback((on: boolean) => {
    const keys = filtered.filter((r) => r.qty > 0).map(stockKey);
    setChecked((prev) => {
      const next = new Set(prev);
      keys.forEach((k) => { if (on) next.add(k); else next.delete(k); });
      return next;
    });
  }, [filtered]);

  // ── [위치라벨]: 체크한 칸의 위치를 미리 담아 연다 ──
  const openLabel = useCallback(() => {
    setLabelCodes(Array.from(new Set(checkedRows.map((r) => r.location_code))).filter(isValidLocationCode));
  }, [checkedRows]);

  // ── 모달 닫힘 ──
  const handlePickClose = useCallback((changed: boolean) => {
    setPickRows(null);
    if (changed) setChecked(new Set());
  }, []);

  const handleMoveClose = useCallback((moved: boolean) => {
    setMoveRow(null);
    if (moved) {
      setChecked(new Set());
      reloadAll();
    }
  }, [reloadAll]);

  const handleAdjustClose = useCallback((changed: boolean) => {
    setAdjustRow(null);
    if (changed) {
      setChecked(new Set());
      reloadAll();
    }
  }, [reloadAll]);

  // ============================================================
  // 렌더
  // ============================================================
  return (
    <section className="storage-stock">
      <div className="storage-toolbar">
        <SearchBox placeholder={t('storage.searchPlaceholderStock')} applied={search} onSearch={setSearch} />
        <div className="storage-toolbar-actions">
          <span className="storage-hint">
            {mixedUsers
              ? t('storage.stock.mixedUsers')
              : hiddenChecked > 0
                ? t('storage.stock.checkedHidden', { count: checkedRows.length, hidden: hiddenChecked })
                : t('storage.stock.checked', { count: checkedRows.length })}
          </span>
          <button type="button" className="storage-btn" onClick={openLabel} title={t('storage.locLabel.buttonHint')}>
            {t('storage.locLabel.button')}
          </button>
          <button
            type="button"
            className="storage-btn"
            onClick={() => setAdjustRow(checkedRows[0])}
            disabled={checkedRows.length !== 1}
            title={t('storage.stock.adjustHint')}
          >
            {t('storage.stock.adjust')}
          </button>
          <button
            type="button"
            className="storage-btn"
            onClick={() => setMoveRow(checkedRows[0])}
            disabled={checkedRows.length !== 1 || hasNegative}
            title={t('storage.stock.moveHint')}
          >
            {t('storage.stock.move')}
          </button>
          <button
            type="button"
            className="storage-btn storage-btn--primary"
            onClick={() => setPickRows(checkedRows)}
            disabled={checkedRows.length === 0 || mixedUsers || hasNegative}
          >
            {t('storage.stock.toShipment')}
          </button>
        </div>
      </div>

      {stock.loadError ? (
        <div className="storage-empty is-error">{t('storage.loadError')}</div>
      ) : stock.loading && stock.rows.length === 0 ? (
        <div className="storage-empty">{t('storage.loading')}</div>
      ) : filtered.length === 0 ? (
        <div className="storage-empty">{search || requestedOnly ? t('storage.stock.noMatch') : t('storage.stock.empty')}</div>
      ) : (
        <StockTable
          rows={filtered}
          requests={requests}
          checked={checked}
          onToggle={toggle}
          onToggleAll={toggleAll}
          onOpenDetail={setDetailRow}
        />
      )}

      {detailRow && <StockDetailModal row={detailRow} onClose={() => setDetailRow(null)} />}
      {moveRow && <StockMoveModal row={moveRow} onClose={handleMoveClose} />}
      {adjustRow && <StockAdjustModal row={adjustRow} onClose={handleAdjustClose} />}
      {pickRows && <PickToShipmentModal rows={pickRows} requests={requests} onClose={handlePickClose} />}
      {labelCodes && <LocationLabelModal initialCodes={labelCodes} onClose={() => setLabelCodes(null)} />}
    </section>
  );
};

export default Stock;

'use client';

import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import ItemTableRow, { type SetGroupPos } from './ItemTableRow';
import type { FtOrderItem } from '../hooks/useFtData';
import { getSetGroupKey } from '../utils/setGroupPalette';

/* V2 전용 ItemTable 컴포넌트 - 원래 13열 헤더 유지 */

/** 열 헤더 모드 — [그룹별로 보기] 에서 두 번째 보드부터는 높이 0 thead 로 열 너비만 맞춘다 */
export type ItemTableHeaderMode = 'full' | 'collapsed';

export interface ItemTableProps {
  loading: boolean;
  paginatedData: FtOrderItem[];
  /** 테이블 위에 붙는 보드 헤더 (GroupedItemTables 가 넘긴다) */
  header?: React.ReactNode;
  /** 기본 'full' — 열 제목·전체선택 체크박스를 그린다 */
  headerMode?: ItemTableHeaderMode;
  /** V3 펼침 테이블 — 비용 열 없음, 행은 compact (ItemTableRow compact) */
  compact?: boolean;
  selectedRows: Set<string>;
  isAllSelected: boolean;
  isIndeterminate: boolean;
  editingCell: { id: string; field: string } | null;
  cellValue: string;
  modifiedImportQty: Map<string, number>;
  /** item_id → ARRIVAL quantity 합계 */
  arrivalMap: Map<string, number>;
  /** item_id → PACKED quantity 합계 (전체) */
  packedMap: Map<string, number>;
  /** item_id → CANCEL quantity 합계 (raw — 단순 접수 포함) */
  cancelMap: Map<string, number>;
  /** item_id → RETURN quantity 합계 (raw — 단순 접수 포함) */
  returnMap: Map<string, number>;
  /** item_id → SHIPMENT quantity 합계 */
  shipmentMap: Map<string, number>;
  /** product_id → 출고(PACKED + shipment_id NOT NULL) quantity 합계 */
  exportMap: Map<string, number>;
  /** item_id → 출고완료PACKED(shipment_id NOT NULL) quantity 합계 — 진행 공식용 */
  shippedItemMap: Map<string, number>;
  /** product_id → 배치 수량 (지금 재고 선반에 있는 수량) */
  shelfMap: Map<string, number>;
  /** 배치 열을 보일지 — 보관(S) 상품이 있는 사업자에서만 (입고와 포장 사이) */
  showShelf: boolean;
  /** Storage 에 PDF 가 존재하는 personal_order_no Set — P 배지 '운송장 출력' 조건부 표시용 */
  invoicePdfSet: Set<string>;
  /** personal_order_no → 출력된 item_id Set — 재출력 가능 여부 판정용
   *    비어있음/없음 = 첫 출력 가능 / 있음 = item.id ∈ Set 일 때만 재출력 가능 */
  printedItemIdsMap: Map<string, Set<string>>;
  onSelectAll: (checked: boolean) => void;
  onSelectRow: (id: string, checked: boolean) => void;
  onStartEditingCell: (id: string, field: string, value: number | string | null | undefined) => void;
  onCellValueChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  onCellKeyDown: (e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  onFinishEditingCell: () => void;
  onProductNameClick: (item: FtOrderItem) => void;
  categoryEditing: { id: string } | null;
  categoryValue: string;
  onStartCategoryEdit: (id: string, currentValue: string | null) => void;
  onCategoryValueChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onCategoryKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  onFinishCategoryEdit: () => void;
}

/** 열 수 — 기본 13, compact(비용 열 없음) 12. 배치 열이 보이면 +1 */
const COLUMN_COUNT = 13;
const COLUMN_COUNT_COMPACT = 12;

const ItemTable: React.FC<ItemTableProps> = ({
  loading,
  paginatedData,
  header,
  headerMode = 'full',
  compact = false,
  selectedRows,
  isAllSelected,
  isIndeterminate,
  editingCell,
  cellValue,
  modifiedImportQty,
  arrivalMap,
  packedMap,
  cancelMap,
  returnMap,
  shipmentMap,
  exportMap,
  shippedItemMap,
  shelfMap,
  showShelf,
  invoicePdfSet,
  printedItemIdsMap,
  onSelectAll,
  onSelectRow,
  onStartEditingCell,
  onCellValueChange,
  onCellKeyDown,
  onFinishEditingCell,
  onProductNameClick,
  categoryEditing,
  categoryValue,
  onStartCategoryEdit,
  onCategoryValueChange,
  onCategoryKeyDown,
  onFinishCategoryEdit,
}) => {
  const { t } = useTranslation();
  const columnCount = (compact ? COLUMN_COUNT_COMPACT : COLUMN_COUNT) + (showShelf ? 1 : 0);

  // ============================================================
  // 세트 그룹 판정 — 단일 키 함수(getSetGroupKey) 기반
  //
  //   1. 각 행의 set group key 사전 계산 (rowKeys)
  //   2. 그룹 안에 1688 주문번호가 2개 이상이면 "다른 판매자" 세트 (mixedSellerKeys)
  //
  // 세트 묶음선·배지 색은 한 가지(주황, CSS 기본값) — 그룹마다 색을 바꾸지 않는다.
  //
  // 행별 용도:
  //   - 가로 border 제거: rowKeys[idx] !== null && rowKeys[idx] === rowKeys[idx+1]
  //   - 묶음선 위치(first/mid/last/only): 앞뒤 행의 key 비교
  //
  // ※ 현재 페이지 안의 행만 본다 — 페이지 경계에 걸친 세트는 잘려 보일 수 있다 (기존과 동일)
  // ============================================================
  const { rowKeys, mixedSellerKeys } = useMemo(() => {
    const rowKeys: (string | null)[] = paginatedData.map(getSetGroupKey);
    const orderIdsByKey = new Map<string, Set<string>>();
    paginatedData.forEach((item, idx) => {
      const key = rowKeys[idx];
      if (key === null) return;
      const orderId = item['1688_order_id']?.trim();
      if (!orderId) return;                       // 아직 매칭 안 된 행은 판정에서 제외
      const ids = orderIdsByKey.get(key) ?? new Set<string>();
      ids.add(orderId);
      orderIdsByKey.set(key, ids);
    });
    const mixed = new Set<string>();
    orderIdsByKey.forEach((ids, key) => {
      if (ids.size > 1) mixed.add(key);
    });
    return { rowKeys, mixedSellerKeys: mixed };
  }, [paginatedData]);

  /** 세트 그룹 안 위치 — 체크박스 옆 묶음선을 어디서 시작·끝낼지 */
  const setGroupPosOf = (idx: number): SetGroupPos | undefined => {
    const key = rowKeys[idx];
    if (key === null) return undefined;
    const samePrev = idx > 0 && rowKeys[idx - 1] === key;
    const sameNext = idx < rowKeys.length - 1 && rowKeys[idx + 1] === key;
    if (samePrev && sameNext) return 'mid';
    if (sameNext) return 'first';
    if (samePrev) return 'last';
    return 'only';
  };

  return (
    <div className="v2-table-board">
      {header}
      <table className={`v2-item-table ${compact ? 'is-compact' : ''}`}>
        {headerMode === 'collapsed' ? (
          <thead className="v2-thead-collapsed" aria-hidden="true">
            <tr>
              {Array.from({ length: columnCount }, (_, i) => <th key={i} />)}
            </tr>
          </thead>
        ) : (
        <thead>
          <tr>
            <th>
              <input
                type="checkbox"
                checked={isAllSelected}
                ref={(input) => {
                  if (input) input.indeterminate = isIndeterminate;
                }}
                onChange={(e) => onSelectAll(e.target.checked)}
                className="v2-table-checkbox"
              />
            </th>
            <th>{t('importProduct.table.image')}</th>
            <th>{t('importProduct.table.orderNumber')}</th>
            <th>{t('importProduct.table.productName')}</th>
            <th>{t('importProduct.table.orderOption')}</th>
            <th>{t('importProduct.table.quantity')}</th>
            {!compact && <th>{t('importProduct.table.cost')}</th>}
            <th>{t('importProduct.table.progress')}</th>
            <th className="v2-work-cell">{t('importProductV2.table.work')}</th>
            <th>{t('importProductV2.table.arrival')}</th>
            {showShelf && <th>{t('importProductV2.table.shelf')}</th>}
            <th>{t('importProductV2.table.packed')}</th>
            <th>{t('importProduct.table.cancel')}</th>
            <th>{t('importProduct.table.export')}</th>
          </tr>
        </thead>
        )}
        <tbody>
          {loading ? (
            <tr>
              <td colSpan={columnCount} className="empty-data">{t('importProduct.table.loading')}</td>
            </tr>
          ) : paginatedData.length === 0 ? (
            <tr>
              <td colSpan={columnCount} className="empty-data">{t('importProduct.table.noData')}</td>
            </tr>
          ) : (
            paginatedData.map((item, idx) => {
              const thisKey = rowKeys[idx];
              const nextKey = idx < paginatedData.length - 1 ? rowKeys[idx + 1] : null;
              // 가로 border 제거: 세트 그룹 내 인접 행일 때만 (thisKey != null 보장)
              const sameGroupAsNext = thisKey !== null && thisKey === nextKey;
              // 편집 상태는 "이 행" 기준으로만 넘긴다 — 다른 행은 props 가 그대로라 memo 로 건너뛴다
              const isEditingRow = editingCell?.id === item.id;
              const isCategoryEditingRow = categoryEditing?.id === item.id;
              return (
              <ItemTableRow
                key={item.id}
                item={item}
                sameGroupAsNext={sameGroupAsNext}
                compact={compact}
                setGroupPos={setGroupPosOf(idx)}
                setMixedSeller={thisKey !== null && mixedSellerKeys.has(thisKey)}
                isSelected={selectedRows.has(item.id)}
                editingField={isEditingRow ? editingCell!.field : null}
                editValue={isEditingRow ? cellValue : ''}
                importQtyValue={modifiedImportQty.get(item.id)}
                arrivalQty={arrivalMap.get(item.id) ?? 0}
                packedQty={packedMap.get(item.product_id ?? '') ?? 0}
                cancelQty={cancelMap.get(item.id) ?? 0}
                returnQty={returnMap.get(item.id) ?? 0}
                shippedItemQty={shippedItemMap.get(item.id) ?? 0}
                shipmentQty={exportMap.get(item.product_id ?? '') ?? 0}
                shelfQty={shelfMap.get(item.product_id ?? '') ?? 0}
                showShelf={showShelf}
                hasInvoicePdf={
                  !!item.personal_order_no && invoicePdfSet.has(item.personal_order_no)
                }
                isInvoicePrintable={(() => {
                  // 출력 가능 = PDF 존재 + (prints 비어있음 || item.id ∈ prints)
                  if (item.shipment_type?.trim().toUpperCase() !== 'PERSONAL') return false;
                  const no = item.personal_order_no;
                  if (!no || !invoicePdfSet.has(no)) return false;
                  const printedSet = printedItemIdsMap.get(no);
                  if (!printedSet || printedSet.size === 0) return true;
                  return printedSet.has(item.id);
                })()}
                onSelectRow={onSelectRow}
                onStartEditingCell={onStartEditingCell}
                onCellValueChange={onCellValueChange}
                onCellKeyDown={onCellKeyDown}
                onFinishEditingCell={onFinishEditingCell}
                onProductNameClick={onProductNameClick}
                isCategoryEditing={isCategoryEditingRow}
                categoryValue={isCategoryEditingRow ? categoryValue : ''}
                onStartCategoryEdit={onStartCategoryEdit}
                onCategoryValueChange={onCategoryValueChange}
                onCategoryKeyDown={onCategoryKeyDown}
                onFinishCategoryEdit={onFinishCategoryEdit}
              />
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
};

export default ItemTable;

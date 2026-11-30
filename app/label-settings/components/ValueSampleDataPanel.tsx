'use client';

import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  ACCOUNT_FIELDS,
  dataFieldsOf,
  sampleLabelDataOf,
  type LabelData,
  type ValueLabelType,
} from '../../../lib/labelTypes';

// ============================================================
// 미리보기 데이터 (박스 라벨 · 위치 라벨) — 템플릿 보드(TemplateBoard)의 "미리보기 데이터" 탭 내용.
//
//   이 라벨들은 주문 행이 아니라 정해진 값 몇 개를 찍는다
//     · 박스 라벨(box)      — 와우출고 [라벨출력] (app/storage/utils/printWowBoxLabels.ts)
//     · 위치 라벨(location) — 재고 [위치라벨]     (app/storage/utils/printLocationLabels.ts)
//   그래서 주문 검색 없이 값만 직접 고친다. 여기 값으로 캔버스 · 경고 · 테스트 출력이 그려진다.
//   상품 라벨(바코드 · 케어)은 SampleDataPanel 이 맡는다.
// ============================================================

interface Props {
  labelType: ValueLabelType;
  data: LabelData;
  onChange: (next: LabelData) => void;
}

/** 숫자로 다루는 필드 */
const NUMBER_FIELDS = new Set(['po_box_count', 'bx_no', 'bx_qty', 'bx_item_count']);

/** 종류별 안내 문구 — labelSettings.sample.* */
const HINT_KEY: Record<ValueLabelType, string> = {
  box: 'boxHint',
  location: 'locationHint',
};

/** 계정 정보(acc_*)를 찍을 일이 있는 라벨 — 위치는 창고 공용이라 사업자가 없다 */
const HAS_ACCOUNT: Record<ValueLabelType, boolean> = {
  box: true,
  location: false,
};

const ValueSampleDataPanel: React.FC<Props> = ({ labelType, data, onChange }) => {
  const { t } = useTranslation();
  const fields = dataFieldsOf(labelType);

  const set = (key: string, raw: string) => {
    onChange({ ...data, [key]: NUMBER_FIELDS.has(key) ? (raw === '' ? null : Number(raw)) : raw });
  };

  // 계정 정보는 그대로 두고 이 라벨의 값만 기본값으로 되돌린다
  const resetToDefault = () => {
    const sample = sampleLabelDataOf(labelType);
    onChange({ ...data, ...Object.fromEntries(fields.map((f) => [f.key, sample[f.key]])) });
  };

  const renderField = (f: { key: string; label: string }) => {
    const v = data[f.key];
    return (
      <label className="ls-field" key={f.key}>
        <span>{t(`labelSettings.fields.${f.key}`, { defaultValue: f.label })}</span>
        <input
          type={NUMBER_FIELDS.has(f.key) ? 'number' : 'text'}
          value={v == null ? '' : String(v)}
          onChange={(e) => set(f.key, e.target.value)}
        />
      </label>
    );
  };

  return (
    <>
      <div className="ls-hint ls-mb8">{t(`labelSettings.sample.${HINT_KEY[labelType]}`)}</div>
      <button type="button" className="ls-btn-sm ls-mb8" onClick={resetToDefault}>
        {t('labelSettings.sample.reset')}
      </button>

      {/* ── 이 라벨의 값 ── */}
      <div className="ls-sample-grid">{fields.map(renderField)}</div>

      {/* ── 계정 정보 ── */}
      {HAS_ACCOUNT[labelType] && (
        <>
          <div className="ls-sub-title">{t('labelSettings.sample.accountTitle')}</div>
          <div className="ls-hint ls-mb8">{t('labelSettings.sample.accountHint')}</div>
          <div className="ls-sample-grid">{ACCOUNT_FIELDS.map(renderField)}</div>
        </>
      )}
    </>
  );
};

export default ValueSampleDataPanel;

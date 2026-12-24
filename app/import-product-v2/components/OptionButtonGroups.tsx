'use client';

import React from 'react';
import './OptionButtonGroups.css';

// ============================================================
// OptionButtonGroups — 그룹별로 펼친 다중 선택 버튼
//
//   그룹명 | [버튼] [버튼] ...
//   · 사용처: V2CancelModal (반품 사유) · V2CustomerConfirmModal (확인 항목)
//   · 선택 상태는 부모가 가진다 (selected 에 option.key 가 있으면 선택됨)
// ============================================================

export interface OptionButtonGroup {
  key: string;
  label: string;
  options: { key: string; label: string }[];
  /** 버튼 뒤에 이어 붙일 요소 (예: 기타 직접 입력칸) */
  extra?: React.ReactNode;
}

interface OptionButtonGroupsProps {
  groups: OptionButtonGroup[];
  selected: ReadonlySet<string>;
  onToggle: (optionKey: string) => void;
  disabled?: boolean;
  /** 그룹을 놓을 열 수 — 2 는 좁은 화면에서 1열로 바뀐다 */
  columns?: 1 | 2;
}

const OptionButtonGroups: React.FC<OptionButtonGroupsProps> = ({
  groups,
  selected,
  onToggle,
  disabled = false,
  columns = 1,
}) => (
  <div className={`v2-optgroups ${columns === 2 ? 'is-two-columns' : ''}`}>
    {groups.map((group) => (
      <div key={group.key} className="v2-optgroup" role="group" aria-label={group.label}>
        <span className="v2-optgroup-label">{group.label}</span>
        <div className="v2-optgroup-options">
          {group.options.map((opt) => {
            const isSelected = selected.has(opt.key);
            return (
              <button
                key={opt.key}
                type="button"
                className={`v2-optgroup-btn ${isSelected ? 'active' : ''}`}
                aria-pressed={isSelected}
                disabled={disabled}
                onClick={() => onToggle(opt.key)}
              >
                {opt.label}
              </button>
            );
          })}
          {group.extra}
        </div>
      </div>
    ))}
  </div>
);

export default OptionButtonGroups;

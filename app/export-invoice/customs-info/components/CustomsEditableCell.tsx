'use client';

import React, { useEffect, useRef, useState } from 'react';

// ============================================================
// CustomsEditableCell — 통관정보 표의 칸 하나 (누르면 그 자리에서 수정)
//
//   · 누르면 같은 자리에 입력칸이 생긴다 (테두리 없이 글자 그대로, 밑줄만)
//   · Enter 또는 다른 곳을 누르면 저장 · Esc 는 취소
//   · 값이 그대로면 저장하지 않는다
//   · 저장 실패 사유는 부모(onSave)가 알려 주고, 칸은 원래 값으로 돌아간다
// ============================================================

interface CustomsEditableCellProps {
  value: string;
  className: string;
  /** 저장 — 실패하면 화면에 보일 사유, 성공하면 null */
  onSave: (next: string) => Promise<string | null>;
}

const CustomsEditableCell: React.FC<CustomsEditableCellProps> = ({ value, className, onSave }) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  /** Esc 로 닫을 때 blur 저장이 한 번 더 돌지 않게 */
  const cancelledRef = useRef(false);

  useEffect(() => {
    if (editing) inputRef.current?.select();
  }, [editing]);

  const start = () => {
    if (saving) return;
    cancelledRef.current = false;
    setDraft(value);
    setEditing(true);
  };

  const finish = async () => {
    if (cancelledRef.current) return;
    const next = draft.trim();
    if (next === value.trim()) {
      setEditing(false);
      return;
    }
    setSaving(true);
    const error = await onSave(next);
    setSaving(false);
    setEditing(false);
    if (error) alert(error);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      inputRef.current?.blur();
    } else if (e.key === 'Escape') {
      cancelledRef.current = true;
      setEditing(false);
    }
  };

  return (
    <td className={`${className} customs-info-editable${editing ? ' is-editing' : ''}`} onClick={editing ? undefined : start}>
      {editing ? (
        <input
          ref={inputRef}
          className="customs-info-inline-input"
          value={draft}
          disabled={saving}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          onBlur={finish}
        />
      ) : (
        value
      )}
    </td>
  );
};

export default CustomsEditableCell;

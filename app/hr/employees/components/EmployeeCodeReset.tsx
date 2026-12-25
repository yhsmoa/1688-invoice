'use client';

import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  EMPLOYEE_CODE_MAX_LENGTH,
  isEmployeeCodeLength,
  toEmployeeCodeDigits,
} from '../../../../lib/employeeCodeRules';

// ============================================================
// 직원 코드 재설정 (직원 상세 슬라이드 · 보기 모드 아래)
//   관리자가 직원의 코드(숫자 8자리 이상)를 다시 정한다 — 코드를 잊었거나 새어 나갔을 때.
//   PUT /api/hr/employees/[id]/code (직원관리 잠금 해제가 있어야 통과 — middleware.ts)
//   본인이 바꾸는 창은 component/ChangeCodeModal.tsx
//
//   지금 코드는 화면에 보여 주지 않는다. 새 코드는 입력하는 동안에도 가려진다(type=password).
//   저장하면 그 직원은 다음 로그인 · 출퇴근부터 새 코드를 써야 한다 — 누르기 전에 확인을 받는다.
// ============================================================

/** 서버 응답 code → 번역 키 (모르는 값은 errServer) */
const ERROR_KEYS: Record<string, string> = {
  FORMAT: 'hr.employees.codeReset.errFormat',
  SAME: 'hr.employees.codeReset.errSame',
  DEFAULT: 'hr.employees.codeReset.errDefault',
  DUPLICATE: 'hr.employees.codeReset.errDuplicate',
  NOT_FOUND: 'hr.employees.codeReset.errNotFound',
  WRONG_CURRENT: 'hr.employees.codeReset.errNotFound',
  HR_LOCKED: 'hr.employees.codeReset.errLocked',
};

interface EmployeeCodeResetProps {
  employeeId: string;
  employeeName: string;
}

const EmployeeCodeReset: React.FC<EmployeeCodeResetProps> = ({ employeeId, employeeName }) => {
  const { t } = useTranslation();
  const [newCode, setNewCode] = useState('');
  const [confirmCode, setConfirmCode] = useState('');
  const [messageKey, setMessageKey] = useState<string | null>(null);
  const [isError, setIsError] = useState(false);
  const [saving, setSaving] = useState(false);

  // ── 다른 직원을 열면 비운다 ──
  useEffect(() => {
    setNewCode('');
    setConfirmCode('');
    setMessageKey(null);
    setIsError(false);
    setSaving(false);
  }, [employeeId]);

  const isFilled = isEmployeeCodeLength(newCode) && isEmployeeCodeLength(confirmCode);

  const showError = (key: string) => {
    setMessageKey(key);
    setIsError(true);
  };

  // ============================================================
  // 저장
  // ============================================================
  const handleSave = async () => {
    if (!isFilled || saving) return;
    if (newCode !== confirmCode) {
      showError('hr.employees.codeReset.errMismatch');
      return;
    }
    if (!window.confirm(t('hr.employees.codeReset.confirm', { name: employeeName }))) return;

    setSaving(true);
    setMessageKey(null);
    try {
      const res = await fetch(`/api/hr/employees/${employeeId}/code`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newCode }),
      });
      const json = await res.json().catch(() => null);
      if (json?.success) {
        setNewCode('');
        setConfirmCode('');
        setMessageKey('hr.employees.codeReset.done');
        setIsError(false);
        return;
      }
      showError(ERROR_KEYS[json?.code as string] ?? 'hr.employees.codeReset.errServer');
    } catch {
      showError('hr.employees.codeReset.errServer');
    } finally {
      setSaving(false);
    }
  };

  // ── 입력 칸 하나 ──
  const renderInput = (placeholderKey: string, value: string, onChange: (next: string) => void) => (
    <input
      className="em-code-input"
      type="password"
      inputMode="numeric"
      autoComplete="new-password"
      maxLength={EMPLOYEE_CODE_MAX_LENGTH}
      placeholder={t(placeholderKey)}
      value={value}
      disabled={saving}
      onChange={(e) => {
        onChange(toEmployeeCodeDigits(e.target.value));
        setMessageKey(null);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') handleSave();
      }}
    />
  );

  return (
    <div className="em-code-reset">
      <div className="em-code-reset-title">{t('hr.employees.codeReset.title')}</div>
      <p className="em-code-reset-desc">{t('hr.employees.codeReset.desc')}</p>
      <div className="em-code-reset-row">
        {renderInput('hr.employees.codeReset.new', newCode, setNewCode)}
        {renderInput('hr.employees.codeReset.confirmInput', confirmCode, setConfirmCode)}
        <button type="button" className="em-code-reset-btn" onClick={handleSave} disabled={!isFilled || saving}>
          {saving ? t('hr.employees.buttons.saving') : t('hr.employees.codeReset.save')}
        </button>
      </div>
      {messageKey && (
        <p className={`em-code-reset-msg ${isError ? 'is-error' : 'is-done'}`}>{t(messageKey)}</p>
      )}
    </div>
  );
};

export default EmployeeCodeReset;

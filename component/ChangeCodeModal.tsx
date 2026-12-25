'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { EMPLOYEE_CODE_MAX_LENGTH, isEmployeeCodeLength, toEmployeeCodeDigits } from '../lib/employeeCodeRules';
import './ChangeCodeModal.css';

// ============================================================
// ChangeCodeModal — 로그인한 직원이 자기 코드(숫자 8자리 이상)를 바꾼다
//
//   PC 상단 메뉴(component/TopsideMenu.tsx)와 모바일 홈(app/m/page.tsx)의 [코드 변경] 이 연다.
//   지금 코드 · 새 코드 · 새 코드 확인 → POST /api/auth/change-code
//   규칙과 중복 확인은 서버(lib/employeeCode.ts)가 한다 — 여기서는 길이(lib/employeeCodeRules.ts) · 두 칸 일치만 미리 본다.
//
//   코드는 로그인 · 출퇴근 · 잠금 해제에 같이 쓰인다. 바꿔도 지금 로그인은 유지되고,
//   다음 로그인 · 출퇴근부터 새 코드를 쓴다 (완료 화면에 안내).
// ============================================================

const CHANGE_CODE_API = '/api/auth/change-code';

/** 서버 응답 code → 번역 키 (모르는 값은 errServer) */
const ERROR_KEYS: Record<string, string> = {
  FORMAT: 'codeChange.errFormat',
  WRONG_CURRENT: 'codeChange.errWrongCurrent',
  SAME: 'codeChange.errSame',
  DEFAULT: 'codeChange.errDefault',
  DUPLICATE: 'codeChange.errDuplicate',
  LOCKED: 'codeChange.errLocked',
  NOT_FOUND: 'codeChange.errLogin',
  LOGIN_REQUIRED: 'codeChange.errLogin',
};

export interface ChangeCodeModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const ChangeCodeModal: React.FC<ChangeCodeModalProps> = ({ isOpen, onClose }) => {
  const { t } = useTranslation();
  const [currentCode, setCurrentCode] = useState('');
  const [newCode, setNewCode] = useState('');
  const [confirmCode, setConfirmCode] = useState('');
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const firstInputRef = useRef<HTMLInputElement>(null);

  // ── 열 때마다 비운다 (지난번 입력이 화면에 남지 않게) ──
  useEffect(() => {
    if (!isOpen) return;
    setCurrentCode('');
    setNewCode('');
    setConfirmCode('');
    setErrorKey(null);
    setSubmitting(false);
    setDone(false);
    const timer = setTimeout(() => firstInputRef.current?.focus(), 50);
    return () => clearTimeout(timer);
  }, [isOpen]);

  const isFilled =
    isEmployeeCodeLength(currentCode) && isEmployeeCodeLength(newCode) && isEmployeeCodeLength(confirmCode);

  // ============================================================
  // 저장
  // ============================================================
  const handleSubmit = useCallback(async () => {
    if (!isFilled || submitting) return;
    if (newCode !== confirmCode) {
      setErrorKey('codeChange.errMismatch');
      return;
    }
    if (newCode === currentCode) {
      setErrorKey('codeChange.errSame');
      return;
    }

    setSubmitting(true);
    setErrorKey(null);
    try {
      const res = await fetch(CHANGE_CODE_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentCode, newCode }),
      });
      const json = await res.json().catch(() => null);
      if (json?.success) {
        setDone(true);
        return;
      }
      setErrorKey(ERROR_KEYS[json?.code as string] ?? 'codeChange.errServer');
      // 지금 코드가 틀렸으면 그 칸만 비운다 (새 코드는 다시 치지 않아도 되게)
      if (json?.code === 'WRONG_CURRENT') {
        setCurrentCode('');
        firstInputRef.current?.focus();
      }
    } catch {
      setErrorKey('codeChange.errServer');
    } finally {
      setSubmitting(false);
    }
  }, [isFilled, submitting, currentCode, newCode, confirmCode]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') handleSubmit();
  };

  if (!isOpen) return null;

  // ── 입력 칸 하나 ──
  const renderField = (
    labelKey: string,
    value: string,
    onChange: (next: string) => void,
    ref?: React.Ref<HTMLInputElement>,
  ) => (
    <label className="ccm-field">
      <span className="ccm-label">{t(labelKey)}</span>
      <input
        ref={ref}
        className="ccm-input"
        type="password"
        inputMode="numeric"
        autoComplete="off"
        maxLength={EMPLOYEE_CODE_MAX_LENGTH}
        value={value}
        disabled={submitting}
        onChange={(e) => {
          onChange(toEmployeeCodeDigits(e.target.value));
          setErrorKey(null);
        }}
        onKeyDown={handleKeyDown}
      />
    </label>
  );

  // ============================================================
  // 렌더링 — 저장 중에는 바깥을 눌러도 닫히지 않는다
  // ============================================================
  return (
    <div className="ccm-overlay" onClick={submitting ? undefined : onClose}>
      <div className="ccm-modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <h2 className="ccm-title">{t('codeChange.title')}</h2>

        {done ? (
          /* ── 완료 ── */
          <>
            <p className="ccm-done">{t('codeChange.done')}</p>
            <p className="ccm-desc">{t('codeChange.doneHint')}</p>
            <div className="ccm-actions">
              <button type="button" className="ccm-btn ccm-btn-primary" onClick={onClose}>
                {t('codeChange.close')}
              </button>
            </div>
          </>
        ) : (
          /* ── 입력 ── */
          <>
            <p className="ccm-desc">{t('codeChange.desc')}</p>
            {renderField('codeChange.current', currentCode, setCurrentCode, firstInputRef)}
            {renderField('codeChange.new', newCode, setNewCode)}
            {renderField('codeChange.confirm', confirmCode, setConfirmCode)}

            {errorKey && <p className="ccm-error">{t(errorKey)}</p>}

            <div className="ccm-actions">
              <button type="button" className="ccm-btn" onClick={onClose} disabled={submitting}>
                {t('codeChange.cancel')}
              </button>
              <button
                type="button"
                className="ccm-btn ccm-btn-primary"
                onClick={handleSubmit}
                disabled={!isFilled || submitting}
              >
                {submitting ? t('codeChange.submitting') : t('codeChange.submit')}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default ChangeCodeModal;

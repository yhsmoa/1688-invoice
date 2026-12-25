'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useTranslation } from 'react-i18next';
import { useLanguage } from '../../contexts/LanguageContext';
import { NO_STATION, PC_NO_OPTIONS, getStationChoice, saveStationChoice, type StationChoice } from '../../lib/stationNo';
import { EMPLOYEE_CODE_MAX_LENGTH, isEmployeeCodeLength } from '../../lib/employeeCodeRules';
import './Login.css';

// ============================================================
// /login — 직원 코드(숫자 8자리 이상 — lib/employeeCodeRules.ts) 로그인
//
//   이 사이트의 모든 화면·API 는 로그인해야 열린다 (middleware.ts).
//   코드는 출퇴근·잠금 해제에 쓰는 것과 같은 직원 코드 — /api/auth/login 이 확인하고
//   HttpOnly 쿠키를 심는다. 로그인 뒤에는 원래 가려던 주소(next=)로 돌아간다.
//   PC-NO(라벨 자리 번호)도 여기서 고른다 — 이 PC 에 기억해 다음 로그인 때 미리 골라 둔다 (lib/stationNo.ts)
// ============================================================

const HOME_PATH = '/';

/** 이 사이트 안의 경로만 (외부 주소로 튀지 않게) */
const safeNext = (raw: string | null) => (raw && raw.startsWith('/') && !/^\/[/\\]/.test(raw) ? raw : HOME_PATH);

/** 서버 응답 code → 번역 키 */
const ERROR_KEYS: Record<string, string> = {
  INVALID: 'login.errInvalid',
  LOCKED: 'login.errLocked',
  CONFIG: 'login.errConfig',
};

const Login: React.FC = () => {
  const { t } = useTranslation();
  const { language, changeLanguage } = useLanguage();
  const searchParams = useSearchParams();

  const [code, setCode] = useState('');
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [station, setStation] = useState<StationChoice | null>(null);

  // ── 이 PC 에서 지난번에 고른 PC-NO ──
  useEffect(() => { setStation(getStationChoice()); }, []);

  const handleLogin = useCallback(async () => {
    if (!isEmployeeCodeLength(code) || submitting) return;
    if (station === null) {
      setErrorKey('login.errStation');
      return;
    }
    setSubmitting(true);
    setErrorKey(null);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      const json = await res.json().catch(() => null);
      if (json?.success) {
        saveStationChoice(station);
        // 쿠키가 실린 상태로 새로 받도록 전체 이동 (미들웨어가 다시 확인한다)
        window.location.replace(safeNext(searchParams.get('next')));
        return;
      }
      setErrorKey(ERROR_KEYS[json?.code as string] ?? 'login.errServer');
      setCode('');
    } catch {
      setErrorKey('login.errServer');
    } finally {
      setSubmitting(false);
    }
  }, [code, station, submitting, searchParams]);

  return (
    <main className="login-main">
      <div className="login-card">
        <select
          className="login-lang"
          value={language}
          onChange={(e) => changeLanguage(e.target.value)}
          aria-label="language"
        >
          <option value="ko">한국어</option>
          <option value="zh">中文</option>
        </select>

        <div className="login-icon">🔒</div>
        <h1 className="login-title">invoice-manager</h1>
        <p className="login-desc">{t('login.desc')}</p>

        <input
          className="login-input"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          maxLength={EMPLOYEE_CODE_MAX_LENGTH}
          value={code}
          autoFocus
          onChange={(e) => {
            setCode(e.target.value.slice(0, EMPLOYEE_CODE_MAX_LENGTH));
            setErrorKey(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') handleLogin();
          }}
        />

        {/* ── PC-NO (라벨 자리 번호) ── */}
        <div className="login-station" role="group" aria-label={t('login.station')}>
          <span className="login-station-label">{t('login.station')}</span>
          <div className="login-station-options">
            {[...PC_NO_OPTIONS, NO_STATION as StationChoice].map((choice) => (
              <button
                key={choice}
                type="button"
                className={`login-station-btn ${station === choice ? 'active' : ''}`}
                aria-pressed={station === choice}
                onClick={() => {
                  setStation(choice);
                  setErrorKey(null);
                }}
              >
                {choice === NO_STATION ? t('login.stationNone') : choice}
              </button>
            ))}
          </div>
          <span className="login-station-hint">{t('login.stationHint')}</span>
        </div>

        {errorKey && <p className="login-error">{t(errorKey)}</p>}

        <button
          className="login-btn"
          onClick={handleLogin}
          disabled={!isEmployeeCodeLength(code) || submitting}
        >
          {submitting ? t('login.submitting') : t('login.submit')}
        </button>
      </div>
    </main>
  );
};

export default Login;

'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useLanguage } from '../contexts/LanguageContext';
import { useSidebar } from '../contexts/SidebarContext';
import { useTranslation } from 'react-i18next';
import BarcodePrintModal from './BarcodePrintModal';
import ChangeCodeModal from './ChangeCodeModal';
import { logout } from '../app/login/hooks/logout';
import './TopsideMenu.css';

const TopsideMenu: React.FC = () => {
  const { language, changeLanguage } = useLanguage();
  const { toggleSidebar } = useSidebar();
  const { t } = useTranslation();
  const pathname = usePathname();
  const isAttendancePage = pathname === '/hr/attendance-scan';
  const isBarcodePage = pathname === '/barcode-scan';
  // [BARCODE] — 바코드 자동 출력 모달 (어느 페이지에서나)
  const [isBarcodePrintOpen, setIsBarcodePrintOpen] = useState(false);
  // [코드 변경] — 로그인한 직원이 자기 코드(8자리)를 바꾸는 창
  const [isChangeCodeOpen, setIsChangeCodeOpen] = useState(false);

  const handleLanguageChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    changeLanguage(e.target.value);
  };

  return (
    <header className="topside-menu">
      <div className="topside-content">
        <button className="sidebar-toggle-btn" onClick={toggleSidebar} title="메뉴 토글">
          ☰
        </button>
        <Link href="/" className="topside-title">
          invoice-manager
        </Link>
        <div className="topside-right">
          {/* 모바일 화면(/m) — 휴대폰 작업자용 메뉴 (BARCODE 왼쪽) */}
          <Link href="/m" className="mobile-shortcut-btn" title={t('menu.mobile')} aria-label={t('menu.mobile')}>
            📱
          </Link>
          <button
            type="button"
            className={`barcode-print-btn ${isBarcodePrintOpen ? 'active' : ''}`}
            onClick={() => setIsBarcodePrintOpen(true)}
            title="바코드 자동 출력 — QR/바코드 스캔 → 수량 → 출력"
          >
            BARCODE
          </button>
          <Link
            href="/barcode-scan"
            className={`barcode-shortcut-btn ${isBarcodePage ? 'active' : ''}`}
          >
            SHIPMENT
          </Link>
          <Link
            href="/hr/attendance-scan"
            className={`attendance-shortcut-btn ${isAttendancePage ? 'active' : ''}`}
          >
            출퇴근
          </Link>
          <div className="language-selector">
            <select
              value={language}
              onChange={handleLanguageChange}
              className="language-dropdown"
            >
              <option value="ko">🇰🇷 한국어</option>
              <option value="zh">🇨🇳 中文</option>
            </select>
          </div>
          {/* 코드 변경 — 상단 줄이 넘치지 않게 아이콘만 (이름은 title · aria-label) */}
          <button
            type="button"
            className="logout-btn change-code-btn"
            onClick={() => setIsChangeCodeOpen(true)}
            title={t('codeChange.open')}
            aria-label={t('codeChange.open')}
          >
            🔑
          </button>
          <button type="button" className="logout-btn" onClick={logout}>
            {t('login.logout')}
          </button>
        </div>
      </div>

      <BarcodePrintModal isOpen={isBarcodePrintOpen} onClose={() => setIsBarcodePrintOpen(false)} />
      <ChangeCodeModal isOpen={isChangeCodeOpen} onClose={() => setIsChangeCodeOpen(false)} />
    </header>
  );
};

export default TopsideMenu;

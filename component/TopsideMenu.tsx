'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useLanguage } from '../contexts/LanguageContext';
import { useSidebar } from '../contexts/SidebarContext';
import { useTranslation } from 'react-i18next';
import BarcodePrintModal from './BarcodePrintModal';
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

  const handleLanguageChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    changeLanguage(e.target.value);
  };

  // 로그아웃 — 로그인 쿠키를 지우고 로그인 화면으로 (공용 PC 에서 자리를 뜰 때)
  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } finally {
      window.location.href = '/login';
    }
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
          <button type="button" className="logout-btn" onClick={handleLogout}>
            {t('login.logout')}
          </button>
        </div>
      </div>

      <BarcodePrintModal isOpen={isBarcodePrintOpen} onClose={() => setIsBarcodePrintOpen(false)} />
    </header>
  );
};

export default TopsideMenu;

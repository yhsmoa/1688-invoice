'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { useLanguage } from '../contexts/LanguageContext';

// ============================================================
// RequestChat — 개선 요청 챗봇 버튼
//
//   버튼과 채팅창 틀은 public/scripts/reqbot-loader.js 가 만든다
//   (세 사이트 공용 파일 — 원본은 request-chatbot 저장소. 여기서 직접 고치지 않는다).
//   채팅창은 별도 서비스의 화면을 iframe 으로 띄우므로 이 사이트의 쿠키 · 저장값을 읽지 못한다.
//
//   · 로그인 화면에는 없다 (로그아웃하면 앞 사람의 대화 화면을 치운다)
//   · 모바일 작업 화면(/m/…)에는 없다 — 화면 아래쪽이 작업 버튼 자리. 모바일 첫 화면(/m)에는 있다
//   · 서버에 REQBOT_URL / REQBOT_SECRET 이 없으면 토큰을 못 받아 버튼이 생기지 않는다
//   · 이 컴포넌트는 화면에 아무것도 그리지 않는다 (그래서 전용 CSS 파일이 없다)
// ============================================================

const LOADER_SRC = '/scripts/reqbot-loader.js';
const LOADER_ID = 'reqbot-loader';
const TOKEN_URL = '/api/reqbot/token';
const LOGIN_PATH = '/login';
/** 모바일 작업 화면 — /m 자체는 아니고 그 아래 */
const MOBILE_WORK_PREFIX = '/m/';

interface ReqBotOptions {
  tokenUrl: string;
  lang: () => string;
  hidden: (path: string) => boolean;
}

interface ReqBotApi {
  init: (options: ReqBotOptions) => void;
  update: () => void;
  shutdown: () => void;
}

declare global {
  interface Window {
    ReqBot?: ReqBotApi;
  }
}

const isHiddenPath = (path: string) => path === LOGIN_PATH || path.startsWith(MOBILE_WORK_PREFIX);

export default function RequestChat() {
  const pathname = usePathname();
  const { language } = useLanguage();
  const languageRef = useRef(language);
  languageRef.current = language;

  const onLoginPage = pathname === LOGIN_PATH;

  // ── 로그인한 화면에 들어오면 켜고, 로그인 화면으로 나가면 끈다 ──
  useEffect(() => {
    if (onLoginPage) return;
    let active = true;
    const start = () => {
      if (!active) return;
      window.ReqBot?.init({ tokenUrl: TOKEN_URL, lang: () => languageRef.current, hidden: isHiddenPath });
    };

    if (window.ReqBot) {
      start();
    } else {
      let script = document.getElementById(LOADER_ID) as HTMLScriptElement | null;
      if (!script) {
        script = document.createElement('script');
        script.id = LOADER_ID;
        script.src = LOADER_SRC;
        document.head.appendChild(script);
      }
      script.addEventListener('load', start);
    }

    return () => {
      active = false;
      window.ReqBot?.shutdown();
    };
  }, [onLoginPage]);

  // ── 화면이나 언어가 바뀌면 버튼 표시와 채팅창의 현재 주소를 맞춘다 ──
  useEffect(() => {
    window.ReqBot?.update();
  }, [pathname, language]);

  return null;
}

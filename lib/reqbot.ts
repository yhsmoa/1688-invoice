// ============================================================
// 개선 요청 챗봇(request-chatbot) 연동 — 로그인한 직원을 서명한 토큰
//
//   채팅창은 별도 서비스(request-chatbot)의 화면을 iframe 으로 띄운다
//   (public/scripts/reqbot-loader.js 가 버튼과 틀을 만든다 · component/RequestChat.tsx 가 켠다).
//   그 화면은 이 사이트의 로그인 쿠키를 읽을 수 없으므로, 여기서 짧게 쓰는 토큰을 만들어 넘긴다.
//
//   설정 (env) — 둘 다 있어야 한다. 없으면 토큰을 주지 않고, 화면에 버튼이 생기지 않는다
//     REQBOT_URL     챗봇 서비스 주소 (예: https://….up.railway.app)
//     REQBOT_SECRET  챗봇 서비스의 SITE_INVOICE_SECRET 과 같은 값 (32자 이상)
//
//   토큰 형식은 request-chatbot 의 src/token.js 와 맞춰야 한다
//     base64url(JSON { v:1, site, uid, name, role, exp }) + "." + base64url(HMAC-SHA256(REQBOT_SECRET, 앞부분))
// ============================================================
import { createHmac } from 'crypto';
import type { SessionUser } from './session';

/** request-chatbot 이 이 사이트를 부르는 이름 */
export const REQBOT_SITE = '1688-invoice';

const TOKEN_VERSION = 1;
const TOKEN_TTL_SECONDS = 30 * 60;
const SECRET_MIN_LENGTH = 32;

export interface ReqbotSettings {
  url: string;
  secret: string;
}

/** env 의 설정. 주소나 열쇠가 없으면 null (기능 꺼짐) */
export function reqbotSettings(): ReqbotSettings | null {
  const url = (process.env.REQBOT_URL ?? '').trim().replace(/\/+$/, '');
  const secret = process.env.REQBOT_SECRET ?? '';
  if (!url || secret.length < SECRET_MIN_LENGTH) return null;
  return { url, secret };
}

/** 로그인한 직원을 서명한 토큰 (30분) */
export function signReqbotToken(secret: string, user: SessionUser): string {
  const payload = {
    v: TOKEN_VERSION,
    site: REQBOT_SITE,
    uid: user.id,
    name: user.name ?? '',
    role: user.role ?? '',
    exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS,
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${signature}`;
}

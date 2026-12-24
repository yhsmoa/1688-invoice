// ============================================================
// 로그인 세션 — HMAC-SHA256 으로 서명한 쿠키
//
//   토큰 = base64url(payload JSON) + "." + base64url(HMAC(payload))
//
//   쿠키 두 가지 (둘 다 HttpOnly — 화면 스크립트가 읽거나 고칠 수 없다)
//     · inv_session : 로그인한 직원 { id, name, role, exp }      — 모든 /api · 화면의 입장권
//     · inv_hr      : 직원관리·급여장부 잠금 해제 { id, exp }     — /api/hr/verify-access 통과 시 발급
//                     id 는 inv_session 의 직원과 같아야 한다 (다른 사람 쿠키를 붙여 쓰지 못하게)
//
//   Web Crypto 만 쓴다 — 미들웨어(Edge)와 라우트 핸들러(Node)가 같은 코드로 검증한다.
//   비밀키는 env SESSION_SECRET (32자 이상). 없거나 짧으면 발급은 예외, 검증은 항상 실패 → 전부 잠긴다.
// ============================================================

export const SESSION_COOKIE = 'inv_session';
export const HR_ACCESS_COOKIE = 'inv_hr';

/**
 * 로그인이 풀리는 시각 — 매일 새벽 4시 (한국 시간). 언제 로그인했든 다음 새벽 4시에 모두 풀린다.
 *   · 공용 PC 에 어제 사람의 로그인이 남아 담당자(Worker)로 기록되지 않게
 *   · "로그인 후 24시간" 처럼 근무 도중에 풀려 저장이 실패하지 않게 (근무 시간 밖의 시각)
 */
const SESSION_RESET_HOUR_KST = 4;
const KST_OFFSET_SECONDS = 9 * 60 * 60;
const DAY_SECONDS = 24 * 60 * 60;
/** 직원관리·급여장부 잠금 해제 유지 기간 (초) — 12시간 (하루 근무) */
export const HR_ACCESS_MAX_AGE = 12 * 60 * 60;

const SECRET_MIN_LENGTH = 32;

export interface SessionUser {
  id: string;
  name: string | null;
  role: string | null;
}

interface SessionPayload extends SessionUser {
  exp: number;
}

interface HrAccessPayload {
  id: string;
  exp: number;
}

// ============================================================
// 서명
// ============================================================
function secret(): string {
  const s = process.env.SESSION_SECRET ?? '';
  if (s.length < SECRET_MIN_LENGTH) {
    throw new Error(`SESSION_SECRET 환경변수가 없거나 ${SECRET_MIN_LENGTH}자보다 짧습니다.`);
  }
  return s;
}

// ── base64url (유니코드 안전: 문자열 → UTF-8 바이트 → base64) ──
function bytesToB64url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlToBytes(s: string): Uint8Array {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const strToB64url = (s: string) => bytesToB64url(new TextEncoder().encode(s));
const b64urlToStr = (s: string) => new TextDecoder().decode(b64urlToBytes(s));

async function hmac(data: string, key: string): Promise<string> {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(key),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', cryptoKey, new TextEncoder().encode(data));
  return bytesToB64url(new Uint8Array(sig));
}

/** 길이가 같을 때만 문자 단위로 끝까지 비교 — 걸리는 시간으로 값을 짐작하지 못하게 */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

/** 지금부터 다음 로그인 만료 시각(매일 새벽 SESSION_RESET_HOUR_KST 시)까지 남은 초 — 토큰 exp 와 쿠키 maxAge 가 같이 쓴다 */
export function sessionSecondsLeft(now: number = nowSeconds()): number {
  const sinceReset = (now + KST_OFFSET_SECONDS - SESSION_RESET_HOUR_KST * 60 * 60) % DAY_SECONDS;
  return DAY_SECONDS - sinceReset;
}

/** 토큰 종류(kind)를 서명에 섞는다 — 잠금 해제 토큰을 로그인 토큰 자리에 넣어도 통하지 않는다 */
async function sign(kind: string, payload: object): Promise<string> {
  const body = strToB64url(JSON.stringify(payload));
  return `${body}.${await hmac(`${kind}.${body}`, secret())}`;
}

/** 서명·만료가 맞으면 payload, 아니면 null (예외를 던지지 않는다) */
async function verify<T extends { exp: number }>(kind: string, token: string | null | undefined): Promise<T | null> {
  if (!token) return null;
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  try {
    if (!safeEqual(sig, await hmac(`${kind}.${body}`, secret()))) return null;
    const p = JSON.parse(b64urlToStr(body)) as T;
    if (typeof p?.exp !== 'number' || p.exp < nowSeconds()) return null;
    return p;
  } catch {
    return null;
  }
}

// ============================================================
// 로그인 세션 (inv_session)
// ============================================================
// kind 는 서명에 섞인다 — 유지 기간을 7일 → 매일 새벽 만료로 바꾸며 'session' → 'session-v2' 로 바꿨다.
//   예전(7일) 쿠키는 서명이 맞지 않아 전부 무효 → 다시 로그인
const SESSION_KIND = 'session-v2';

export async function createSessionToken(user: SessionUser): Promise<string> {
  const payload: SessionPayload = {
    id: user.id,
    name: user.name ?? null,
    role: user.role ?? null,
    exp: nowSeconds() + sessionSecondsLeft(),
  };
  return sign(SESSION_KIND, payload);
}

export async function verifySessionToken(token: string | null | undefined): Promise<SessionUser | null> {
  const p = await verify<SessionPayload>(SESSION_KIND, token);
  if (!p?.id) return null;
  return { id: p.id, name: p.name ?? null, role: p.role ?? null };
}

// ============================================================
// 직원관리·급여장부 잠금 해제 (inv_hr)
// ============================================================
const HR_ACCESS_KIND = 'hr-access';

export async function createHrAccessToken(employeeId: string): Promise<string> {
  const payload: HrAccessPayload = { id: employeeId, exp: nowSeconds() + HR_ACCESS_MAX_AGE };
  return sign(HR_ACCESS_KIND, payload);
}

/** 잠금 해제 토큰이 유효하고, 지금 로그인한 직원의 것인지 */
export async function verifyHrAccessToken(token: string | null | undefined, sessionUserId: string): Promise<boolean> {
  const p = await verify<HrAccessPayload>(HR_ACCESS_KIND, token);
  return !!p?.id && p.id === sessionUserId;
}

// ============================================================
// 다른 서버가 보내는 공유 열쇠 비교 (x-service-key)
// ============================================================
/** 양쪽을 같은 키로 HMAC 한 뒤 견준다 — 길이가 달라도 걸리는 시간이 같다 */
export async function sameSecret(got: string, expected: string): Promise<boolean> {
  if (!got || !expected) return false;
  const [a, b] = await Promise.all([hmac(got, expected), hmac(expected, expected)]);
  return safeEqual(a, b);
}

// ============================================================
// 쿠키 옵션 — HttpOnly · 같은 사이트에서만 · HTTPS 로 들어온 요청이면 Secure
//   운영(Railway)은 프록시 뒤라 x-forwarded-proto 로 판단한다.
//   창고 PC 에서 http://(LAN) 로 띄운 서버는 Secure 쿠키를 심을 수 없으므로 붙이지 않는다.
// ============================================================
export function isHttpsRequest(request: { headers: Headers; nextUrl: { protocol: string } }): boolean {
  const forwarded = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
  return (forwarded ?? request.nextUrl.protocol.replace(':', '')) === 'https';
}

export function authCookieOptions(maxAge: number, secure: boolean) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure,
    path: '/',
    maxAge,
  };
}

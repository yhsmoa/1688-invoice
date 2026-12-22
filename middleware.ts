import { NextRequest, NextResponse } from 'next/server';
import {
  HR_ACCESS_COOKIE,
  SESSION_COOKIE,
  sameSecret,
  verifyHrAccessToken,
  verifySessionToken,
} from './lib/session';

// ============================================================
// 입장 확인 — 모든 화면과 모든 /api 를 "기본 차단" 한다
//
//   이 사이트의 API 는 서버에서 service role 키로 DB 를 읽고 쓴다.
//   그래서 주소만 알면 누구나 부를 수 있었다 (2026-12-22 보안 점검).
//   이제 아래 순서로 확인하고, 어디에도 해당하지 않으면 막는다.
//
//     1. 열어 둔 경로 (PUBLIC_API)            → 통과   (로그인 · 로그아웃뿐)
//     2. 로그인 쿠키 inv_session 이 유효        → 통과   (직원관리·급여 경로는 3번도 확인)
//     3. 직원관리·급여 경로 (HR_LOCKED)         → inv_hr 쿠키(8자리 코드 잠금 해제)까지 있어야 통과
//     4. 다른 서버가 부르는 경로 (SERVICE_API)  → 요청 헤더 x-service-key 가 WOW_SERVICE_KEY 와 같으면 통과
//     5. 다른 사이트 화면이 쓰는 상품 사진      → 사진 CDN 주소일 때만 통과
//     6. 그 밖                                 → API 는 401, 화면은 /login 으로
//
//   새 API 라우트를 만들면 자동으로 2번(로그인 필요)에 들어간다 — 여기를 고칠 필요가 없다.
//   로그인 없이 열어야 하는 경로가 생길 때만 목록에 추가한다.
//
//   무역계좌·DB 관리(/api/trade-account, /api/db/*)는 로그인에 더해 각 라우트가
//   lib/dbAccess.ts 의 guardDbRoute() 로 접근 코드를 매 요청 다시 확인한다 (기존 그대로).
// ============================================================

// ── 1. 로그인 없이 열어 두는 API ──
const PUBLIC_API = new Set(['/api/auth/login', '/api/auth/logout']);

// ── 3. 직원관리·급여 — /api/hr/ 아래는 아래 목록만 빼고 전부 잠금 해제가 필요하다 ──
//   목록에 있는 것은 현장 화면이 쓰는 경로다 (작업자 드롭박스 · 출퇴근 스캔 · 잠금 해제 자체)
const HR_PREFIX = '/api/hr/';
const HR_OPEN_TO_STAFF = new Set([
  '/api/hr/verify-access',
  '/api/hr/workers',
  '/api/hr/attendance/daily',
  '/api/hr/attendance/lookup',
  '/api/hr/attendance/clock-in',
  '/api/hr/attendance/clock-out',
]);

// ── 4. 다른 서버(로켓 immongRK_scan 쉽먼트 중국)가 부르는 경로 — 읽기(GET)만 ──
const SERVICE_API = new Set(['/api/ft/storage/wow', '/api/ft/storage/wow/docs']);
const SERVICE_KEY_HEADER = 'x-service-key';
const SERVICE_KEY_MIN_LENGTH = 32;

// ── 5. 로켓 쉽먼트 중국 화면이 <img> 로 직접 여는 상품 사진 (쿠키가 따라오지 않는다) ──
const IMAGE_PROXY_PATH = '/api/image-proxy';
const PUBLIC_IMAGE_HOST_RE = /(^|\.)alicdn\.com$/i;

const LOGIN_PATH = '/login';
const HOME_PATH = '/';

// ============================================================
// 판정 함수
// ============================================================

/** 끝의 '/' 를 떼고 소문자로 — '/api/hr/employees/' 나 대문자 주소로 목록을 비켜 가지 못하게 */
const normalize = (pathname: string) => (pathname.replace(/\/+$/, '') || '/').toLowerCase();

const isApiPath = (path: string) => path === '/api' || path.startsWith('/api/');

const isHrLocked = (path: string) => path.startsWith(HR_PREFIX) && !HR_OPEN_TO_STAFF.has(path);

async function hasServiceKey(req: NextRequest, path: string): Promise<boolean> {
  if (req.method !== 'GET' || !SERVICE_API.has(path)) return false;
  const expected = (process.env.WOW_SERVICE_KEY ?? '').trim();
  if (expected.length < SERVICE_KEY_MIN_LENGTH) return false;
  return sameSecret(req.headers.get(SERVICE_KEY_HEADER) ?? '', expected);
}

function isPublicImage(req: NextRequest, path: string): boolean {
  if (req.method !== 'GET' || path !== IMAGE_PROXY_PATH) return false;
  try {
    const target = new URL(req.nextUrl.searchParams.get('url') ?? '');
    return target.protocol === 'https:' && PUBLIC_IMAGE_HOST_RE.test(target.hostname);
  } catch {
    return false;
  }
}

/** 이 사이트 안의 경로만 (로그인 뒤 외부 주소로 튀지 않게) */
const safeNext = (raw: string | null) => (raw && raw.startsWith('/') && !/^\/[/\\]/.test(raw) ? raw : HOME_PATH);

const deny = (status: number, code: string, error: string) =>
  NextResponse.json({ success: false, code, error }, { status, headers: { 'Cache-Control': 'no-store' } });

// ============================================================
// 미들웨어
// ============================================================
export async function middleware(req: NextRequest) {
  const { pathname, search, searchParams } = req.nextUrl;
  const path = normalize(pathname);

  if (PUBLIC_API.has(path)) return NextResponse.next();

  const user = await verifySessionToken(req.cookies.get(SESSION_COOKIE)?.value);

  // ── 로그인 화면: 이미 로그인돼 있으면 원래 가려던 곳으로 ──
  if (path === LOGIN_PATH) {
    return user ? NextResponse.redirect(new URL(safeNext(searchParams.get('next')), req.url)) : NextResponse.next();
  }

  // ── 로그인한 직원 ──
  if (user) {
    if (isHrLocked(path) && !(await verifyHrAccessToken(req.cookies.get(HR_ACCESS_COOKIE)?.value, user.id))) {
      return deny(403, 'HR_LOCKED', '접근 코드 확인이 필요합니다. 화면을 새로고침한 뒤 코드를 다시 입력해주세요.');
    }
    return NextResponse.next();
  }

  // ── 로그인하지 않은 요청 ──
  if (isApiPath(path)) {
    if (await hasServiceKey(req, path)) return NextResponse.next();
    if (isPublicImage(req, path)) return NextResponse.next();
    return deny(401, 'LOGIN_REQUIRED', '로그인이 필요합니다.');
  }

  const loginUrl = new URL(LOGIN_PATH, req.url);
  if (path !== HOME_PATH) loginUrl.searchParams.set('next', pathname + search);
  return NextResponse.redirect(loginUrl);
}

// ── 정적 파일(_next · public 폴더)만 빼고 전부 지나간다 ──
export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon\\.ico|pdf-worker/|scripts/|placeholder\\.png|placeholder\\.svg).*)'],
};

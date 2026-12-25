import { NextResponse } from 'next/server';
import { SESSION_COOKIE, verifySessionToken } from './session';
import { clientIpOf, createFailureLimiter } from './failureLimiter';

// ============================================================
// 직원 코드 대입 막기 — 로그인한 뒤에 코드를 받는 경로들이 같이 쓴다
//
//   직원 코드 하나가 로그인 · 출퇴근 · 잠금 해제를 모두 맡는다. 로그인 화면에는 시도 제한이 있지만,
//   로그인한 뒤에 코드를 받는 아래 경로들은 제한이 없어서 "맞는 코드인지" 를 끝없이 물어볼 수 있었다:
//     · 출퇴근 조회            POST /api/hr/attendance/lookup
//     · 직원관리 잠금 해제      POST /api/hr/verify-access
//     · DB 관리 접근 확인       POST /api/db/verify-access · guardDbRoute · requireDbAccess (lib/dbAccess.ts)
//
//   기준은 "로그인한 직원" 과 "접속 주소" 둘 다 — 어느 한쪽이라도 한도를 넘으면 잠근다.
//   세 경로가 한 한도를 나눠 쓴다 (경로를 바꿔 가며 물어봐도 같은 횟수로 센다).
//
//   맞혔다고 기록을 지우지 않는다 — 자기 코드를 사이사이 넣어 횟수를 되돌리지 못하게.
//   출퇴근 PC 는 여러 사람이 한 로그인으로 쓰므로 한도는 넉넉하게 둔다 (오타가 쌓여도 잠기지 않을 만큼).
// ============================================================

/** 이 시간 안에 */
const WINDOW_MS = 10 * 60 * 1000;
/** 이만큼 틀리면 잠근다 */
const MAX_FAILURES = 30;

const limiter = createFailureLimiter({ maxFailures: MAX_FAILURES, windowMs: WINDOW_MS });

export interface CodeAttempt {
  /** 지금 잠겨 있는지 */
  locked: boolean;
  /** 틀린 코드 1회 기록 */
  recordFailure: () => void;
}

/** 요청 하나의 시도 기록 창구 — 라우트 맨 앞에서 만들고, 코드가 틀렸을 때 recordFailure() */
export async function codeAttemptOf(request: { headers: Headers; cookies: { get(name: string): { value: string } | undefined } }): Promise<CodeAttempt> {
  const user = await verifySessionToken(request.cookies.get(SESSION_COOKIE)?.value);
  const keys = [`ip:${clientIpOf(request)}`];
  if (user) keys.push(`employee:${user.id}`);
  const now = Date.now();

  return {
    locked: keys.some((key) => limiter.isLocked(key, now)),
    recordFailure: () => keys.forEach((key) => limiter.recordFailure(key, now)),
  };
}

/** 잠겼을 때의 응답 (429) */
export const codeAttemptLockedResponse = () =>
  NextResponse.json(
    { success: false, code: 'LOCKED', error: '코드를 여러 번 틀렸습니다. 10분 뒤에 다시 시도해주세요.' },
    { status: 429, headers: { 'Cache-Control': 'no-store' } },
  );

import { NextRequest, NextResponse } from 'next/server';
import { SESSION_COOKIE, verifySessionToken } from '../../../../lib/session';
import { changeEmployeeCode, type ChangeCodeFailure } from '../../../../lib/employeeCode';
import { clientIpOf, createFailureLimiter } from '../../../../lib/failureLimiter';

export const dynamic = 'force-dynamic';

// ============================================================
// POST /api/auth/change-code — 로그인한 직원이 자기 코드를 바꾼다
//
//   바꾸는 대상은 항상 "지금 로그인한 사람" 이다 (요청에서 직원 ID 를 받지 않는다).
//   지금 코드를 다시 입력해야 한다 — 로그인된 PC 를 잠깐 비운 사이 다른 사람이 바꾸지 못하게.
//   규칙(숫자 8자리 이상 · 다른 직원과 겹치지 않음 · 처음 코드로 되돌리지 않음)은 lib/employeeCode.ts
//
//   지금 코드를 여러 번 틀리면 잠근다 — 로그인된 화면에서 코드를 하나씩 맞혀 보지 못하게.
//     직원 기준 · IP 기준을 따로 센다 (한 사람이 주소를 바꿔 가며 · 한 주소가 사람을 바꿔 가며 시도하는 것 모두)
//
//   로그인은 직원 ID 로 서명한 쿠키라, 코드를 바꿔도 지금 로그인은 그대로 유지된다.
//   다음 로그인 · 출퇴근 · 잠금 해제부터 새 코드를 쓴다.
//
//   Request : { currentCode: string, newCode: string }
//   Response: { success: boolean, code?: ChangeCodeFailure | 'LOCKED' | 'LOGIN_REQUIRED', error?: string }
// ============================================================

// ── 시도 제한 ──
const MAX_FAILURES = 5;
const LOCK_WINDOW_MS = 10 * 60 * 1000;
const limiter = createFailureLimiter({ maxFailures: MAX_FAILURES, windowMs: LOCK_WINDOW_MS });

// ── 실패 사유 → HTTP 상태 · 문구 (화면은 code 로 번역 문구를 고른다) ──
const FAILURE_RESPONSES: Record<ChangeCodeFailure, { status: number; error: string }> = {
  FORMAT: { status: 400, error: '새 코드는 숫자 8자리 이상이어야 합니다.' },
  NOT_FOUND: { status: 404, error: '직원 정보를 찾을 수 없습니다. 다시 로그인해주세요.' },
  WRONG_CURRENT: { status: 401, error: '지금 코드가 올바르지 않습니다.' },
  SAME: { status: 400, error: '지금 코드와 같습니다.' },
  DEFAULT: { status: 400, error: '신분증 번호로 만든 처음 코드는 다시 쓸 수 없습니다.' },
  DUPLICATE: { status: 409, error: '다른 직원이 쓰고 있는 코드입니다. 다른 코드를 정해주세요.' },
};

const noStore = { 'Cache-Control': 'no-store' };

export async function POST(request: NextRequest) {
  // ── 로그인 확인 (미들웨어가 이미 막지만, 바꿀 대상을 여기서 정한다) ──
  const user = await verifySessionToken(request.cookies.get(SESSION_COOKIE)?.value);
  if (!user) {
    return NextResponse.json(
      { success: false, code: 'LOGIN_REQUIRED', error: '로그인이 필요합니다.' },
      { status: 401, headers: noStore },
    );
  }

  const employeeKey = `employee:${user.id}`;
  const ipKey = `ip:${clientIpOf(request)}`;
  const now = Date.now();

  if (limiter.isLocked(employeeKey, now) || limiter.isLocked(ipKey, now)) {
    return NextResponse.json(
      { success: false, code: 'LOCKED', error: '여러 번 틀렸습니다. 10분 뒤에 다시 시도해주세요.' },
      { status: 429, headers: noStore },
    );
  }

  try {
    const body = await request.json().catch(() => null);
    const currentCode = typeof body?.currentCode === 'string' ? body.currentCode.trim() : '';
    const newCode = typeof body?.newCode === 'string' ? body.newCode.trim() : '';

    const result = await changeEmployeeCode({ employeeId: user.id, currentCode, newCode });

    if (!result.ok) {
      // 지금 코드를 틀린 경우만 센다 — 형식 · 중복은 코드를 맞히는 시도가 아니다
      if (result.reason === 'WRONG_CURRENT') {
        limiter.recordFailure(employeeKey, now);
        limiter.recordFailure(ipKey, now);
      }
      const { status, error } = FAILURE_RESPONSES[result.reason];
      return NextResponse.json({ success: false, code: result.reason, error }, { status, headers: noStore });
    }

    limiter.clear(employeeKey);
    limiter.clear(ipKey);
    return NextResponse.json({ success: true }, { headers: noStore });
  } catch (error) {
    console.error('직원 코드 변경 오류:', error);
    return NextResponse.json(
      { success: false, error: '코드를 바꾸는 중 오류가 발생했습니다.' },
      { status: 500, headers: noStore },
    );
  }
}

import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '../../../../lib/supabase';
import {
  SESSION_COOKIE,
  sessionSecondsLeft,
  authCookieOptions,
  createSessionToken,
  isHttpsRequest,
} from '../../../../lib/session';
import { EMPLOYEE_CODE_LENGTH } from '../../../../lib/employeeCode';
import { clientIpOf, createFailureLimiter } from '../../../../lib/failureLimiter';

export const dynamic = 'force-dynamic';

// ============================================================
// POST /api/auth/login
//
//   직원 코드(출퇴근·잠금 해제에 쓰는 8자리)로 로그인한다.
//   통과 조건: invoiceManager_employees.code 일치 AND status = 'WORKING' (퇴사 처리하면 로그인 불가)
//   통과하면 서명한 HttpOnly 쿠키 inv_session 을 심는다 (lib/session.ts · 매일 새벽 4시(한국 시간)에 만료)
//
//   코드 맞히기 시도 차단: 같은 IP 에서 LOCK_WINDOW_MS 안에 MAX_FAILURES 번 틀리면 그 시간이 지날 때까지 429
//     (서버 메모리에 기록 — 서버가 한 대라 충분하다. 재시작하면 초기화된다)
//
//   Request : { code: string }
//   Response: { success: boolean, error?: string, code?: 'INVALID' | 'LOCKED' | 'CONFIG' }
// ============================================================

const EMPLOYEE_TABLE = 'invoiceManager_employees';
const WORKING_STATUS = 'WORKING';
const CODE_LENGTH = EMPLOYEE_CODE_LENGTH;

// ── 시도 제한 (lib/failureLimiter.ts) ──
const MAX_FAILURES = 10;
const LOCK_WINDOW_MS = 10 * 60 * 1000;
const limiter = createFailureLimiter({ maxFailures: MAX_FAILURES, windowMs: LOCK_WINDOW_MS });

export async function POST(request: NextRequest) {
  const key = clientIpOf(request);
  const now = Date.now();

  if (limiter.isLocked(key, now)) {
    return NextResponse.json(
      { success: false, code: 'LOCKED', error: '여러 번 틀렸습니다. 10분 뒤에 다시 시도해주세요.' },
      { status: 429 },
    );
  }

  try {
    const body = await request.json().catch(() => null);
    const code = typeof body?.code === 'string' ? body.code.trim() : '';

    if (code.length !== CODE_LENGTH) {
      limiter.recordFailure(key, now);
      return NextResponse.json({ success: false, code: 'INVALID', error: '코드가 올바르지 않습니다.' }, { status: 401 });
    }

    const { data, error } = await supabase
      .from(EMPLOYEE_TABLE)
      .select('id, name, name_kr, role')
      .eq('code', code)
      .eq('status', WORKING_STATUS)
      .maybeSingle();

    if (error) throw error;

    if (!data) {
      limiter.recordFailure(key, now);
      return NextResponse.json({ success: false, code: 'INVALID', error: '코드가 올바르지 않습니다.' }, { status: 401 });
    }

    // ── 세션 쿠키 발급 (SESSION_SECRET 이 없으면 여기서 예외 → CONFIG) ──
    let token: string;
    try {
      token = await createSessionToken({
        id: String(data.id),
        name: (data.name_kr as string | null) ?? (data.name as string | null) ?? null,
        role: (data.role as string | null) ?? null,
      });
    } catch (e) {
      console.error('세션 발급 오류:', e);
      return NextResponse.json(
        { success: false, code: 'CONFIG', error: '서버 로그인 설정이 없습니다 (SESSION_SECRET).' },
        { status: 500 },
      );
    }

    limiter.clear(key);
    const res = NextResponse.json({ success: true });
    res.cookies.set(SESSION_COOKIE, token, authCookieOptions(sessionSecondsLeft(), isHttpsRequest(request)));
    return res;
  } catch (error) {
    console.error('로그인 오류:', error);
    return NextResponse.json({ success: false, error: '로그인 중 오류가 발생했습니다.' }, { status: 500 });
  }
}

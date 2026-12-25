import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '../../../../lib/supabase';
import {
  HR_ACCESS_COOKIE,
  HR_ACCESS_MAX_AGE,
  SESSION_COOKIE,
  authCookieOptions,
  createHrAccessToken,
  isHttpsRequest,
  verifySessionToken,
} from '../../../../lib/session';
import { codeAttemptOf, codeAttemptLockedResponse } from '../../../../lib/codeAttemptGuard';

// ============================================================
// POST /api/hr/verify-access
// 직원 코드(숫자 8자리 이상)로 접근 권한 검증
// code 컬럼 검색 + access_authorization=true 확인
//
// 통과하면 잠금 해제 쿠키 inv_hr 을 심는다 (lib/session.ts · 12시간).
// 직원관리·급여 API(/api/hr/employees, /api/hr/payroll … )는 middleware.ts 가 이 쿠키를 확인하므로,
// 화면 잠금을 건너뛰고 주소를 직접 불러도 코드 없이는 읽을 수 없다.
// 쿠키는 "지금 로그인한 사람" 앞으로 발급한다 — 로그인(inv_session)이 없으면 발급하지 않는다.
// ============================================================
export async function POST(request: NextRequest) {
  try {
    // 틀린 코드를 여러 번 넣으면 잠근다 (lib/codeAttemptGuard.ts)
    const attempt = await codeAttemptOf(request);
    if (attempt.locked) return codeAttemptLockedResponse();

    const body = await request.json();
    const { code } = body;

    if (!code || typeof code !== 'string' || code.trim() === '') {
      return NextResponse.json(
        { success: false, error: '코드를 입력해주세요.' },
        { status: 400 }
      );
    }

    // code 컬럼에서 검색
    const { data, error } = await supabase
      .from('invoiceManager_employees')
      .select('id, access_authorization')
      .eq('code', code.trim())
      .single();

    if (error || !data) {
      attempt.recordFailure();
      return NextResponse.json(
        { success: false, error: '코드가 일치하는 직원이 없습니다.' },
        { status: 401 }
      );
    }

    // access_authorization 확인
    if (!data.access_authorization) {
      attempt.recordFailure();
      return NextResponse.json(
        { success: false, error: '접근 권한이 없습니다.' },
        { status: 403 }
      );
    }

    // ── 잠금 해제 쿠키 발급 ──
    const sessionUser = await verifySessionToken(request.cookies.get(SESSION_COOKIE)?.value);
    if (!sessionUser) {
      return NextResponse.json(
        { success: false, error: '로그인이 필요합니다.' },
        { status: 401 }
      );
    }

    const res = NextResponse.json({ success: true });
    res.cookies.set(
      HR_ACCESS_COOKIE,
      await createHrAccessToken(sessionUser.id),
      authCookieOptions(HR_ACCESS_MAX_AGE, isHttpsRequest(request))
    );
    return res;

  } catch (error) {
    console.error('접근 코드 검증 오류:', error);
    return NextResponse.json(
      {
        success: false,
        error: '검증 중 오류가 발생했습니다.',
        details: error instanceof Error ? error.message : '알 수 없는 오류'
      },
      { status: 500 }
    );
  }
}

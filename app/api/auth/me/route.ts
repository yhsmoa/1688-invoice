import { NextRequest, NextResponse } from 'next/server';
import { SESSION_COOKIE, verifySessionToken } from '../../../../lib/session';

export const dynamic = 'force-dynamic';

// ============================================================
// GET /api/auth/me — 지금 로그인한 직원 { id, name, role }
//   로그인 쿠키(inv_session)가 HttpOnly 라 화면이 직접 읽을 수 없어 서버가 알려 준다.
//   담당자(Worker) 자동 선택에 쓴다 (app/login/hooks/useLoginWorker.ts)
// ============================================================
export async function GET(request: NextRequest) {
  const user = await verifySessionToken(request.cookies.get(SESSION_COOKIE)?.value);
  if (!user) {
    return NextResponse.json({ success: false, error: '로그인이 필요합니다.' }, { status: 401 });
  }
  return NextResponse.json({ success: true, data: user }, { headers: { 'Cache-Control': 'no-store' } });
}

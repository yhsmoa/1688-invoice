import { NextRequest, NextResponse } from 'next/server';
import { HR_ACCESS_COOKIE, SESSION_COOKIE, authCookieOptions, isHttpsRequest } from '../../../../lib/session';

export const dynamic = 'force-dynamic';

// ============================================================
// POST /api/auth/logout
//   로그인 쿠키(inv_session)와 직원관리·급여 잠금 해제 쿠키(inv_hr)를 지운다.
// ============================================================
export async function POST(request: NextRequest) {
  const res = NextResponse.json({ success: true });
  const expired = authCookieOptions(0, isHttpsRequest(request));
  res.cookies.set(SESSION_COOKIE, '', expired);
  res.cookies.set(HR_ACCESS_COOKIE, '', expired);
  return res;
}

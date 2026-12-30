import { NextRequest, NextResponse } from 'next/server';
import { SESSION_COOKIE, verifySessionToken } from '../../../../lib/session';
import { REQBOT_SITE, reqbotSettings, signReqbotToken } from '../../../../lib/reqbot';

export const dynamic = 'force-dynamic';
// 토큰 서명에 Node 의 crypto 를 쓴다 (lib/reqbot.ts)
export const runtime = 'nodejs';

const NO_STORE = { 'Cache-Control': 'no-store' };

// ============================================================
// GET /api/reqbot/token — 개선 요청 챗봇에 넘길 토큰 { url, site, token }
//   로그인한 직원만 (middleware.ts 가 먼저 막고, 여기서 누구인지 다시 읽는다).
//   REQBOT_URL · REQBOT_SECRET 이 없으면 503 → 화면에 버튼이 생기지 않는다.
// ============================================================
export async function GET(request: NextRequest) {
  const user = await verifySessionToken(request.cookies.get(SESSION_COOKIE)?.value);
  if (!user) {
    return NextResponse.json({ success: false, error: '로그인이 필요합니다.' }, { status: 401, headers: NO_STORE });
  }
  const settings = reqbotSettings();
  if (!settings) {
    return NextResponse.json({ success: false, error: '개선 요청 기능이 설정되지 않았습니다.' }, { status: 503, headers: NO_STORE });
  }
  return NextResponse.json(
    { url: settings.url, site: REQBOT_SITE, token: signReqbotToken(settings.secret, user) },
    { headers: NO_STORE },
  );
}

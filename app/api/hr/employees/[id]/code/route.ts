import { NextRequest, NextResponse } from 'next/server';
import { changeEmployeeCode, type ChangeCodeFailure } from '../../../../../../lib/employeeCode';

export const dynamic = 'force-dynamic';

// ============================================================
// PUT /api/hr/employees/[id]/code — 관리자가 직원의 코드를 다시 정한다
//
//   직원이 코드를 잊었거나, 코드가 새어 나가 바로 바꿔야 할 때 쓴다.
//   본인이 바꾸는 길은 POST /api/auth/change-code (지금 코드를 알아야 한다).
//
//   이 경로는 /api/hr/ 아래라 middleware.ts 가 로그인 + 직원관리 잠금 해제(inv_hr)를 확인한다
//   — 접근 권한(access_authorization)이 있는 사람만 부를 수 있다.
//   규칙(숫자 8자리 이상 · 다른 직원과 겹치지 않음 · 처음 코드로 되돌리지 않음)은 lib/employeeCode.ts
//
//   응답에 코드를 싣지 않는다. 새 코드는 관리자가 직원에게 직접 알려 준다.
//
//   Request : { newCode: string }
//   Response: { success: boolean, code?: ChangeCodeFailure, error?: string }
// ============================================================

// ── 실패 사유 → HTTP 상태 · 문구 (화면은 code 로 번역 문구를 고른다) ──
//   WRONG_CURRENT 는 본인 변경에서만 나온다 (여기서는 지금 코드를 받지 않는다)
const FAILURE_RESPONSES: Record<ChangeCodeFailure, { status: number; error: string }> = {
  FORMAT: { status: 400, error: '코드는 숫자 8자리 이상이어야 합니다.' },
  NOT_FOUND: { status: 404, error: '직원을 찾을 수 없습니다. 목록을 새로고침한 뒤 다시 시도해주세요.' },
  WRONG_CURRENT: { status: 409, error: '그사이 코드가 바뀌었습니다. 다시 시도해주세요.' },
  SAME: { status: 400, error: '지금 코드와 같습니다.' },
  DEFAULT: { status: 400, error: '신분증 번호로 만든 처음 코드는 다시 쓸 수 없습니다.' },
  DUPLICATE: { status: 409, error: '다른 직원이 쓰고 있는 코드입니다. 다른 코드를 정해주세요.' },
};

const noStore = { 'Cache-Control': 'no-store' };

export async function PUT(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const { id } = params;
    if (!id) {
      return NextResponse.json({ success: false, error: '직원 ID가 필요합니다.' }, { status: 400, headers: noStore });
    }

    const body = await request.json().catch(() => null);
    const newCode = typeof body?.newCode === 'string' ? body.newCode.trim() : '';

    const result = await changeEmployeeCode({ employeeId: id, newCode });

    if (!result.ok) {
      const { status, error } = FAILURE_RESPONSES[result.reason];
      return NextResponse.json({ success: false, code: result.reason, error }, { status, headers: noStore });
    }

    return NextResponse.json({ success: true }, { headers: noStore });
  } catch (error) {
    console.error('직원 코드 재설정 오류:', error);
    return NextResponse.json(
      { success: false, error: '코드를 바꾸는 중 오류가 발생했습니다.' },
      { status: 500, headers: noStore },
    );
  }
}

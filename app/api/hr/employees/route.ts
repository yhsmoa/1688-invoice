import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '../../../../lib/supabase';
import { EMPLOYEE_IMAGE_COLUMN_NAMES } from '../../../../lib/hrEmployeeImages';
import { isPayCycle } from '../../../../lib/payCycle';
import { codeFromIdentification, isOwnerRole, withoutEmployeeCode } from '../../../../lib/employeeCode';

// 요청 정보를 쓰지 않는 GET 은 Next.js 가 빌드 시점에 정적 캐시하므로,
// 배포 이후 추가된 데이터가 재배포 전까지 반영되지 않는다 → 매 요청 조회로 고정.
export const dynamic = 'force-dynamic';

// ============================================================
// GET /api/hr/employees
// 직원 전체 목록 조회
// ============================================================
export async function GET() {
  try {
    const { data, error } = await supabase
      .from('invoiceManager_employees')
      .select('*')
      .order('name', { ascending: true });

    if (error) throw error;

    // 코드(로그인 · 잠금 해제에 쓰는 값)는 화면으로 내보내지 않는다 — 바꾸는 길은 /api/hr/employees/[id]/code
    return NextResponse.json({ success: true, data: (data || []).map(withoutEmployeeCode) });

  } catch (error) {
    console.error('직원 목록 조회 오류:', error);
    return NextResponse.json(
      {
        success: false,
        error: '직원 목록을 불러오는 중 오류가 발생했습니다.',
        details: (error as Record<string, unknown>)?.message ?? JSON.stringify(error)
      },
      { status: 500 }
    );
  }
}

// ============================================================
// POST /api/hr/employees
// 신규 직원 추가
// access_authorization은 항상 false로 고정 (변경 불가)
// pay_cycle(급여 주기)은 MONTHLY / WEEKLY 만 — 비어 있으면 DB 기본값(MONTHLY)
// ============================================================
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();

    // access_authorization, id, created_at은 제거 (서버에서 관리)
    const { access_authorization, id, created_at, code, ...rest } = body;

    // 이미지 경로 칼럼은 /api/hr/employees/[id]/images 에서만 쓴다
    for (const col of EMPLOYEE_IMAGE_COLUMN_NAMES) delete rest[col];

    // 직책 '기업'(DB 관리 · 무역계좌 권한)은 이 화면으로 만들 수 없다
    if (isOwnerRole(rest.role)) {
      return NextResponse.json({ success: false, error: "직책 '기업' 은 여기서 지정할 수 없습니다." }, { status: 403 });
    }

    // 빈 문자열("")을 전부 null로 변환 (PostgreSQL date/number 등 타입 호환)
    for (const key of Object.keys(rest)) {
      if (rest[key] === '') rest[key] = null;
    }

    // 급여 주기 — 비어 있으면 칼럼을 빼서 DB 기본값을 쓰고, 값이 있으면 허용 값인지 확인
    //   (NOT NULL 칼럼이라 null 을 그대로 넣으면 기본값이 아니라 오류가 난다)
    if (rest.pay_cycle == null) {
      delete rest.pay_cycle;
    } else if (!isPayCycle(rest.pay_cycle)) {
      return NextResponse.json(
        { success: false, error: '급여 주기 값이 올바르지 않습니다. (MONTHLY / WEEKLY)' },
        { status: 400 }
      );
    }

    // identification 뒤 8자리를 code로 자동 생성 (X → 1 변환 포함) — 규칙은 lib/employeeCode.ts
    const generatedCode = codeFromIdentification(rest.identification as string | null);

    const { data, error } = await supabase
      .from('invoiceManager_employees')
      .insert({
        ...rest,
        access_authorization: false, // 항상 false 고정
        code: generatedCode,
      })
      .select()
      .single();

    if (error) throw error;

    return NextResponse.json({ success: true, data: withoutEmployeeCode(data) });

  } catch (error) {
    console.error('직원 추가 오류:', error);
    return NextResponse.json(
      {
        success: false,
        error: '직원 추가 중 오류가 발생했습니다.',
        details: (error as Record<string, unknown>)?.message ?? JSON.stringify(error)
      },
      { status: 500 }
    );
  }
}

import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '../../../../../lib/supabase';
import { EMPLOYEE_IMAGE_COLUMN_NAMES } from '../../../../../lib/hrEmployeeImages';
import { isPayCycle } from '../../../../../lib/payCycle';
import { isOwnerRole, withoutEmployeeCode } from '../../../../../lib/employeeCode';

// ============================================================
// PUT /api/hr/employees/[id]
// 직원 정보 수정
// access_authorization, id, created_at, code는 수정 불가
// pay_cycle(급여 주기)을 보내면 MONTHLY / WEEKLY 만 받는다 (비울 수 없는 칼럼)
// ============================================================
export async function PUT(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const { id } = params;

    if (!id) {
      return NextResponse.json(
        { success: false, error: '직원 ID가 필요합니다.' },
        { status: 400 }
      );
    }

    const body = await request.json();

    // 수정 불가 필드 제거
    const { access_authorization, id: bodyId, created_at, code, ...updateFields } = body;

    // 이미지 경로 칼럼은 /api/hr/employees/[id]/images 에서만 쓴다
    for (const col of EMPLOYEE_IMAGE_COLUMN_NAMES) delete updateFields[col];

    // 빈 문자열("")을 전부 null로 변환 (PostgreSQL date/number 등 타입 호환)
    for (const key of Object.keys(updateFields)) {
      if (updateFields[key] === '') updateFields[key] = null;
    }

    // 급여 주기 — 보낸 경우에만 검사 (안 보내면 기존 값 유지)
    if ('pay_cycle' in updateFields && !isPayCycle(updateFields.pay_cycle)) {
      return NextResponse.json(
        { success: false, error: '급여 주기 값이 올바르지 않습니다. (MONTHLY / WEEKLY)' },
        { status: 400 }
      );
    }

    // 직책 '기업'(DB 관리 · 무역계좌 권한)은 이 화면으로 줄 수 없다 — 이미 '기업' 인 행은 그대로 둔다(값을 빼서 유지)
    if (isOwnerRole(updateFields.role)) delete updateFields.role;

    const { data, error } = await supabase
      .from('invoiceManager_employees')
      .update(updateFields)
      .eq('id', id)
      .select()
      .single();

    if (error) throw error;

    return NextResponse.json({ success: true, data: withoutEmployeeCode(data) });

  } catch (error) {
    console.error('직원 정보 수정 오류:', error);
    return NextResponse.json(
      {
        success: false,
        error: '직원 정보 수정 중 오류가 발생했습니다.',
        details: (error as Record<string, unknown>)?.message ?? JSON.stringify(error)
      },
      { status: 500 }
    );
  }
}

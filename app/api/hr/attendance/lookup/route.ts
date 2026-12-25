import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '../../../../../lib/supabase';
import { codeAttemptOf, codeAttemptLockedResponse } from '../../../../../lib/codeAttemptGuard';

// ============================================================
// POST /api/hr/attendance/lookup
// 직원 코드(숫자 8자리 이상)로 직원 조회 + 오늘 출근 기록 상태 반환
// Body: { code: string, date: string (YYYY-MM-DD) }
// Returns: { employee: { id, name, name_kr }, record: { id, clock_in, clock_out } | null }
// 없는 코드를 여러 번 넣으면 잠근다 — 코드를 하나씩 대입해 맞는 코드를 찾지 못하게 (lib/codeAttemptGuard.ts)
// ============================================================
export async function POST(request: NextRequest) {
  try {
    const attempt = await codeAttemptOf(request);
    if (attempt.locked) return codeAttemptLockedResponse();

    const { code, date } = await request.json();

    if (!code || !date) {
      return NextResponse.json(
        { success: false, error: '코드와 날짜가 필요합니다.' },
        { status: 400 }
      );
    }

    // ── 1. 코드로 직원 조회 ──────────────────────────────────
    const { data: employee, error: empError } = await supabase
      .from('invoiceManager_employees')
      .select('id, name, name_kr')
      .eq('code', code.trim())
      .single();

    if (empError || !employee) {
      attempt.recordFailure();
      return NextResponse.json(
        { success: false, error: '코드와 일치하는 직원이 없습니다.' },
        { status: 404 }
      );
    }

    // ── 2. 오늘 날짜의 출근 기록 조회 ───────────────────────
    const { data: record } = await supabase
      .from('invoiceManager_emplyee_records')
      .select('id, clock_in, clock_out, total_minutes')
      .eq('employee_id', employee.id)
      .eq('work_date', date)
      .maybeSingle();

    return NextResponse.json({
      success: true,
      employee,
      record: record || null,
    });

  } catch (error) {
    console.error('출퇴근 코드 조회 오류:', error);
    return NextResponse.json(
      { success: false, error: '서버 오류가 발생했습니다.' },
      { status: 500 }
    );
  }
}

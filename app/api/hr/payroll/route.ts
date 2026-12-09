import { NextRequest, NextResponse } from 'next/server';
import { fetchPayrollRange, parseYearMonth } from '../../../../lib/payrollCalc';
import { fetchPaidItems } from '../../../../lib/payrollPayments';
import { buildPayrollPeriod, parsePayrollSpan } from '../../../../lib/payrollPeriod';

export const dynamic = 'force-dynamic';

// ============================================================
// GET /api/hr/payroll?year=YYYY&month=MM[&months=1|3]
//
// 급여장부 데이터 반환 — 기준 월(year·month)을 끝으로 하는 months 개월
//   · months 생략 = 1 (그 달만) / 3 = 두 달 전 1일 ~ 그 달 말일 (lib/payrollPeriod)
//   조회·집계는 lib/payrollCalc (급여 엑셀·무역계좌 급여 반영과 공용)
//   지급완료 항목은 lib/payrollPayments (시간 셀 ✓ 표시 · 정리 패널 지급/미지급)
//   → 프론트에서 날짜 × 직원 매트릭스로 처리 (날짜 행은 프론트가 같은 lib/payrollPeriod 로 만든다)
//
// Response:
//   { success, year, month, span, startDate, endDate, employees, records, paidItems }
// ============================================================
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const ym = parseYearMonth(searchParams.get('year'), searchParams.get('month'));
    if (!ym) {
      return NextResponse.json(
        { success: false, error: 'year, month 파라미터가 필요합니다. (유효한 년도/월)' },
        { status: 400 }
      );
    }

    const span = parsePayrollSpan(searchParams.get('months'));
    if (span === null) {
      return NextResponse.json(
        { success: false, error: 'months 파라미터가 올바르지 않습니다. (1 또는 3)' },
        { status: 400 }
      );
    }

    // ── 기간 → 출근기록 · 직원 · 지급완료 항목 (같은 범위) ──
    const period = buildPayrollPeriod(ym.year, ym.month, span);
    const payroll = await fetchPayrollRange(period.startDate, period.endDate);
    const paidItems = await fetchPaidItems(period.startDate, period.endDate);

    return NextResponse.json({
      success: true,
      year: period.year,
      month: period.month,
      span: period.span,
      startDate: period.startDate,
      endDate: period.endDate,
      employees: payroll.employees,
      records: payroll.records,
      paidItems,
    });

  } catch (error) {
    console.error('급여장부 조회 오류:', error);
    return NextResponse.json(
      { success: false, error: '급여장부 조회 중 오류가 발생했습니다.' },
      { status: 500 }
    );
  }
}

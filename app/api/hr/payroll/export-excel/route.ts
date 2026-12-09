import { NextRequest, NextResponse } from 'next/server';
import ExcelJS from 'exceljs';
import {
  calcSalary,
  fetchPayrollMonth,
  fetchPayrollRange,
  filterPayrollByRecords,
  parseYearMonth,
  type PayrollEmployee,
} from '../../../../../lib/payrollCalc';
import { fetchPaidItems } from '../../../../../lib/payrollPayments';
import {
  buildPayrollPeriod,
  parsePayrollSpan,
  periodFileLabel,
  periodLabel,
  type PayrollPeriod,
} from '../../../../../lib/payrollPeriod';
import { supabase } from '../../../../../lib/supabase';
import type { PayCycle } from '../../../../../lib/payCycle';

// ============================================================
// 급여장부 엑셀 다운로드 — [정리] 패널과 동일한 데이터
//
//   GET  ?year=YYYY&month=MM               → 해당 월 전체 ([엑셀])
//   GET  ?year=YYYY&month=MM&scope=unpaid  → 월급 대상자의, 지급완료된 시간을 뺀 나머지 ([월급엑셀])
//                                            급여 주기가 주급인 직원은 넣지 않는다 (lib/payCycle)
//                                            — 주급은 [부분엑셀] + [급여지급완료] 로 주마다 지급하므로
//                                              아직 지급 표시 안 한 한 주가 월급에 섞여 두 번 나가지 않게
//   POST { year, month, months?, recordIds[] } → 선택한 출근기록만 ([부분엑셀])
//                                            이미 지급완료된 시간이 섞이면 거부 (이중 지급 방지)
//                                            months(1·3, 생략 = 1) — 급여장부가 보고 있는 기간.
//                                            3개월이면 달을 넘겨 고른 시간도 한 장으로 계산한다
//
//   전체 · 월급 엑셀은 한 달 단위만 만든다 (월급은 달마다 정산) — 기간을 넓히는 것은 부분엑셀뿐
//   조회·급여 계산은 lib/payrollCalc (급여장부·무역계좌와 공용)
// 컬럼(헤더 영문): Name | Korean Name | Position | Hourly Wage | Total Hours (h)
//                | Estimated Salary | Expense | Total Amount | Bank | Account No | ID No | TAX
//   - 조회 열      : 연한 회색 배경
//   - 입력 열      : 연한 주황색 배경 (Expense, TAX — 값 없이 공란)
//   - Total Amount : Estimated Salary + Expense 엑셀 수식 (입력 시 자동 반영)
//   - Total Hours  : 'h' 접미사 없이 숫자로 출력 (소수 1자리)
//   - ID No        : 직원 신분증(주민)번호 — 텍스트 셀 (앞자리 0·긴 숫자 지수표기 방지)
//                    급여장부 화면 API(/api/hr/payroll) 로는 내보내지 않고 엑셀에서만 조회한다
// ============================================================

// ── 분 → 시간(숫자, 소수 1자리) ─────────────────────────────
//    'h' 접미사 없이 숫자로 반환 → 엑셀에서 집계 가능
const minutesToHours = (m: number): number => Math.round(m / 6) / 10;

// ── 스타일 정의 ─────────────────────────────────────────────
const GRAY_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFE5E7EB' },
};

const ORANGE_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFFDE8C8' },
};

const HEADER_FONT: Partial<ExcelJS.Font> = {
  bold: true,
  size: 11,
};

const CENTER_ALIGN: Partial<ExcelJS.Alignment> = {
  horizontal: 'center',
  vertical:   'middle',
};

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top:    { style: 'thin' },
  left:   { style: 'thin' },
  bottom: { style: 'thin' },
  right:  { style: 'thin' },
};

const HEADERS = [
  'Name', 'Korean Name', 'Position', 'Hourly Wage', 'Total Hours (h)',
  'Estimated Salary', 'Expense', 'Total Amount', 'Bank', 'Account No', 'ID No', 'TAX',
];

// [월급엑셀] 대상 급여 주기
const MONTHLY_PAY_CYCLE: PayCycle = 'MONTHLY';

// 입력 열(주황): G=Expense(7), L=TAX(12)
const INPUT_COLS = new Set([7, 12]);

// ============================================================
// 직원 신분증번호 조회 — 엑셀에 나오는 직원만 (employee_id → identification)
//   · 대상은 그 달 기록이 있는 직원(수십 명)뿐이지만, 1000행 제한과 .in() URL 길이를
//     넘지 않도록 id 목록을 ID_CHUNK 단위로 나눠 조회한다
// ============================================================
const ID_CHUNK = 200;

async function fetchIdentifications(employeeIds: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  for (let i = 0; i < employeeIds.length; i += ID_CHUNK) {
    const chunk = employeeIds.slice(i, i + ID_CHUNK);
    const { data, error } = await supabase
      .from('invoiceManager_employees')
      .select('id, identification')
      .in('id', chunk);
    if (error) throw error;
    for (const row of (data ?? []) as { id: string; identification: string | null }[]) {
      const value = row.identification?.trim();
      if (value) map.set(row.id, value);
    }
  }
  return map;
}

// ── 엑셀 종류 — 시트명·파일명 표기만 다르고 컬럼은 같다 ──
type ExcelKind = 'full' | 'partial' | 'unpaid';

const KIND_LABEL: Record<ExcelKind, { sheet: string; file: string }> = {
  full:    { sheet: '급여',                file: '급여' },
  partial: { sheet: '급여 (부분)',         file: '급여_부분' },
  unpaid:  { sheet: '월급 (지급분 제외)', file: '월급' },   // 월급 대상자만
};

// ============================================================
// 워크북 생성 → 엑셀 응답
//   period: 시트명 · 파일명에 쓰는 기간 (한 달 또는 3개월)
//   kind  : 전체 / 부분 / 월급(지급분 제외) — KIND_LABEL 참고
// ============================================================
async function buildExcelResponse(
  period: PayrollPeriod,
  employees: PayrollEmployee[],
  minutesMap: Map<string, number>,
  kind: ExcelKind
): Promise<NextResponse> {
  const identifications = await fetchIdentifications(employees.map((e) => e.id));

  const workbook = new ExcelJS.Workbook();
  const label    = KIND_LABEL[kind];
  const ws       = workbook.addWorksheet(`${periodLabel(period)} ${label.sheet}`);

  // ── 열 너비 설정 ──────────────────────────────────────────
  ws.columns = [
    { key: 'name',        width: 16 },  // A: Name
    { key: 'name_kr',     width: 14 },  // B: Korean Name
    { key: 'role',        width: 12 },  // C: Position
    { key: 'hourly_wage', width: 12 },  // D: Hourly Wage
    { key: 'total_hours', width: 14 },  // E: Total Hours (h)
    { key: 'salary',      width: 16 },  // F: Estimated Salary
    { key: 'expense',     width: 14 },  // G: Expense (입력)
    { key: 'total_amount',width: 16 },  // H: Total Amount (수식)
    { key: 'bank_name',   width: 14 },  // I: Bank
    { key: 'bank_no',     width: 22 },  // J: Account No
    { key: 'id_no',       width: 22 },  // K: ID No (신분증·주민번호)
    { key: 'tax',         width: 16 },  // L: TAX (입력)
  ];

  // ── 헤더 행 추가 (영문) ───────────────────────────────────
  const headerRow = ws.addRow(HEADERS);
  headerRow.height = 22;

  for (let col = 1; col <= HEADERS.length; col++) {
    const cell     = headerRow.getCell(col);
    cell.fill      = INPUT_COLS.has(col) ? ORANGE_FILL : GRAY_FILL;
    cell.font      = HEADER_FONT;
    cell.alignment = CENTER_ALIGN;
    cell.border    = THIN_BORDER;
  }

  // ── 데이터 행 추가 ────────────────────────────────────────
  for (const emp of employees) {
    const totalMinutes = minutesMap.get(emp.id) ?? 0;
    const hourlyWage   = emp.hourly_wage ?? 0;
    const salary       = calcSalary(hourlyWage, totalMinutes);

    const dataRow = ws.addRow([
      emp.name || '-',
      emp.name_kr || '-',
      emp.role || '-',
      hourlyWage > 0 ? hourlyWage : '-',
      totalMinutes > 0 ? minutesToHours(totalMinutes) : '-',
      salary > 0 ? salary : 0,
      null, // Expense: 입력 공란 — 빈 문자열('')을 넣으면 텍스트 셀이 되어 수식이 #VALUE! 가 남
      null, // Total Amount: 아래에서 수식 지정
      emp.bank_name || '-',
      emp.bank_no || '-',
      identifications.get(emp.id) ?? '-',
      null, // TAX: 입력 공란
    ]);
    dataRow.height = 20;

    // ID No(K): 텍스트 서식 고정 — 엑셀에서 다시 저장해도 숫자로 바뀌지 않게
    dataRow.getCell(11).numFmt = '@';

    // Total Amount(H) = Estimated Salary(F) + Expense(G)
    //   · Expense 를 나중에 입력해도 자동 반영되도록 수식으로 지정
    //   · SUM 사용: 빈 칸이나 텍스트가 들어가도 #VALUE! 없이 무시하고 계산
    const r = dataRow.number;
    dataRow.getCell(8).value = { formula: `SUM(F${r},G${r})`, result: salary > 0 ? salary : 0 };

    // 데이터 행 스타일
    dataRow.eachCell({ includeEmpty: true }, (cell, colNum) => {
      cell.border    = THIN_BORDER;
      cell.alignment = CENTER_ALIGN;

      // 입력 열(Expense, TAX) 배경 연한 주황 유지
      if (INPUT_COLS.has(colNum)) {
        cell.fill = ORANGE_FILL;
      }
    });
  }

  // ── 버퍼로 변환 후 응답 ───────────────────────────────────
  const buffer = await workbook.xlsx.writeBuffer();

  const namePart = `${periodFileLabel(period)}_${label.file}.xlsx`;
  const filename = encodeURIComponent(namePart);

  return new NextResponse(buffer, {
    status: 200,
    headers: {
      'Content-Type':        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename*=UTF-8''${filename}`,
    },
  });
}

// ============================================================
// GET — 해당 월 전체 급여 엑셀 / scope=unpaid 면 월급 대상자의 지급 안 된 시간만 (월급 엑셀)
// ============================================================
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);

    // ── 파라미터 검증 ───────────────────────────────────────
    const ym = parseYearMonth(searchParams.get('year'), searchParams.get('month'));
    if (!ym) {
      return NextResponse.json(
        { success: false, error: 'year, month 파라미터가 필요합니다. (유효한 년도/월)' },
        { status: 400 }
      );
    }
    const { year, month } = ym;

    const scope = searchParams.get('scope');
    if (scope !== null && scope !== 'unpaid') {
      return NextResponse.json(
        { success: false, error: 'scope 는 unpaid 만 지원합니다.' },
        { status: 400 }
      );
    }

    // ── 출근기록 · 직원별 총 근무 분 · 직원 정보 (lib/payrollCalc) ──
    const period    = buildPayrollPeriod(year, month, 1);
    const monthData = await fetchPayrollMonth(year, month);

    if (monthData.records.length === 0) {
      return NextResponse.json(
        { success: false, error: '해당 월 근무 기록이 없습니다.' },
        { status: 404 }
      );
    }

    if (scope !== 'unpaid') {
      return await buildExcelResponse(period, monthData.employees, monthData.minutesByEmployee, 'full');
    }

    // ── [월급엑셀]: 월급 대상자만 · 지급완료된 출근기록을 빼고 남은 시간만 계산 ──
    //   주급 대상자의 시간은 지급 여부와 상관없이 넣지 않는다
    const monthlyEmployeeIds = new Set(
      monthData.employees.filter((e) => e.pay_cycle === MONTHLY_PAY_CYCLE).map((e) => e.id)
    );
    if (monthlyEmployeeIds.size === 0) {
      return NextResponse.json(
        { success: false, error: '해당 월에 근무한 월급 대상자가 없습니다. (직원관리의 급여 주기 확인)' },
        { status: 404 }
      );
    }

    const paidIds = new Set(
      (await fetchPaidItems(monthData.startDate, monthData.endDate)).map((p) => p.record_id)
    );
    const unpaid = filterPayrollByRecords(
      monthData,
      monthData.records
        .filter((r) => monthlyEmployeeIds.has(r.employee_id) && !paidIds.has(r.id))
        .map((r) => r.id)
    );

    if (unpaid.records.length === 0) {
      return NextResponse.json(
        { success: false, error: '월급 대상자의 지급하지 않은 근무 기록이 없습니다. (모두 지급완료)' },
        { status: 404 }
      );
    }

    return await buildExcelResponse(period, unpaid.employees, unpaid.minutesByEmployee, 'unpaid');

  } catch (error) {
    console.error('급여 엑셀 생성 오류:', error);
    return NextResponse.json(
      { success: false, error: '엑셀 생성 중 오류가 발생했습니다.' },
      { status: 500 }
    );
  }
}

// ============================================================
// POST — [부분엑셀]: 선택한 출근기록만 계산
//   body: { year, month, months?: 1 | 3, recordIds: string[] }
//   · 조회 범위 = 급여장부가 보고 있는 기간 (기준 월을 끝으로 하는 months 개월)
//   · 선택한 시간이 그 범위에 하나라도 없으면 거부한다 — 빠진 채로 금액이 작게 나오지 않도록
// ============================================================
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json(
        { success: false, error: '요청 본문이 올바르지 않습니다.' },
        { status: 400 }
      );
    }

    // ── 연·월 검증 ──────────────────────────────────────────
    const ym = parseYearMonth(String(body.year ?? ''), String(body.month ?? ''));
    if (!ym) {
      return NextResponse.json(
        { success: false, error: 'year, month 값이 필요합니다. (유효한 년도/월)' },
        { status: 400 }
      );
    }
    // ── 기간(개월 수) 검증 — 생략하면 한 달 ───────────────────
    const span = parsePayrollSpan(body.months == null ? null : String(body.months));
    if (span === null) {
      return NextResponse.json(
        { success: false, error: 'months 값이 올바르지 않습니다. (1 또는 3)' },
        { status: 400 }
      );
    }
    const period = buildPayrollPeriod(ym.year, ym.month, span);

    // ── 선택 기록 id 검증 (문자열만 · 중복 제거) ──────────────
    if (!Array.isArray(body.recordIds)) {
      return NextResponse.json(
        { success: false, error: 'recordIds 배열이 필요합니다.' },
        { status: 400 }
      );
    }
    const idSet = new Set<string>();
    for (const id of body.recordIds as unknown[]) {
      if (typeof id === 'string' && id.length > 0) idSet.add(id);
    }
    const recordIds: string[] = [...idSet];
    if (recordIds.length === 0) {
      return NextResponse.json(
        { success: false, error: '선택된 시간이 없습니다.' },
        { status: 400 }
      );
    }

    // ── 해당 기간 조회 후 선택 기록만 필터 ───────────────────
    const rangeData = await fetchPayrollRange(period.startDate, period.endDate);

    // 이미 지급완료된 시간이 섞이면 거부 — 부분엑셀로 같은 시간을 두 번 지급하지 않도록
    const paidIds = new Set(
      (await fetchPaidItems(period.startDate, period.endDate)).map((p) => p.record_id)
    );
    const paidPicked = recordIds.filter((id) => paidIds.has(id)).length;
    if (paidPicked > 0) {
      return NextResponse.json(
        { success: false, error: `이미 급여 지급완료된 시간 ${paidPicked}건이 선택되어 있습니다. 새로고침 후 다시 선택해 주세요.` },
        { status: 409 }
      );
    }

    const picked = filterPayrollByRecords(rangeData, recordIds);

    if (picked.records.length === 0) {
      return NextResponse.json(
        { success: false, error: '선택한 시간에 해당하는 근무 기록이 없습니다.' },
        { status: 404 }
      );
    }

    // 선택한 시간 일부가 없으면(그사이 삭제 · 기간 밖) 거부 — 일부만 계산한 금액을 내보내지 않는다
    //   ([급여지급완료] 의 DB 검증과 같은 기준: 요청한 시간이 전부 있어야 한다)
    const missing = recordIds.length - picked.records.length;
    if (missing > 0) {
      return NextResponse.json(
        { success: false, error: `선택한 시간 중 ${missing}건을 찾을 수 없습니다. 새로고침 후 다시 선택해 주세요.` },
        { status: 409 }
      );
    }

    return await buildExcelResponse(period, picked.employees, picked.minutesByEmployee, 'partial');

  } catch (error) {
    console.error('급여 부분 엑셀 생성 오류:', error);
    return NextResponse.json(
      { success: false, error: '엑셀 생성 중 오류가 발생했습니다.' },
      { status: 500 }
    );
  }
}

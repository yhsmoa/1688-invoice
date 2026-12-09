import { supabase } from './supabase';
import { buildPayrollPeriod } from './payrollPeriod';
import type { PayCycle } from './payCycle';

// ============================================================
// payrollCalc — 급여 계산 (서버 전용)
//
//   급여장부(/api/hr/payroll) · 급여 엑셀(/api/hr/payroll/export-excel) ·
//   무역계좌 급여 반영(/api/trade-account/payroll/*) 이 같은 계산을 쓴다.
//   규칙이 바뀌면 여기 한 곳만 바꾼다.
//
//   · 조회 단위는 날짜 범위 (fetchPayrollRange) — 한 달(fetchPayrollMonth)은 그 범위의 한 경우
//     기간(1개월 · 3개월)은 lib/payrollPeriod 가 정한다
//   · 출근기록: invoiceManager_emplyee_records, clock_in 있는 행만, 1000행 range 루프
//   · 예상 급여 = floor(시급 × 총분 / 60)  (시급 위안/시간)
// ============================================================

export interface PayrollRecord {
  id: string;
  employee_id: string;
  work_date: string;
  clock_in: string | null;
  clock_out: string | null;
  total_minutes: number | null;
}

export interface PayrollEmployee {
  id: string;
  name: string | null;
  name_kr: string | null;
  role: string | null;
  hourly_wage: number | null;
  bank_name: string | null;
  bank_no: string | null;
  /** 생일 YYYY-MM-DD — 급여장부 헤더 생일 주간 표시용 (엑셀에는 넣지 않음) */
  birth_date: string | null;
  /** 급여 주기 — [월급엑셀] 은 MONTHLY 만 뽑는다 (lib/payCycle) */
  pay_cycle: PayCycle;
}

/** 날짜 범위의 급여 데이터 */
export interface PayrollRange {
  /** YYYY-MM-DD (포함) */
  startDate: string;
  /** YYYY-MM-DD (포함) */
  endDate: string;
  records: PayrollRecord[];
  /** 그 범위에 기록이 있는 직원 (이름순) */
  employees: PayrollEmployee[];
  /** 직원별 총 근무 분 */
  minutesByEmployee: Map<string, number>;
}

/** 한 달의 급여 데이터 */
export interface PayrollMonth extends PayrollRange {
  year: number;
  month: number;
  daysInMonth: number;
}

const PAGE = 1000;

/** 시급 × 총분 → 예상 급여 (내림). 시급·분이 없으면 0 */
export function calcSalary(hourlyWage: number | null | undefined, totalMinutes: number): number {
  if (!hourlyWage || hourlyWage <= 0 || !totalMinutes || totalMinutes <= 0) return 0;
  return Math.floor((hourlyWage * totalMinutes) / 60);
}

/** 연·월 검증 — 잘못되면 null */
export function parseYearMonth(yearParam: string | null, monthParam: string | null): { year: number; month: number } | null {
  if (!yearParam || !monthParam) return null;
  const year = parseInt(yearParam, 10);
  const month = parseInt(monthParam, 10);
  if (isNaN(year) || isNaN(month) || month < 1 || month > 12) return null;
  return { year, month };
}

// ============================================================
// 날짜 범위 급여 데이터 조회 (startDate ~ endDate, 양 끝 포함)
// ============================================================
export async function fetchPayrollRange(startDate: string, endDate: string): Promise<PayrollRange> {
  // ── 출근기록 (1000행 우회) ──
  const records: PayrollRecord[] = [];
  let from = 0;
  while (true) {
    const { data, error } = await supabase
      .from('invoiceManager_emplyee_records')
      .select('id, employee_id, work_date, clock_in, clock_out, total_minutes')
      .gte('work_date', startDate)
      .lte('work_date', endDate)
      .not('clock_in', 'is', null)
      .order('work_date', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    if (!data || data.length === 0) break;
    records.push(...(data as PayrollRecord[]));
    if (data.length < PAGE) break;
    from += PAGE;
  }

  const minutesByEmployee = new Map<string, number>();
  for (const rec of records) {
    minutesByEmployee.set(rec.employee_id, (minutesByEmployee.get(rec.employee_id) ?? 0) + (rec.total_minutes ?? 0));
  }

  // ── 직원 정보 (기록 있는 직원만) ──
  let employees: PayrollEmployee[] = [];
  const employeeIds = [...minutesByEmployee.keys()];
  if (employeeIds.length > 0) {
    const { data, error } = await supabase
      .from('invoiceManager_employees')
      .select('id, name, name_kr, role, hourly_wage, bank_name, bank_no, birth_date, pay_cycle')
      .in('id', employeeIds)
      .order('name');
    if (error) throw error;
    employees = (data ?? []) as PayrollEmployee[];
  }

  return { startDate, endDate, records, employees, minutesByEmployee };
}

// ============================================================
// 월 급여 데이터 조회 — 그 달 1일 ~ 말일
// ============================================================
export async function fetchPayrollMonth(year: number, month: number): Promise<PayrollMonth> {
  const period = buildPayrollPeriod(year, month, 1);
  const range = await fetchPayrollRange(period.startDate, period.endDate);
  return { ...range, year, month, daysInMonth: period.months[0].daysInMonth };
}

// ============================================================
// 선택 출근기록만 추리기 (부분 급여 계산)
// ============================================================

/**
 * 급여 데이터에서 지정한 출근기록 id 만 남긴 결과를 반환한다.
 *   · 급여 엑셀 [부분엑셀] — 선택한 시간 셀만 계산할 때 사용
 *   · 선택된 기록이 없는 직원은 employees 에서 제외
 *   · 범위 정보(startDate/endDate, 한 달이면 year/month/daysInMonth)는 원본 그대로 유지
 */
export function filterPayrollByRecords<T extends PayrollRange>(data: T, recordIds: string[]): T {
  const idSet = new Set(recordIds);
  const records = data.records.filter((rec) => idSet.has(rec.id));

  const minutesByEmployee = new Map<string, number>();
  for (const rec of records) {
    minutesByEmployee.set(
      rec.employee_id,
      (minutesByEmployee.get(rec.employee_id) ?? 0) + (rec.total_minutes ?? 0)
    );
  }

  // 기록이 선택된 직원만 (fetchPayrollMonth 의 이름순 정렬 유지)
  const employees = data.employees.filter((emp) => minutesByEmployee.has(emp.id));

  return { ...data, records, employees, minutesByEmployee };
}

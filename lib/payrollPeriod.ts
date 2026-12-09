// ============================================================
// payrollPeriod — 급여장부 조회 기간 (화면 · 서버 공용, 순수 함수)
//
//   기간 = 기준 월을 끝으로 하는 연속 N개월 (N = PAYROLL_SPANS 중 하나)
//     · 1개월 : 그 달 1일 ~ 말일
//     · 3개월 : 두 달 전 1일 ~ 그 달 말일
//               주 단위로 지급하는 직원은 한 주가 달을 넘는다 (예: 11/30 ~ 12/6).
//               달을 넘는 시간을 끊지 않고 이어서 고르려고 쓴다.
//
//   화면(날짜 행 만들기)과 서버(조회 범위)가 같은 함수로 기간을 정한다
//   → 화면에 보이는 날짜와 서버가 읽는 범위가 어긋나지 않는다.
//   DB · 네트워크를 쓰지 않으므로 클라이언트 컴포넌트에서도 그대로 쓴다.
// ============================================================

// ── 고를 수 있는 기간(개월 수) ──
export const PAYROLL_SPANS = [1, 3] as const;
export type PayrollSpan = (typeof PAYROLL_SPANS)[number];
export const DEFAULT_PAYROLL_SPAN: PayrollSpan = 1;

/** 기간에 든 한 달 */
export interface PeriodMonth {
  year: number;
  month: number;        // 1 ~ 12
  daysInMonth: number;
}

export interface PayrollPeriod {
  /** 기준 월 (기간의 마지막 달) */
  year: number;
  month: number;
  span: PayrollSpan;
  /** 오래된 달 → 기준 월 순서 */
  months: PeriodMonth[];
  /** YYYY-MM-DD (첫 달 1일) */
  startDate: string;
  /** YYYY-MM-DD (기준 월 말일) */
  endDate: string;
}

/** 기간의 하루 — 시간표 한 행 */
export interface PeriodDay {
  /** YYYY-MM-DD — 출근기록 work_date 와 같은 형식 */
  date: string;
  year: number;
  month: number;
  day: number;
  /** 0 = 일 … 6 = 토 */
  weekday: number;
}

const pad2 = (n: number): string => String(n).padStart(2, '0');

const toDateString = (year: number, month: number, day: number): string =>
  `${year}-${pad2(month)}-${pad2(day)}`;

// ============================================================
// 기간(개월 수) 파라미터 검증
//   없으면(null · 빈 문자열) 기본값, 허용하지 않는 값이면 null
// ============================================================
export function parsePayrollSpan(raw: string | null | undefined): PayrollSpan | null {
  if (raw == null || raw === '') return DEFAULT_PAYROLL_SPAN;
  const found = PAYROLL_SPANS.find((s) => String(s) === raw);
  return found ?? null;
}

// ============================================================
// 기간 만들기 — 기준 월을 끝으로 하는 span 개월
//   Date 의 월 넘김 계산을 쓴다 (1월의 두 달 전 = 전년 11월)
// ============================================================
export function buildPayrollPeriod(year: number, month: number, span: PayrollSpan): PayrollPeriod {
  const months: PeriodMonth[] = [];
  for (let back = span - 1; back >= 0; back--) {
    const first = new Date(year, month - 1 - back, 1);
    const y = first.getFullYear();
    const m = first.getMonth() + 1;
    months.push({ year: y, month: m, daysInMonth: new Date(y, m, 0).getDate() });
  }
  const head = months[0];
  const tail = months[months.length - 1];
  return {
    year,
    month,
    span,
    months,
    startDate: toDateString(head.year, head.month, 1),
    endDate: toDateString(tail.year, tail.month, tail.daysInMonth),
  };
}

/** 기간의 모든 날 (오래된 날 → 최근) */
export function listPeriodDays(period: PayrollPeriod): PeriodDay[] {
  const days: PeriodDay[] = [];
  for (const m of period.months) {
    for (let day = 1; day <= m.daysInMonth; day++) {
      days.push({
        date: toDateString(m.year, m.month, day),
        year: m.year,
        month: m.month,
        day,
        weekday: new Date(m.year, m.month - 1, day).getDay(),
      });
    }
  }
  return days;
}

// ============================================================
// 표기
//   화면 : "2026년 12월" · "2026년 10월 ~ 12월" · "2025년 12월 ~ 2026년 2월"
//   파일 : "2026년_12월" · "2026년_10월~12월" · "2025년_12월~2026년_02월"
// ============================================================
export function periodLabel(period: PayrollPeriod): string {
  const head = period.months[0];
  const tail = period.months[period.months.length - 1];
  if (period.months.length === 1) return `${tail.year}년 ${tail.month}월`;
  return head.year === tail.year
    ? `${head.year}년 ${head.month}월 ~ ${tail.month}월`
    : `${head.year}년 ${head.month}월 ~ ${tail.year}년 ${tail.month}월`;
}

export function periodFileLabel(period: PayrollPeriod): string {
  const head = period.months[0];
  const tail = period.months[period.months.length - 1];
  if (period.months.length === 1) return `${tail.year}년_${pad2(tail.month)}월`;
  return head.year === tail.year
    ? `${head.year}년_${pad2(head.month)}월~${pad2(tail.month)}월`
    : `${head.year}년_${pad2(head.month)}월~${tail.year}년_${pad2(tail.month)}월`;
}

// ============================================================
// payCycle — 직원 급여 주기 (화면 · 서버 공용, 순수 정의)
//
//   DB: invoiceManager_employees.pay_cycle (supabase/hr/004_employee_pay_cycle.sql)
//     MONTHLY = 월급 (기본) — 급여장부 [월급엑셀] 대상
//     WEEKLY  = 주급        — [부분엑셀] + [급여지급완료] 로 주마다 처리, [월급엑셀] 에서 제외
//   값은 영문 코드(status 와 같은 방식), 화면 표기는 i18n hr.employees.payCycles.<값>
//   값을 늘리려면 DB CHECK · 여기 · locales(ko/zh) 를 함께 바꾼다.
// ============================================================

export const PAY_CYCLES = ['MONTHLY', 'WEEKLY'] as const;
export type PayCycle = (typeof PAY_CYCLES)[number];

/** DB 기본값과 같다 */
export const DEFAULT_PAY_CYCLE: PayCycle = 'MONTHLY';

export const isPayCycle = (value: unknown): value is PayCycle =>
  typeof value === 'string' && (PAY_CYCLES as readonly string[]).includes(value);

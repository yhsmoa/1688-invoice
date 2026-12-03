// ============================================================
// shipmentNo — 쉽먼트 출고번호 ↔ 출고일
//
//   출고번호 = 'SH' + 사업자 코드(user_code) + 출고일 6자리(YYMMDD)   예) SHBZ261202 → 2026-12-02
//   출고일은 출고번호의 6자리가 기준이다. ft_shipments.date 는 DB 트리거가 저장할 때마다
//   출고번호에서 다시 계산한다 (보낸 date 는 덮어쓴다 — supabase/shipment/006 · 007).
//   여기서는 같은 규칙으로 먼저 검사해 사용자에게 바로 안내한다.
//   [출고] 를 누른 시각은 ft_shipments.created_at 에 따로 남는다.
//
//   화면(ShipModal)과 서버(POST /api/ft/shipments)가 같이 쓴다.
// ============================================================

import { toKstDate } from './periodBucket';

/** 출고번호 끝의 출고일 자리 수 */
export const SHIPMENT_DATE_DIGITS = 6;

const DAY_MS = 86_400_000;
const pad2 = (n: number): string => String(n).padStart(2, '0');

/**
 * 'YYMMDD' → 'YYYY-MM-DD'. 6자리 숫자가 아니거나 없는 날짜(261332 등)면 null.
 * 연도는 2000년대로 본다.
 */
export function shipDigitsToDate(digits: string): string | null {
  if (!/^\d{6}$/.test(digits)) return null;
  const year = 2000 + Number(digits.slice(0, 2));
  const month = Number(digits.slice(2, 4));
  const day = Number(digits.slice(4, 6));
  // 달력에 있는 날짜인지 — Date 가 넘친 값을 다음 달로 넘기면 다른 값이 된다
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

/** 출고일 'YYYY-MM-DD' 이 한국 날짜 오늘에서 며칠 떨어졌는지 (미래 +, 과거 -) */
export function shipDateOffsetDays(date: string, now: Date = new Date()): number {
  const today = toKstDate(now.toISOString());
  return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY_MS);
}

/** 출고번호 → 출고일 'YYYY-MM-DD'. 끝 6자리가 날짜가 아니면 null */
export function shipmentNoToDate(shipmentNo: string): string | null {
  const m = shipmentNo.match(/(\d{6})$/);
  return m ? shipDigitsToDate(m[1]) : null;
}

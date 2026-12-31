import { deliveryPhase } from './deliveryPhase';
import { addDays, toKstDate } from './periodBucket';

// ============================================================
// 홈 — 진행 중 상품의 경과일 집계 (사업자별)
//   조회 : app/api/ft/order-aging/orderAgingShared.ts (서버 전용)
//   API  : app/api/ft/order-aging/route.ts (칸별 건수) · order-aging/items/route.ts (칸 하나의 상품 목록)
//   화면 : component/OrderAgingBoard.tsx (홈 표) → 숫자 클릭 → /order-status-v2 (그 상품만 표시)
//          표 머리글의 날짜는 API 가 함께 돌려주는 집계 기준일(base_date)에서 센다 → 건수와 날짜가 같은 기준
//
//   건수와 목록은 같은 분류(classifyAging)에서 나온다 → 홈 숫자와 열린 목록이 어긋나지 않는다.
//
// 대상: ft_order_items 중 status = 'PROCESSING' (진행 페이지와 같은 목록, 행 1개 = 상품 1건)
//
// 목표 수량 = 주문 − 취소 − 반품 (접수만 돼도 인정 — 진행 페이지 배송 경고와 같은 기준)
//   목표가 0 이하면 (전량 취소) 집계하지 않는다.
//
// 1) delivered  배송완료 후 입고 대기
//      1688 배송완료 기록이 있고 입고가 목표에 못 미친 상품.
//      경과일 = 배송완료로 처음 확인된 날부터 / 수량 = 목표 − 입고
// 2) arrived    입고 후 작업 대기
//      입고된 수량 중 아직 포장하지 않은 것이 있는 상품. (포장하면 출고 전이라도 뺀다)
//      경과일 = 마지막 입고일부터 / 수량 = 입고 − 포장
//      재고 보관(arrival_route = 'STOCK') 상품도 아직 위치에 배치하지 않은 수량은 여기에 센다.
//      배치가 끝난 수량은 오래 두는 것이 정상이라 빼고 stored 로 따로 센다.
//      배치 여부는 재고 화면 [작업중] 과 같은 DB 함수(ft_storage_pending_lines)로 정한다.
//
//   일부만 배치된 상품은 arrived 와 stored 에 수량이 나뉘어 들어간다.
//   일부만 입고된 상품은 두 쪽에 다 나온다 (안 들어온 수량 / 들어온 수량이라 겹치지 않는다).
//   포장 수량은 product_id 기준이다 (세트 구성품이 포장 행을 공유 — lib/confirmDone 과 동일).
//   경과일은 한국 날짜 차이다: 오늘 = 0일째, 어제 = 1일째.
// ============================================================

// ── 홈에 보여 주는 사업자 (ft_users.user_code) — 표시 순서는 ft_users.display_order ──
export const AGING_USER_CODES: readonly string[] = ['BZ', 'BO', 'BR', 'HI', 'MB'];

/** 이 일수부터는 'N일 이상' 한 칸으로 묶는다 */
export const AGING_MAX_DAY = 14;

// ── 홈 표의 색 — 일수 제목과 숫자에 같이 쓴다 ──
/** 이 일수부터 노란색 (주의) */
const AGING_WARN_FROM_DAY = 4;
/** 이 일수부터 빨간색 (지연) */
const AGING_ALERT_FROM_DAY = 5;

export function agingTone(day: number): 'warn' | 'alert' | null {
  if (day >= AGING_ALERT_FROM_DAY) return 'alert';
  return day >= AGING_WARN_FROM_DAY ? 'warn' : null;
}

// ============================================================
// 타입
// ============================================================
export const AGING_KINDS = ['delivered', 'arrived'] as const;
/** 경과일 표의 줄 — 배송완료 후 / 입고 후 */
export type AgingKind = (typeof AGING_KINDS)[number];

/** 상품 1건의 분류 결과 (stored = 재고에 배치 완료, 경과일 표에는 넣지 않는다) */
export interface AgingEntry {
  itemId: string;
  kind: AgingKind | 'stored';
  /** 경과일 칸 (0 ~ AGING_MAX_DAY, 마지막 칸은 그 이상) */
  day: number;
  qty: number;
}

export interface AgingCell {
  /** 상품 건수 (주문 상품 행 수) */
  items: number;
  /** 수량 합 */
  qty: number;
}

export interface AgingRow {
  /** 길이 AGING_MAX_DAY + 1 — 마지막 칸은 AGING_MAX_DAY 일 이상 */
  days: AgingCell[];
  total: AgingCell;
}

export interface UserAging {
  user_code: string;
  delivered: AgingRow;
  arrived: AgingRow;
  stored: AgingCell;
}

export interface OrderAgingResponse {
  success: boolean;
  error?: string;
  /** 집계 기준일 (한국 날짜 YYYY-MM-DD) = 0일째 */
  base_date?: string;
  data?: UserAging[];
}

export interface AgingItemRow {
  id: string;
  order_qty: number | null;
  product_id: string | null;
  arrival_route: string | null;
  '1688_order_id': string | null;
}

export interface AgingFulfillmentRow {
  order_item_id: string;
  quantity: number | null;
  type: string;
  created_at: string;
  product_id: string | null;
}

/** ft_storage_pending_lines 의 입고 줄 — 보관 상품의 배치 계산용 */
export interface AgingStockLine {
  product_id: string;
  line_qty: number;
  line_unplaced: number;
}

// ============================================================
// helper
// ============================================================
const DAY_MS = 86_400_000;

const emptyCell = (): AgingCell => ({ items: 0, qty: 0 });

const emptyRow = (): AgingRow => ({
  days: Array.from({ length: AGING_MAX_DAY + 1 }, emptyCell),
  total: emptyCell(),
});

const addCell = (cell: AgingCell, qty: number): void => {
  cell.items += 1;
  cell.qty += qty;
};

/** 집계 기준일 — 그 시각의 한국 날짜 (YYYY-MM-DD) */
export const agingBaseDate = (now: Date): string => toKstDate(now.toISOString());

/** N일째 칸의 날짜 (YYYY-MM-DD) — 마지막 칸(AGING_MAX_DAY)은 그 날과 그 이전 */
export const agingDayDate = (baseDate: string, day: number): string => addDays(baseDate, -day);

/** 한국 날짜로 며칠 지났는지 — 시각 차이로 음수가 되면 0 */
const elapsedDays = (sinceIso: string, today: string): number =>
  Math.max(0, Math.round((Date.parse(today) - Date.parse(toKstDate(sinceIso))) / DAY_MS));

/** 경과일 칸 번호 — AGING_MAX_DAY 이상은 한 칸 */
const dayCell = (sinceIso: string, today: string): number =>
  Math.min(elapsedDays(sinceIso, today), AGING_MAX_DAY);

const sumInto = <K>(map: Map<K, number>, key: K, qty: number): void => {
  map.set(key, (map.get(key) ?? 0) + qty);
};

// ============================================================
// 사업자 1곳의 상품 분류 — 상품마다 어느 줄 · 며칠째 · 몇 개인지
//   deliveredAt: 1688 주문번호 → 배송완료로 처음 확인된 시각 (ISO)
//   stockLines : 보관 상품의 입고 줄 전부 (미배치 0 인 줄 포함)
// ============================================================
export function classifyAging(
  items: AgingItemRow[],
  inbound: AgingFulfillmentRow[],
  outbound: AgingFulfillmentRow[],
  deliveredAt: Map<string, string>,
  stockLines: AgingStockLine[],
  now: Date,
): AgingEntry[] {
  const today = agingBaseDate(now);

  // ── 입고 · 취소/반품 (상품 행 기준) ──
  const arrivedQty = new Map<string, number>();
  const lastArrivalAt = new Map<string, string>();
  const canceledQty = new Map<string, number>();
  for (const r of inbound) {
    if (r.type === 'ARRIVAL') {
      sumInto(arrivedQty, r.order_item_id, r.quantity ?? 0);
      const prev = lastArrivalAt.get(r.order_item_id);
      if (!prev || Date.parse(prev) < Date.parse(r.created_at)) {
        lastArrivalAt.set(r.order_item_id, r.created_at);
      }
    } else if (r.type === 'CANCEL' || r.type === 'RETURN') {
      sumInto(canceledQty, r.order_item_id, r.quantity ?? 0);
    }
  }

  // ── 포장 (product_id 기준, 출고 전 · 후 모두) ──
  const packedQty = new Map<string, number>();
  for (const r of outbound) {
    if (r.type === 'PACKED' && r.product_id) {
      sumInto(packedQty, r.product_id, r.quantity ?? 0);
    }
  }

  // ── 보관 상품에서 처리가 끝난 수량 (배치 · 박스 담기 · 반품) — product_id 기준, 세트면 세트 수 ──
  //    입고 줄이 없는 상품(세트 구성품이 덜 들어와 아직 배치할 수 없음)은 0 → 들어온 수량이 모두 미배치
  const settledQty = new Map<string, number>();
  for (const l of stockLines) sumInto(settledQty, l.product_id, l.line_qty - l.line_unplaced);

  // ── 상품별 분류 ──
  const out: AgingEntry[] = [];

  for (const item of items) {
    const target = (item.order_qty ?? 0) - (canceledQty.get(item.id) ?? 0);
    if (target <= 0) continue;

    const arrived = Math.min(arrivedQty.get(item.id) ?? 0, target);

    // 1) 배송완료 후 입고 대기
    const deliveredIso = deliveredAt.get((item['1688_order_id'] ?? '').trim());
    if (arrived < target && deliveredIso) {
      out.push({ itemId: item.id, kind: 'delivered', day: dayCell(deliveredIso, today), qty: target - arrived });
    }

    // 2) 입고 후 작업 대기 — 아직 포장하지 않은 수량
    const unpacked = arrived - (item.product_id ? packedQty.get(item.product_id) ?? 0 : 0);
    const arrivalIso = lastArrivalAt.get(item.id);
    if (unpacked > 0 && arrivalIso) {
      const day = dayCell(arrivalIso, today);
      const unplaced = item.arrival_route === 'STOCK' && item.product_id
        ? Math.min(unpacked, Math.max(0, (arrivedQty.get(item.id) ?? 0) - (settledQty.get(item.product_id) ?? 0)))
        : unpacked;
      if (unplaced > 0) out.push({ itemId: item.id, kind: 'arrived', day, qty: unplaced });
      if (unpacked > unplaced) out.push({ itemId: item.id, kind: 'stored', day, qty: unpacked - unplaced });
    }
  }

  return out;
}

// ============================================================
// 분류 결과 → 홈 표의 칸별 건수
// ============================================================
export function summarizeAging(userCode: string, entries: AgingEntry[]): UserAging {
  const out: UserAging = { user_code: userCode, delivered: emptyRow(), arrived: emptyRow(), stored: emptyCell() };
  for (const e of entries) {
    if (e.kind === 'stored') {
      addCell(out.stored, e.qty);
      continue;
    }
    addCell(out[e.kind].days[e.day], e.qty);
    addCell(out[e.kind].total, e.qty);
  }
  return out;
}

// ============================================================
// 1688 주문의 배송완료 시각 고르기
//   이력(im_1688_delivery_history)의 첫 배송완료 확인 시각을 쓴다.
//   단, 지금 상태가 배송완료보다 앞 단계로 돌아가 있으면 (재발송 등) 아직 도착 전으로 본다.
// ============================================================
export function pickDeliveredAt(row: { delivered_seen_at: string | null; last_status: string | null }): string | null {
  if (!row.delivered_seen_at) return null;
  const phase = deliveryPhase(row.last_status);
  return phase === 'pending' || phase === 'pickup' || phase === 'transit' ? null : row.delivered_seen_at;
}

// ============================================================
// 칸 하나를 가리키는 주소 — 홈 숫자 → /order-status-v2?aging=arrived&user=BO&day=8
//   day 가 없으면 합계(그 줄 전체)
// ============================================================
export interface AgingLink {
  userCode: string;
  kind: AgingKind;
  /** null = 합계 */
  day: number | null;
}

export function agingLinkQuery({ userCode, kind, day }: AgingLink): string {
  const params = new URLSearchParams({ aging: kind, user: userCode });
  if (day !== null) params.set('day', String(day));
  return params.toString();
}

/** 주소 → 칸. 하나라도 잘못된 값이면 null */
export function parseAgingLink(params: { get(name: string): string | null }): AgingLink | null {
  const kind = params.get('aging');
  const userCode = params.get('user');
  const rawDay = params.get('day');
  if (!(AGING_KINDS as readonly (string | null)[]).includes(kind)) return null;
  if (!userCode || !AGING_USER_CODES.includes(userCode)) return null;
  if (rawDay === null) return { userCode, kind: kind as AgingKind, day: null };
  if (!/^\d{1,2}$/.test(rawDay) || Number(rawDay) > AGING_MAX_DAY) return null;
  return { userCode, kind: kind as AgingKind, day: Number(rawDay) };
}

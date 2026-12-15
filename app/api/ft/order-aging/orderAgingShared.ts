import { supabase } from '../../../../lib/supabase';
import { rpcAll } from '../storage/storageShared';
import {
  classifyAging,
  pickDeliveredAt,
  type AgingEntry,
  type AgingFulfillmentRow,
  type AgingItemRow,
  type AgingStockLine,
} from '../../../../lib/orderAging';

// ============================================================
// 경과일 집계용 조회 (서버 전용) — 분류 기준은 lib/orderAging.ts
//
//   · 진행 상품 · 입출고 이력은 진행 페이지와 같은 RPC 를 쓴다 (supabase/perf/001)
//     → json 하나로 돌려줘 1000행 제한을 받지 않는다
//   · 배송완료 시각은 im_1688_delivery_history (order_no 가 PK) 를 500개씩 조회
//     → 한 번에 최대 500행이라 1000행 제한에 걸리지 않는다
//   · 보관 상품의 입고 줄은 재고 화면 [작업중] 과 같은 함수 · 같은 페이지 루프(rpcAll)
// ============================================================

const IN_CHUNK_SIZE = 500;

interface DeliveryHistoryRow {
  order_no: string;
  delivered_seen_at: string | null;
  last_status: string | null;
}

// ── 1688 주문번호 → 배송완료 시각 ──
async function loadDeliveredAt(orderNos: string[]): Promise<Map<string, string>> {
  const chunks: string[][] = [];
  for (let i = 0; i < orderNos.length; i += IN_CHUNK_SIZE) chunks.push(orderNos.slice(i, i + IN_CHUNK_SIZE));

  const results = await Promise.all(chunks.map((chunk) =>
    supabase
      .from('im_1688_delivery_history')
      .select('order_no, delivered_seen_at, last_status')
      .in('order_no', chunk)
  ));

  const map = new Map<string, string>();
  for (const { data, error } of results) {
    if (error) throw error;
    for (const row of (data ?? []) as DeliveryHistoryRow[]) {
      const at = pickDeliveredAt(row);
      if (at) map.set(row.order_no, at);
    }
  }
  return map;
}

// ── 사업자 1곳의 상품 분류 ──
export async function loadUserAgingEntries(userId: string, now: Date): Promise<AgingEntry[]> {
  const { data: itemData, error: itemError } = await supabase.rpc('ft_order_items_by_user', {
    p_user_id: userId,
    p_status: 'PROCESSING',
  });
  if (itemError) throw itemError;
  const items = (itemData ?? []) as AgingItemRow[];
  if (items.length === 0) return [];

  const productIds = [...new Set(items.map((i) => i.product_id).filter((v): v is string => !!v))];
  const orderNos = [...new Set(items.map((i) => (i['1688_order_id'] ?? '').trim()).filter(Boolean))];

  const [lookup, deliveredAt, stockLines] = await Promise.all([
    supabase.rpc('ft_fulfillments_lookup', {
      p_order_item_ids: items.map((i) => i.id),
      p_product_ids: productIds,
      p_user_id: userId,
    }),
    loadDeliveredAt(orderNos),
    rpcAll<AgingStockLine>('ft_storage_pending_lines', { p_user_id: userId }),
  ]);
  if (lookup.error) throw lookup.error;
  const { inbound, outbound } = lookup.data as { inbound: AgingFulfillmentRow[]; outbound: AgingFulfillmentRow[] };

  return classifyAging(items, inbound, outbound, deliveredAt, stockLines, now);
}

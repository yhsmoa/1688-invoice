import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '../../../../../../lib/supabase';
import { fail, serverError, toStorageError, fetchIn, fetchProductInfo, fetchLocationCodes } from '../../storageShared';
import type { DirectBox, DirectRequest, DirectRequestCell, DirectWork, PickInput, StorageRequest } from '../../../../../storage/types';

export const dynamic = 'force-dynamic';

// ============================================================
// /api/ft/storage/requests/direct — 다이렉트 X 출고 작업 (모바일 /m/direct)
//
//   GET  : 미처리(REQUESTED) 다이렉트 요청 + 꺼낼 위치, 그 사업자들의 열린 X 박스
//     · 위치 수량 = 재고 − 와우출고에 잡힌 수량 (DB 가 그 수량은 꺼내지 못하게 막는다 — STOCK_RESERVED_WOW · 011_wow_alloc.sql)
//     · 줄 순서 = 처음 꺼낼 위치 순 (창고를 한 바퀴 돌며 담게). 꺼낼 재고가 없는 요청은 맨 뒤
//   POST : { request_id, order_item_id, picks: [{ location_id, qty }], box_info_id, operator_name }
//     → rpc ft_storage_request_pick (supabase/storage/024_storage_request_pick.sql)
//       미처리 요청일 때만 담는다 → 같은 요청을 두 번 보내도 재고는 한 번만 빠진다
//   건수 (2026-12-30): ft_storage_requests 6 · ft_wow_finds 1,765 · 열린 X 박스 3 — 조회는 전부 range 루프
// ============================================================

const PAGE = 1000;
const ID_CHUNK = 100;
/** 다이렉트(DIRECT) 상품을 담는 박스 타입 */
const DIRECT_BOX_TYPE = 'X';

interface BalanceRow { product_id: string; location_id: string; qty: number; first_putaway_at: string | null }
interface FindRow { id: string; wow_box_id: string; product_id: string; location_id: string | null; plan_qty: number; found_qty: number | null }
interface BoxRow { id: string; user_id: string; box_code: string; type: string | null; no: string | null; size: string | null }

// ============================================================
// 조회
// ============================================================

// ── 미처리 다이렉트 요청 ──
async function loadRequests(): Promise<StorageRequest[]> {
  const all: StorageRequest[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase.from('ft_storage_requests').select('*')
      .eq('status', 'REQUESTED').eq('shipment_type', 'DIRECT')
      .order('requested_at', { ascending: true }).order('id', { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    all.push(...((data ?? []) as StorageRequest[]));
    if (!data || data.length < PAGE) break;
  }
  return all;
}

// ── 상품들의 위치별 재고 (뷰라 id 가 없어 정렬 열을 준다) ──
async function loadBalances(productIds: string[]): Promise<BalanceRow[]> {
  const all: BalanceRow[] = [];
  for (let i = 0; i < productIds.length; i += ID_CHUNK) {
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase.from('ft_storage_balance')
        .select('product_id, location_id, qty, first_putaway_at')
        .in('product_id', productIds.slice(i, i + ID_CHUNK))
        .gt('qty', 0)
        .order('product_id', { ascending: true }).order('location_id', { ascending: true })
        .range(from, from + PAGE - 1);
      if (error) throw error;
      all.push(...((data ?? []) as BalanceRow[]));
      if (!data || data.length < PAGE) break;
    }
  }
  return all;
}

const cellKey = (productId: string, locationId: string) => `${productId}|${locationId}`;

// ── 와우출고에 잡힌 수량 (담지 않은 박스만) — 상품|위치 → 수량. DB 트리거 ft_wow_alloc_on_movement 와 같은 계산 ──
async function loadWowReserved(productIds: string[]): Promise<Map<string, number>> {
  const finds = await fetchIn<FindRow>(
    'ft_wow_finds', 'id, wow_box_id, product_id, location_id, plan_qty, found_qty', 'product_id', productIds);
  const boxes = await fetchIn<{ id: string; picked_at: string | null }>(
    'ft_wow_boxes', 'id, picked_at', 'id', finds.map((f) => f.wow_box_id));
  const open = new Set(boxes.filter((b) => !b.picked_at).map((b) => b.id));

  const out = new Map<string, number>();
  for (const f of finds) {
    if (!f.location_id || !open.has(f.wow_box_id)) continue;
    const key = cellKey(f.product_id, f.location_id);
    out.set(key, (out.get(key) ?? 0) + (f.found_qty ?? f.plan_qty));
  }
  return out;
}

// ── 열린 X 박스 — 와우출고 마킹 상자는 담을 수 없다고 표시한다 (새 박스 번호를 정할 때는 그 번호도 피해야 해서 같이 준다) ──
async function loadBoxes(userIds: string[]): Promise<DirectBox[]> {
  const rows: BoxRow[] = [];
  for (let i = 0; i < userIds.length; i += ID_CHUNK) {
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase.from('ft_box_info')
        .select('id, user_id, box_code, type, no, size')
        .in('user_id', userIds.slice(i, i + ID_CHUNK))
        .eq('type', DIRECT_BOX_TYPE).eq('status', 'PACKING').is('shipment_id', null)
        .order('id', { ascending: true }).range(from, from + PAGE - 1);
      if (error) throw error;
      rows.push(...((data ?? []) as BoxRow[]));
      if (!data || data.length < PAGE) break;
    }
  }
  const wow = await fetchIn<{ id: string; box_info_id: string }>(
    'ft_wow_boxes', 'id, box_info_id', 'box_info_id', rows.map((b) => b.id));
  const wowIds = new Set(wow.map((w) => w.box_info_id));
  return rows
    .map((b) => ({ ...b, is_wow: wowIds.has(b.id) }))
    .sort((a, b) => a.box_code.localeCompare(b.box_code));
}

export async function GET() {
  try {
    const requests = await loadRequests();
    if (requests.length === 0) {
      return NextResponse.json({ success: true, data: { requests: [], boxes: [] } satisfies DirectWork });
    }

    const productIds = Array.from(new Set(requests.map((r) => r.product_id)));
    const [info, balances, reserved, boxes] = await Promise.all([
      fetchProductInfo(productIds),
      loadBalances(productIds),
      loadWowReserved(productIds),
      loadBoxes(Array.from(new Set(requests.map((r) => r.user_id)))),
    ]);
    const codes = await fetchLocationCodes(balances.map((b) => b.location_id));

    // ── 상품마다 꺼낼 수 있는 위치 — 먼저 넣은 위치부터 ──
    balances.sort((a, b) => String(a.first_putaway_at).localeCompare(String(b.first_putaway_at)));
    const cells = new Map<string, DirectRequestCell[]>();
    for (const b of balances) {
      const free = b.qty - (reserved.get(cellKey(b.product_id, b.location_id)) ?? 0);
      if (free <= 0) continue;
      const list = cells.get(b.product_id) ?? [];
      list.push({ location_id: b.location_id, location_code: codes.get(b.location_id) ?? '?', qty: free });
      cells.set(b.product_id, list);
    }

    const data: DirectRequest[] = [];
    for (const r of requests) {
      const p = info.get(r.product_id);
      if (!p) continue;
      data.push({
        ...p,
        request_id: r.id,
        qty: r.qty,
        requested_by: r.requested_by,
        requested_at: r.requested_at,
        cells: cells.get(r.product_id) ?? [],
      });
    }
    data.sort((a, b) =>
      Number(a.cells.length === 0) - Number(b.cells.length === 0)
      || (a.cells[0]?.location_code ?? '').localeCompare(b.cells[0]?.location_code ?? '', undefined, { numeric: true })
      || String(a.product_no).localeCompare(String(b.product_no)));
    return NextResponse.json({ success: true, data: { requests: data, boxes } satisfies DirectWork });
  } catch (error) {
    return serverError('다이렉트 X 요청 조회', error);
  }
}

// ============================================================
// 담기
// ============================================================
export async function POST(request: NextRequest) {
  try {
    const { request_id, order_item_id, picks, box_info_id, operator_name } = await request.json();

    if (!request_id || !order_item_id) return fail('request_id, order_item_id 가 필요합니다.');
    if (!box_info_id) return fail('박스를 선택해 주세요.');
    if (!operator_name) return fail('담당자를 선택해 주세요.');
    const list = (Array.isArray(picks) ? picks : []) as PickInput[];
    if (list.length === 0 || list.some((p) => !p?.location_id || !Number.isInteger(p.qty) || p.qty < 1)) {
      return fail('위치별 수량을 1 이상으로 입력해 주세요.');
    }

    const { data, error } = await supabase.rpc('ft_storage_request_pick', {
      p_request_id: request_id,
      p_order_item_id: order_item_id,
      p_picks: list.map((p) => ({ location_id: p.location_id, qty: p.qty })),
      p_box_info_id: box_info_id,
      p_operator_name: operator_name,
    });
    if (error) {
      const e = toStorageError(error.message);
      if (e.code !== 'UNKNOWN') {
        return NextResponse.json({ success: false, code: e.code, error: e.message }, { status: 409 });
      }
      throw error;
    }
    return NextResponse.json({ success: true, ...(data as Record<string, unknown>) });
  } catch (error) {
    return serverError('다이렉트 X 담기', error);
  }
}

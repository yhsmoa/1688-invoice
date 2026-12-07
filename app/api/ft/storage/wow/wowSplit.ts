import { NextResponse } from 'next/server';
import { supabase } from '../../../../../lib/supabase';
import { requestRocketSplit, type RocketSplitCard } from '../../../../../lib/rocketWow';
import { fail, toStorageError, fetchIn } from '../storageShared';
import { parseWowSizeChoice, WOW_SIZE_MESSAGE, type WowSizeChoice } from '../../../../storage/utils/wowBoxSize';

// ============================================================
// 와우출고 박스 나누기 — 모바일(/api/ft/storage/wow/work) · PC(/api/ft/storage/wow) 가 같이 쓴다
//
//   나누는 일 자체는 로켓 서버가 한다 (lib/rocketWow.ts — 새 박스 번호를 로켓이 정한다).
//   로켓은 구매 DB 함수(ft_wow_box_split_* · supabase/storage/019 · 022)로 카드를 옮기고 자기 박스를 맞춘다.
//
//   모바일  담기 전 박스      화면이 본 카드를 그대로 보낸다 (지금 카드부터 뒤 카드 전부)
//   PC      작업완료한 박스   상품별로 보낼 수량만 받는다 → 여기서 카드로 바꾼다 (buildSplitCards)
//           DB 가 꺼낸 기록을 되돌리고 → 나누고 → 두 박스를 다시 작업완료한다 (한 트랜잭션 · 022_wow_box_split_picked.sql)
//
//   카드의 몫이 저장된 값과 같은지 · 박스에 1개 이상 남는지 · 서류가 없는지 · 순서지정/출고준비 전인지는
//   DB 함수와 로켓이 잠금 안에서 확인한다 (어긋나면 거절 → 아무것도 바뀌지 않는다 → 화면 새로고침)
//
//   새 박스 크기: 화면은 실제 치수(가로x세로x높이)나 비닐을 보낸다 (app/storage/utils/wowBoxSize.ts).
//     로켓에는 등급(극소 ~ 대2)만 간다. 치수는 나눈 직후 여기서 새 박스에 적는다 (saveNewBoxDims · 023_wow_box_dims.sql)
// ============================================================

/** 로켓 응답을 받지 못했을 때 — 나눠졌을 수도 있다 */
const SPLIT_UNKNOWN_MESSAGE = '로켓 서버의 응답을 받지 못했습니다. 박스가 나뉘었는지 화면을 확인한 뒤 다시 시도하세요.';
const SPLIT_CONFIG_MESSAGE = '박스 나누기 연결 설정이 맞지 않습니다. 한국 담당자에게 알려 주세요.';
const SPLIT_REJECTED_MESSAGE = '박스를 나누지 못했습니다. 새로고침 후 다시 시도하세요.';
const BAD_GATEWAY_STATUS = 502;

// ============================================================
// 타입 · 입력 확인
// ============================================================

/** 나눌 박스 (로켓에 보낼 발주번호 · 박스번호 · 사업자) */
export interface SplitBox {
  id: string;
  user_id: string;
  order_number: string;
  box_no: number;
  picked_at: string | null;
  cancelled_at: string | null;
}

/** PC 화면이 보내는 상품별 수량 — qty = 화면이 본 그 박스의 요청 수량 · move_qty = 새 박스로 보낼 수량 */
export interface SplitProduct {
  product_id: string;
  qty: number;
  move_qty: number;
}

interface ItemRow { wow_box_id: string; product_id: string; qty: number }
interface FindRow { wow_box_id: string; product_id: string; location_id: string | null; plan_qty: number; found_qty: number | null }

const isId = (v: unknown): v is string => typeof v === 'string' && !!v;
const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;

export const isSplitCard = (c: unknown): c is RocketSplitCard => {
  if (!c || typeof c !== 'object') return false;
  const { product_id, location_id, plan_qty, move_qty } = c as Record<string, unknown>;
  return isId(product_id) && (location_id === null || isId(location_id))
    && isCount(plan_qty) && isCount(move_qty) && move_qty >= 1 && move_qty <= plan_qty;
};

const isSplitProduct = (p: unknown): p is SplitProduct => {
  if (!p || typeof p !== 'object') return false;
  const { product_id, qty, move_qty } = p as Record<string, unknown>;
  return isId(product_id) && isCount(qty) && isCount(move_qty) && move_qty >= 1 && move_qty <= qty;
};

/** 거절 — 아는 오류 코드의 문구로 409 */
export const splitRejected = (code: string, message = toStorageError(code).message) =>
  NextResponse.json({ success: false, code, error: message }, { status: 409 });

// ============================================================
// 박스 읽기
// ============================================================
export async function loadSplitBox(boxId: string): Promise<SplitBox | null> {
  const { data, error } = await supabase.from('ft_wow_boxes')
    .select('id, user_id, order_number, box_no, picked_at, cancelled_at').eq('id', boxId).maybeSingle();
  if (error) throw error;
  return (data as SplitBox | null) ?? null;
}

// ============================================================
// 새 박스의 치수 적기 — 나눈 직후
//   로켓과 나눔 함수는 등급만 안다 (새 박스는 등급으로 만들어진다) → 치수는 크기 변경 함수로 적는다.
//   실패해도 나눔은 이미 끝났다 — 오류로 돌려주지 않고 치수 없이(등급만) 알린다 (false).
//   그 박스는 등급으로 보이고, 작업자가 모바일 [박스 크기 변경] 으로 다시 적을 수 있다
// ============================================================
async function saveNewBoxDims(box: SplitBox, newBoxNo: number, choice: WowSizeChoice, operatorName: string): Promise<boolean> {
  try {
    const { data, error } = await supabase.from('ft_wow_boxes').select('id')
      .eq('user_id', box.user_id).eq('order_number', box.order_number).eq('box_no', newBoxNo).maybeSingle();
    if (error) throw error;
    if (!data) throw new Error('새 박스를 찾지 못했습니다.');

    const { error: setError } = await supabase.rpc('ft_wow_box_size_set', {
      p_wow_box_id: (data as { id: string }).id, p_size: choice.size, p_operator_name: operatorName, p_dims: choice.dims,
    });
    if (setError) throw setError;
    return true;
  } catch (e) {
    console.error(`와우출고 박스 나누기 (${box.order_number}-${newBoxNo}) 새 박스 치수 저장:`, e);
    return false;
  }
}

// ============================================================
// 로켓에 요청 → 응답
//   ok       { success, new_box_no, box_size(등급), box_dims(치수 — 비닐이거나 적지 못했으면 null), moved_qty }
//   거절     409 — 아는 코드면 이쪽 문구, 아니면 로켓이 준 문구 (아무것도 바뀌지 않았다)
//   설정     500 — 연결 설정이 없거나 열쇠가 다르다 (아무것도 바뀌지 않았다)
//   모름     502 — 됐는지 알 수 없다 (화면이 새로 받아 확인한다)
// ============================================================
export async function requestBoxSplit(
  box: SplitBox, operatorName: string, choice: WowSizeChoice, cards: RocketSplitCard[],
): Promise<NextResponse> {
  const worker = String(operatorName);
  const result = await requestRocketSplit({
    userId: box.user_id,
    orderNumber: box.order_number,
    fromBoxNo: box.box_no,
    boxSize: choice.size,
    worker,
    cards: cards.map((c) => ({ product_id: c.product_id, location_id: c.location_id, plan_qty: c.plan_qty, move_qty: c.move_qty })),
  });

  if (result.kind === 'ok') {
    const dimsSaved = choice.dims !== null && await saveNewBoxDims(box, result.newBoxNo, choice, worker);
    return NextResponse.json({
      success: true, new_box_no: result.newBoxNo, box_size: result.boxSize,
      box_dims: dimsSaved ? choice.dims : null, moved_qty: result.movedQty,
    });
  }
  if (result.kind === 'rejected') {
    const known = toStorageError(result.code ?? '');
    const message = known.code !== 'UNKNOWN' ? known.message : (result.message || SPLIT_REJECTED_MESSAGE);
    return splitRejected(result.code ?? known.code, message);
  }
  console.error(`와우출고 박스 나누기 (${box.order_number}-${box.box_no}) 로켓 ${result.kind}:`, result.message);
  return result.kind === 'config'
    ? fail(SPLIT_CONFIG_MESSAGE, 500)
    : fail(SPLIT_UNKNOWN_MESSAGE, BAD_GATEWAY_STATUS);
}

// ============================================================
// 상품별 수량 → 카드 (박스 × 상품 × 선반)
//
//   한 상품의 카드가 여럿이면 실제로 담긴 것부터 새 박스로 보낸다:
//     ① 몫을 다 찾은 선반 카드 → ② 일부만 찾은 카드 → ③ 하나도 못 찾은 카드(부족)
//   (같은 묶음 안에서는 선반 id 순 — 같은 요청은 늘 같은 카드가 된다)
//   화면이 본 것과 저장된 것이 다르면 null (그 박스에 없는 상품 · 요청 수량이 다름 · 카드 몫이 모자람) → 새로고침
//   부족하게 담았던 줄: 로켓이 요청을 담은 수량으로 줄인 뒤에는 ③ 카드가 요청보다 넘치게 남아 있다 (DB 가 나눌 때 줄인다 · 022).
//     그때 요청 수량 = ① 의 합이라 보낼 수량은 ① 에서 다 채워진다 — 넘치는 ③ 카드까지 내려가지 않는다
// ============================================================

/** 다 찾음 0 · 일부 1 · 못 찾음 2 */
const foundRank = (f: FindRow) => {
  const found = f.found_qty ?? 0;
  if (found >= f.plan_qty) return 0;
  return found > 0 ? 1 : 2;
};

export function buildSplitCards(products: SplitProduct[], items: ItemRow[], finds: FindRow[]): RocketSplitCard[] | null {
  const qtyByProduct = new Map<string, number>();
  for (const i of items) qtyByProduct.set(i.product_id, (qtyByProduct.get(i.product_id) ?? 0) + i.qty);

  const cards: RocketSplitCard[] = [];
  for (const p of products) {
    if (qtyByProduct.get(p.product_id) !== p.qty) return null;

    // 몫이 0 인 줄(메모만 남은 줄)은 카드가 아니다
    const own = finds
      .filter((f) => f.product_id === p.product_id && f.plan_qty > 0)
      .sort((a, b) => foundRank(a) - foundRank(b) || String(a.location_id ?? '').localeCompare(String(b.location_id ?? '')));

    let left = p.move_qty;
    for (const f of own) {
      if (left === 0) break;
      const move = Math.min(left, f.plan_qty);
      cards.push({ product_id: f.product_id, location_id: f.location_id, plan_qty: f.plan_qty, move_qty: move });
      left -= move;
    }
    if (left > 0) return null;
  }
  return cards;
}

// ============================================================
// PC [박스 나누기] — 작업완료한 박스 하나를 상품별 수량으로 나눈다
//   담기 전 박스는 모바일에서 나눈다 (어느 카드를 넘길지 작업자가 카드를 보고 정한다)
// ============================================================
export async function splitPickedBox(
  boxId: string, operatorName: string, boxSize: unknown, boxDims: unknown, products: unknown,
): Promise<NextResponse> {
  // ── 입력 ──
  const choice = parseWowSizeChoice(boxSize, boxDims);
  if (!choice) return fail(WOW_SIZE_MESSAGE);
  if (!Array.isArray(products) || products.length === 0 || !products.every(isSplitProduct)
      || new Set(products.map((p) => p.product_id)).size !== products.length) {
    return fail('새 박스로 보낼 상품(products)이 올바르지 않습니다.');
  }

  // ── 박스 ──
  const box = await loadSplitBox(boxId);
  if (!box) return fail(toStorageError('WOW_BOX_NOT_FOUND').message, 404);
  if (box.cancelled_at) return splitRejected('WOW_BOX_CANCELLED');
  if (!box.picked_at) return splitRejected('WOW_BOX_NOT_PICKED');

  // ── 박스의 줄 · 카드 → 보낼 카드 ──
  const [items, finds] = await Promise.all([
    fetchIn<ItemRow>('ft_wow_items', 'id, wow_box_id, product_id, qty', 'wow_box_id', [box.id]),
    fetchIn<FindRow>('ft_wow_finds', 'id, wow_box_id, product_id, location_id, plan_qty, found_qty', 'wow_box_id', [box.id]),
  ]);
  const cards = buildSplitCards(products, items, finds);
  if (!cards) return splitRejected('WOW_INVALID_INPUT');

  // 원래 박스에 1개 이상 남아야 한다 (DB 도 확인한다 — 로켓이 새 번호를 잡기 전에 여기서 먼저 막는다)
  const total = items.reduce((s, i) => s + i.qty, 0);
  const moving = cards.reduce((s, c) => s + c.move_qty, 0);
  if (moving >= total) return fail('원래 박스에 상품이 1개 이상 남아야 합니다.');

  return requestBoxSplit(box, operatorName, choice, cards);
}

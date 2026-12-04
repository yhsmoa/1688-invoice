import { NextRequest } from 'next/server';
import { fail, serverError, fetchIn } from '../../storage/storageShared';
import { courierExcelResponse, type CourierExcelRow } from '../../storage/courierExcel';
import { DEST_METHOD_LOTTE } from '../../../../shipment-v2/utils/shipmentCodes';

export const dynamic = 'force-dynamic';

// ============================================================
// 쉽먼트 V2 [운송장 출력] — 롯데택배로 보낼 박스의 택배 접수 엑셀
//
//   POST { box_ids: string[] }          (ft_box_info.id — 화면이 박스코드 순으로 보낸다)
//     고객(purchase-agent)이 [출고지 등록] 에서 처리 방식을 '롯데택배' 로 고른 박스만 싣는다
//     (ft_box_info.dest_method = 'LOTTE'). 그 밖의 박스(우리택배 · 합배송 · 기타 · 출고지 없음)는 건너뛴다.
//     박스 하나 = 한 행, 받은 순서대로. 하나도 없으면 404
//
//   받는사람 · 전화번호1 · 주소 = 고객이 넣은 주소명 · 연락처 · 주소 (dest_name · dest_phone · dest_address)
//   상품명1 = "마킹번호 - 박스크기"   예) BZ-A-12 - 박스 160이하
//     박스크기 = 세 변의 합(cm)이 들어가는 택배 구간 (아래 boxSizeText)
//   엑셀 양식은 와우출고 [택배엑셀] 과 같다 (../../storage/courierExcel.ts)
//
//   주소명 · 연락처 · 주소는 등록할 때 모두 채워지지만(ft_box_dest_register),
//   빈 박스가 있으면 빈 칸으로 내보내지 않고 409 로 알린다 (와우출고 [택배엑셀] 과 같은 기준)
//   (supabase/shipment/005_box_destinations.sql)
// ============================================================

const MAX_BOXES = 500;

interface BoxRow {
  id: string;
  box_code: string | null;
  /** "가로x세로x높이" (cm) — 없을 수 있다 */
  size: string | null;
  dest_method: string | null;
  dest_name: string | null;
  dest_phone: string | null;
  dest_address: string | null;
}

// ── 박스크기 표시 ──
/** 택배 크기 구간 — 세 변의 합(cm) 상한. 모바일 와우출고의 박스 이름(100 · 120 · 140 · 160 이하 박스)과 같은 구간 */
const SIZE_LIMITS = [100, 120, 140, 160] as const;
const SIZE_PATTERN = /^(\d{1,3})x(\d{1,3})x(\d{1,3})$/;

/**
 * "50x50x45" → "박스 160이하" (세 변의 합 145 가 들어가는 가장 작은 구간)
 *   가장 큰 구간도 넘으면 "박스 160초과", 크기가 없으면 빈 글, 형식이 다르면 적힌 그대로
 */
function boxSizeText(size: string | null): string {
  const text = (size ?? '').trim();
  const m = SIZE_PATTERN.exec(text);
  if (!m) return text;
  const sum = Number(m[1]) + Number(m[2]) + Number(m[3]);
  const limit = SIZE_LIMITS.find((v) => sum <= v);
  return limit ? `박스 ${limit}이하` : `박스 ${SIZE_LIMITS[SIZE_LIMITS.length - 1]}초과`;
}

/** 박스 → 엑셀 한 행 */
const toExcelRow = (box: BoxRow): CourierExcelRow => ({
  receiver: (box.dest_name ?? '').trim(),
  phone: (box.dest_phone ?? '').trim(),
  address: (box.dest_address ?? '').trim(),
  itemName: [box.box_code ?? '', boxSizeText(box.size)].filter(Boolean).join(' - '),
});

export async function POST(request: NextRequest) {
  try {
    const { box_ids } = await request.json();
    const ids = Array.isArray(box_ids)
      ? Array.from(new Set(box_ids.filter((v): v is string => typeof v === 'string' && !!v)))
      : [];
    if (ids.length === 0) return fail('box_ids 가 필요합니다.');
    if (ids.length > MAX_BOXES) return fail(`한 번에 ${MAX_BOXES}박스까지 받을 수 있습니다.`);

    const boxes = await fetchIn<BoxRow>(
      'ft_box_info', 'id, box_code, size, dest_method, dest_name, dest_phone, dest_address', 'id', ids);
    const byId = new Map(boxes.map((b) => [b.id, b]));

    // ── 받은 순서대로, 롯데택배 박스만 ──
    const rows: CourierExcelRow[] = [];
    const missing: string[] = [];
    for (const id of ids) {
      const box = byId.get(id);
      if (!box || box.dest_method !== DEST_METHOD_LOTTE) continue;
      const row = toExcelRow(box);
      if (!row.receiver || !row.phone || !row.address) missing.push(box.box_code ?? id);
      rows.push(row);
    }
    if (rows.length === 0) return fail('롯데택배로 등록된 박스가 없습니다.', 404);
    if (missing.length > 0) {
      return fail(`받는 곳(주소명 · 연락처 · 주소) 정보가 빈 박스가 있습니다: ${missing.join(', ')}. 고객에게 출고지를 다시 등록해 달라고 요청해 주세요.`, 409);
    }

    return await courierExcelResponse(rows, 'shipment-courier.xlsx');
  } catch (error) {
    return serverError('쉽먼트 운송장 엑셀', error);
  }
}

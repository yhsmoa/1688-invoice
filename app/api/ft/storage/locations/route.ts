import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '../../../../../lib/supabase';
import { fail, serverError, toStorageError } from '../storageShared';
import { isValidLocationCode, LOCATION_LABEL_LIMIT, normalizeLocationCode } from '../../../../storage/utils/locationCodes';

export const dynamic = 'force-dynamic';

// ============================================================
// GET /api/ft/storage/locations
//   위치 목록 (창고 공용) + 지금 들어 있는 수량 합 (전체 사업자)
//   삭제된 위치(active = false)도 함께 준다 — 화면이 쓰는 위치만 골라 보여 준다
//   이름·구역 편집은 후속 (docs/PLAN_stock-type-S.md §7)
//
// POST /api/ft/storage/locations
//   위치 미리 등록 — [재고] 의 [위치라벨] 이 아직 없는 위치의 라벨을 뽑은 뒤 부른다
//   Body: { codes: string[], operator_name } → rpc ft_storage_location_register (supabase/storage/015)
//   이미 있는 번호는 그대로 둔다 (삭제된 번호는 되살린다). Response: { success, registered }
//
// DELETE /api/ft/storage/locations
//   위치 삭제 — [위치라벨] 의 [선택한 위치 삭제] (잘못 만든 번호 정리)
//   Body: { codes: string[], operator_name } → rpc ft_storage_location_remove (supabase/storage/020)
//   행을 없애지 않고 삭제됨으로 표시한다 (지난 재고 기록이 위치를 가리킨다).
//   재고가 들어 있는 위치 · 없는 위치가 하나라도 있으면 아무것도 지우지 않는다 (409 + 그 번호들)
//   Response: { success, removed }
// ============================================================

const PAGE = 1000;

interface LocationRow { id: string; code: string; name: string | null; zone: string | null; active: boolean }
interface UsedRow { location_id: string; qty: number }

/** rpc 오류에 붙어 온 위치 번호들 — "LOCATION_NOT_EMPTY:BR-01,BR-02" → "BR-01, BR-02" */
const codesInError = (raw: string, code: string): string =>
  (raw.split(`${code}:`)[1] ?? '').split(/\s/)[0].split(',').filter(Boolean).join(', ');

export async function GET() {
  try {
    const locations: LocationRow[] = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase
        .from('ft_storage_locations')
        .select('id, code, name, zone, active')
        .order('code', { ascending: true })
        .order('id', { ascending: true })
        .range(from, from + PAGE - 1);
      if (error) throw error;
      locations.push(...((data ?? []) as LocationRow[]));
      if (!data || data.length < PAGE) break;
    }

    const used = new Map<string, number>();
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase
        .from('ft_storage_balance')
        .select('location_id, qty')
        .order('location_id', { ascending: true })
        .order('product_id', { ascending: true })
        .order('user_id', { ascending: true })
        .range(from, from + PAGE - 1);
      if (error) throw error;
      for (const r of (data ?? []) as UsedRow[]) used.set(r.location_id, (used.get(r.location_id) ?? 0) + r.qty);
      if (!data || data.length < PAGE) break;
    }

    return NextResponse.json({
      success: true,
      data: locations.map((l) => ({ ...l, qty: used.get(l.id) ?? 0 })),
    });
  } catch (error) {
    return serverError('위치 목록 조회', error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const { codes, operator_name } = await request.json();

    if (!Array.isArray(codes) || codes.length === 0 || codes.some((c) => typeof c !== 'string')) {
      return fail('등록할 위치 번호가 없습니다.');
    }
    if (codes.length > LOCATION_LABEL_LIMIT) return fail(`위치는 한 번에 ${LOCATION_LABEL_LIMIT}개까지 등록할 수 있습니다.`);
    if (!operator_name) return fail('담당자를 선택해 주세요.');

    const normalized = (codes as string[]).map(normalizeLocationCode);
    const bad = normalized.find((c) => !isValidLocationCode(c));
    if (bad !== undefined) return fail(`${toStorageError('LOCATION_INVALID_CODE').message} (${bad})`);

    const { data, error } = await supabase.rpc('ft_storage_location_register', {
      p_codes: normalized,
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
    return serverError('위치 등록', error);
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const { codes, operator_name } = await request.json();

    if (!Array.isArray(codes) || codes.length === 0 || codes.some((c) => typeof c !== 'string')) {
      return fail('삭제할 위치 번호가 없습니다.');
    }
    if (codes.length > LOCATION_LABEL_LIMIT) return fail(`위치는 한 번에 ${LOCATION_LABEL_LIMIT}개까지 삭제할 수 있습니다.`);
    if (!operator_name) return fail('담당자를 선택해 주세요.');

    const { data, error } = await supabase.rpc('ft_storage_location_remove', {
      p_codes: (codes as string[]).map(normalizeLocationCode),
      p_operator_name: operator_name,
    });
    if (error) {
      const e = toStorageError(error.message);
      if (e.code !== 'UNKNOWN') {
        const listed = codesInError(error.message, e.code);
        return NextResponse.json(
          { success: false, code: e.code, error: listed ? `${e.message} (${listed})` : e.message },
          { status: 409 }
        );
      }
      throw error;
    }
    return NextResponse.json({ success: true, ...(data as Record<string, unknown>) });
  } catch (error) {
    return serverError('위치 삭제', error);
  }
}

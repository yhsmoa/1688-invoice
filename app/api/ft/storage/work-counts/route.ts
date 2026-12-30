import { NextResponse } from 'next/server';
import { supabase } from '../../../../../lib/supabase';
import { serverError } from '../storageShared';
import type { StorageWorkCounts } from '../../../../storage/types';

export const dynamic = 'force-dynamic';

// ============================================================
// GET /api/ft/storage/work-counts — 모바일 홈(/m) 메뉴에 보이는 남은 작업 수 (전체 사업자)
//   wow    : 와우출고 작업할 박스 (담지 않았고 발주취소되지 않은 박스 — /m/wow 목록과 같은 조건)
//   direct : 다이렉트 X 미처리 쉽먼트 요청 (/m/direct 목록과 같은 조건)
//   행을 받지 않고 수만 센다 (1000행 제한과 무관)
// ============================================================
export async function GET() {
  try {
    const [wow, direct] = await Promise.all([
      supabase.from('ft_wow_boxes').select('id', { count: 'exact', head: true })
        .is('picked_at', null).is('cancelled_at', null),
      supabase.from('ft_storage_requests').select('id', { count: 'exact', head: true })
        .eq('status', 'REQUESTED').eq('shipment_type', 'DIRECT'),
    ]);
    if (wow.error) throw wow.error;
    if (direct.error) throw direct.error;

    const data: StorageWorkCounts = { wow: wow.count ?? 0, direct: direct.count ?? 0 };
    return NextResponse.json({ success: true, data });
  } catch (error) {
    return serverError('남은 작업 수 조회', error);
  }
}

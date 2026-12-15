import { NextResponse } from 'next/server';
import { supabase } from '../../../../lib/supabase';
import { AGING_USER_CODES, summarizeAging } from '../../../../lib/orderAging';
import { loadUserAgingEntries } from '../../../../lib/orderAgingServer';

export const dynamic = 'force-dynamic';

// ============================================================
// GET /api/ft/order-aging
//
// 홈 화면 — 사업자별 진행 중 상품의 경과일 (배송완료 후 / 입고 후 며칠째) 칸별 건수
//   집계 기준: lib/orderAging.ts / 조회: lib/orderAgingServer.ts
// ============================================================
export async function GET() {
  try {
    const { data: users, error } = await supabase
      .from('ft_users')
      .select('id, user_code')
      .in('user_code', [...AGING_USER_CODES])
      .order('display_order', { ascending: true, nullsFirst: false });
    if (error) throw error;

    const now = new Date();
    const data = await Promise.all(
      ((users ?? []) as { id: string; user_code: string }[]).map(async (u) =>
        summarizeAging(u.user_code, await loadUserAgingEntries(u.id, now)))
    );

    return NextResponse.json({ success: true, data });
  } catch (error) {
    console.error('경과일 집계 오류:', error);
    return NextResponse.json(
      { success: false, error: '경과일을 집계하는 중 오류가 발생했습니다.' },
      { status: 500 }
    );
  }
}

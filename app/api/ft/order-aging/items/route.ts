import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '../../../../../lib/supabase';
import { parseAgingLink } from '../../../../../lib/orderAging';
import { loadUserAgingEntries } from '../../../../../lib/orderAgingServer';

export const dynamic = 'force-dynamic';

// ============================================================
// GET /api/ft/order-aging/items?aging=delivered|arrived&user=BO&day=8
//
// 홈 경과일 표의 칸 하나에 들어 있는 상품 id 목록 (day 생략 = 그 줄 전체)
//   홈 건수(/api/ft/order-aging)와 같은 분류를 쓴다 → /order-status-v2 가 이 상품만 걸러 보여 준다
// ============================================================
export async function GET(request: NextRequest) {
  try {
    const link = parseAgingLink(new URL(request.url).searchParams);
    if (!link) {
      return NextResponse.json(
        { success: false, error: 'aging · user · day 값이 올바르지 않습니다.' },
        { status: 400 }
      );
    }

    const { data: user, error } = await supabase
      .from('ft_users')
      .select('id')
      .eq('user_code', link.userCode)
      .maybeSingle();
    if (error) throw error;
    if (!user) {
      return NextResponse.json({ success: false, error: '사업자를 찾을 수 없습니다.' }, { status: 404 });
    }

    const entries = await loadUserAgingEntries(user.id as string, new Date());
    const itemIds = entries
      .filter((e) => e.kind === link.kind && (link.day === null || e.day === link.day))
      .map((e) => e.itemId);

    return NextResponse.json({ success: true, user_id: user.id, item_ids: itemIds });
  } catch (error) {
    console.error('경과일 상품 목록 조회 오류:', error);
    return NextResponse.json(
      { success: false, error: '상품 목록을 불러오는 중 오류가 발생했습니다.' },
      { status: 500 }
    );
  }
}

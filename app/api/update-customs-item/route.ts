import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '../../../lib/supabase';

// ============================================================
// POST /api/update-customs-item — 통관정보(invoiceManager-Customs) 칸 하나 수정
//
//   body: { id, field, value }   field = item_name_ko | item_name_en | HS_code | CO
//   화면: /export-invoice/customs-info 표의 칸을 눌러 그 자리에서 고친다
//
//   칸별 규칙 (테이블 제약 · 추가 API /api/add-customs-item 과 같다)
//     · item_name_en : 필수 (테이블 NOT NULL — 쉽먼트 · 통관서류 영문 품명)
//     · HS_code      : 비우면 NULL. 값이 있으면 UNIQUE — 겹치면 409
//     · CO           : 자유 입력 (비워도 된다)
//     · item_name_ko : 필수. 이 이름은 주문 상품의 품목 값(ft_order_items.customs_category)과
//                      부자재(ft_shipment_manual_items.customs_category)가 그대로 쓰는 연결 키다.
//                      쓰고 있는 상품이 하나라도 있으면 바꾸지 않는다(409) — 바꾸면 그 상품들의
//                      영문 품명 · HS CODE 연결이 끊긴다. 아직 아무도 쓰지 않는 품목만 이름을 고친다.
//   반환: { success, data: 수정된 행 }
// ============================================================

// PostgreSQL unique_violation
const PG_UNIQUE_VIOLATION = '23505';

const FIELDS = ['item_name_ko', 'item_name_en', 'HS_code', 'CO'] as const;
type Field = typeof FIELDS[number];

const FIELD_LABEL: Record<Field, string> = {
  item_name_ko: '품명(한글)',
  item_name_en: '품명(영문)',
  HS_code: 'HS CODE',
  CO: '원산지발급',
};

/** 비울 수 없는 칸 */
const REQUIRED: ReadonlySet<Field> = new Set<Field>(['item_name_ko', 'item_name_en']);

const isField = (v: unknown): v is Field => typeof v === 'string' && (FIELDS as readonly string[]).includes(v);

const fail = (error: string, status = 400) => NextResponse.json({ success: false, error }, { status });

/** 이 한글 품명을 품목으로 쓰는 상품 수 (주문 상품 + 부자재) */
async function countCategoryUsage(nameKo: string): Promise<number> {
  const [items, manual] = await Promise.all([
    supabase.from('ft_order_items').select('id', { count: 'exact', head: true }).eq('customs_category', nameKo),
    supabase.from('ft_shipment_manual_items').select('id', { count: 'exact', head: true }).eq('customs_category', nameKo),
  ]);
  if (items.error) throw items.error;
  if (manual.error) throw manual.error;
  return (items.count ?? 0) + (manual.count ?? 0);
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const id = Number(body?.id);
    const field = body?.field;
    const value = typeof body?.value === 'string' ? body.value.trim() : '';

    // ── 입력 검증 ──
    if (!Number.isInteger(id) || id <= 0) return fail('id 가 올바르지 않습니다.');
    if (!isField(field)) return fail('수정할 수 없는 칸입니다.');
    if (REQUIRED.has(field) && !value) return fail(`${FIELD_LABEL[field]} 은(는) 비울 수 없습니다.`);

    const { data: current, error: readError } = await supabase
      .from('invoiceManager-Customs')
      .select('id, HS_code, item_name_ko, item_name_en, CO')
      .eq('id', id)
      .maybeSingle();
    if (readError) throw readError;
    if (!current) return fail('품목을 찾을 수 없습니다. 새로고침 후 다시 시도해 주세요.', 404);

    // ── 한글 품명: 쓰고 있는 상품이 있으면 바꾸지 않는다 ──
    const before = ((current as Record<Field, string | null>)[field] ?? '').trim();
    if (field === 'item_name_ko' && before && before !== value) {
      const used = await countCategoryUsage(before);
      if (used > 0) {
        return fail(
          `'${before}' 은(는) 상품 ${used.toLocaleString()}건이 품목으로 쓰고 있어 이름을 바꿀 수 없습니다. ` +
          '바꾸면 그 상품들의 영문 품명 · HS CODE 연결이 끊깁니다. 새 이름이 필요하면 [+ 품목 추가] 로 추가해 주세요.',
          409,
        );
      }
    }

    // ── 저장 ──
    const { data, error } = await supabase
      .from('invoiceManager-Customs')
      .update({ [field]: field === 'HS_code' ? value || null : value })
      .eq('id', id)
      .select('id, HS_code, item_name_ko, item_name_en, CO')
      .single();

    if (error) {
      if (error.code === PG_UNIQUE_VIOLATION) return fail(`이미 등록된 HS CODE 입니다: ${value}`, 409);
      throw error;
    }
    return NextResponse.json({ success: true, data });
  } catch (error) {
    console.error('통관정보 수정 오류:', error);
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : '알 수 없는 오류' },
      { status: 500 },
    );
  }
}

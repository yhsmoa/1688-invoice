import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '../../../../../../lib/supabase';
import { CUSTOMER_CONFIRM_MAX_ATTACHMENTS } from '../../../../../../lib/customerConfirm';
import { removeCheckImages, uploadCheckImage } from '../../../../../../lib/customerCheckStorage';
import {
  CHECK_IMAGE_ADD_FROM,
  CHECK_IMAGE_COUNT_FIELD,
  CHECK_IMAGE_FIELD,
  type CheckStatus,
  type CustomerCheckImage,
} from '../../../../../../lib/customerChecks';

export const dynamic = 'force-dynamic';

// ============================================================
// POST /api/ft/customer-checks/[id]/images — 만든 요청에 사진 추가
//
//   창고 상세 패널 작성칸의 [사진 첨부] — 고객이 재문의로 "안쪽도 보여주세요" 했을 때처럼
//   처음 보낸 사진으로 부족할 때 쓴다. 고객 화면(purchase-agent /inspections)은 그 건의
//   사진을 sort_order 순으로 모두 읽으므로, 여기서 넣은 사진이 기존 사진 뒤에 이어서 보인다.
//
//   요청: multipart/form-data
//     - files      : 이미지 × 1 ~ CUSTOMER_CONFIRM_MAX_ATTACHMENTS (같은 필드명 여러 개, 첨부 순서)
//     - file_count : 보낸 장수 — 받은 장수와 다르면 저장하지 않는다 (전송 중 일부 누락 방지)
//
//   처리:
//     1. 검증 — 장수 · 이미지 형식 · 요청 존재 · 단계(CHECK_IMAGE_ADD_FROM = 확인요청 · 재문의)
//     2. 업로드 ({check_id}/{ts}-{n}.{ext}) → 이미지 행 (sort_order = 기존 마지막 + 1 부터)
//     실패 시 이번에 올린 파일을 정리한다 (행 없이 파일만 남지 않게)
//
//   상태는 바꾸지 않는다. 댓글은 따로 POST …/comments.
// ============================================================

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const uploaded: string[] = [];
  try {
    const { id } = params;
    if (!id || !UUID_RE.test(id)) {
      return NextResponse.json({ success: false, error: 'id 가 올바르지 않습니다.' }, { status: 400 });
    }

    // ── 1. 검증 — 파일 ──
    const formData = await request.formData().catch(() => null);
    if (!formData) {
      return NextResponse.json({ success: false, error: '요청 형식이 올바르지 않습니다.' }, { status: 400 });
    }
    const files = formData.getAll(CHECK_IMAGE_FIELD).filter((f): f is File => f instanceof File && f.size > 0);
    if (files.length === 0) {
      return NextResponse.json({ success: false, error: '추가할 사진이 없습니다.' }, { status: 400 });
    }
    if (files.length > CUSTOMER_CONFIRM_MAX_ATTACHMENTS) {
      return NextResponse.json(
        { success: false, error: `사진은 한 번에 최대 ${CUSTOMER_CONFIRM_MAX_ATTACHMENTS}장입니다 (${files.length}장 수신).` },
        { status: 400 }
      );
    }
    if (files.some((f) => !f.type.startsWith('image/'))) {
      return NextResponse.json({ success: false, error: '이미지 파일만 첨부할 수 있습니다.' }, { status: 400 });
    }
    const expected = Number(formData.get(CHECK_IMAGE_COUNT_FIELD));
    if (!Number.isInteger(expected) || expected !== files.length) {
      return NextResponse.json(
        { success: false, error: `사진 장수 불일치 (받음 ${files.length}장) — 다시 보내주세요.` },
        { status: 400 }
      );
    }

    // ── 검증 — 요청 · 단계 ──
    const { data: check, error: checkErr } = await supabase
      .from('ft_customer_checks')
      .select('id, status')
      .eq('id', id)
      .maybeSingle();
    if (checkErr) throw checkErr;
    if (!check) {
      return NextResponse.json({ success: false, error: '확인요청을 찾을 수 없습니다.' }, { status: 404 });
    }
    const status = check.status as CheckStatus;
    if (!CHECK_IMAGE_ADD_FROM.includes(status)) {
      return NextResponse.json(
        { success: false, error: `'${status}' 단계에서는 사진을 추가할 수 없습니다. (${CHECK_IMAGE_ADD_FROM.join(' · ')} 단계에서만 가능)` },
        { status: 409 }
      );
    }

    // ── 2. 순서 — 기존 마지막 사진 뒤에 잇는다 ──
    const { data: last, error: lastErr } = await supabase
      .from('ft_customer_check_images')
      .select('sort_order')
      .eq('check_id', id)
      .order('sort_order', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (lastErr) throw lastErr;
    const firstOrder = last ? last.sort_order + 1 : 0;

    // ── 업로드 → 이미지 행 ──
    const batchTs = Date.now();
    const rows: Pick<CustomerCheckImage, 'check_id' | 'storage_path' | 'public_url' | 'sort_order'>[] = [];
    for (let i = 0; i < files.length; i++) {
      const up = await uploadCheckImage(id, files[i], batchTs, i);
      uploaded.push(up.path);
      rows.push({ check_id: id, storage_path: up.path, public_url: up.url, sort_order: firstOrder + i });
    }

    const { data: images, error: insErr } = await supabase
      .from('ft_customer_check_images')
      .insert(rows)
      .select('*');
    if (insErr) throw insErr;

    return NextResponse.json({ success: true, images: (images ?? []) as CustomerCheckImage[] });
  } catch (error) {
    console.error('customer-checks/[id]/images POST 오류:', error);
    await removeCheckImages(uploaded);
    return NextResponse.json(
      {
        success: false,
        error: '사진을 저장하는 중 오류가 발생했습니다.',
        details: (error as Record<string, unknown>)?.message ?? JSON.stringify(error),
      },
      { status: 500 }
    );
  }
}

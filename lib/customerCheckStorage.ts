import { supabase } from './supabase';

// ============================================================
// 고객 검수 확인 첨부 이미지 — Storage 올리기 · 지우기 (서버 전용)
//
//   버킷: 공개 버킷 customer-confirm — 경로 {check_id}/{ts}-{n}.{ext}
//   사용처:
//     POST /api/ft/customer-checks              (요청을 만들 때 첨부)
//     POST /api/ft/customer-checks/[id]/images  (만든 뒤 사진 추가 — 재문의 답변 등)
//   두 경로가 같은 규칙으로 올리도록 한 곳에 둔다.
//   (화면과 같이 쓰는 설정값은 lib/customerConfirm.ts · lib/customerChecks.ts —
//    이 파일은 서비스 키를 쓰므로 화면에서 불러오지 않는다)
// ============================================================

export const CUSTOMER_CHECK_BUCKET = 'customer-confirm';

export interface StoredCheckImage {
  /** 버킷 안 경로 */
  path: string;
  /** 공개 URL */
  url: string;
}

/**
 * 이미지 1장 올리기
 *   batchTs : 한 번의 요청에서 공통으로 쓰는 시각(ms) — 같은 건에 나중에 추가한 사진과 이름이 겹치지 않는다
 *   index   : 그 요청 안에서의 순서 (0부터)
 */
export async function uploadCheckImage(checkId: string, file: File, batchTs: number, index: number): Promise<StoredCheckImage> {
  const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
  const path = `${checkId}/${batchTs}-${index + 1}.${ext}`;
  const buffer = Buffer.from(await file.arrayBuffer());
  const { error } = await supabase.storage
    .from(CUSTOMER_CHECK_BUCKET)
    .upload(path, buffer, { contentType: file.type || 'image/jpeg', upsert: false });
  if (error) throw new Error(`이미지 업로드 실패: ${error.message}`);
  return { path, url: supabase.storage.from(CUSTOMER_CHECK_BUCKET).getPublicUrl(path).data.publicUrl };
}

/** 올린 파일 정리 — 뒤 단계가 실패했을 때 (행 없이 파일만 남지 않게) */
export async function removeCheckImages(paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  const { error } = await supabase.storage.from(CUSTOMER_CHECK_BUCKET).remove(paths);
  if (error) console.error('고객 검수 확인 첨부 정리 실패:', error.message, paths);
}

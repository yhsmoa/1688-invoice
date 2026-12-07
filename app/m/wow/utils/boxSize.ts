import type { TFunction } from 'i18next';
import { wowDimsText } from '../../../storage/utils/wowBoxSize';

// ============================================================
// 박스 크기 — 중국 창고 화면에서 보이는 이름
//
//   작업자가 실제 치수를 적은 박스는 그 치수를 보여 준다 (60×50×40 — supabase/storage/023_wow_box_dims.sql).
//   치수가 없는 박스(비닐이거나 로켓이 정해 준 등급 그대로)는 아래처럼 등급의 이름을 보여 준다
//
//   저장되는 값은 로켓(한국)과 같은 극소 · 소 · 중 · 대 · 대2 그대로다 (WOW_BOX_SIZES · app/storage/utils/wowStage.ts).
//   창고에서는 그 이름이 무엇을 가리키는지 헷갈려서, 여기서는 보이는 이름만 실제 포장 이름으로 바꾼다
//     극소 → 비닐 · 소 → 100 이하 박스 · 중 → 120 이하 박스 · 대 → 140 이하 박스 · 대2 → 160 이하 박스
//   · 고르는 목록 · 순서는 WOW_BOX_SIZES 그대로다 (이름만 다르다)
//   · 이 표에 없는 값이 박스에 적혀 있으면 그 값을 그대로 보여 준다
// ============================================================

/** 저장되는 크기 값 → 이름 문구 (locales 의 mobile.wow.size.names.*) */
const SIZE_NAME_KEY: Record<string, string> = {
  극소: 'mobile.wow.size.names.vinyl',
  소: 'mobile.wow.size.names.box100',
  중: 'mobile.wow.size.names.box120',
  대: 'mobile.wow.size.names.box140',
  대2: 'mobile.wow.size.names.box160',
};

/** 화면에 보이는 크기 이름 — 치수가 있으면 치수, 없으면 등급의 이름 (둘 다 없으면 "크기 없음") */
export function boxSizeName(size: string | null | undefined, t: TFunction, dims?: string | null): string {
  if (dims) return wowDimsText(dims);
  if (!size) return t('mobile.wow.size.none');
  const key = SIZE_NAME_KEY[size];
  return key ? t(key) : size;
}

import { WOW_BOX_SIZES } from './wowStage';

// ============================================================
// 와우출고 박스 크기 — 실제 치수와 등급 (서버 · 모바일 · PC 가 같이 쓴다)
//
//   작업자는 실제로 담은 상자를 고른다: 비닐 · 자주 쓰는 치수(lib/boxSize.ts) · 직접 입력(가로x세로x높이 cm)
//   저장되는 값은 둘이다 (supabase/storage/023_wow_box_dims.sql)
//     치수  packed_dims      "60x50x40" — 쉽먼트 V2 의 상자 크기와 같은 모양. 비닐은 치수가 없다 (null)
//     등급  packed_box_size  극소 · 소 · 중 · 대 · 대2 — 로켓(한국)이 쓰는 값. 치수를 적으면 여기서 정한다
//   치수 → 등급: 세 변의 합으로 정한다 (창고에서 부르는 이름 "100 · 120 · 140 · 160 이하 박스" 와 같은 기준)
//     비닐 = 극소 · 100 이하 = 소 · 120 이하 = 중 · 140 이하 = 대 · 그보다 크면 대2 (가장 큰 등급)
//   등급 계산은 서버가 한다 — 화면이 보낸 등급은 치수가 있으면 쓰지 않는다 (parseWowSizeChoice)
// ============================================================

/** 비닐 (상자가 아님 — 치수 없음) 의 등급 */
export const WOW_VINYL_SIZE = '극소';

/** 세 변의 합(cm)이 max 이하면 그 등급 (작은 것부터) */
const SIZE_BY_SUM: readonly { max: number; size: string }[] = [
  { max: 100, size: '소' },
  { max: 120, size: '중' },
  { max: 140, size: '대' },
];
/** 위 어느 것에도 들지 않는 상자 */
const LARGEST_SIZE = '대2';

/** 한 변에 넣을 수 있는 숫자 자릿수 (1 ~ 999 cm) */
export const WOW_DIM_DIGITS = 3;
const DIMS_PATTERN = /^[1-9]\d{0,2}x[1-9]\d{0,2}x[1-9]\d{0,2}$/;
const DIM_PATTERN = /^[1-9]\d{0,2}$/;

/** 고른 크기 — size = 등급 · dims = 실제 치수 (비닐 · 등급만 있는 박스는 null) */
export interface WowSizeChoice {
  size: string;
  dims: string | null;
}

// ============================================================
// 치수
// ============================================================
export const isWowDims = (v: unknown): v is string => typeof v === 'string' && DIMS_PATTERN.test(v);

/** 한 변의 값으로 쓸 수 있는가 (1 ~ 999) */
export const isWowDim = (v: string): boolean => DIM_PATTERN.test(v);

/** "60x50x40" → ['60', '50', '40'] (없으면 빈 칸 셋) */
export const splitWowDims = (dims: string | null | undefined): string[] => {
  const parts = (dims ?? '').split('x');
  return [parts[0] ?? '', parts[1] ?? '', parts[2] ?? ''];
};

export const joinWowDims = (parts: readonly string[]): string => parts.join('x');

/** 화면에 보이는 치수 — "60×50×40" */
export const wowDimsText = (dims: string): string => dims.replace(/x/g, '×');

// ============================================================
// 치수 → 등급
// ============================================================
export function wowSizeOfDims(dims: string): string {
  const sum = splitWowDims(dims).reduce((s, d) => s + Number(d), 0);
  return SIZE_BY_SUM.find((r) => sum <= r.max)?.size ?? LARGEST_SIZE;
}

export const WOW_VINYL_CHOICE: WowSizeChoice = { size: WOW_VINYL_SIZE, dims: null };

export const wowChoiceOfDims = (dims: string): WowSizeChoice => ({ size: wowSizeOfDims(dims), dims });

// ============================================================
// 화면이 보낸 크기 → 저장할 크기 (서버)
//   box_dims 가 있으면 그 치수 + 계산한 등급 (box_size 는 쓰지 않는다)
//   box_dims 가 없으면 box_size 가 등급 목록에 있어야 한다 (비닐 = 극소 · 예전 화면이 보내던 모양)
//   그 밖에는 null
// ============================================================
export function parseWowSizeChoice(boxSize: unknown, boxDims: unknown): WowSizeChoice | null {
  if (boxDims !== null && boxDims !== undefined) return isWowDims(boxDims) ? wowChoiceOfDims(boxDims) : null;
  return typeof boxSize === 'string' && WOW_BOX_SIZES.includes(boxSize) ? { size: boxSize, dims: null } : null;
}

export const WOW_SIZE_MESSAGE =
  `박스 크기는 가로x세로x높이(cm · 예: 60x50x40) 이거나 ${WOW_BOX_SIZES.join(' / ')} 중 하나여야 합니다.`;

// ============================================================
// 보이는 글 (PC) — 치수가 있으면 치수, 없으면 등급
// ============================================================
export const wowBoxSizeText = (size: string | null | undefined, dims: string | null | undefined): string =>
  (dims ? wowDimsText(dims) : size ?? '');

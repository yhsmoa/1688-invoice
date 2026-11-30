import { pickTemplate } from '../../import-product-v2/utils/printLabels';
import { elementWarning, preloadTemplateAssets } from '../../../lib/labelRender';
import type { LabelData, LabelTemplate } from '../../../lib/labelTypes';
import { fetchLabelTemplates, runLabelPrintJobs } from './labelPrintJobs';

// ============================================================
// 위치 라벨 즉시 출력 — [재고] 의 [위치라벨]
//
//   [라벨 설정] 의 '위치 라벨' 템플릿(label_type = 'location') → 값(loc_code) → TSPL → QZ Tray
//   1. 템플릿: 위치는 창고 공용이라 사업자가 없다 → 공용 기본 → 공용 첫째 (pickTemplate, 사업자 없음)
//   2. 번호 검사: 템플릿의 바코드 · QR 이 그 번호를 찍을 수 있는지 (글자 규격 · 라벨 밖으로 넘침)
//      하나라도 못 찍으면 한 장도 찍지 않는다 — 읽히지 않는 라벨이 선반에 붙는 일을 막는다
//   3. 번호마다 copies 장, 넘겨받은 순서대로
//   바인딩 필드는 lib/labelTypes.ts 의 LOCATION_FIELDS 와 1:1. 양식은 전부 템플릿이 정한다
// ============================================================

/** 위치 라벨 템플릿의 대상 — 위치 라벨은 성인/키즈를 나누지 않는다 (템플릿 기본 대상) */
const LOCATION_AUDIENCE = 'adult' as const;

/** 못 찍는 번호를 안내에 몇 개까지 적을지 */
const UNPRINTABLE_SHOWN = 5;

const toLocationLabelData = (code: string): LabelData => ({ loc_code: code });

// ── 템플릿의 바코드 · QR 이 찍지 못하는 번호 ──
function unprintableCodes(template: LabelTemplate, codes: string[]): string[] {
  const scanElements = template.layout.filter((el) => !el.hidden && (el.type === 'barcode' || el.type === 'qr'));
  return codes.filter((code) => {
    const data = toLocationLabelData(code);
    return scanElements.some((el) => elementWarning(el, template, data) !== null);
  });
}

/**
 * 위치 라벨을 인쇄한다. 인쇄한 장수를 돌려주고, 인쇄하지 못하면 안내 문구로 throw 한다.
 *   (템플릿 없음 · 못 찍는 번호 · 프린터 미지정 · QZ Tray 미실행 — 어느 경우든 한 장도 찍지 않는다)
 */
export async function printLocationLabels(codes: string[], copies: number): Promise<number> {
  if (codes.length === 0) return 0;

  const template = pickTemplate(await fetchLabelTemplates('location'), null, 'location', LOCATION_AUDIENCE);
  if (!template) {
    throw new Error("위치 라벨 템플릿이 없습니다.\n[라벨 설정]에서 종류가 '위치 라벨'인 공용 템플릿을 만들어 주세요.");
  }

  await preloadTemplateAssets(template);
  const bad = unprintableCodes(template, codes);
  if (bad.length > 0) {
    const shown = bad.slice(0, UNPRINTABLE_SHOWN).join(', ');
    const more = bad.length > UNPRINTABLE_SHOWN ? ` 외 ${bad.length - UNPRINTABLE_SHOWN}개` : '';
    throw new Error(
      `"${template.name}" 템플릿으로 바코드를 찍을 수 없는 번호가 있습니다: ${shown}${more}\n` +
      '번호가 너무 길면 [라벨 설정]에서 바코드의 좁은 바 두께를 줄이거나 번호를 짧게 해 주세요.');
  }

  await runLabelPrintJobs(
    [{ template, rows: codes.map((code) => ({ data: toLocationLabelData(code), copies })) }],
    '위치 라벨 인쇄 오류:');
  return codes.length * copies;
}

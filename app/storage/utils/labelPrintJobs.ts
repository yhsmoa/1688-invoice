import { preloadTemplateAssets } from '../../../lib/labelRender';
import type { LabelData, LabelTemplate, LabelType } from '../../../lib/labelTypes';
import { getLocalPrinter, LOCAL_PRINTER_HELP } from '../../../lib/localPrinterMap';
import { printRaw, QZ_NOT_RUNNING } from '../../../lib/qzTray';
import { buildTsplBatch } from '../../../lib/tspl';

// ============================================================
// 재고 화면의 라벨 즉시 출력 — 공용 부분 (와우출고 박스 라벨 · 위치 라벨)
//
//   상품입고의 라벨 출력(import-product-v2/utils/printLabels.ts)과 같은 길이다:
//     [라벨 설정] 템플릿 → 데이터 바인딩 → TSPL → QZ Tray RAW 인쇄
//   · 프린터: "이 템플릿을 이 PC 에서 어떤 프린터로 뽑을지" (lib/localPrinterMap.ts — [라벨 설정] > 프린터 탭)
//     모든 작업의 프린터를 먼저 확인하고 나서 인쇄한다 (반만 찍히는 일 방지)
//   · 인쇄하지 못하면 안내 문구로 throw 한다 — 부르는 화면이 그대로 보여 준다
//   양식(크기 · 글자 · 배치)은 전부 템플릿이 정한다 — 부르는 쪽은 값만 만든다
// ============================================================

/** 템플릿 하나로 찍는 묶음 — 줄마다 라벨 한 종류 (copies 장) */
export interface LabelPrintJob {
  template: LabelTemplate;
  rows: { data: LabelData; copies: number }[];
}

// ── 그 종류의 템플릿 전부 ──
export async function fetchLabelTemplates(labelType: LabelType): Promise<LabelTemplate[]> {
  const res = await fetch(`/api/label-templates?label_type=${labelType}`, { cache: 'no-store' });
  const json = await res.json();
  if (!json.success) throw new Error(json.error || '라벨 템플릿을 불러오지 못했습니다.');
  return (json.data ?? []) as LabelTemplate[];
}

/**
 * 작업들을 인쇄한다 — 프린터를 전부 확인한 뒤 템플릿별로 TSPL 을 만들어 보낸다.
 *   프린터 미지정 · QZ Tray 미실행이면 한 장도 찍지 않고 throw.
 *   errorLabel 은 콘솔에 남기는 오류 이름 (예: '위치 라벨 인쇄 오류:')
 */
export async function runLabelPrintJobs(jobs: LabelPrintJob[], errorLabel: string): Promise<void> {
  // ── 1) 프린터 — 전부 먼저 확인 ──
  const printers = new Map<string, string>();
  for (const { template } of jobs) {
    const printer = getLocalPrinter(template.id);
    if (!printer) {
      throw new Error(`"${template.name}" 템플릿에 이 PC 의 프린터가 지정되지 않았습니다.\n${LOCAL_PRINTER_HELP}`);
    }
    printers.set(template.id, printer);
  }

  // ── 2) TSPL 생성 + QZ 인쇄 (템플릿별) ──
  try {
    for (const { template, rows } of jobs) {
      await preloadTemplateAssets(template);
      await printRaw(printers.get(template.id)!, buildTsplBatch(template, rows));
    }
  } catch (error) {
    console.error(errorLabel, error);
    throw new Error(error instanceof Error ? `${QZ_NOT_RUNNING}\n\n(${error.message})` : QZ_NOT_RUNNING);
  }
}

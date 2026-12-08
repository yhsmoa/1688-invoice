import { NextResponse } from 'next/server';
import ExcelJS from 'exceljs';
import { formatPhone } from './storageShared';

// ============================================================
// 택배 접수 엑셀 — 양식 한 곳 (박스 하나 = 한 행)
//
//   열: 받는사람 · 전화번호1 · 우편번호(빈 칸) · 주소 · 수량(A타입)(= 1) · 상품명1 · 주문번호
//   주문번호 = 택배사 접수 양식의 G열. 와우출고는 "발주번호-박스번호", 넣지 않는 쪽은 빈 칸
//   머리글은 가운데, 박스 행은 맑은 고딕 11 · 왼쪽 · 테두리 · 글자는 텍스트 서식
//   전화번호는 여기서 하이픈을 넣는다 (formatPhone — 대표번호 등 그 밖의 형식은 받은 그대로)
//
//   사용처 — 양식을 바꾸면 두 곳이 같이 바뀐다
//     · 와우출고 [택배엑셀]      app/api/ft/storage/wow/courier
//     · 쉽먼트 V2 [운송장 출력]  app/api/ft/shipment-v2/courier
//   받는 곳 · 상품명에 무엇을 넣는지는 부르는 쪽이 정한다
// ============================================================

/** 엑셀 한 행 = 박스 하나 */
export interface CourierExcelRow {
  receiver: string;
  phone: string;
  address: string;
  /** 상품명1 — 운송장에 찍히는 글 */
  itemName: string;
  /** 주문번호 (G열) — 없으면 빈 칸 */
  orderNo?: string;
}

/** 엑셀 열 — [머리글, 너비, 행 → 값] */
const COLUMNS: readonly [string, number, (row: CourierExcelRow) => string | number][] = [
  ['받는사람', 14, (row) => row.receiver],
  ['전화번호1', 16, (row) => formatPhone(row.phone)],
  ['우편번호', 10, () => ''],
  ['주소', 52, (row) => row.address],
  ['수량(A타입)', 12, () => 1],
  ['상품명1', 47, (row) => row.itemName],
  ['주문번호', 16, (row) => row.orderNo ?? ''],
];

const THIN = { style: 'thin', color: { argb: 'FF000000' } } as const;

/** 행 목록 → 엑셀 파일 응답. asciiFileName = 응답 머리글의 파일 이름 (화면이 내려받을 때 이름을 따로 붙인다) */
export async function courierExcelResponse(rows: CourierExcelRow[], asciiFileName: string): Promise<NextResponse> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Sheet1');
  sheet.columns = COLUMNS.map(([, width]) => ({ width }));

  // ── 머리글 (가운데) ──
  sheet.addRow(COLUMNS.map(([header]) => header)).eachCell((cell) => {
    cell.alignment = { horizontal: 'center' };
  });

  // ── 박스 행 (테두리 · 왼쪽 · 텍스트) ──
  for (const row of rows) {
    sheet.addRow(COLUMNS.map(([, , valueOf]) => valueOf(row))).eachCell({ includeEmpty: true }, (cell) => {
      cell.font = { name: '맑은 고딕', size: 11 };
      cell.alignment = { horizontal: 'left' };
      cell.border = { top: THIN, bottom: THIN, left: THIN, right: THIN };
      if (typeof cell.value === 'string') cell.numFmt = '@';
    });
  }

  return new NextResponse(Buffer.from(await workbook.xlsx.writeBuffer()), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${asciiFileName}"`,
      'Cache-Control': 'no-store',
    },
  });
}

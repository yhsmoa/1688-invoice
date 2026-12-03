import { NextRequest, NextResponse } from 'next/server';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { supabase } from '../../../../../lib/supabase';
import { fail, serverError, fetchIn } from '../../storage/storageShared';

export const dynamic = 'force-dynamic';

// ============================================================
// 쉽먼트 V2 [부착문서] — 고객이 [출고지 등록] 으로 올린 부착문서 PDF 를 박스 순서대로 모아 내려준다
//
//   POST { box_ids: string[] }          (ft_box_info.id — 화면이 박스코드 순으로 보낸다)
//     박스 하나 = PDF 한 장 (ft_box_info.dest_reg_id 의 PDF 에서 dest_doc_page 번째 장).
//     받은 순서대로 한 PDF 로 합치고, 장마다 오른쪽 아래에 마킹번호(박스코드)를 찍는다
//       — 어느 박스에 붙일 장인지 문서만 보고 알 수 있게.
//     부착문서가 없는 박스는 건너뛴다. 하나도 없으면 404
//     부착문서가 등록됐는데 PDF 에 그 장이 없으면(파일이 없어졌거나 장 수가 다름) 빠뜨린 채 내려주지 않고 409
//
//   · PDF 는 private 버킷 box-docs — 등록 한 건에 파일 하나라 같은 파일은 한 번만 받는다
//   · 마킹번호 자리는 와우출고 서류의 순서 배지(app/api/ft/storage/wow/docs)와 같은 오른쪽 아래 · 가장자리 14pt
//     자리는 화면에 보이는 영역(CropBox) 기준. 쿠팡 부착문서는 돌려 놓지 않은 쪽(rotation 0)이다 (2026-12-03 A4 595×842 확인)
//   (supabase/shipment/005_box_destinations.sql)
// ============================================================

const BUCKET = 'box-docs';
const MAX_BOXES = 500;
const DOWNLOAD_CONCURRENCY = 8;

interface BoxDocRow { id: string; box_code: string | null; dest_reg_id: string | null; dest_doc_page: number | null }
interface RegRow { id: string; doc_path: string | null }

// ── 마킹번호 표시 (pt) ──
/** 쪽 가장자리에서 띄우는 거리 · 글자 둘레 여백 */
const STAMP_MARGIN = 14;
const STAMP_PAD_X = 10;
const STAMP_PAD_Y = 8;
const STAMP_FONT_SIZE = 22;
/** Helvetica Bold 대문자 · 숫자의 높이 = 글자 크기의 0.72 (세로 가운데 맞춤용) */
const GLYPH_HEIGHT_RATIO = 0.72;

/** 기본 글꼴(Helvetica)이 찍을 수 있는 글자만 남긴다 — 박스코드는 영문 · 숫자 · '-' 다 */
const stampText = (code: string) => code.replace(/[^\x20-\x7E]/g, '?');

function drawMarkingStamp(page: PDFPage, code: string, font: PDFFont) {
  const text = stampText(code);
  // 화면에 보이는 영역 — CropBox 가 없으면 pdf-lib 가 MediaBox 를 돌려준다
  const box = page.getCropBox();
  const textWidth = font.widthOfTextAtSize(text, STAMP_FONT_SIZE);
  const glyphHeight = STAMP_FONT_SIZE * GLYPH_HEIGHT_RATIO;
  const width = textWidth + STAMP_PAD_X * 2;
  const height = glyphHeight + STAMP_PAD_Y * 2;
  const x = box.x + box.width - STAMP_MARGIN - width;
  const y = box.y + STAMP_MARGIN;

  page.drawRectangle({ x, y, width, height, color: rgb(0, 0, 0) });
  page.drawText(text, {
    x: x + STAMP_PAD_X,
    y: y + STAMP_PAD_Y,
    size: STAMP_FONT_SIZE,
    font,
    color: rgb(1, 1, 1),
  });
}

export async function POST(request: NextRequest) {
  try {
    const { box_ids } = await request.json();
    const ids = Array.isArray(box_ids)
      ? Array.from(new Set(box_ids.filter((v): v is string => typeof v === 'string' && !!v)))
      : [];
    if (ids.length === 0) return fail('box_ids 가 필요합니다.');
    if (ids.length > MAX_BOXES) return fail(`한 번에 ${MAX_BOXES}박스까지 받을 수 있습니다.`);

    // ── 박스 → (PDF 경로, 장) — 받은 순서대로 ──
    const boxes = await fetchIn<BoxDocRow>('ft_box_info', 'id, box_code, dest_reg_id, dest_doc_page', 'id', ids);
    const regs = await fetchIn<RegRow>(
      'ft_box_dest_regs', 'id, doc_path', 'id',
      boxes.map((b) => b.dest_reg_id).filter((v): v is string => !!v));
    const boxById = new Map(boxes.map((b) => [b.id, b]));
    const pathByReg = new Map(regs.map((r) => [r.id, r.doc_path]));

    const targets: { path: string; pageIndex: number; code: string }[] = [];
    for (const id of ids) {
      const box = boxById.get(id);
      const path = box?.dest_reg_id ? pathByReg.get(box.dest_reg_id) : null;
      if (box && path && box.dest_doc_page) {
        targets.push({ path, pageIndex: box.dest_doc_page - 1, code: box.box_code ?? '' });
      }
    }
    if (targets.length === 0) return fail('등록된 부착문서가 없습니다.', 404);

    // ── 파일 내려받기 (같은 파일은 한 번, 몇 개씩 나눠서) ──
    const paths = Array.from(new Set(targets.map((t) => t.path)));
    const fileByPath = new Map<string, ArrayBuffer>();
    for (let i = 0; i < paths.length; i += DOWNLOAD_CONCURRENCY) {
      await Promise.all(paths.slice(i, i + DOWNLOAD_CONCURRENCY).map(async (path) => {
        const { data, error } = await supabase.storage.from(BUCKET).download(path);
        if (error) throw error;
        fileByPath.set(path, await data.arrayBuffer());
      }));
    }

    // ── 파일마다 필요한 장을 한 번에 복사 (글꼴 등 공통 자원을 한 번만 싣는다) → 박스 순서대로 붙이기 ──
    const merged = await PDFDocument.create();
    const stampFont = await merged.embedFont(StandardFonts.HelveticaBold);
    const pageByTarget = new Map<string, PDFPage>();
    const targetKey = (path: string, pageIndex: number) => `${path}#${pageIndex}`;
    const missing: string[] = [];

    for (const path of paths) {
      const src = await PDFDocument.load(fileByPath.get(path)!);
      const pageCount = src.getPageCount();
      const ofFile = targets.filter((t) => t.path === path);
      missing.push(...ofFile.filter((t) => t.pageIndex >= pageCount).map((t) => t.code));
      const wanted = Array.from(new Set(ofFile.filter((t) => t.pageIndex < pageCount).map((t) => t.pageIndex)));
      const copied = await merged.copyPages(src, wanted);
      wanted.forEach((pageIndex, i) => pageByTarget.set(targetKey(path, pageIndex), copied[i]));
    }
    // 등록은 됐는데 장이 없는 박스 — 빠진 채로 뽑으면 붙일 문서가 모자란 줄 모른다
    if (missing.length > 0) {
      return fail(`부착문서 PDF 에 이 박스의 장이 없습니다: ${missing.sort().join(', ')}. 고객에게 다시 등록을 요청해 주세요.`, 409);
    }

    for (const target of targets) {
      const key = targetKey(target.path, target.pageIndex);
      const page = pageByTarget.get(key);
      if (!page) continue;
      // 한 장은 한 박스의 것 — 같은 장을 두 번 붙이지 않는다
      pageByTarget.delete(key);
      merged.addPage(page);
      if (target.code) drawMarkingStamp(page, target.code, stampFont);
    }

    return new NextResponse(Buffer.from(await merged.save()), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="attach-docs.pdf"',
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    return serverError('부착문서 모아 받기', error);
  }
}

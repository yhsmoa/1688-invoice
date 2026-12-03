-- ============================================================
-- 017 — 쿠팡 상품(ft_cp_item)을 바코드로 찾는 색인
--
--   쉽먼트 V2 (/api/ft/shipment-v2) 가 바코드 200개씩 option_id 를 찾는다 (barcode = ANY(...))
--   색인이 없어 매번 표 전체(2026-12 기준 약 11.7만 행)를 훑었다 — 200개 한 번에 약 1.8초
--     → anon 제한 시간(3초)에 가까워 상품이 늘면 "statement timeout" 으로 끊긴다
--   바코드가 빈 행은 찾을 일이 없어 담지 않는다
-- ============================================================

CREATE INDEX IF NOT EXISTS ft_cp_item_barcode_idx
  ON public.ft_cp_item (barcode)
  WHERE barcode IS NOT NULL;

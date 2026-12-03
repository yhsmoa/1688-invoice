-- ============================================================
-- 016 — 출고 기록(ft_fulfillment_outbounds)을 마킹 상자(box_info_id)로 찾는 색인
--
--   ft_wow_order_state 는 위해 박스마다 "그 마킹 상자의 PACKED 기록이 모두 쉽먼트에 실렸나"를 본다
--   색인이 없어 박스마다 출고 기록 전체(2026-12 기준 약 3.6만 행)를 훑었다
--     → 로켓 [와우출고 끌어오기] 가 anon 제한 시간(3초)을 넘겨 "statement timeout" 으로 실패
--   마킹 상자가 있는 행만 담는다 (대부분의 행은 box_info_id 가 비어 있다)
-- ============================================================

CREATE INDEX IF NOT EXISTS ft_fulfillment_outbounds_box_info_idx
  ON public.ft_fulfillment_outbounds (box_info_id, type)
  WHERE box_info_id IS NOT NULL;

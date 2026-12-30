-- ============================================================
-- 024_storage_request_pick.sql — 고객 쉽먼트 요청 하나를 박스에 담기 (모바일 [다이렉트 X 출고 작업] · /m/direct)
--   앞 단계: supabase/storage/003_stock_type.sql (요청 표) · 010_wow_flow.sql (ft_storage_pick_to_shipment)
--
-- 왜
--   ft_storage_pick_to_shipment 는 "상품을 꺼낸다" 는 함수라 요청이 이미 처리됐는지 보지 않는다.
--   요청 목록을 보고 담는 화면에서 그대로 쓰면, 두 사람이 같은 요청을 담거나 연결이 끊겨 다시 눌렀을 때
--   재고가 두 번 빠진다 → 요청이 아직 미처리인지를 상품 잠금 안에서 확인하고 담는다.
--
-- 규칙
--   · 미처리(REQUESTED) 요청만 담을 수 있다                       → REQUEST_NOT_OPEN
--   · 요청 수량보다 많이 담을 수 없다. 적게 담아도 요청은 끝난다    → REQUEST_OVER_QTY
--   · 타입은 요청에 적힌 값을 쓴다 (화면이 보내지 않는다). 박스 타입이 다르면 거절한다 (PICK_BOX_TYPE_MISMATCH)
--   · 그 밖의 검사 · 원장 · 포장 행 · 요청 처리완료는 ft_storage_pick_to_shipment 가 그대로 한다
--
-- 잠금: 상품 잠금(ft_storage:<product_id>) — 안에서 부르는 함수와 같은 잠금이라 한 트랜잭션에서 다시 잡아도 된다
-- 권한: 서버만 부른다 (service_role) · 건수 (2026-12-30): ft_storage_requests 6
--
-- 적용 상태: 운영 DB(mkcxpkblohioqboemmah) 적용 (2026-12-30)
-- ============================================================
CREATE OR REPLACE FUNCTION public.ft_storage_request_pick(
  p_request_id    uuid,
  p_order_item_id uuid,
  p_picks         jsonb,
  p_box_info_id   uuid,
  p_operator_name text
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_req   ft_storage_requests%ROWTYPE;
  v_total int;
BEGIN
  -- ── 상품 잠금 → 잠근 뒤의 요청 상태를 다시 읽는다 ──
  SELECT * INTO v_req FROM ft_storage_requests WHERE id = p_request_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'REQUEST_NOT_OPEN';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('ft_storage:' || v_req.product_id::text));

  SELECT * INTO v_req FROM ft_storage_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND OR v_req.status <> 'REQUESTED' THEN
    RAISE EXCEPTION 'REQUEST_NOT_OPEN';
  END IF;

  -- ── 수량 (위치별 수량 · 재고 검사는 아래 함수가 한다) ──
  IF p_picks IS NULL OR jsonb_typeof(p_picks) <> 'array' THEN
    RAISE EXCEPTION 'PICK_INVALID_QTY';
  END IF;
  SELECT COALESCE(SUM((e->>'qty')::int), 0) INTO v_total FROM jsonb_array_elements(p_picks) e;
  IF v_total > v_req.qty THEN
    RAISE EXCEPTION 'REQUEST_OVER_QTY';
  END IF;

  RETURN ft_storage_pick_to_shipment(
    v_req.user_id, v_req.product_id, p_order_item_id, p_picks, p_box_info_id, p_operator_name, false,
    v_req.shipment_type, v_req.coupang_shipment_size, v_req.personal_order_no
  );
END;
$$;

COMMENT ON FUNCTION public.ft_storage_request_pick(uuid, uuid, jsonb, uuid, text) IS
  '고객 쉽먼트 요청 하나를 박스에 담는다 — 미처리 요청일 때만 (같은 요청을 두 번 담지 않게). 담기는 ft_storage_pick_to_shipment 가 한다';

REVOKE ALL ON FUNCTION public.ft_storage_request_pick(uuid, uuid, jsonb, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ft_storage_request_pick(uuid, uuid, jsonb, uuid, text) TO service_role;

-- ============================================================
-- 입출고 이력 조회에 "배치(선반 재고)" 수량 추가 — 주문현황 V2 · 상품입고 V2/V3 의 [배치] 열
--   앞 단계: supabase/perf/001_lookup_rpcs.sql · supabase/storage/001_storage.sql
--
-- 배경 (2026-12-11)
--   보관(S) 상품은 입고 뒤 재고 선반에 배치된다. 주문 한 줄의 수량이 지금 어디 있는지
--   (미입고 · 입고 · 배치 · 포장 · 출고 · 취소)를 표에서 다 볼 수 있어야 하는데 "선반에 있는 수량" 열이 없었다.
--
-- 바뀌는 것 (ft_fulfillments_lookup 하나 — 인자는 그대로, 반환에 'shelf' 키 추가)
--   'shelf' : [{ product_id, qty }]  — 그 사업자의 상품별 선반 재고 합 (재고 원장 ft_storage_movements 의 delta 합, 0 은 뺀다)
--     · 뷰 ft_storage_balance(위치별 잔량)의 상품 합과 같은 값이다
--     · outbound 와 같은 조건(p_product_ids + p_user_id)일 때만 채운다. 아니면 빈 배열
--   'inbound' · 'outbound' 는 그대로다. 먼저 적용해도 그때 운영 중인 화면은 'shelf' 를 읽지 않아 영향이 없다.
--
-- 건수 (2026-12-11): ft_storage_movements 1,863행 — 색인 ft_storage_movements_balance_idx (user_id, product_id, location_id)
-- 적용: 2026-12-11 (운영 DB mkcxpkblohioqboemmah) — 적용 뒤 BR 진행중 전체로 불러 확인:
--   shelf 527상품 · 합 5,962개 = 뷰 ft_storage_balance 의 합과 같음 · product_ids 없이 부르면 빈 배열
-- ============================================================

CREATE OR REPLACE FUNCTION public.ft_fulfillments_lookup(
  p_order_item_ids uuid[],
  p_product_ids    uuid[] DEFAULT NULL,
  p_user_id        uuid   DEFAULT NULL
)
RETURNS json
LANGUAGE sql
STABLE
AS $$
  SELECT json_build_object(
    'inbound', COALESCE((
      SELECT json_agg(json_build_object(
        'id', i.id, 'order_item_id', i.order_item_id, 'quantity', i.quantity, 'type', i.type,
        'created_at', i.created_at, 'operator_name', i.operator_name, 'product_id', i.product_id))
      FROM public.ft_fulfillment_inbounds i
      WHERE i.order_item_id = ANY (p_order_item_ids)
    ), '[]'::json),
    'outbound', COALESCE((
      SELECT json_agg(json_build_object(
        'id', o.id, 'order_item_id', o.order_item_id, 'quantity', o.quantity, 'type', o.type,
        'created_at', o.created_at, 'operator_name', o.operator_name, 'product_id', o.product_id,
        'shipment_id', o.shipment_id))
      FROM public.ft_fulfillment_outbounds o
      WHERE CASE
        WHEN p_product_ids IS NOT NULL AND cardinality(p_product_ids) > 0 AND p_user_id IS NOT NULL
          THEN o.product_id = ANY (p_product_ids) AND o.user_id = p_user_id
        ELSE o.order_item_id = ANY (p_order_item_ids)
      END
    ), '[]'::json),
    -- 배치(선반 재고) — 상품별 합. 재고 원장이 유일한 출처다
    'shelf', COALESCE((
      SELECT json_agg(json_build_object('product_id', s.product_id, 'qty', s.qty))
      FROM (
        SELECT m.product_id, SUM(m.delta)::int AS qty
          FROM public.ft_storage_movements m
         WHERE p_product_ids IS NOT NULL AND cardinality(p_product_ids) > 0 AND p_user_id IS NOT NULL
           AND m.user_id = p_user_id AND m.product_id = ANY (p_product_ids)
         GROUP BY m.product_id
        HAVING SUM(m.delta) <> 0
      ) s
    ), '[]'::json)
  )
$$;

REVOKE ALL ON FUNCTION public.ft_fulfillments_lookup(uuid[], uuid[], uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ft_fulfillments_lookup(uuid[], uuid[], uuid) TO service_role;

-- ── 롤백 ──
--   supabase/perf/001_lookup_rpcs.sql 의 ft_fulfillments_lookup 을 다시 실행 ('shelf' 키가 빠진다)

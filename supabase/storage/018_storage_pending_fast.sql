-- ============================================================
-- 018 — ft_storage_pending_lines(입고 대기 줄) 속도
--
--   계산은 그대로다 (결과가 같은지 바꾸기 전후로 견줘 봄). 바뀐 것은 sets · ledger · packed · consumed 에
--   MATERIALIZED 를 붙인 것뿐이다
--   왜: 플래너가 이 합계들을 줄 수를 적게 짐작해 "줄마다 합계를 다시 계산"하는 계획을 골랐다
--     (입고 줄 600개 × 상품 600개 → 출고 기록 색인 조회 37만 번). 대기 줄이 늘면 제곱으로 느려진다
--     2026-12 기준 2.2초(anon 제한 3초에 가까움) → 0.2초
--   MATERIALIZED = 그 합계를 한 번만 계산해 두고 쓴다
-- ============================================================

CREATE OR REPLACE FUNCTION public.ft_storage_pending_lines(p_user_id uuid, p_product_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(product_id uuid, inbound_id uuid, order_item_id uuid, arrived_at timestamp with time zone, operator_name text, line_qty integer, line_unplaced integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH products AS (
    SELECT DISTINCT oi.product_id
      FROM ft_order_items oi
     WHERE oi.user_id = p_user_id
       AND oi.arrival_route = 'STOCK'
       AND oi.product_id IS NOT NULL
       AND oi.status IS DISTINCT FROM 'DONE'
       AND (p_product_id IS NULL OR oi.product_id = p_product_id)
  ),
  sib AS (
    SELECT oi.product_id, oi.id AS order_item_id
      FROM ft_order_items oi
      JOIN products p ON p.product_id = oi.product_id
     WHERE oi.user_id = p_user_id
  ),
  arr AS (
    SELECT s.product_id, f.id, f.order_item_id, f.created_at, f.operator_name, f.quantity
      FROM ft_fulfillment_inbounds f
      JOIN sib s ON s.order_item_id = f.order_item_id
     WHERE f.type = 'ARRIVAL'
  ),
  per_sib AS (
    SELECT s.product_id, s.order_item_id,
           COALESCE(SUM(f.quantity) FILTER (WHERE f.type = 'ARRIVAL'), 0) AS a,
           COALESCE(SUM(f.quantity) FILTER (WHERE f.type = 'RETURN'), 0)  AS r
      FROM sib s
      LEFT JOIN ft_fulfillment_inbounds f ON f.order_item_id = s.order_item_id
     GROUP BY s.product_id, s.order_item_id
  ),
  sets AS MATERIALIZED (
    SELECT product_id, MIN(a) AS sets_arrived, MIN(a - r) AS sets_net
      FROM per_sib GROUP BY product_id
  ),
  ledger AS MATERIALIZED (
    SELECT m.product_id,
           COALESCE(SUM(m.quantity) FILTER (WHERE m.kind = 'PUTAWAY'), 0) AS placed,
           COALESCE(SUM(m.quantity) FILTER (WHERE m.kind = 'PICK'), 0)
             - COALESCE(SUM(m.quantity) FILTER (WHERE m.kind = 'UNPACK'), 0) AS net_picked
      FROM ft_storage_movements m
      JOIN products p ON p.product_id = m.product_id
     WHERE m.user_id = p_user_id
     GROUP BY m.product_id
  ),
  packed AS MATERIALIZED (
    SELECT o.product_id, COALESCE(SUM(o.quantity), 0) AS packed
      FROM ft_fulfillment_outbounds o
      JOIN products p ON p.product_id = o.product_id
     WHERE o.user_id = p_user_id AND o.type = 'PACKED'
     GROUP BY o.product_id
  ),
  consumed AS MATERIALIZED (
    SELECT s.product_id,
           COALESCE(l.placed, 0)
           + (COALESCE(pk.packed, 0) - COALESCE(l.net_picked, 0))
           + (s.sets_arrived - s.sets_net)
             AS qty
      FROM sets s
      LEFT JOIN ledger l  ON l.product_id  = s.product_id
      LEFT JOIN packed pk ON pk.product_id = s.product_id
  ),
  events AS (
    SELECT a.product_id, a.id, a.order_item_id, a.created_at, a.operator_name,
           (SELECT MIN(cum) FROM (
              SELECT COALESCE(SUM(a2.quantity), 0) AS cum
                FROM sib s2
                LEFT JOIN arr a2
                  ON a2.order_item_id = s2.order_item_id
                 AND (a2.created_at, a2.id) <= (a.created_at, a.id)
               WHERE s2.product_id = a.product_id
               GROUP BY s2.order_item_id
            ) c) AS complete_at
      FROM arr a
  ),
  lines AS (
    SELECT e.*,
           (e.complete_at - COALESCE(LAG(e.complete_at) OVER w, 0))::int AS line_qty
      FROM events e
    WINDOW w AS (PARTITION BY e.product_id ORDER BY e.created_at, e.id)
  ),
  fifo AS (
    SELECT l.*,
           SUM(l.line_qty) OVER (PARTITION BY l.product_id ORDER BY l.created_at, l.id) AS cum_qty
      FROM lines l
     WHERE l.line_qty > 0
  )
  SELECT f.product_id, f.id, f.order_item_id, f.created_at, f.operator_name,
         f.line_qty,
         GREATEST(0, LEAST(f.line_qty, f.cum_qty - c.qty))::int
    FROM fifo f
    JOIN consumed c ON c.product_id = f.product_id
   ORDER BY f.created_at, f.id;
$function$;

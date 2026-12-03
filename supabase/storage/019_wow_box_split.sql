-- ============================================================
-- 019_wow_box_split.sql — 와우출고 박스 나누기 (모바일 /m/wow [박스 나누기])
--
-- 왜
--   담다가 박스에 다 안 들어가면, 지금 카드의 나머지와 뒤 카드들을 같은 발주서의 새 박스로 넘겨야 한다.
--   박스 번호는 로켓(immongRK_scan)이 정한다 — 한국 박스와 번호를 같이 쓰기 때문이다.
--   그래서 1688 은 로켓에 요청하고, 로켓이 아래 함수로 구매 DB 를 바꾼 뒤 자기 박스(rk_ship_boxes)를 맞춘다.
--
-- 두 DB 사이의 순서 (로켓 routes/rkWowSplit.js 가 발주서별로 줄 세운 안에서 한다)
--   1) ft_wow_box_split_begin   나눔 기록을 남긴다 (새 박스 번호 포함 · 아직 아무것도 바꾸지 않는다)
--   2) 로켓: 그 번호로 빈 위해 박스를 만든다 (번호 선점 — 한국 박스와 겹치지 않게)
--   3) ft_wow_box_split_commit  구매 DB 를 바꾼다 (한 번에 전부 · 거절이면 아무것도 바뀌지 않는다)
--   4) 로켓: 위해 박스 줄을 결과(moves · from_lines)대로 쓴다
--   5) ft_wow_box_split_done    끝
--   어디서 끊겨도 기록이 "안 끝남"(rk_done_at IS NULL)으로 남아, 다음에 로켓이 이어서 끝낸다:
--     · 확정 전(3 이전)에 끊김  → ft_wow_box_split_abort 로 취소하고 선점한 빈 박스를 지운다
--     · 확정 뒤(3 이후)에 끊김  → 4 · 5 를 다시 한다 (4 는 몇 번을 해도 같은 결과)
--   확정했는데 로켓이 아직 못 맞춘 발주서는 ft_wow_sync_order 가 거절한다(WOW_SPLIT_PENDING)
--     — 로켓의 옛 상태가 나눈 결과를 덮어쓰지 못하게. 로켓은 이 거절을 받으면 먼저 4 · 5 를 하고 다시 보낸다.
--
-- 나누는 규칙 (ft_wow_box_split_commit)
--   · 담기 전 박스만 (작업완료 · 발주취소 · 부착문서/동봉문서가 있는 박스는 거절)
--   · 카드(박스 × 상품 × 선반) 단위로 옮긴다 — 선반에 잡아 둔 수량과 "찾음" 표시가 그대로 따라간다
--       전부 옮기는 카드   : 그 줄(ft_wow_finds)을 새 박스로 옮긴다 (표시 · 메모 포함)
--       일부만 옮기는 카드 : 원래 박스에는 남길 수량, 새 박스에는 옮긴 수량. 찾았다고 표시한 수량은 남길 수량을 넘는 만큼 새 박스로 간다
--   · 원래 박스에는 상품이 1개 이상 남아야 한다
--   · 보낸 카드의 몫(plan_qty)이 저장된 값과 다르면 거절 → 화면 새로고침 (WOW_INVALID_INPUT)
--
-- ft_wow_sync_order 보강 (같은 파일에서 다시 정의)
--   · 나눔 확정 뒤 로켓 반영 전이면 거절 (WOW_SPLIT_PENDING)
--   · 같은 (박스, 바코드) 줄은 전에 잡혀 있던 상품에 먼저 다시 넣는다 (재고로 받쳐지는 만큼만).
--     바코드 하나에 상품이 여럿일 때(같은 상품을 여러 번 주문) 예전에는 보낼 때마다 "먼저 넣은 상품부터" 다시 나눠서,
--     박스가 늘거나 줄면 다른 박스의 상품까지 바뀌고 그 박스의 "찾음" 표시가 지워질 수 있었다.
--     이제 줄이 그대로면 배정도 그대로다. 새로 생기거나 늘어난 수량만 예전 규칙(먼저 넣은 상품부터)으로 잡는다.
--
-- 건수 (2026-12-04): ft_wow_boxes 182 · ft_wow_items 694 · ft_wow_finds 495 · 바코드 하나에 상품이 여럿인 줄 92
-- 권한: 로켓은 구매 DB 를 anon 키로 쓴다(기존 방식) → 로켓이 부르는 함수는 SECURITY DEFINER + anon 실행 허용.
--       표는 직접 읽고 쓰지 못한다 (함수로만)
-- ============================================================

-- ============================================================
-- 1) 나눔 기록
--   moves      새 박스의 줄      [{ barcode, qty }]   (확정 때 채운다)
--   from_lines 나눈 뒤 원래 박스 [{ barcode, qty }]   (확정 때 채운다)
--   상태: 시작(전부 NULL) → 확정(committed_at) 또는 취소(aborted_at) → 로켓이 끝냄(rk_done_at)
--   한 발주서에 안 끝난 나눔은 하나뿐이다
-- ============================================================
CREATE TABLE IF NOT EXISTS public.ft_wow_box_splits (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL,
  order_number  text NOT NULL,
  from_box_no   int  NOT NULL CHECK (from_box_no > 0),
  new_box_no    int  NOT NULL CHECK (new_box_no > 0),
  box_size      text NOT NULL,
  operator_name text,
  moves         jsonb,
  from_lines    jsonb,
  created_at    timestamptz NOT NULL DEFAULT now(),
  committed_at  timestamptz,
  aborted_at    timestamptz,
  rk_done_at    timestamptz,
  CONSTRAINT ft_wow_box_splits_boxes_chk CHECK (new_box_no <> from_box_no),
  CONSTRAINT ft_wow_box_splits_state_chk CHECK (
    NOT (committed_at IS NOT NULL AND aborted_at IS NOT NULL)
    AND (committed_at IS NULL) = (moves IS NULL)
    AND (committed_at IS NULL) = (from_lines IS NULL)
    AND (rk_done_at IS NULL OR committed_at IS NOT NULL OR aborted_at IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS ft_wow_box_splits_open_uniq
  ON public.ft_wow_box_splits (user_id, order_number) WHERE rk_done_at IS NULL;
CREATE INDEX IF NOT EXISTS ft_wow_box_splits_order_idx
  ON public.ft_wow_box_splits (user_id, order_number, created_at);

ALTER TABLE public.ft_wow_box_splits DISABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ft_wow_box_splits FROM anon, authenticated;

-- ============================================================
-- 2) 나눌 박스 확인 — 박스 행을 잠그고 돌려준다 (발주서 잠금 안에서 부른다)
--   없음 · 발주취소 · 작업완료 · 서류 있음이면 거절
-- ============================================================
CREATE OR REPLACE FUNCTION public.ft_wow_box_split_source(p_user_id uuid, p_order_number text, p_box_no int)
RETURNS public.ft_wow_boxes
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_box ft_wow_boxes%ROWTYPE;
BEGIN
  SELECT * INTO v_box FROM ft_wow_boxes
   WHERE user_id = p_user_id AND order_number = p_order_number AND box_no = p_box_no
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'WOW_BOX_NOT_FOUND';
  END IF;
  IF v_box.cancelled_at IS NOT NULL THEN
    RAISE EXCEPTION 'WOW_BOX_CANCELLED';
  END IF;
  IF v_box.picked_at IS NOT NULL THEN
    RAISE EXCEPTION 'WOW_BOX_ALREADY_PICKED';
  END IF;
  IF v_box.label_path IS NOT NULL OR v_box.manifest_path IS NOT NULL THEN
    RAISE EXCEPTION 'WOW_SPLIT_DOCS';
  END IF;
  RETURN v_box;
END;
$$;

-- ============================================================
-- 3) 시작 — 나눔 기록을 남긴다 (로켓이 새 박스 번호를 선점하기 전에 부른다)
--   아직 아무것도 바꾸지 않는다. 안 끝난 나눔이 있으면 거절(WOW_SPLIT_PENDING)
--   → { split_id }
-- ============================================================
CREATE OR REPLACE FUNCTION public.ft_wow_box_split_begin(
  p_user_id       uuid,
  p_order_number  text,
  p_from_box_no   int,
  p_new_box_no    int,
  p_box_size      text,
  p_operator_name text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order text := NULLIF(trim(COALESCE(p_order_number, '')), '');
  v_size  text := NULLIF(trim(COALESCE(p_box_size, '')), '');
  v_id    uuid;
BEGIN
  IF p_user_id IS NULL OR v_order IS NULL OR v_size IS NULL
     OR COALESCE(p_from_box_no, 0) <= 0 OR COALESCE(p_new_box_no, 0) <= 0 OR p_from_box_no = p_new_box_no THEN
    RAISE EXCEPTION 'WOW_INVALID_INPUT';
  END IF;

  PERFORM ft_wow_lock(p_user_id, v_order, '{}'::uuid[]);

  IF EXISTS (SELECT 1 FROM ft_wow_box_splits
              WHERE user_id = p_user_id AND order_number = v_order AND rk_done_at IS NULL) THEN
    RAISE EXCEPTION 'WOW_SPLIT_PENDING';
  END IF;
  PERFORM ft_wow_box_split_source(p_user_id, v_order, p_from_box_no);
  -- 새 번호가 구매 DB 에 남아 있으면(예: 로켓이 아직 빼지 않은 발주취소 박스) 쓸 수 없다
  IF EXISTS (SELECT 1 FROM ft_wow_boxes
              WHERE user_id = p_user_id AND order_number = v_order AND box_no = p_new_box_no) THEN
    RAISE EXCEPTION 'WOW_SPLIT_BOX_EXISTS';
  END IF;

  INSERT INTO ft_wow_box_splits (user_id, order_number, from_box_no, new_box_no, box_size, operator_name)
  VALUES (p_user_id, v_order, p_from_box_no, p_new_box_no, v_size, NULLIF(trim(COALESCE(p_operator_name, '')), ''))
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('split_id', v_id);
END;
$$;

-- ============================================================
-- 4) 확정 — 구매 DB 를 나눈다 (전부 되거나 전부 안 된다)
--   p_expect_lines : 로켓이 가진 원래 박스의 줄 [{ barcode, qty }] — 구매 DB 와 다르면 거절(WOW_SPLIT_STALE)
--   p_cards        : 옮길 카드 [{ product_id, location_id, plan_qty(저장된 몫), move_qty(옮길 수량 1 ~ plan_qty) }]
--   p_box_total    : 나눈 뒤 그 발주서의 총 박스 수 (박스 라벨 · 택배엑셀의 "총 M박스")
--   → { split_id, new_box_id, new_box_no, moves:[{barcode, qty}], from_lines:[{barcode, qty}] }
-- ============================================================
CREATE OR REPLACE FUNCTION public.ft_wow_box_split_commit(
  p_split_id     uuid,
  p_expect_lines jsonb,
  p_cards        jsonb,
  p_box_total    int DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sp         ft_wow_box_splits%ROWTYPE;
  v_from       ft_wow_boxes%ROWTYPE;
  v_from_id    uuid;
  v_new_id     uuid;
  v_ok         boolean;
  v_card       record;
  v_find       ft_wow_finds%ROWTYPE;
  v_keep       int;
  v_pid        uuid;
  v_moves      jsonb;
  v_from_lines jsonb;
BEGIN
  -- ── 입력 검증 (형 변환 실패도 같은 코드) ──
  IF p_split_id IS NULL
     OR jsonb_typeof(COALESCE(p_expect_lines, 'null')) <> 'array'
     OR jsonb_typeof(COALESCE(p_cards, 'null')) <> 'array'
     OR (p_box_total IS NOT NULL AND p_box_total <= 0) THEN
    RAISE EXCEPTION 'WOW_INVALID_INPUT';
  END IF;
  BEGIN
    SELECT count(*) > 0
           AND bool_and(c.product_id IS NOT NULL AND c.plan_qty > 0 AND c.move_qty > 0 AND c.move_qty <= c.plan_qty)
           AND count(*) = count(DISTINCT (c.product_id, c.location_id))
      INTO v_ok
      FROM jsonb_to_recordset(p_cards) AS c(product_id uuid, location_id uuid, plan_qty int, move_qty int);
    IF v_ok THEN
      SELECT COALESCE(bool_and(NULLIF(trim(l.barcode), '') IS NOT NULL AND l.qty > 0), true)
             AND count(*) = count(DISTINCT trim(l.barcode))
        INTO v_ok
        FROM jsonb_to_recordset(p_expect_lines) AS l(barcode text, qty int);
    END IF;
  EXCEPTION WHEN others THEN
    RAISE EXCEPTION 'WOW_INVALID_INPUT';
  END;
  IF NOT COALESCE(v_ok, false) THEN
    RAISE EXCEPTION 'WOW_INVALID_INPUT';
  END IF;

  SELECT * INTO v_sp FROM ft_wow_box_splits WHERE id = p_split_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'WOW_INVALID_INPUT';
  END IF;

  -- ── 잠금: 발주서 → 원래 박스의 상품 + 옮길 카드의 상품 ──
  SELECT id INTO v_from_id FROM ft_wow_boxes
   WHERE user_id = v_sp.user_id AND order_number = v_sp.order_number AND box_no = v_sp.from_box_no;
  PERFORM ft_wow_lock(v_sp.user_id, v_sp.order_number, ARRAY(
    SELECT product_id FROM ft_wow_items WHERE wow_box_id = v_from_id
    UNION
    SELECT product_id FROM ft_wow_finds WHERE wow_box_id = v_from_id
    UNION
    SELECT c.product_id FROM jsonb_to_recordset(p_cards) AS c(product_id uuid)
  ));

  -- ── 잠근 뒤에 다시 본다: 시작만 한 나눔이어야 한다 (이미 확정 · 취소 · 끝난 것은 거절) ──
  SELECT * INTO v_sp FROM ft_wow_box_splits WHERE id = p_split_id FOR UPDATE;
  IF v_sp.committed_at IS NOT NULL OR v_sp.aborted_at IS NOT NULL OR v_sp.rk_done_at IS NOT NULL THEN
    RAISE EXCEPTION 'WOW_INVALID_INPUT';
  END IF;

  v_from := ft_wow_box_split_source(v_sp.user_id, v_sp.order_number, v_sp.from_box_no);
  IF EXISTS (SELECT 1 FROM ft_wow_boxes
              WHERE user_id = v_sp.user_id AND order_number = v_sp.order_number AND box_no = v_sp.new_box_no) THEN
    RAISE EXCEPTION 'WOW_SPLIT_BOX_EXISTS';
  END IF;

  -- ── 로켓이 가진 줄 == 구매 DB 의 줄 (바코드별 합) ──
  IF EXISTS (
       (SELECT i.barcode, SUM(i.qty)::int FROM ft_wow_items i WHERE i.wow_box_id = v_from.id GROUP BY i.barcode)
       EXCEPT
       (SELECT trim(l.barcode), l.qty FROM jsonb_to_recordset(p_expect_lines) AS l(barcode text, qty int)))
     OR EXISTS (
       (SELECT trim(l.barcode), l.qty FROM jsonb_to_recordset(p_expect_lines) AS l(barcode text, qty int))
       EXCEPT
       (SELECT i.barcode, SUM(i.qty)::int FROM ft_wow_items i WHERE i.wow_box_id = v_from.id GROUP BY i.barcode)) THEN
    RAISE EXCEPTION 'WOW_SPLIT_STALE';
  END IF;

  -- ── 카드 == 저장된 선반 배정 (그사이 배정이 바뀌었으면 화면이 오래된 것) ──
  IF EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_cards) AS c(product_id uuid, location_id uuid, plan_qty int)
     WHERE NOT EXISTS (SELECT 1 FROM ft_wow_finds f
                        WHERE f.wow_box_id = v_from.id AND f.product_id = c.product_id
                          AND f.location_id IS NOT DISTINCT FROM c.location_id AND f.plan_qty = c.plan_qty)
        OR NOT EXISTS (SELECT 1 FROM ft_wow_items i
                        WHERE i.wow_box_id = v_from.id AND i.product_id = c.product_id AND i.picked_at IS NULL)
  ) THEN
    RAISE EXCEPTION 'WOW_INVALID_INPUT';
  END IF;
  -- 옮길 상품은 몫의 합이 요청 수량과 같아야 한다 (찾았다고 표시한 수량이 요청보다 많은 줄은 표시부터 고친다)
  IF EXISTS (
    SELECT 1 FROM ft_wow_items i
     WHERE i.wow_box_id = v_from.id
       AND i.product_id IN (SELECT c.product_id FROM jsonb_to_recordset(p_cards) AS c(product_id uuid))
       AND i.qty <> COALESCE((SELECT SUM(f.plan_qty) FROM ft_wow_finds f
                               WHERE f.wow_box_id = v_from.id AND f.product_id = i.product_id), 0)
  ) THEN
    RAISE EXCEPTION 'WOW_PICK_OVER';
  END IF;
  -- 원래 박스에 1개 이상 남아야 한다
  IF (SELECT COALESCE(SUM(qty), 0) FROM ft_wow_items WHERE wow_box_id = v_from.id)
     <= (SELECT SUM(c.move_qty) FROM jsonb_to_recordset(p_cards) AS c(move_qty int)) THEN
    RAISE EXCEPTION 'WOW_INVALID_INPUT';
  END IF;

  -- ── 새 박스 (센터 · 입고예정일 · 연락처 · 주소는 원래 박스와 같다) ──
  INSERT INTO ft_wow_boxes (user_id, order_number, box_no, center, box_size, arrival_date,
                            order_box_total, center_phone, center_address)
  VALUES (v_sp.user_id, v_sp.order_number, v_sp.new_box_no, v_from.center, v_sp.box_size, v_from.arrival_date,
          COALESCE(p_box_total, v_from.order_box_total), v_from.center_phone, v_from.center_address)
  RETURNING id INTO v_new_id;

  -- ── 카드 옮기기 ──
  FOR v_card IN
    SELECT c.product_id, c.location_id, c.move_qty
      FROM jsonb_to_recordset(p_cards) AS c(product_id uuid, location_id uuid, move_qty int)
     ORDER BY c.product_id, c.location_id NULLS LAST
  LOOP
    SELECT * INTO v_find FROM ft_wow_finds
     WHERE wow_box_id = v_from.id AND product_id = v_card.product_id
       AND location_id IS NOT DISTINCT FROM v_card.location_id
       FOR UPDATE;

    IF v_card.move_qty = v_find.plan_qty THEN
      -- 전부: 줄을 그대로 새 박스로 (표시 · 메모 포함)
      UPDATE ft_wow_finds SET wow_box_id = v_new_id, updated_at = now() WHERE id = v_find.id;
    ELSE
      -- 일부: 원래 박스에는 남길 수량, 새 박스에는 옮긴 수량. 표시한 수량은 남길 수량을 넘는 만큼 따라간다
      v_keep := v_find.plan_qty - v_card.move_qty;
      UPDATE ft_wow_finds
         SET plan_qty   = v_keep,
             found_qty  = CASE WHEN found_qty IS NULL THEN NULL ELSE LEAST(found_qty, v_keep) END,
             updated_at = now()
       WHERE id = v_find.id;
      INSERT INTO ft_wow_finds (wow_box_id, product_id, location_id, plan_qty, found_qty, found_by, found_at)
      VALUES (v_new_id, v_card.product_id, v_card.location_id, v_card.move_qty,
              CASE WHEN v_find.found_qty IS NULL THEN NULL ELSE GREATEST(v_find.found_qty - v_keep, 0) END,
              CASE WHEN v_find.found_qty IS NULL THEN NULL ELSE v_find.found_by END,
              CASE WHEN v_find.found_qty IS NULL THEN NULL ELSE v_find.found_at END);
    END IF;
  END LOOP;

  -- ── 줄 옮기기 (상품별 합) ──
  FOR v_card IN
    SELECT c.product_id, SUM(c.move_qty)::int AS qty
      FROM jsonb_to_recordset(p_cards) AS c(product_id uuid, move_qty int)
     GROUP BY c.product_id
     ORDER BY c.product_id
  LOOP
    INSERT INTO ft_wow_items (user_id, order_number, wow_box_id, barcode, product_id, qty)
    SELECT i.user_id, i.order_number, v_new_id, i.barcode, i.product_id, v_card.qty
      FROM ft_wow_items i
     WHERE i.wow_box_id = v_from.id AND i.product_id = v_card.product_id;
    DELETE FROM ft_wow_items
     WHERE wow_box_id = v_from.id AND product_id = v_card.product_id AND qty = v_card.qty;
    UPDATE ft_wow_items SET qty = qty - v_card.qty
     WHERE wow_box_id = v_from.id AND product_id = v_card.product_id AND qty > v_card.qty;
  END LOOP;

  -- 표시가 따라온 새 박스는 작업을 시작한 박스다 (표시하면 작업 시작이 같이 적히는 것과 같은 규칙 — ft_wow_find_set)
  IF EXISTS (SELECT 1 FROM ft_wow_finds WHERE wow_box_id = v_new_id AND found_qty IS NOT NULL) THEN
    UPDATE ft_wow_boxes
       SET work_started_at = now(), work_started_by = v_sp.operator_name, updated_at = now()
     WHERE id = v_new_id;
  END IF;

  -- 총 박스 수 — 그 발주서의 박스 전부 (발주취소된 박스는 건드리지 않는다)
  IF p_box_total IS NOT NULL THEN
    UPDATE ft_wow_boxes
       SET order_box_total = p_box_total, updated_at = now()
     WHERE user_id = v_sp.user_id AND order_number = v_sp.order_number
       AND cancelled_at IS NULL AND order_box_total IS DISTINCT FROM p_box_total;
  END IF;

  -- ── 선반 배정 점검: 옮긴 상품 (줄이 없어진 박스에 남은 기록 정리 · "재고 없음" 몫 다시 계산) ──
  FOR v_pid IN
    SELECT DISTINCT c.product_id FROM jsonb_to_recordset(p_cards) AS c(product_id uuid) ORDER BY 1
  LOOP
    PERFORM ft_wow_alloc(v_sp.user_id, v_pid);
  END LOOP;

  -- ── 결과 (바코드별 합) — 로켓이 자기 박스에 그대로 쓴다 ──
  SELECT COALESCE(jsonb_agg(jsonb_build_object('barcode', s.barcode, 'qty', s.qty) ORDER BY s.barcode), '[]')
    INTO v_moves
    FROM (SELECT barcode, SUM(qty)::int AS qty FROM ft_wow_items WHERE wow_box_id = v_new_id GROUP BY barcode) s;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('barcode', s.barcode, 'qty', s.qty) ORDER BY s.barcode), '[]')
    INTO v_from_lines
    FROM (SELECT barcode, SUM(qty)::int AS qty FROM ft_wow_items WHERE wow_box_id = v_from.id GROUP BY barcode) s;

  UPDATE ft_wow_box_splits
     SET committed_at = now(), moves = v_moves, from_lines = v_from_lines
   WHERE id = p_split_id;

  RETURN jsonb_build_object('split_id', p_split_id, 'new_box_id', v_new_id, 'new_box_no', v_sp.new_box_no,
                            'moves', v_moves, 'from_lines', v_from_lines);
END;
$$;

-- ============================================================
-- 5) 취소 — 확정하지 못한 나눔을 닫는다 (확정과 같은 발주서 잠금이라 둘 중 하나만 된다)
--   이미 확정된 나눔이면 아무것도 바꾸지 않는다 → 돌려준 행의 committed_at 으로 안다
--   → 나눔 기록 한 줄
-- ============================================================
CREATE OR REPLACE FUNCTION public.ft_wow_box_split_abort(p_split_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sp ft_wow_box_splits%ROWTYPE;
BEGIN
  SELECT * INTO v_sp FROM ft_wow_box_splits WHERE id = p_split_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'WOW_INVALID_INPUT';
  END IF;
  PERFORM ft_wow_lock(v_sp.user_id, v_sp.order_number, '{}'::uuid[]);

  SELECT * INTO v_sp FROM ft_wow_box_splits WHERE id = p_split_id FOR UPDATE;
  IF v_sp.committed_at IS NULL AND v_sp.aborted_at IS NULL THEN
    UPDATE ft_wow_box_splits SET aborted_at = now() WHERE id = p_split_id RETURNING * INTO v_sp;
  END IF;
  RETURN to_jsonb(v_sp);
END;
$$;

-- ============================================================
-- 6) 끝 — 로켓이 자기 박스를 맞췄다 (확정 뒤) · 선점한 빈 박스를 지웠다 (취소 뒤)
--   이때부터 그 발주서의 ft_wow_sync_order 가 다시 통한다. 두 번 불러도 같다
-- ============================================================
CREATE OR REPLACE FUNCTION public.ft_wow_box_split_done(p_split_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE ft_wow_box_splits
     SET rk_done_at = COALESCE(rk_done_at, now())
   WHERE id = p_split_id AND (committed_at IS NOT NULL OR aborted_at IS NOT NULL);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'WOW_INVALID_INPUT';
  END IF;
END;
$$;

-- ============================================================
-- 7) 안 끝난 나눔 (로켓이 이어서 끝낼 것) — p_order_number NULL = 그 사업자의 전부
-- ============================================================
CREATE OR REPLACE FUNCTION public.ft_wow_box_splits_open(p_user_id uuid, p_order_number text DEFAULT NULL)
RETURNS SETOF public.ft_wow_box_splits
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT s.*
    FROM ft_wow_box_splits s
   WHERE s.user_id = p_user_id AND s.rk_done_at IS NULL
     AND (p_order_number IS NULL OR s.order_number = trim(p_order_number))
   ORDER BY s.created_at, s.id;
$$;

REVOKE ALL ON FUNCTION public.ft_wow_box_split_source(uuid, text, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ft_wow_box_split_source(uuid, text, int) TO service_role;

REVOKE ALL ON FUNCTION public.ft_wow_box_split_begin(uuid, text, int, int, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ft_wow_box_split_commit(uuid, jsonb, jsonb, int)         FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ft_wow_box_split_abort(uuid)                             FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ft_wow_box_split_done(uuid)                              FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ft_wow_box_splits_open(uuid, text)                       FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ft_wow_box_split_begin(uuid, text, int, int, text, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.ft_wow_box_split_commit(uuid, jsonb, jsonb, int)         TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.ft_wow_box_split_abort(uuid)                             TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.ft_wow_box_split_done(uuid)                              TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.ft_wow_box_splits_open(uuid, text)                       TO anon, authenticated, service_role;

-- ============================================================
-- 8) ft_wow_sync_order — 012_wow_cancel.sql 의 정의 + 두 가지 (서명 · 권한 그대로)
--   (가) 나눔 확정 뒤 로켓 반영 전이면 거절: WOW_SPLIT_PENDING
--   (나) 같은 (박스, 바코드) 줄은 전에 잡혀 있던 상품에 먼저 다시 넣는다 — 재고로 받쳐지는 만큼만.
--        남은 수량(새 줄 · 늘어난 수량 · 재고가 받치지 못하는 수량)은 예전 그대로 "먼저 넣은 상품부터"
-- ============================================================
CREATE OR REPLACE FUNCTION public.ft_wow_sync_order(
  p_user_id      uuid,
  p_order_number text,
  p_center       text,
  p_lines        jsonb,
  p_boxes        jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order  text := NULLIF(trim(COALESCE(p_order_number, '')), '');
  v_ok     boolean;
  v_bad    text;
  v_before jsonb;
  v_prev   jsonb;
  v_line   record;
  v_cand   record;
  v_box_id uuid;
  v_left   int;
  v_take   int;
  v_pid    uuid;
BEGIN
  -- ── 입력 검증 (형 변환 실패도 같은 코드) ──
  IF p_user_id IS NULL OR v_order IS NULL
     OR jsonb_typeof(COALESCE(p_lines, 'null')) <> 'array'
     OR jsonb_typeof(COALESCE(p_boxes, 'null')) <> 'array' THEN
    RAISE EXCEPTION 'WOW_INVALID_INPUT';
  END IF;
  BEGIN
    SELECT COALESCE(bool_and(NULLIF(trim(l.barcode), '') IS NOT NULL AND l.qty > 0 AND (l.box_no IS NULL OR l.box_no > 0)), true)
           AND count(*) = count(DISTINCT (trim(l.barcode), l.box_no))
           AND NOT EXISTS (
             SELECT 1 FROM jsonb_to_recordset(p_lines) AS x(box_no int)
              WHERE x.box_no IS NOT NULL
                AND x.box_no NOT IN (SELECT y.box_no FROM jsonb_to_recordset(p_boxes) AS y(box_no int) WHERE y.box_no IS NOT NULL))
           AND (SELECT count(*) = count(DISTINCT y.box_no) AND count(*) = count(y.box_no)
                  FROM jsonb_to_recordset(p_boxes) AS y(box_no int, arrival_date date, box_total int))
      INTO v_ok
      FROM jsonb_to_recordset(p_lines) AS l(barcode text, box_no int, qty int);
  EXCEPTION WHEN others THEN
    RAISE EXCEPTION 'WOW_INVALID_INPUT';
  END;
  IF NOT v_ok THEN
    RAISE EXCEPTION 'WOW_INVALID_INPUT';
  END IF;

  -- ── 잠금: 지금 이 발주서의 상품 + 원하는 바코드의 대상 상품 ──
  PERFORM ft_wow_lock(p_user_id, v_order, ARRAY(
    SELECT product_id FROM ft_wow_items WHERE user_id = p_user_id AND order_number = v_order
    UNION
    SELECT c.product_id FROM ft_wow_candidates(p_user_id) c
     WHERE c.barcode IN (SELECT trim(l.barcode) FROM jsonb_to_recordset(p_lines) AS l(barcode text))
  ));

  -- ── 박스 나누기를 확정했는데 로켓이 아직 자기 박스를 못 맞췄다 → 로켓의 옛 상태로 덮어쓰지 않는다 ──
  IF EXISTS (SELECT 1 FROM ft_wow_box_splits
              WHERE user_id = p_user_id AND order_number = v_order
                AND committed_at IS NOT NULL AND rk_done_at IS NULL) THEN
    RAISE EXCEPTION 'WOW_SPLIT_PENDING';
  END IF;

  -- ── 얼어 있는 박스: 빠졌거나 줄이 담은 수량과 다르면 거절 ──
  SELECT string_agg(b.box_no::text, ',' ORDER BY b.box_no) INTO v_bad
    FROM ft_wow_boxes b
   WHERE b.user_id = p_user_id AND b.order_number = v_order AND b.picked_at IS NOT NULL
     AND EXISTS (
       (SELECT i.barcode, SUM(i.picked_qty)::int FROM ft_wow_items i
         WHERE i.wow_box_id = b.id GROUP BY i.barcode HAVING SUM(i.picked_qty) > 0)
       EXCEPT ALL
       (SELECT trim(l.barcode), l.qty FROM jsonb_to_recordset(p_lines) AS l(barcode text, box_no int, qty int)
         WHERE l.box_no = b.box_no)
       UNION ALL
       ((SELECT trim(l.barcode), l.qty FROM jsonb_to_recordset(p_lines) AS l(barcode text, box_no int, qty int)
          WHERE l.box_no = b.box_no)
        EXCEPT ALL
        (SELECT i.barcode, SUM(i.picked_qty)::int FROM ft_wow_items i
          WHERE i.wow_box_id = b.id GROUP BY i.barcode HAVING SUM(i.picked_qty) > 0))
     );
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'WOW_BOX_PICKED:%', v_bad;
  END IF;

  -- ── 대상 상품이 없는 바코드 (얼어 있는 박스의 줄은 이미 묶인 상품이라 제외 · 취소된 박스의 줄은 넣지 않으므로 제외) ──
  SELECT string_agg(DISTINCT trim(l.barcode), ',') INTO v_bad
    FROM jsonb_to_recordset(p_lines) AS l(barcode text, box_no int)
   WHERE NOT EXISTS (SELECT 1 FROM ft_wow_boxes b
                      WHERE b.user_id = p_user_id AND b.order_number = v_order
                        AND b.box_no = l.box_no AND (b.picked_at IS NOT NULL OR b.cancelled_at IS NOT NULL))
     AND NOT EXISTS (SELECT 1 FROM ft_wow_candidates(p_user_id) c WHERE c.barcode = trim(l.barcode));
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'WOW_BARCODE_NOT_FOUND:%', v_bad;
  END IF;

  -- ── 얼어 있는 줄: qty := 담은 수량 (0 으로 담은 줄은 지운다) ──
  DELETE FROM ft_wow_items
   WHERE user_id = p_user_id AND order_number = v_order AND picked_at IS NOT NULL AND picked_qty = 0;
  UPDATE ft_wow_items SET qty = picked_qty
   WHERE user_id = p_user_id AND order_number = v_order AND picked_at IS NOT NULL AND qty <> picked_qty;

  -- ── 안 담은 줄 · 박스를 원하는 상태로 (전후 예약 비교용으로 먼저 기록) ──
  SELECT COALESCE(jsonb_object_agg(product_id, q), '{}') INTO v_before
    FROM (SELECT product_id, SUM(qty) AS q FROM ft_wow_items
           WHERE user_id = p_user_id AND order_number = v_order AND picked_at IS NULL
           GROUP BY product_id) s;
  -- 바뀌기 전 배정: 안 담은 줄의 (박스번호 · 바코드 · 상품 · 수량) — 아래에서 같은 줄은 같은 상품에 먼저 다시 넣는다
  SELECT COALESCE(jsonb_agg(jsonb_build_object('box_no', b.box_no, 'barcode', i.barcode, 'product_id', i.product_id, 'qty', i.qty)), '[]')
    INTO v_prev
    FROM ft_wow_items i
    LEFT JOIN ft_wow_boxes b ON b.id = i.wow_box_id
   WHERE i.user_id = p_user_id AND i.order_number = v_order AND i.picked_at IS NULL;

  DELETE FROM ft_wow_items WHERE user_id = p_user_id AND order_number = v_order AND picked_at IS NULL;
  DELETE FROM ft_wow_boxes b
   WHERE b.user_id = p_user_id AND b.order_number = v_order AND b.picked_at IS NULL
     AND b.box_no NOT IN (SELECT l.box_no FROM jsonb_to_recordset(p_lines) AS l(box_no int) WHERE l.box_no IS NOT NULL);
  -- 하나도 담지 못하고 작업완료한 박스 (줄 없음 · 마킹 상자 없음) — 로켓이 뺐으면 지운다
  DELETE FROM ft_wow_boxes b
   WHERE b.user_id = p_user_id AND b.order_number = v_order AND b.picked_at IS NOT NULL AND b.box_info_id IS NULL
     AND NOT EXISTS (SELECT 1 FROM ft_wow_items i WHERE i.wow_box_id = b.id)
     AND b.box_no NOT IN (SELECT l.box_no FROM jsonb_to_recordset(p_lines) AS l(box_no int) WHERE l.box_no IS NOT NULL);

  INSERT INTO ft_wow_boxes AS b (user_id, order_number, box_no, center, box_size, arrival_date,
                                 order_box_total, center_phone, center_address)
  SELECT p_user_id, v_order, y.box_no, NULLIF(trim(COALESCE(p_center, '')), ''), NULLIF(trim(COALESCE(y.box_size, '')), ''), y.arrival_date,
         y.box_total, NULLIF(trim(COALESCE(y.center_phone, '')), ''), NULLIF(trim(COALESCE(y.center_address, '')), '')
    FROM jsonb_to_recordset(p_boxes) AS y(box_no int, box_size text, arrival_date date,
                                          box_total int, center_phone text, center_address text)
   WHERE y.box_no IN (SELECT l.box_no FROM jsonb_to_recordset(p_lines) AS l(box_no int))
  ON CONFLICT (user_id, order_number, box_no) DO UPDATE
     SET center     = EXCLUDED.center,
         arrival_date = COALESCE(EXCLUDED.arrival_date, b.arrival_date),
         order_box_total = COALESCE(EXCLUDED.order_box_total, b.order_box_total),
         center_phone    = COALESCE(EXCLUDED.center_phone, b.center_phone),
         center_address  = COALESCE(EXCLUDED.center_address, b.center_address),
         box_size   = CASE WHEN b.picked_at IS NULL THEN EXCLUDED.box_size ELSE b.box_size END,
         updated_at = now();

  FOR v_line IN
    SELECT trim(l.barcode) AS barcode, l.box_no, l.qty
      FROM jsonb_to_recordset(p_lines) AS l(barcode text, box_no int, qty int)
     WHERE NOT EXISTS (SELECT 1 FROM ft_wow_boxes b
                        WHERE b.user_id = p_user_id AND b.order_number = v_order
                          AND b.box_no = l.box_no AND (b.picked_at IS NOT NULL OR b.cancelled_at IS NOT NULL))
     ORDER BY l.box_no NULLS FIRST, 1
  LOOP
    -- box_no NULL 이면 행이 없어 v_box_id 도 NULL (박스 미정)
    SELECT id INTO v_box_id FROM ft_wow_boxes
     WHERE user_id = p_user_id AND order_number = v_order AND box_no = v_line.box_no;
    v_left := v_line.qty;

    -- (1) 전에 이 줄(같은 박스 · 같은 바코드)에 잡혀 있던 상품에 먼저 — 전에 잡힌 수량과 지금 남은 재고 중 작은 쪽까지.
    --     줄이 그대로면 배정도 그대로라, 그 박스의 선반 배정 · "찾음" 표시가 흔들리지 않는다
    FOR v_cand IN
      SELECT x.product_id, x.qty AS prev,
             GREATEST(COALESCE(a.available, 0), 0) AS cap
        FROM jsonb_to_recordset(v_prev) AS x(box_no int, barcode text, product_id uuid, qty int)
        JOIN ft_wow_candidates(p_user_id) c ON c.barcode = v_line.barcode AND c.product_id = x.product_id
        LEFT JOIN ft_storage_available a ON a.user_id = p_user_id AND a.product_id = x.product_id
       WHERE x.barcode = v_line.barcode AND x.box_no IS NOT DISTINCT FROM v_line.box_no
       ORDER BY c.rank_no
    LOOP
      EXIT WHEN v_left = 0;
      v_take := LEAST(v_left, v_cand.prev, v_cand.cap);
      IF v_take > 0 THEN
        INSERT INTO ft_wow_items (user_id, order_number, wow_box_id, barcode, product_id, qty)
        VALUES (p_user_id, v_order, v_box_id, v_line.barcode, v_cand.product_id, v_take);
        v_left := v_left - v_take;
      END IF;
    END LOOP;

    -- (2) 남은 수량은 먼저 넣은 상품부터 (마지막 상품이 나머지를 다 받는다)
    --     앞에서 넣은 줄도 예약에 들어가므로 뷰의 잔여수량이 곧 남은 자리다
    IF v_left > 0 THEN
      FOR v_cand IN
        SELECT c.product_id, c.rank_no, count(*) OVER () AS n,
               GREATEST(COALESCE(a.available, 0), 0) AS cap
          FROM ft_wow_candidates(p_user_id) c
          LEFT JOIN ft_storage_available a ON a.user_id = p_user_id AND a.product_id = c.product_id
         WHERE c.barcode = v_line.barcode
         ORDER BY c.rank_no
      LOOP
        v_take := CASE WHEN v_cand.rank_no = v_cand.n THEN v_left ELSE LEAST(v_left, v_cand.cap) END;
        IF v_take > 0 THEN
          INSERT INTO ft_wow_items AS i (user_id, order_number, wow_box_id, barcode, product_id, qty)
          VALUES (p_user_id, v_order, v_box_id, v_line.barcode, v_cand.product_id, v_take)
          ON CONFLICT ON CONSTRAINT ft_wow_items_line_uniq DO UPDATE SET qty = i.qty + EXCLUDED.qty;
          v_left := v_left - v_take;
        END IF;
        EXIT WHEN v_left = 0;
      END LOOP;
    END IF;
  END LOOP;

  -- ── 예약이 늘어난 상품만 잔여수량 검사 ──
  SELECT string_agg(DISTINCT i.barcode, ',') INTO v_bad
    FROM (SELECT product_id, MAX(barcode) AS barcode, SUM(qty) AS q FROM ft_wow_items
           WHERE user_id = p_user_id AND order_number = v_order AND picked_at IS NULL
           GROUP BY product_id) i
    JOIN ft_storage_available a ON a.user_id = p_user_id AND a.product_id = i.product_id
   WHERE i.q > COALESCE((v_before->>i.product_id::text)::int, 0)
     AND a.available < 0;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'WOW_SHORT:%', v_bad;
  END IF;

  -- ── 선반 배정: 이 발주서가 건드린 상품(바뀌기 전 + 바뀐 뒤)의 할 일을 재고에 맞춘다 ──
  FOR v_pid IN
    SELECT DISTINCT u.pid
      FROM (SELECT product_id AS pid FROM ft_wow_items WHERE user_id = p_user_id AND order_number = v_order
            UNION
            SELECT k::uuid FROM jsonb_object_keys(v_before) AS k) u
     ORDER BY u.pid
  LOOP
    PERFORM ft_wow_alloc(p_user_id, v_pid);
  END LOOP;

  RETURN jsonb_build_object(
    'order_number', v_order,
    'lines', COALESCE((SELECT jsonb_agg(to_jsonb(s)) FROM ft_wow_order_state(p_user_id, ARRAY[v_order]) s), '[]')
  );
END;
$$;

REVOKE ALL ON FUNCTION public.ft_wow_sync_order(uuid, text, text, jsonb, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ft_wow_sync_order(uuid, text, text, jsonb, jsonb) TO anon, authenticated, service_role;

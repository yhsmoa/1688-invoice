-- ============================================================
-- 022_wow_box_split_picked.sql — 와우출고 박스 나누기: 작업완료한 박스도 나눈다 (PC [박스 나누기])
--   앞 단계: supabase/storage/019_wow_box_split.sql (나눔 기록 · 순서 · 규칙은 그대로다)
--
-- 왜
--   다 찾아 [작업완료] 까지 누른 뒤에야 "한 박스에 다 안 들어간다" 를 알 때가 있다.
--   지금까지는 PC 에서 [작업완료 취소] → 모바일에서 그 박스를 열어 [박스 나누기] → 박스마다 [작업완료] 의 세 단계였다.
--   → PC 와우출고의 [박스 나누기] 한 번으로 끝낸다 (작업완료 탭 — 담기 전 박스는 지금처럼 모바일에서 나눈다).
--
-- 작업완료한 박스를 나누는 방식 (새 규칙을 만들지 않고 있는 함수를 한 트랜잭션에 묶는다 — 결과는 세 단계로 한 것과 같다)
--   1) 꺼낸 기록을 되돌린다              ft_wow_unpack      — 재고가 꺼냈던 선반으로 돌아오고, 표시해 둔 카드는 그대로 남는다
--      부족하게 담았던 줄은 "부족 확인" 카드를 요청 수량에 맞춰 줄인다 (아래 "부족하게 담았던 박스")
--   2) 카드를 새 박스로 옮긴다            (019 의 규칙 그대로)
--   3) 두 박스 모두 다시 작업완료한다     ft_wow_pick_found  — 박스마다 표시한 수량만큼 다시 꺼낸 것으로 적는다
--   하나라도 거절되면 전부 되돌아간다 (작업완료한 박스 그대로 남는다).
--   재고 원장(ft_storage_movements)에는 되돌린 줄과 다시 꺼낸 줄이 같은 시각에 남는다 — 나눔 기록의 repicked 로 그 까닭을 안다.
--
-- 나눌 수 있는 작업완료 박스 = [작업완료 취소] 를 할 수 있는 박스 (ft_wow_unpack 과 같은 조건)
--   · 부착문서 · 동봉문서가 없다 (019 와 같다 — 서류는 박스 내용대로 나온 것이라 나누면 맞지 않는다)
--   · 순서지정 · 출고준비 · 출고 전이다
--
-- 부족하게 담았던 박스
--   작업완료 뒤 로켓이 그 줄을 담은 수량으로 줄이면(끌어오기) 구매 DB 의 요청 수량도 담은 수량이 된다 (ft_wow_sync_order "얼어 있는 줄").
--   그런데 그 박스의 "부족 확인" 카드(선반 없음 · 찾은 수량 0)는 그대로 남아 몫의 합이 요청보다 많다
--   → 그대로 되돌렸다가 다시 작업완료하면 WOW_PICK_OVER 로 거절된다.
--   이미 요청에서 빠진 수량이므로, 되돌린 직후 넘치는 만큼 부족 확인 카드를 줄인다 (찾은 수량 · 선반 카드는 건드리지 않는다).
--   로켓이 아직 줄이기 전이면 요청 = 몫의 합이라 줄일 것이 없다 — 부족 몫도 카드로 옮길 수 있다.
--   (2026-12-07 현재 작업완료한 박스 207개 중 부족 확인 카드가 있는 박스는 0개)
--
-- 로켓(immongRK_scan)은 바꾸지 않는다 — 로켓은 출고된 박스만 거절하고, 나머지 판단은 여기 함수가 한다.
--   나눈 뒤 두 박스의 줄은 019 와 같이 moves · from_lines 로 돌려준다.
--
-- 건수 (2026-12-07): ft_wow_boxes 209 (작업중 2 · 작업완료 서류 전 40) · ft_wow_box_splits 0
-- 권한: 019 와 같다 (로켓이 anon 키로 부른다 → SECURITY DEFINER)
-- 오류 추가 (작업완료한 박스일 때): WOW_BOX_READY / WOW_BOX_SEQUENCED / WOW_BOX_SHIPPED / WOW_BOX_NOT_EMPTY
--   WOW_FIND_INCOMPLETE · WOW_PICK_OVER (다시 작업완료할 수 없는 상태 — 찾았다고 표시한 수량이 요청보다 많다.
--   먼저 [작업완료 취소] 후 모바일에서 표시를 고친다)
--
-- 적용 상태: 운영 DB(mkcxpkblohioqboemmah) 적용 (2026-12-07 · 같은 날 "부족하게 담았던 박스" 를 더해 확정 함수를 다시 적용)
--   적용할 때마다 자체 시험(작업완료 박스 나누기 · 거절 시 그대로 · 담기 전 박스 · 부족하게 담았던 박스 → 전부 되돌림)을 같이 돌렸다
-- ============================================================

-- ============================================================
-- 1) 나눔 기록 — 작업완료한 박스를 나눴는가
-- ============================================================
ALTER TABLE public.ft_wow_box_splits
  ADD COLUMN IF NOT EXISTS repicked boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.ft_wow_box_splits.repicked IS
  '작업완료한 박스를 나눴다 — 확정 때 꺼낸 기록을 되돌렸다가 두 박스로 다시 꺼냈다 (재고 원장에 되돌림 · 꺼냄 줄이 같이 남는다)';

-- ============================================================
-- 2) 나눌 박스 확인 (019 의 2) 를 다시 정의) — 작업완료한 박스도 받는다
--   없음 · 발주취소 · 서류 있음이면 거절. 작업완료한 박스는 [작업완료 취소] 를 할 수 있어야 한다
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
  IF v_box.label_path IS NOT NULL OR v_box.manifest_path IS NOT NULL THEN
    RAISE EXCEPTION 'WOW_SPLIT_DOCS';
  END IF;
  -- 작업완료한 박스: ft_wow_unpack 이 거절할 박스는 여기서 먼저 거절한다 (로켓이 새 박스 번호를 선점하기 전에)
  IF v_box.picked_at IS NOT NULL THEN
    IF v_box.ready_at IS NOT NULL THEN
      RAISE EXCEPTION 'WOW_BOX_READY';
    END IF;
    IF v_box.ship_seq IS NOT NULL THEN
      RAISE EXCEPTION 'WOW_BOX_SEQUENCED';
    END IF;
    IF EXISTS (SELECT 1 FROM ft_wow_items i JOIN ft_fulfillment_outbounds o ON o.id = i.outbound_id
                WHERE i.wow_box_id = v_box.id AND o.shipment_id IS NOT NULL) THEN
      RAISE EXCEPTION 'WOW_BOX_SHIPPED';
    END IF;
  END IF;
  RETURN v_box;
END;
$$;

-- ============================================================
-- 3) 확정 (019 의 4) 를 다시 정의) — 작업완료한 박스면 되돌리고 → 나누고 → 두 박스를 다시 작업완료한다
--   서명 · 반환 · 담기 전 박스의 동작은 019 와 같다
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
  v_repick     boolean;
  v_gone       uuid[];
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

  -- ── 작업완료한 박스: 꺼낸 기록을 되돌려 "담기 전" 으로 만든 뒤 나눈다 (끝에서 두 박스 모두 다시 작업완료한다) ──
  --   재고가 꺼냈던 선반으로 돌아오고, 표시해 둔 카드는 그대로 남는다. 이 뒤로는 담기 전 박스를 나누는 것과 같다
  v_repick := v_from.picked_at IS NOT NULL;
  IF v_repick THEN
    PERFORM ft_wow_unpack(v_sp.user_id, v_from.id, v_sp.operator_name);

    -- 부족하게 담았던 줄: 로켓이 요청을 담은 수량으로 줄였으면 "부족 확인" 카드가 그만큼 넘친다 → 넘치는 만큼 줄인다
    --   (선반 없는 카드는 박스 × 상품에 하나뿐이다 — ft_wow_finds_card_uniq. 0 이 된 카드는 메모가 없으면 지운다)
    WITH cut AS (
      UPDATE ft_wow_finds f
         SET plan_qty = f.plan_qty - LEAST(f.plan_qty, o.over), updated_at = now()
        FROM (SELECT i.product_id,
                     (COALESCE((SELECT SUM(x.plan_qty) FROM ft_wow_finds x
                                 WHERE x.wow_box_id = v_from.id AND x.product_id = i.product_id), 0) - i.qty)::int AS over
                FROM ft_wow_items i
               WHERE i.wow_box_id = v_from.id) o
       WHERE f.wow_box_id = v_from.id AND f.product_id = o.product_id
         AND f.location_id IS NULL AND f.found_qty = 0 AND f.plan_qty > 0 AND o.over > 0
      RETURNING f.id, f.plan_qty, f.memo
    )
    SELECT array_agg(c.id) FILTER (WHERE c.plan_qty = 0 AND c.memo IS NULL) INTO v_gone FROM cut c;
    DELETE FROM ft_wow_finds WHERE id = ANY (v_gone);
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

  -- ── 작업완료했던 박스: 두 박스 모두 다시 작업완료한다 (박스마다 표시한 수량만큼 다시 꺼낸 것으로 적는다) ──
  --   표시하지 않은 카드가 있거나(WOW_FIND_INCOMPLETE) 표시한 수량이 요청보다 많으면(WOW_PICK_OVER) 거절 → 전부 되돌아간다
  IF v_repick THEN
    PERFORM ft_wow_pick_found(v_from.id, v_sp.operator_name);
    PERFORM ft_wow_pick_found(v_new_id, v_sp.operator_name);
  END IF;

  -- ── 결과 (바코드별 합) — 로켓이 자기 박스에 그대로 쓴다 ──
  SELECT COALESCE(jsonb_agg(jsonb_build_object('barcode', s.barcode, 'qty', s.qty) ORDER BY s.barcode), '[]')
    INTO v_moves
    FROM (SELECT barcode, SUM(qty)::int AS qty FROM ft_wow_items WHERE wow_box_id = v_new_id GROUP BY barcode) s;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('barcode', s.barcode, 'qty', s.qty) ORDER BY s.barcode), '[]')
    INTO v_from_lines
    FROM (SELECT barcode, SUM(qty)::int AS qty FROM ft_wow_items WHERE wow_box_id = v_from.id GROUP BY barcode) s;

  UPDATE ft_wow_box_splits
     SET committed_at = now(), moves = v_moves, from_lines = v_from_lines, repicked = v_repick
   WHERE id = p_split_id;

  RETURN jsonb_build_object('split_id', p_split_id, 'new_box_id', v_new_id, 'new_box_no', v_sp.new_box_no,
                            'moves', v_moves, 'from_lines', v_from_lines);
END;
$$;

-- ============================================================
-- 4) 권한 — 019 와 같다 (다시 정의해도 권한은 남지만, 이 파일만 봐도 알 수 있게 적어 둔다)
-- ============================================================
REVOKE ALL ON FUNCTION public.ft_wow_box_split_source(uuid, text, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ft_wow_box_split_source(uuid, text, int) TO service_role;

REVOKE ALL ON FUNCTION public.ft_wow_box_split_commit(uuid, jsonb, jsonb, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ft_wow_box_split_commit(uuid, jsonb, jsonb, int) TO anon, authenticated, service_role;

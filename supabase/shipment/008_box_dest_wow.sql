-- ============================================================
-- 쉽먼트 — 와우출고 박스의 출고지는 발주서에서 자동으로 채운다
--   앞 단계: supabase/shipment/005_box_destinations.sql · 007_box_dest_guards.sql
--            supabase/storage/009_wow_courier.sql (센터 연락처 · 주소) · 014_wow_pack_auto.sql (출고준비)
--
-- 배경 (2026-12-04)
--   일반 박스(BZ · BO)는 고객이 purchase-agent 출고준비 [출고지 등록] 으로 받는 곳을 넣는다.
--   와우출고 박스(BR)는 받는 곳이 이미 정해져 있다 — 발주서의 쿠팡 센터 (ft_wow_boxes.center · center_phone · center_address).
--   그런데 [출고지 등록] 창에는 "등록 전" 으로 나와 다시 넣을 수 있었고, [택배사 정리] 엑셀의 받는 곳은 빈칸이었다.
--
-- 규칙
--   · 와우 박스가 [출고준비] 로 넘어가 마킹 상자(ft_box_info)에 묶이면 그 상자의 출고지 칸을 발주서 값으로 채운다
--       dest_name = 센터 · dest_phone = 센터 연락처 · dest_address = 센터 주소
--       dest_method(처리 방식) 는 발주서에 없어 비운다 · 부착문서 장(dest_doc_page)도 없다 (서류는 와우출고 화면에서 뽑는다)
--   · 채우는 것은 받는 곳이 하나로 정해진 상자뿐이다
--       마킹 상자 하나 = 와우 박스 하나 · 마대에 담지 않음 · 출고준비됨 · 센터와 주소가 있음
--       마대(와우 박스 여럿 = 센터 여럿)는 비워 둔다
--   · 등록 기록(ft_box_dest_regs)은 상자마다 1행, ship_mode = 'WOW' — 고객이 넣은 등록과 구분한다
--       고객은 이 등록을 지울 수 없고(ft_box_dest_remove 거절), 이미 등록된 박스라 다시 등록할 수도 없다
--   · 발주서 쪽이 바뀌면 따라간다 — 계산은 ft_box_dest_wow_sync 한 곳, ft_wow_boxes 트리거가 부른다
--       출고준비 취소 · 합포장 취소 · 마대에서 빼기 · 발주취소 → 비운다 / 로켓이 센터 정보를 다시 보냄 → 새 값으로
--       출고된 상자는 건드리지 않는다 (출고 이력 그대로) · 고객이 직접 등록한 상자도 건드리지 않는다
--   · 합배송 잠금(007 의 ft_box_dest_merge_guard): 와우 박스는 전처럼 WOW_BOX_LOCKED 로 안내한다
--       (출고지가 생기면서 BOX_DEST_LOCKED 가 먼저 걸려 "고객에게 지워 달라고" 라는 틀린 안내가 나오지 않게)
--
-- 권한: ft_box_dest_wow_sync 는 service role 전용. 트리거 함수는 SECURITY DEFINER
--       (로켓의 anon 함수 · 창고의 service role 어느 쪽에서 ft_wow_boxes 를 바꿔도 같은 권한으로 돈다)
--
-- 건수 (2026-12-04): ft_box_dest_regs 12행 (출고지가 있는 박스 52) · ft_wow_boxes 184행
--                    미출고 와우 마킹 상자 22 (BR — 한 박스짜리 21 · 마대 1)
-- 적용: 2026-12-04 (운영 DB mkcxpkblohioqboemmah) — 적용 전에 같은 내용을 한 트랜잭션에서 시험하고 되돌렸다
--   (채우기 21 · 마대 비움 · 센터 주소 변경 따라감 · 고객 삭제/재등록 거절 · 합배송 WOW_BOX_LOCKED · 출고준비 취소/합포장 취소 시 비움)
--   적용 뒤: WOW 등록 21행 (BR-X-09 ~ 30 중 마대 BR-X-11 제외) · 고객 등록 12행 · 박스 52개는 그대로
-- ============================================================

-- ============================================================
-- 1) 등록 기록 — 출고 방식에 'WOW'(발주서 자동 등록) 추가. 부착문서 PDF 는 없다
-- ============================================================
ALTER TABLE public.ft_box_dest_regs
  DROP CONSTRAINT IF EXISTS ft_box_dest_regs_ship_mode_check,
  DROP CONSTRAINT IF EXISTS ft_box_dest_regs_doc_chk;

ALTER TABLE public.ft_box_dest_regs
  ADD CONSTRAINT ft_box_dest_regs_ship_mode_check
    CHECK (ship_mode IN ('ROCKET_GROWTH', 'GENERAL', 'WOW')),
  -- 로켓그로스 = PDF 있음 / 일반출고 · 와우 = PDF 없음
  ADD CONSTRAINT ft_box_dest_regs_doc_chk CHECK (
    (ship_mode = 'ROCKET_GROWTH'
      AND doc_path IS NOT NULL AND doc_file_name IS NOT NULL AND doc_page_count IS NOT NULL AND doc_bytes IS NOT NULL)
    OR
    (ship_mode IN ('GENERAL', 'WOW')
      AND doc_path IS NULL AND doc_file_name IS NULL AND doc_page_count IS NULL AND doc_bytes IS NULL)
  );

COMMENT ON COLUMN public.ft_box_dest_regs.ship_mode IS
  '출고 방식: ROCKET_GROWTH(로켓그로스 — 부착문서 PDF 있음) / GENERAL(일반출고) / WOW(와우출고 — 발주서의 센터로 자동 등록, 008_box_dest_wow.sql)';

-- ============================================================
-- 2) 마킹 상자 하나의 출고지를 발주서에 맞춘다 (유일한 계산처)
--    받는 곳이 하나로 정해졌으면 채우고, 아니면 자동 등록을 비운다. 여러 번 불러도 결과가 같다
-- ============================================================
CREATE OR REPLACE FUNCTION public.ft_box_dest_wow_sync(p_box_info_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_box     ft_box_info%ROWTYPE;
  v_mode    text;
  v_count   int;
  v_wow     ft_wow_boxes%ROWTYPE;
  v_name    text;
  v_phone   text;
  v_address text;
  v_reg_id  uuid;
BEGIN
  IF p_box_info_id IS NULL THEN
    RETURN;
  END IF;

  SELECT * INTO v_box FROM ft_box_info WHERE id = p_box_info_id FOR UPDATE;
  -- 없어진 상자 · 출고된 상자(이력)는 그대로 둔다
  IF NOT FOUND OR v_box.shipment_id IS NOT NULL THEN
    RETURN;
  END IF;

  -- 고객이 직접 등록한 상자는 건드리지 않는다
  IF v_box.dest_reg_id IS NOT NULL THEN
    SELECT ship_mode INTO v_mode FROM ft_box_dest_regs WHERE id = v_box.dest_reg_id;
    IF v_mode IS DISTINCT FROM 'WOW' THEN
      RETURN;
    END IF;
  END IF;

  -- ── 받는 곳이 하나로 정해졌는가: 와우 박스 하나 · 마대 아님 · 출고준비됨 · 센터와 주소 있음 ──
  SELECT count(*) INTO v_count FROM ft_wow_boxes WHERE box_info_id = p_box_info_id;
  IF v_count = 1 THEN
    SELECT * INTO v_wow FROM ft_wow_boxes WHERE box_info_id = p_box_info_id;
    IF v_wow.bag_id IS NULL AND v_wow.ready_at IS NOT NULL THEN
      v_name    := NULLIF(btrim(COALESCE(v_wow.center, '')), '');
      v_phone   := NULLIF(btrim(COALESCE(v_wow.center_phone, '')), '');
      v_address := NULLIF(btrim(COALESCE(v_wow.center_address, '')), '');
    END IF;
  END IF;

  IF v_name IS NOT NULL AND v_address IS NOT NULL
     AND v_box.user_id IS NOT NULL
     AND v_box.master_box_id IS NULL AND v_box.master_box_code IS NULL THEN
    -- ── 채운다 (등록 기록이 없으면 만든다) ──
    v_reg_id := v_box.dest_reg_id;
    IF v_reg_id IS NULL THEN
      v_reg_id := gen_random_uuid();
      INSERT INTO ft_box_dest_regs (id, user_id, ship_mode, created_by)
      VALUES (v_reg_id, v_box.user_id, 'WOW', v_wow.ready_by);
    END IF;

    UPDATE ft_box_info
       SET dest_method   = NULL,
           dest_name     = v_name,
           dest_phone    = v_phone,
           dest_address  = v_address,
           dest_reg_id   = v_reg_id,
           dest_doc_page = NULL
     WHERE id = p_box_info_id
       AND (dest_reg_id, dest_name, dest_phone, dest_address)
           IS DISTINCT FROM (v_reg_id, v_name, v_phone, v_address);

  ELSIF v_box.dest_reg_id IS NOT NULL THEN
    -- ── 자동 등록을 비운다 (위에서 'WOW' 등록임을 확인했다) ──
    UPDATE ft_box_info
       SET dest_method   = NULL,
           dest_name     = NULL,
           dest_phone    = NULL,
           dest_address  = NULL,
           dest_reg_id   = NULL,
           dest_doc_page = NULL
     WHERE id = p_box_info_id;

    DELETE FROM ft_box_dest_regs WHERE id = v_box.dest_reg_id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.ft_box_dest_wow_sync(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ft_box_dest_wow_sync(uuid) TO service_role;

-- ============================================================
-- 3) 와우 박스가 바뀌면 그 마킹 상자를 다시 맞춘다
--    출고준비(ready_at) · 마킹 상자(box_info_id) · 마대(bag_id) · 센터 정보가 바뀔 때만
--    행 트리거는 문장이 끝난 뒤 돈다 → 마대의 박스 여럿이 한 번에 바뀌어도 다 바뀐 모습을 본다
-- ============================================================
CREATE OR REPLACE FUNCTION public.ft_box_dest_wow_on_box_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    PERFORM ft_box_dest_wow_sync(OLD.box_info_id);
  END IF;
  IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND NEW.box_info_id IS DISTINCT FROM OLD.box_info_id) THEN
    PERFORM ft_box_dest_wow_sync(NEW.box_info_id);
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.ft_box_dest_wow_on_box_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS ft_box_dest_wow_on_box_insert ON public.ft_wow_boxes;
CREATE TRIGGER ft_box_dest_wow_on_box_insert
  AFTER INSERT ON public.ft_wow_boxes
  FOR EACH ROW
  WHEN (NEW.box_info_id IS NOT NULL)
  EXECUTE FUNCTION public.ft_box_dest_wow_on_box_change();

DROP TRIGGER IF EXISTS ft_box_dest_wow_on_box_update ON public.ft_wow_boxes;
CREATE TRIGGER ft_box_dest_wow_on_box_update
  AFTER UPDATE OF box_info_id, ready_at, bag_id, center, center_phone, center_address ON public.ft_wow_boxes
  FOR EACH ROW
  WHEN ((OLD.box_info_id IS NOT NULL OR NEW.box_info_id IS NOT NULL)
        AND (OLD.box_info_id, OLD.ready_at, OLD.bag_id, OLD.center, OLD.center_phone, OLD.center_address)
            IS DISTINCT FROM
            (NEW.box_info_id, NEW.ready_at, NEW.bag_id, NEW.center, NEW.center_phone, NEW.center_address))
  EXECUTE FUNCTION public.ft_box_dest_wow_on_box_change();

DROP TRIGGER IF EXISTS ft_box_dest_wow_on_box_delete ON public.ft_wow_boxes;
CREATE TRIGGER ft_box_dest_wow_on_box_delete
  AFTER DELETE ON public.ft_wow_boxes
  FOR EACH ROW
  WHEN (OLD.box_info_id IS NOT NULL)
  EXECUTE FUNCTION public.ft_box_dest_wow_on_box_change();

-- ============================================================
-- 4) 등록 삭제 (고객) — 발주서 자동 등록은 지울 수 없다 (나머지는 005 와 같다)
-- ============================================================
CREATE OR REPLACE FUNCTION public.ft_box_dest_remove(
  p_user_id uuid,
  p_reg_id  uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_reg ft_box_dest_regs%ROWTYPE;
  v_bad text;
BEGIN
  SELECT * INTO v_reg FROM ft_box_dest_regs WHERE id = p_reg_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'request: 등록을 찾을 수 없습니다. 새로고침 후 확인해 주세요.';
  END IF;
  IF v_reg.user_id IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'request: 다른 팀의 등록은 지울 수 없습니다.';
  END IF;
  IF v_reg.ship_mode = 'WOW' THEN
    RAISE EXCEPTION 'request: 발주서의 센터로 자동 등록된 박스는 지울 수 없습니다.';
  END IF;

  PERFORM 1 FROM ft_box_info WHERE dest_reg_id = p_reg_id ORDER BY id FOR UPDATE;

  SELECT string_agg(box_code, ', ' ORDER BY box_code) INTO v_bad
    FROM ft_box_info WHERE dest_reg_id = p_reg_id AND shipment_id IS NOT NULL;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'request: 이미 출고된 박스가 있어 지울 수 없습니다. (%)', v_bad;
  END IF;

  UPDATE ft_box_info
     SET dest_method   = NULL,
         dest_name     = NULL,
         dest_phone    = NULL,
         dest_address  = NULL,
         dest_reg_id   = NULL,
         dest_doc_page = NULL
   WHERE dest_reg_id = p_reg_id;

  DELETE FROM ft_box_dest_regs WHERE id = p_reg_id;

  RETURN jsonb_build_object('id', p_reg_id, 'doc_path', v_reg.doc_path);
END;
$$;

-- ============================================================
-- 5) 합배송 잠금 (007) — 와우 박스는 전과 같은 안내(WOW_BOX_LOCKED)
--    트리거는 이름 순으로 돌아 이 잠금이 와우 잠금(ft_wow_box_info_guard)보다 먼저 걸린다
-- ============================================================
CREATE OR REPLACE FUNCTION public.ft_box_dest_merge_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM ft_box_dest_regs WHERE id = NEW.dest_reg_id AND ship_mode = 'WOW') THEN
    RAISE EXCEPTION 'WOW_BOX_LOCKED';
  END IF;
  RAISE EXCEPTION 'BOX_DEST_LOCKED';
END;
$$;

-- ============================================================
-- 6) 지금 출고 대기 중인 와우 마킹 상자 채우기 (한 번)
-- ============================================================
DO $$
DECLARE
  v_id uuid;
BEGIN
  FOR v_id IN
    SELECT DISTINCT bi.id
      FROM ft_box_info bi
      JOIN ft_wow_boxes w ON w.box_info_id = bi.id
     WHERE bi.shipment_id IS NULL
     ORDER BY bi.id
  LOOP
    PERFORM ft_box_dest_wow_sync(v_id);
  END LOOP;
END;
$$;

-- ── 확인 ──
-- SELECT r.ship_mode, count(*) AS regs,
--        count(*) FILTER (WHERE b.shipment_id IS NULL) AS unshipped
--   FROM public.ft_box_dest_regs r JOIN public.ft_box_info b ON b.dest_reg_id = r.id GROUP BY 1;

-- ── 롤백 ──
--   DROP TRIGGER IF EXISTS ft_box_dest_wow_on_box_insert ON public.ft_wow_boxes;
--   DROP TRIGGER IF EXISTS ft_box_dest_wow_on_box_update ON public.ft_wow_boxes;
--   DROP TRIGGER IF EXISTS ft_box_dest_wow_on_box_delete ON public.ft_wow_boxes;
--   UPDATE public.ft_box_info SET dest_method = NULL, dest_name = NULL, dest_phone = NULL, dest_address = NULL,
--          dest_reg_id = NULL, dest_doc_page = NULL
--    WHERE dest_reg_id IN (SELECT id FROM public.ft_box_dest_regs WHERE ship_mode = 'WOW');
--   DELETE FROM public.ft_box_dest_regs WHERE ship_mode = 'WOW';
--   DROP FUNCTION IF EXISTS public.ft_box_dest_wow_on_box_change();
--   DROP FUNCTION IF EXISTS public.ft_box_dest_wow_sync(uuid);
--   supabase/shipment/005_box_destinations.sql 의 제약 2개 · ft_box_dest_remove,
--   007_box_dest_guards.sql 의 ft_box_dest_merge_guard 를 다시 실행

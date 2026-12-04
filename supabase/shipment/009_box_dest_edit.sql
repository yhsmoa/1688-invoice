-- ============================================================
-- 쉽먼트 — 저장된 출고지 수정 · 마대도 등록 줄로
--   앞 단계: supabase/shipment/005_box_destinations.sql · 008_box_dest_wow.sql
--
-- 배경 (2026-12-04)
--   1) 고객이 purchase-agent [출고지 등록] 목록에서 저장된 줄의 처리 · 주소명 · 연락처 · 주소를 바로 고친다.
--      전에는 지우고 다시 등록해야 했고, 발주서로 자동 등록된 와우출고 박스는 처리 방식을 넣을 길이 없었다.
--   2) 와우출고 마대(와우 박스 여럿 = 센터 여럿)는 008 에서 등록 줄이 없었다 → 목록에 보이지 않아 고객이 채울 수 없었다.
--
-- 규칙
--   · ft_box_dest_update : 등록 한 건(그 등록의 박스 전부)의 처리 · 주소명 · 연락처 · 주소를 바꾼다 (고객 — anon 실행)
--       출고된 박스가 있는 등록은 거절 (삭제와 같은 기준)
--       고객이 넣은 등록(로켓그로스 · 일반출고)은 네 칸 모두 필수 — 등록할 때와 같다
--       발주서 자동 등록(WOW)은 빈 칸을 허용한다 — 처리 방식은 발주서에 없고, 마대는 받는 곳이 비어 있다
--       고친 시각 · 사람을 등록 기록에 남긴다 (edited_at · edited_by)
--   · ft_box_dest_wow_sync (008) 을 고친다
--       출고준비된 와우 박스가 묶인 마킹 상자는 모두 'WOW' 등록 줄을 갖는다
--         받는 곳이 하나로 정해진 상자(와우 박스 하나 · 마대 아님 · 센터와 주소 있음) → 발주서 값으로 채운다
--         마대 · 센터 정보가 없는 상자 → 주소명 · 연락처 · 주소를 비운 채로 둔다 (고객이 채운다)
--       처리 방식(dest_method)은 건드리지 않는다 — 고객이 고른 값이다
--       고객이 한 번 고친 등록(edited_at)은 발주서가 바뀌어도 덮어쓰지 않는다
--       출고준비된 와우 박스가 하나도 남지 않으면(출고준비 취소 · 합포장 취소 · 발주취소) 고친 값까지 비운다
--         — 그 상자는 출고 대기 목록에서 빠진다. 마대에서 박스 하나만 빼는 동안에는 남은 박스가 있어 그대로다
--
-- 권한: ft_box_dest_update 는 anon 실행 (ft_box_dest_register · ft_box_dest_remove 와 같다)
--
-- 건수 (2026-12-04): ft_box_dest_regs 33행 (WOW 21) · 미출고 와우 마킹 상자 22 (마대 1 — BR-X-11)
-- 적용: 2026-12-04 (운영 DB mkcxpkblohioqboemmah) — 적용 전에 같은 내용을 한 트랜잭션에서 시험하고 되돌렸다
--   (마대 빈 등록 줄 · WOW 줄 수정 · 고친 줄은 발주서가 바뀌어도 유지 · 고치지 않은 줄은 따라가고 처리 방식 유지
--    · 마대에서 박스 하나만 출고준비를 풀어도 줄 유지 · 고객 등록의 빈 칸/다른 팀/없는 처리 방식 거절 · 출고준비를 풀면 비움)
--   적용 뒤: WOW 등록 22행 (BR-X-09 ~ 30, 마대 BR-X-11 은 빈 줄)
-- ============================================================

-- ============================================================
-- 1) 등록 기록 — 고친 시각 · 사람
-- ============================================================
ALTER TABLE public.ft_box_dest_regs
  ADD COLUMN IF NOT EXISTS edited_at timestamptz,
  ADD COLUMN IF NOT EXISTS edited_by text;

COMMENT ON COLUMN public.ft_box_dest_regs.edited_at IS
  '고객이 저장된 줄을 마지막으로 고친 시각 (ft_box_dest_update). 값이 있는 WOW 등록은 발주서가 바뀌어도 덮어쓰지 않는다';
COMMENT ON COLUMN public.ft_box_dest_regs.edited_by IS '마지막으로 고친 사람';

-- ============================================================
-- 2) 마킹 상자 하나의 출고지를 발주서에 맞춘다 (008 의 함수를 고친다 — 유일한 계산처)
-- ============================================================
CREATE OR REPLACE FUNCTION public.ft_box_dest_wow_sync(p_box_info_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_box     ft_box_info%ROWTYPE;
  v_reg     ft_box_dest_regs%ROWTYPE;
  v_count   int;
  v_ready   int;
  v_bagged  int;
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
    SELECT * INTO v_reg FROM ft_box_dest_regs WHERE id = v_box.dest_reg_id;
    IF v_reg.ship_mode IS DISTINCT FROM 'WOW' THEN
      RETURN;
    END IF;
  END IF;

  SELECT count(*),
         count(*) FILTER (WHERE ready_at IS NOT NULL),
         count(*) FILTER (WHERE bag_id IS NOT NULL)
    INTO v_count, v_ready, v_bagged
    FROM ft_wow_boxes WHERE box_info_id = p_box_info_id;

  IF v_ready > 0
     AND v_box.user_id IS NOT NULL
     AND v_box.master_box_id IS NULL AND v_box.master_box_code IS NULL THEN
    -- ── 등록 줄을 둔다. 받는 곳이 하나로 정해진 상자만 발주서 값으로 채운다 ──
    IF v_count = 1 AND v_bagged = 0 THEN
      SELECT * INTO v_wow FROM ft_wow_boxes WHERE box_info_id = p_box_info_id;
      v_name    := NULLIF(btrim(COALESCE(v_wow.center, '')), '');
      v_address := NULLIF(btrim(COALESCE(v_wow.center_address, '')), '');
      IF v_name IS NULL OR v_address IS NULL THEN
        v_name := NULL;
        v_address := NULL;
      ELSE
        v_phone := NULLIF(btrim(COALESCE(v_wow.center_phone, '')), '');
      END IF;
    END IF;

    IF v_box.dest_reg_id IS NULL THEN
      v_reg_id := gen_random_uuid();
      INSERT INTO ft_box_dest_regs (id, user_id, ship_mode, created_by)
      VALUES (
        v_reg_id, v_box.user_id, 'WOW',
        (SELECT w.ready_by FROM ft_wow_boxes w
          WHERE w.box_info_id = p_box_info_id AND w.ready_at IS NOT NULL
          ORDER BY w.ready_at, w.id LIMIT 1)
      );
      UPDATE ft_box_info
         SET dest_method   = NULL,
             dest_name     = v_name,
             dest_phone    = v_phone,
             dest_address  = v_address,
             dest_reg_id   = v_reg_id,
             dest_doc_page = NULL
       WHERE id = p_box_info_id;

    ELSIF v_reg.edited_at IS NULL THEN
      -- 고객이 고치지 않은 줄만 발주서를 따라간다 (처리 방식은 건드리지 않는다)
      UPDATE ft_box_info
         SET dest_name    = v_name,
             dest_phone   = v_phone,
             dest_address = v_address
       WHERE id = p_box_info_id
         AND (dest_name, dest_phone, dest_address) IS DISTINCT FROM (v_name, v_phone, v_address);
    END IF;

  ELSIF v_box.dest_reg_id IS NOT NULL THEN
    -- ── 출고준비된 와우 박스가 남지 않았다 → 자동 등록을 비운다 (위에서 'WOW' 등록임을 확인했다) ──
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
-- 3) 저장된 등록 수정 (고객 — anon 실행) : 출고 전에만
--    그 등록의 박스 전부에 같은 값을 쓴다. 한 조건이라도 안 맞으면 아무것도 바꾸지 않는다
--    반환: { id, box_count }
-- ============================================================
CREATE OR REPLACE FUNCTION public.ft_box_dest_update(
  p_user_id    uuid,
  p_reg_id     uuid,
  p_method     text,
  p_name       text,
  p_phone      text,
  p_address    text,
  p_updated_by text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_reg     ft_box_dest_regs%ROWTYPE;
  v_method  text := NULLIF(btrim(COALESCE(p_method, '')), '');
  v_name    text := NULLIF(btrim(COALESCE(p_name, '')), '');
  v_phone   text := NULLIF(btrim(COALESCE(p_phone, '')), '');
  v_address text := NULLIF(btrim(COALESCE(p_address, '')), '');
  v_bad     text;
  v_count   int;
BEGIN
  SELECT * INTO v_reg FROM ft_box_dest_regs WHERE id = p_reg_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'request: 등록을 찾을 수 없습니다. 새로고침 후 확인해 주세요.';
  END IF;
  IF v_reg.user_id IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'request: 다른 팀의 등록은 수정할 수 없습니다.';
  END IF;

  -- ── 입력 검증 ──
  IF v_method IS NOT NULL AND v_method NOT IN ('LOTTE', 'WOORI', 'COMBINED', 'ETC') THEN
    RAISE EXCEPTION 'request: 처리 방법을 다시 선택해 주세요.';
  END IF;
  IF char_length(COALESCE(v_name, '')) > 100 OR char_length(COALESCE(v_phone, '')) > 50
     OR char_length(COALESCE(v_address, '')) > 300 THEN
    RAISE EXCEPTION 'request: 주소명은 100자, 연락처는 50자, 주소는 300자까지 입력할 수 있습니다.';
  END IF;
  -- 고객이 넣은 등록은 등록할 때처럼 네 칸 모두 필수. 발주서 자동 등록(WOW)은 빈 칸을 허용한다
  IF v_reg.ship_mode <> 'WOW' THEN
    IF v_method IS NULL THEN
      RAISE EXCEPTION 'request: 처리 방법을 선택해 주세요.';
    END IF;
    IF v_name IS NULL OR v_phone IS NULL OR v_address IS NULL THEN
      RAISE EXCEPTION 'request: 주소명 · 연락처 · 주소를 모두 입력해 주세요.';
    END IF;
  END IF;

  -- ── 박스 잠금 + 검증: 출고 전 ──
  PERFORM 1 FROM ft_box_info WHERE dest_reg_id = p_reg_id ORDER BY id FOR UPDATE;

  SELECT string_agg(box_code, ', ' ORDER BY box_code) INTO v_bad
    FROM ft_box_info WHERE dest_reg_id = p_reg_id AND shipment_id IS NOT NULL;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'request: 이미 출고된 박스가 있어 수정할 수 없습니다. (%)', v_bad;
  END IF;

  -- ── 저장 ──
  UPDATE ft_box_info
     SET dest_method  = v_method,
         dest_name    = v_name,
         dest_phone   = v_phone,
         dest_address = v_address
   WHERE dest_reg_id = p_reg_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count = 0 THEN
    RAISE EXCEPTION 'request: 등록에 남은 박스가 없습니다. 새로고침 후 확인해 주세요.';
  END IF;

  UPDATE ft_box_dest_regs
     SET edited_at = now(),
         edited_by = NULLIF(btrim(COALESCE(p_updated_by, '')), '')
   WHERE id = p_reg_id;

  RETURN jsonb_build_object('id', p_reg_id, 'box_count', v_count);
END;
$$;

REVOKE ALL ON FUNCTION public.ft_box_dest_update(uuid, uuid, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ft_box_dest_update(uuid, uuid, text, text, text, text, text)
  TO anon, authenticated, service_role;

-- ============================================================
-- 4) 지금 출고 대기 중인 와우 마킹 상자 다시 맞추기 (한 번) — 마대에 등록 줄이 생긴다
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

-- ── 롤백 ──
--   DROP FUNCTION IF EXISTS public.ft_box_dest_update(uuid, uuid, text, text, text, text, text);
--   supabase/shipment/008_box_dest_wow.sql 의 ft_box_dest_wow_sync 를 다시 실행한 뒤, 같은 파일 6) 의 채우기를 다시 돌린다
--     (마대의 빈 등록 줄 · 고객이 고친 값은 008 의 규칙으로 돌아간다)
--   ALTER TABLE public.ft_box_dest_regs DROP COLUMN IF EXISTS edited_at, DROP COLUMN IF EXISTS edited_by;

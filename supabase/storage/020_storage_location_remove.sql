-- ============================================================
-- 020_storage_location_remove.sql — 위치 삭제 ([재고] 의 [위치라벨] → [선택한 위치 삭제])
--
-- 왜
--   번호를 잘못 넣어 만든 위치(예: BR-07 을 BR-7 로)가 "등록된 위치" 에 계속 남아
--   [다음 번호] 와 목록을 어지럽힌다. 지울 길이 없었다.
--
-- 지우는 방식 — 행을 없애지 않고 "삭제됨" 으로 표시한다 (active = false + 누가 · 언제)
--   · 재고 이동 기록(ft_storage_movements) · 와우 선반 기록(ft_wow_finds)이 위치 행을 가리킨다.
--     행을 없애면 지난 기록이 어느 위치였는지 잃는다 → 기록은 그대로 두고 목록에서만 뺀다
--   · 지금 재고가 들어 있는 위치는 지울 수 없다 (LOCATION_NOT_EMPTY) — 먼저 옮기거나 꺼낸 뒤에
--   · 여러 개를 한 번에 — 하나라도 걸리면 아무것도 지우지 않는다
--
-- 지운 번호를 다시 쓰면 되살아난다 (없는 번호를 처음 쓸 때 자동으로 등록되는 것과 같은 규칙)
--   · [위치라벨] 로 다시 뽑을 때           → ft_storage_location_register 가 되살린다
--   · 그 위치로 재고가 들어올 때            → 아래 트리거가 되살린다
--       배치 · 위치 이동 · 수량 조정 · 꺼낸 것 되돌리기 — 어느 길이든 ft_storage_movements 에 delta > 0 으로 남는다
--     그래서 "재고가 있는데 목록에는 없는 위치" 는 생기지 않는다
--
-- 동시에 일어날 때
--   삭제는 위치 행을 FOR UPDATE 로 잠근 뒤 재고를 본다. 재고를 넣는 쪽 트리거는 같은 행을 FOR KEY SHARE 로 잡는다.
--     · 넣는 쪽이 먼저   → 삭제가 기다렸다가 재고를 보고 거절한다
--     · 삭제가 먼저      → 넣는 쪽이 기다렸다가 삭제된 것을 보고 되살린다
--
-- 건수 (2026-12-04): ft_storage_locations 117 (삭제됨 0) · ft_storage_movements 1,462
--   재고가 없는 위치 2 (04 · BR-7 — 둘 다 이동 기록 2건)
-- 권한: service role 전용 (DELETE /api/ft/storage/locations)
-- 오류: LOCATION_NOT_FOUND:<번호,…>  없는 번호이거나 이미 삭제된 위치
--       LOCATION_NOT_EMPTY:<번호,…>  재고가 들어 있는 위치
--
-- 적용 상태: 운영 DB(mkcxpkblohioqboemmah) 적용 (2026-12-04)
-- ============================================================

-- ============================================================
-- 1) 삭제 기록 칸 — active = false 는 곧 "삭제됨" (둘이 어긋나지 않게 제약으로 묶는다)
-- ============================================================
ALTER TABLE public.ft_storage_locations
  ADD COLUMN IF NOT EXISTS removed_at timestamptz,
  ADD COLUMN IF NOT EXISTS removed_by text;

COMMENT ON COLUMN public.ft_storage_locations.active IS
  '쓰는 위치인지 — false = 삭제됨 (removed_at · removed_by). 목록에서만 빠지고 지난 기록은 그대로 가리킨다';
COMMENT ON COLUMN public.ft_storage_locations.removed_at IS '삭제한 시각 (되살리면 NULL)';
COMMENT ON COLUMN public.ft_storage_locations.removed_by IS '삭제한 담당자 (되살리면 NULL)';

ALTER TABLE public.ft_storage_locations
  DROP CONSTRAINT IF EXISTS ft_storage_locations_removed_chk;
ALTER TABLE public.ft_storage_locations
  ADD CONSTRAINT ft_storage_locations_removed_chk CHECK (active = (removed_at IS NULL));

-- ============================================================
-- 2) 위치로 이동 기록 찾기 — 삭제 전 재고 확인 · 위치 행 참조 검사가 기록 전체를 훑지 않게
-- ============================================================
CREATE INDEX IF NOT EXISTS ft_storage_movements_location_idx
  ON public.ft_storage_movements (location_id);

-- ============================================================
-- 3) 위치 미리 등록 (015 를 다시 정의) — 삭제된 번호는 되살린다
--   반환 registered = 새로 만든 수 + 되살린 수
-- ============================================================
CREATE OR REPLACE FUNCTION public.ft_storage_location_register(
  p_codes         text[],
  p_operator_name text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_codes text[];
  v_bad   text;
  v_count int;
BEGIN
  SELECT array_agg(DISTINCT upper(trim(c)))
    INTO v_codes
    FROM unnest(COALESCE(p_codes, ARRAY[]::text[])) AS c;

  IF v_codes IS NULL THEN
    RAISE EXCEPTION 'LOCATION_INVALID_CODE:';
  END IF;

  -- ── 번호 검사: 길이 · 한 바이트 글자만 · 띄어쓰기/제어문자 없음 ──
  SELECT COALESCE(c, '') INTO v_bad
    FROM unnest(v_codes) AS c
   WHERE c IS NULL
      OR char_length(c) NOT BETWEEN 1 AND 20
      OR octet_length(c) <> char_length(c)
      OR c ~ '[[:space:][:cntrl:]]'
   LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'LOCATION_INVALID_CODE:%', v_bad;
  END IF;

  -- 이미 쓰는 번호는 그대로 둔다 (수에서 빠진다). 삭제된 번호는 되살린다
  INSERT INTO ft_storage_locations AS l (code, created_by)
  SELECT c, p_operator_name
    FROM unnest(v_codes) AS c
  ON CONFLICT (code) DO UPDATE
     SET active = true, removed_at = NULL, removed_by = NULL
   WHERE NOT l.active;
  GET DIAGNOSTICS v_count = ROW_COUNT;

  RETURN jsonb_build_object('registered', v_count);
END;
$$;

REVOKE ALL ON FUNCTION public.ft_storage_location_register(text[], text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ft_storage_location_register(text[], text) TO service_role;

-- ============================================================
-- 4) 위치 삭제
--   번호는 upper(trim) 해서 찾는다 (등록과 같은 다듬기). 빈 값은 버린다
--   반환: { removed: 삭제한 수 }
-- ============================================================
CREATE OR REPLACE FUNCTION public.ft_storage_location_remove(
  p_codes         text[],
  p_operator_name text
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_codes   text[];
  v_ids     uuid[];
  v_found   text[];
  v_missing text;
  v_busy    text;
  v_count   int;
BEGIN
  SELECT array_agg(DISTINCT upper(trim(c)))
    INTO v_codes
    FROM unnest(COALESCE(p_codes, ARRAY[]::text[])) AS c
   WHERE trim(COALESCE(c, '')) <> '';

  IF v_codes IS NULL THEN
    RAISE EXCEPTION 'LOCATION_NOT_FOUND:';
  END IF;

  -- ── 쓰는 위치만 잠근다 (번호순 — 여럿을 지울 때 서로 엇갈려 기다리지 않게) ──
  SELECT array_agg(l.id), array_agg(l.code)
    INTO v_ids, v_found
    FROM (
      SELECT id, code
        FROM ft_storage_locations
       WHERE code = ANY (v_codes) AND active
       ORDER BY code
         FOR UPDATE
    ) AS l;

  SELECT string_agg(c, ',' ORDER BY c) INTO v_missing
    FROM unnest(v_codes) AS c
   WHERE c <> ALL (COALESCE(v_found, ARRAY[]::text[]));
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'LOCATION_NOT_FOUND:%', v_missing;
  END IF;

  -- ── 재고가 들어 있으면 거절 (잠근 뒤에 본다 — 그사이 들어온 재고까지 보인다) ──
  SELECT string_agg(DISTINCT l.code, ',' ORDER BY l.code) INTO v_busy
    FROM ft_storage_balance b
    JOIN ft_storage_locations l ON l.id = b.location_id
   WHERE b.location_id = ANY (v_ids);
  IF v_busy IS NOT NULL THEN
    RAISE EXCEPTION 'LOCATION_NOT_EMPTY:%', v_busy;
  END IF;

  UPDATE ft_storage_locations
     SET active = false, removed_at = now(), removed_by = p_operator_name
   WHERE id = ANY (v_ids);
  GET DIAGNOSTICS v_count = ROW_COUNT;

  RETURN jsonb_build_object('removed', v_count);
END;
$$;

REVOKE ALL ON FUNCTION public.ft_storage_location_remove(text[], text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ft_storage_location_remove(text[], text) TO service_role;

-- ============================================================
-- 5) 삭제된 위치로 재고가 들어오면 되살린다
--   ft_storage_movements 에 delta > 0 이 남을 때 (배치 · 이동 도착 · 조정 증가 · 꺼낸 것 되돌리기)
--   먼저 위치 행을 FOR KEY SHARE 로 잡는다 — 진행 중인 삭제(FOR UPDATE)가 끝나기를 기다렸다가 그 결과를 본다
-- ============================================================
CREATE OR REPLACE FUNCTION public.ft_storage_location_revive()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  PERFORM 1 FROM ft_storage_locations WHERE id = NEW.location_id FOR KEY SHARE;

  UPDATE ft_storage_locations
     SET active = true, removed_at = NULL, removed_by = NULL
   WHERE id = NEW.location_id AND NOT active;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS ft_storage_location_revive_on_movement ON public.ft_storage_movements;
CREATE TRIGGER ft_storage_location_revive_on_movement
  AFTER INSERT ON public.ft_storage_movements
  FOR EACH ROW
  WHEN (NEW.delta > 0)
  EXECUTE FUNCTION public.ft_storage_location_revive();

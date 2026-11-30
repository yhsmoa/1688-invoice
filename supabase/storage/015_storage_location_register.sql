-- ============================================================
-- 위치 미리 등록 — [재고] 의 [위치라벨] 이 아직 없는 위치의 라벨을 뽑을 때
--
--   위치는 지금까지 첫 배치 · 위치 이동 때만 생겼다 (ft_storage_putaway · ft_storage_move 의 자동 등록).
--   라벨을 먼저 뽑아 선반 · 박스에 붙이는 경우엔 아직 위치가 없다 → 라벨을 뽑으면 위치로 등록한다.
--     · 그래야 [위치라벨] 의 "다음 번호" 가 이미 뽑은 번호를 건너뛴다 (BR-81 을 뽑았으면 다음은 BR-82)
--
--   번호 규칙은 자유다 (BR-01 · A-01-3 …). 다만 라벨의 바코드(Code128)로 찍고 스캔으로 다시 읽어야 하므로
--     · upper(trim) 한 값이 1~20자
--     · 영문 · 숫자 · 기호만 (한글 등 여러 바이트 글자 · 띄어쓰기 · 제어문자 불가)
--     하나라도 어기면 아무것도 등록하지 않는다.
--   이미 있는 번호는 그대로 둔다 (등록 수에서 빠진다).
--   같은 검사: app/storage/utils/locationCodes.ts (화면 · API)
--
--   권한: service role 전용 (POST /api/ft/storage/locations)
--   오류: LOCATION_INVALID_CODE:<번호>
--   반환: { registered: 새로 등록한 수 }
--
-- 적용 상태: 운영 DB(mkcxpkblohioqboemmah) 적용 (2026-11-30)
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

  INSERT INTO ft_storage_locations (code, created_by)
  SELECT c, p_operator_name
    FROM unnest(v_codes) AS c
  ON CONFLICT (code) DO NOTHING;
  GET DIAGNOSTICS v_count = ROW_COUNT;

  RETURN jsonb_build_object('registered', v_count);
END;
$$;

REVOKE ALL ON FUNCTION public.ft_storage_location_register(text[], text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ft_storage_location_register(text[], text) TO service_role;

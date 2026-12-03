-- ============================================================
-- 쉽먼트 — 출고지 등록 보호 규칙 · 출고일 계산 보강
--   앞 단계: supabase/shipment/005_box_destinations.sql · 006_shipment_date_from_no.sql
--
-- 배경 (2026-12-04 검토)
--   1) 합배송 하위 박스는 마스터 박스에 실려 나가므로 자기 출고지를 가질 수 없다.
--      그런데 등록 함수는 하위 박스를 받아 주고, 합배송(PATCH master_box_id)은 출고지가 있는 박스도 합쳐 줬다.
--   2) 박스 행이 지워지면(빈 박스 삭제 · 와우 취소) 등록 기록만 남아, 고객 화면에서 보이지도 지워지지도 않았다.
--   3) 006 의 출고번호 검사 '\d' 는 전각 숫자까지 받는다 → '[0-9]', 트리거 함수에 search_path 고정.
--
-- 규칙
--   · ft_box_dest_register : 합배송 하위 박스는 거절 ('request: …' — 고객 화면에 그대로 보인다)
--   · 합배송 : 출고지가 등록된 박스를 하위로 넣으면 거절 (예외 'BOX_DEST_LOCKED' → box-info PATCH 가 409 로 안내)
--   · 박스 행 삭제 : 그 등록에 남은 박스가 없으면 등록 기록도 지운다
--     (PDF 파일은 기록이 사라진 파일이 되어 고객 화면의 정리로 지워진다 — 005 의 6) 정책)
--
-- 건수 (2026-12-04): ft_box_dest_regs 0행 · 출고지가 있는 박스 0 · 출고번호 끝 6자리 이상 0
-- 적용: 2026-12-04 (운영 DB mkcxpkblohioqboemmah)
-- ============================================================

-- ============================================================
-- 1) 출고지 등록 — 합배송 하위 박스 거절 (나머지는 005 와 같다)
-- ============================================================
CREATE OR REPLACE FUNCTION public.ft_box_dest_register(
  p_user_id        uuid,
  p_reg_id         uuid,
  p_ship_mode      text,
  p_box_ids        uuid[],
  p_method         text,
  p_name           text,
  p_phone          text,
  p_address        text,
  p_doc_file_name  text DEFAULT NULL,
  p_doc_page_count int  DEFAULT NULL,
  p_doc_bytes      int  DEFAULT NULL,
  p_created_by     text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count   int  := COALESCE(cardinality(p_box_ids), 0);
  v_name    text := NULLIF(btrim(COALESCE(p_name, '')), '');
  v_phone   text := NULLIF(btrim(COALESCE(p_phone, '')), '');
  v_address text := NULLIF(btrim(COALESCE(p_address, '')), '');
  v_file    text := NULLIF(btrim(COALESCE(p_doc_file_name, '')), '');
  v_rocket  boolean := (p_ship_mode = 'ROCKET_GROWTH');
  v_path    text;
  v_found   int;
  v_bad     text;
BEGIN
  -- ── 입력 검증 ──
  IF p_user_id IS NULL OR p_reg_id IS NULL THEN
    RAISE EXCEPTION 'request: 로그인 정보가 없습니다.';
  END IF;
  IF p_ship_mode IS NULL OR p_ship_mode NOT IN ('ROCKET_GROWTH', 'GENERAL') THEN
    RAISE EXCEPTION 'request: 출고 방식을 선택해 주세요.';
  END IF;
  IF p_method IS NULL OR p_method NOT IN ('LOTTE', 'WOORI', 'COMBINED', 'ETC') THEN
    RAISE EXCEPTION 'request: 처리 방법을 선택해 주세요.';
  END IF;
  IF v_name IS NULL OR v_phone IS NULL OR v_address IS NULL THEN
    RAISE EXCEPTION 'request: 주소명 · 연락처 · 주소를 모두 입력해 주세요.';
  END IF;
  IF char_length(v_name) > 100 OR char_length(v_phone) > 50 OR char_length(v_address) > 300 THEN
    RAISE EXCEPTION 'request: 주소명은 100자, 연락처는 50자, 주소는 300자까지 입력할 수 있습니다.';
  END IF;
  IF v_count = 0 THEN
    RAISE EXCEPTION 'request: 박스를 선택해 주세요.';
  END IF;
  IF v_count > 500 THEN
    RAISE EXCEPTION 'request: 한 번에 500박스까지 등록할 수 있습니다.';
  END IF;
  IF (SELECT count(DISTINCT x) FROM unnest(p_box_ids) AS x) <> v_count THEN
    RAISE EXCEPTION 'request: 같은 박스가 두 번 선택되었습니다. 새로고침 후 다시 시도해 주세요.';
  END IF;
  IF EXISTS (SELECT 1 FROM ft_box_dest_regs WHERE id = p_reg_id) THEN
    RAISE EXCEPTION 'request: 이미 저장된 등록입니다. 새로고침 후 확인해 주세요.';
  END IF;

  -- ── 로켓그로스: 부착문서 PDF (장 수 = 박스 수, 파일은 이미 올라와 있어야 한다) ──
  IF v_rocket THEN
    v_path := p_user_id::text || '/' || p_reg_id::text || '.pdf';
    IF v_file IS NULL OR p_doc_page_count IS NULL OR p_doc_page_count <= 0
       OR p_doc_bytes IS NULL OR p_doc_bytes <= 0 THEN
      RAISE EXCEPTION 'request: 부착문서 PDF 를 첨부해 주세요.';
    END IF;
    IF p_doc_page_count <> v_count THEN
      RAISE EXCEPTION 'request: PDF 는 %장인데 박스는 %개 선택했습니다. 장 수와 박스 수를 맞춰 주세요.',
        p_doc_page_count, v_count;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'box-docs' AND name = v_path) THEN
      RAISE EXCEPTION 'request: 부착문서 파일이 올라오지 않았습니다. 다시 시도해 주세요.';
    END IF;
  END IF;

  -- ── 박스 잠금 + 검증: 내 박스 · 미출고 · 합배송 하위 아님 · 아직 출고지 없음 ──
  PERFORM 1 FROM ft_box_info WHERE id = ANY (p_box_ids) ORDER BY id FOR UPDATE;

  SELECT count(*) INTO v_found FROM ft_box_info WHERE id = ANY (p_box_ids);
  IF v_found <> v_count THEN
    RAISE EXCEPTION 'request: 없어진 박스가 있습니다. 새로고침 후 다시 선택해 주세요.';
  END IF;
  IF EXISTS (SELECT 1 FROM ft_box_info WHERE id = ANY (p_box_ids) AND user_id IS DISTINCT FROM p_user_id) THEN
    RAISE EXCEPTION 'request: 다른 팀의 박스는 등록할 수 없습니다.';
  END IF;

  SELECT string_agg(box_code, ', ' ORDER BY box_code) INTO v_bad
    FROM ft_box_info WHERE id = ANY (p_box_ids) AND shipment_id IS NOT NULL;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'request: 이미 출고된 박스가 있습니다. (%) 새로고침 후 다시 선택해 주세요.', v_bad;
  END IF;

  SELECT string_agg(box_code, ', ' ORDER BY box_code) INTO v_bad
    FROM ft_box_info
   WHERE id = ANY (p_box_ids) AND (master_box_id IS NOT NULL OR master_box_code IS NOT NULL);
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'request: 합배송으로 다른 박스에 합쳐진 박스는 출고지를 따로 등록할 수 없습니다. (%) 새로고침 후 다시 선택해 주세요.', v_bad;
  END IF;

  SELECT string_agg(box_code, ', ' ORDER BY box_code) INTO v_bad
    FROM ft_box_info WHERE id = ANY (p_box_ids) AND dest_reg_id IS NOT NULL;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'request: 이미 출고지가 등록된 박스가 있습니다. (%) 새로고침 후 다시 선택해 주세요.', v_bad;
  END IF;

  -- ── 저장 ──
  INSERT INTO ft_box_dest_regs (
    id, user_id, ship_mode, doc_path, doc_file_name, doc_page_count, doc_bytes, created_by
  ) VALUES (
    p_reg_id, p_user_id, p_ship_mode,
    v_path,
    CASE WHEN v_rocket THEN v_file END,
    CASE WHEN v_rocket THEN p_doc_page_count END,
    CASE WHEN v_rocket THEN p_doc_bytes END,
    NULLIF(btrim(COALESCE(p_created_by, '')), '')
  );

  UPDATE ft_box_info b
     SET dest_method   = p_method,
         dest_name     = v_name,
         dest_phone    = v_phone,
         dest_address  = v_address,
         dest_reg_id   = p_reg_id,
         dest_doc_page = CASE WHEN v_rocket THEN x.ord::int END
    FROM unnest(p_box_ids) WITH ORDINALITY AS x(id, ord)
   WHERE b.id = x.id;

  RETURN jsonb_build_object('id', p_reg_id, 'box_count', v_count);
END;
$$;

-- ============================================================
-- 2) 합배송 잠금 — 출고지가 있는 박스는 하위 박스가 될 수 없다
--    (마스터 쪽은 막지 않는다 — 하위 박스는 마스터의 출고지로 함께 나간다)
--    오류: BOX_DEST_LOCKED
-- ============================================================
CREATE OR REPLACE FUNCTION public.ft_box_dest_merge_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'BOX_DEST_LOCKED';
END;
$$;

DROP TRIGGER IF EXISTS ft_box_dest_merge_guard ON public.ft_box_info;
CREATE TRIGGER ft_box_dest_merge_guard
  BEFORE UPDATE OF master_box_id, master_box_code, dest_reg_id ON public.ft_box_info
  FOR EACH ROW
  WHEN (NEW.dest_reg_id IS NOT NULL AND (NEW.master_box_id IS NOT NULL OR NEW.master_box_code IS NOT NULL))
  EXECUTE FUNCTION public.ft_box_dest_merge_guard();

-- ============================================================
-- 3) 박스 행 삭제 → 박스가 하나도 남지 않은 등록 기록 정리
--    박스를 지우는 길(빈 박스 삭제 · 와우 취소 등)이 어디든 여기서 한 번에 처리한다.
--    ft_box_dest_regs 는 anon 쓰기가 막혀 있어 SECURITY DEFINER 로 지운다
-- ============================================================
CREATE OR REPLACE FUNCTION public.ft_box_dest_cleanup_on_box_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  DELETE FROM ft_box_dest_regs r
   WHERE r.id = OLD.dest_reg_id
     AND NOT EXISTS (SELECT 1 FROM ft_box_info b WHERE b.dest_reg_id = r.id);
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.ft_box_dest_cleanup_on_box_delete() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS ft_box_dest_cleanup_on_box_delete ON public.ft_box_info;
CREATE TRIGGER ft_box_dest_cleanup_on_box_delete
  AFTER DELETE ON public.ft_box_info
  FOR EACH ROW
  WHEN (OLD.dest_reg_id IS NOT NULL)
  EXECUTE FUNCTION public.ft_box_dest_cleanup_on_box_delete();

-- ============================================================
-- 4) 출고일 계산 보강 (006) — 반각 숫자만 · search_path 고정
-- ============================================================
CREATE OR REPLACE FUNCTION public.ft_shipments_set_date()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_digits text := substring(NEW.shipment_no FROM '([0-9]{6})$');
BEGIN
  IF v_digits IS NULL THEN
    RAISE EXCEPTION 'shipment: 출고번호 끝 6자리가 날짜(YYMMDD)가 아닙니다 (%)', NEW.shipment_no;
  END IF;

  BEGIN
    NEW.date := make_date(
      2000 + substr(v_digits, 1, 2)::int,
      substr(v_digits, 3, 2)::int,
      substr(v_digits, 5, 2)::int
    );
  EXCEPTION WHEN datetime_field_overflow THEN
    RAISE EXCEPTION 'shipment: 출고번호 끝 6자리가 없는 날짜입니다 (%)', NEW.shipment_no;
  END;

  RETURN NEW;
END;
$$;

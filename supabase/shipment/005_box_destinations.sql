-- ============================================================
-- 쉽먼트 — 박스 출고지 등록 · 부착문서 (purchase-agent 출고준비 ↔ 1688-invoice 쉽먼트 V2)
--
-- 흐름
--   고객(purchase-agent) : 출고준비 [출고지 등록] 모달
--     · 출고 방식(로켓그로스 / 일반출고)을 고르고 박스를 선택 → 처리 · 주소명 · 연락처 · 주소 입력 → [추가]
--     · 로켓그로스는 부착문서 PDF 한 개를 올린다 — PDF 장 수 = 선택한 박스 수, 박스 순서대로 한 장씩 짝
--       1) PDF 를 버킷 box-docs 의 {user_id}/{등록 id}.pdf 로 올린다            (anon INSERT)
--       2) ft_box_dest_register 로 등록 기록 + 박스별 값 저장                  (anon 실행)
--     · 등록 줄의 파일 아이콘 × → ft_box_dest_remove 로 박스 값 · 등록 기록을 지운 뒤 파일도 지운다
--   창고(1688-invoice)   : 쉽먼트 V2 [부착문서 A / B / C]
--     · 그 타입 박스의 장만 모아 한 PDF 로, 장마다 마킹번호(박스코드)를 찍어 내려준다 (service role)
--
-- 저장 위치
--   · ft_box_dest_regs : [추가] 한 번 = 1행. 어떤 방식으로 · 어떤 PDF(원래 파일명 · 장 수)를 썼는지 남긴다
--   · ft_box_info      : 박스마다 처리 · 주소명 · 연락처 · 주소 (+ 등록 기록 id · PDF 몇 번째 장)
--     박스 행은 출고 뒤에도 남으므로(박스코드만 재사용, 행은 출고마다 새로 생김) 출고 이력에서 그대로 조회된다
--   · 버킷 box-docs    : PDF 는 등록 한 건에 파일 하나 — 박스마다 복사하지 않는다 (용량)
--     경로에 한글 파일명을 쓸 수 없어(Storage 키 제한) 원래 파일명은 ft_box_dest_regs.doc_file_name 에 둔다
--
-- 권한
--   · ft_box_info 는 RLS 켜짐 + anon SELECT 정책만 → 고객 쓰기는 SECURITY DEFINER 함수로만
--   · ft_box_dest_regs : RLS 끔 (다른 ft_* 와 동일, 팀 격리는 user_id 조건) — anon 은 SELECT 만
--   · 버킷 box-docs(private) : anon 은 정해진 경로로 올리기만 한다.
--     읽기 · 지우기는 "등록 기록이 가리키지 않는 파일" 만 (등록 실패 · 등록 삭제 뒤 정리용).
--     등록된 PDF 는 service role(1688-invoice)만 읽는다
--   · storage.objects 는 직접 DELETE 가 막혀 있어(protect_objects_delete) 파일 삭제는 Storage API 로 한다
--
-- 건수 (2026-12-03): ft_box_info 2,988행 (미출고 49)
-- 적용 상태: 운영 DB(mkcxpkblohioqboemmah) 적용 (2026-12-03)
-- ============================================================

-- ============================================================
-- 1) 등록 기록
-- ============================================================
CREATE TABLE IF NOT EXISTS public.ft_box_dest_regs (
  id             uuid        PRIMARY KEY,
  user_id        uuid        NOT NULL,
  ship_mode      text        NOT NULL CHECK (ship_mode IN ('ROCKET_GROWTH', 'GENERAL')),
  doc_path       text,
  doc_file_name  text,
  doc_page_count int         CHECK (doc_page_count > 0),
  doc_bytes      int         CHECK (doc_bytes > 0),
  created_by     text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  -- 로켓그로스 = PDF 있음 / 일반출고 = PDF 없음
  CONSTRAINT ft_box_dest_regs_doc_chk CHECK (
    (ship_mode = 'ROCKET_GROWTH'
      AND doc_path IS NOT NULL AND doc_file_name IS NOT NULL AND doc_page_count IS NOT NULL AND doc_bytes IS NOT NULL)
    OR
    (ship_mode = 'GENERAL'
      AND doc_path IS NULL AND doc_file_name IS NULL AND doc_page_count IS NULL AND doc_bytes IS NULL)
  )
);

COMMENT ON TABLE public.ft_box_dest_regs IS
  '박스 출고지 등록 기록 — 고객 [출고지 등록] 의 [추가] 한 번 = 1행. 쓰기는 ft_box_dest_* 함수로만';
COMMENT ON COLUMN public.ft_box_dest_regs.id IS '화면이 만든 uuid — 부착문서 파일 경로({user_id}/{id}.pdf)와 같은 값';
COMMENT ON COLUMN public.ft_box_dest_regs.ship_mode IS '출고 방식: ROCKET_GROWTH(로켓그로스 — 부착문서 PDF 있음) / GENERAL(일반출고)';
COMMENT ON COLUMN public.ft_box_dest_regs.doc_path IS '버킷 box-docs 안의 경로';
COMMENT ON COLUMN public.ft_box_dest_regs.doc_file_name IS '고객이 올린 PDF 의 원래 파일명';
COMMENT ON COLUMN public.ft_box_dest_regs.doc_page_count IS 'PDF 장 수 = 등록한 박스 수';

CREATE UNIQUE INDEX IF NOT EXISTS ft_box_dest_regs_doc_path_uniq
  ON public.ft_box_dest_regs (doc_path) WHERE doc_path IS NOT NULL;
CREATE INDEX IF NOT EXISTS ft_box_dest_regs_user_idx
  ON public.ft_box_dest_regs (user_id, created_at);

ALTER TABLE public.ft_box_dest_regs DISABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.ft_box_dest_regs FROM anon, authenticated;
GRANT SELECT ON public.ft_box_dest_regs TO anon, authenticated;

-- ============================================================
-- 2) 박스별 출고지 — ft_box_info
-- ============================================================
ALTER TABLE public.ft_box_info
  ADD COLUMN IF NOT EXISTS dest_method   text CHECK (dest_method IN ('LOTTE', 'WOORI', 'COMBINED', 'ETC')),
  ADD COLUMN IF NOT EXISTS dest_name     text,
  ADD COLUMN IF NOT EXISTS dest_phone    text,
  ADD COLUMN IF NOT EXISTS dest_address  text,
  ADD COLUMN IF NOT EXISTS dest_reg_id   uuid REFERENCES public.ft_box_dest_regs (id),
  ADD COLUMN IF NOT EXISTS dest_doc_page int  CHECK (dest_doc_page > 0);

COMMENT ON COLUMN public.ft_box_info.dest_method IS '출고지 처리: LOTTE(롯데택배) / WOORI(우리택배) / COMBINED(합배송) / ETC(기타)';
COMMENT ON COLUMN public.ft_box_info.dest_name IS '출고지 주소명';
COMMENT ON COLUMN public.ft_box_info.dest_phone IS '출고지 연락처';
COMMENT ON COLUMN public.ft_box_info.dest_address IS '출고지 주소';
COMMENT ON COLUMN public.ft_box_info.dest_reg_id IS '출고지 등록 기록 (ft_box_dest_regs.id) — 같은 [추가] 로 등록한 박스 묶음';
COMMENT ON COLUMN public.ft_box_info.dest_doc_page IS '부착문서 PDF 에서 이 박스의 장 (1부터). 일반출고는 NULL';

CREATE INDEX IF NOT EXISTS ft_box_info_dest_reg_idx
  ON public.ft_box_info (dest_reg_id) WHERE dest_reg_id IS NOT NULL;

-- ============================================================
-- 3) 출고지 등록 (고객 — anon 실행)
--
--   p_box_ids 순서 = PDF 장 순서 (1번째 박스 = 1장). 화면은 박스 타입(A→X) · 번호 순으로 보낸다.
--   로켓그로스는 PDF 를 먼저 올린 뒤 호출한다 — 파일이 없거나 장 수가 박스 수와 다르면 거절.
--   한 박스라도 조건에 안 맞으면 전체 거절 (예외 → 아무것도 저장하지 않음)
--   반환: { id, box_count }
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

  -- ── 박스 잠금 + 검증: 내 박스 · 미출고 · 아직 출고지 없음 ──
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

REVOKE ALL ON FUNCTION public.ft_box_dest_register(uuid, uuid, text, uuid[], text, text, text, text, text, int, int, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ft_box_dest_register(uuid, uuid, text, uuid[], text, text, text, text, text, int, int, text)
  TO anon, authenticated, service_role;

-- ============================================================
-- 4) 출고지 등록 삭제 (고객 — anon 실행) : 출고 전에만
--
--   그 등록의 박스 값(처리 · 주소명 · 연락처 · 주소 · 장 번호)을 비우고 등록 기록을 지운다.
--   반환: { id, doc_path } — 화면이 doc_path 의 파일을 Storage API 로 지운다
--     (기록이 사라진 파일만 지울 수 있다 — 아래 6) 정책)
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

REVOKE ALL ON FUNCTION public.ft_box_dest_remove(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ft_box_dest_remove(uuid, uuid)
  TO anon, authenticated, service_role;

-- ============================================================
-- 5) 부착문서 버킷 — private · PDF 만 · 10MB
-- ============================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('box-docs', 'box-docs', false, 10485760, ARRAY['application/pdf'])
ON CONFLICT (id) DO NOTHING;

-- ============================================================
-- 6) 버킷 정책 (anon = 고객 포털)
--   · 올리기 : {user_id uuid}/{등록 id uuid}.pdf 경로만. 덮어쓰기 없음 (UPDATE 정책 없음)
--   · 읽기 · 지우기 : 등록 기록이 가리키지 않는 파일만 — Storage API 의 삭제는 SELECT + DELETE 가 필요하다
--     등록된 PDF 는 anon 이 읽지도 지우지도 못한다 (지우려면 ft_box_dest_remove 먼저)
-- ============================================================
DROP POLICY IF EXISTS ft_box_docs_anon_insert ON storage.objects;
CREATE POLICY ft_box_docs_anon_insert ON storage.objects
  FOR INSERT TO anon
  WITH CHECK (
    bucket_id = 'box-docs'
    AND name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.pdf$'
  );

DROP POLICY IF EXISTS ft_box_docs_anon_select_unused ON storage.objects;
CREATE POLICY ft_box_docs_anon_select_unused ON storage.objects
  FOR SELECT TO anon
  USING (
    bucket_id = 'box-docs'
    AND NOT EXISTS (SELECT 1 FROM public.ft_box_dest_regs r WHERE r.doc_path = objects.name)
  );

DROP POLICY IF EXISTS ft_box_docs_anon_delete_unused ON storage.objects;
CREATE POLICY ft_box_docs_anon_delete_unused ON storage.objects
  FOR DELETE TO anon
  USING (
    bucket_id = 'box-docs'
    AND NOT EXISTS (SELECT 1 FROM public.ft_box_dest_regs r WHERE r.doc_path = objects.name)
  );

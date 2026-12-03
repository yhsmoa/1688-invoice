-- ============================================================
-- 쉽먼트 출고일 = 출고번호 끝 6자리(YYMMDD)
--   앞 단계: supabase/shipment/001 ~ 005
--
-- 배경
--   출고번호(SHBZ261202)의 6자리는 창고가 [출고] 때 입력한 실제 출고일이다.
--   그런데 ft_shipments.date 에는 [출고] 를 누른 날(브라우저 UTC 날짜)이 들어가
--   207건 중 190건이 1~2일 달랐고, 세 사이트(1688-invoice · stock · purchase)의 화면이
--   date / created_at 을 섞어 보여 줘 같은 쉽먼트의 날짜가 화면마다 달랐다.
--
-- 규칙
--   · ft_shipments.date = 출고번호 끝 6자리 날짜. DB 가 저장할 때마다 출고번호에서 다시 계산한다 (트리거)
--     → 어느 길로 넣든(화면 API · 다른 프로젝트) 두 값이 어긋날 수 없다
--     → 이 스크립트를 먼저 적용해도 그때 운영 중인 화면(date 에 오늘 날짜를 보냄)이 그대로 돌아간다
--   · 끝 6자리가 날짜가 아니면 저장하지 않는다 (예외 'shipment: …')
--   · [출고] 를 누른 시각은 created_at 에 그대로 남는다 (처리 속도 · 와우출고 출고 시각이 쓴다)
--   · 앱도 같은 규칙으로 먼저 검사한다 — lib/shipmentNo.ts (사용자에게 바로 안내하려고)
--
-- 되돌리기: 기존 date 는 모두 created_at 의 한국 날짜와 같았다 (2026-12-03 확인, 207건)
--   → 트리거를 지우고 UPDATE ft_shipments SET date = (created_at AT TIME ZONE 'Asia/Seoul')::date
--
-- 적용: 2026-12-03 (운영 DB mkcxpkblohioqboemmah)
-- ============================================================

-- ============================================================
-- 1) 출고번호 → 출고일 계산 (트리거 함수)
-- ============================================================
CREATE OR REPLACE FUNCTION public.ft_shipments_set_date()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_digits text := substring(NEW.shipment_no FROM '(\d{6})$');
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

-- ============================================================
-- 2) 지난 쉽먼트 바로잡기 — 트리거와 같은 계산
--    (2026-12-03 확인: 207건 모두 끝 6자리가 달력에 있는 날짜)
-- ============================================================
UPDATE public.ft_shipments
SET date = make_date(
  2000 + substr(right(shipment_no, 6), 1, 2)::int,
  substr(right(shipment_no, 6), 3, 2)::int,
  substr(right(shipment_no, 6), 5, 2)::int
)
WHERE date IS DISTINCT FROM make_date(
  2000 + substr(right(shipment_no, 6), 1, 2)::int,
  substr(right(shipment_no, 6), 3, 2)::int,
  substr(right(shipment_no, 6), 5, 2)::int
);

ALTER TABLE public.ft_shipments ALTER COLUMN date SET NOT NULL;
ALTER TABLE public.ft_shipments ALTER COLUMN shipment_no SET NOT NULL;

-- ============================================================
-- 3) 저장할 때마다 출고일을 출고번호에서 계산
-- ============================================================
DROP TRIGGER IF EXISTS ft_shipments_set_date ON public.ft_shipments;
CREATE TRIGGER ft_shipments_set_date
  BEFORE INSERT OR UPDATE OF shipment_no, date ON public.ft_shipments
  FOR EACH ROW EXECUTE FUNCTION public.ft_shipments_set_date();

COMMENT ON COLUMN public.ft_shipments.date IS
  '출고일 = 출고번호 끝 6자리(YYMMDD). 트리거 ft_shipments_set_date 가 저장할 때마다 계산한다. [출고] 를 누른 시각은 created_at';

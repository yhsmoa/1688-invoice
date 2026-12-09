-- ============================================================
-- 급여 지급완료 — 여러 달에 걸친 시간을 한 번에 지급
--   앞 단계: supabase/hr/002_payroll_payments.sql
--
-- 목적:
--   주 단위로 지급하는 직원은 한 주가 달을 넘는다 (예: 11/30 ~ 12/6).
--   002 의 payroll_mark_paid 는 "한 번에 한 달" 만 받아서, 그 한 주를 두 번으로 나눠야 했다.
--   나누면 직원별 금액(시급 × 시간 합, 내림)이 한 번에 계산한 값과 달라질 수 있고
--   [부분엑셀] 한 장과 지급 묶음 하나가 맞지 않게 된다.
--   → 급여장부 3개월 보기에서 달을 넘겨 고른 시간을 한 묶음으로 지급완료한다.
--
-- 바뀌는 것:
--   1) payroll_mark_paid — "같은 달" 검사를 없앤다. 나머지 검증은 그대로
--        (요청 id 전부 존재 · 퇴근 기록 있음 · 근무 분 > 0 · 아직 미지급
--         · 지급일은 오늘(KST) 이하, 가장 늦은 근무일 이상)
--   2) invoiceManager_payroll_payments.payroll_month — 뜻을 분명히 한다:
--        묶음에서 가장 이른 근무일이 속한 달 (그 달 1일).
--        한 달짜리 묶음은 지금까지와 같은 값이고, 달을 넘는 묶음은 시작 달이다.
--        화면·엑셀은 이 값을 읽지 않는다 — 귀속은 항목의 work_date 로 판단한다.
--
-- 기존 데이터: 바꾸지 않는다 (지금까지의 묶음은 모두 한 달짜리라 새 뜻과 같다).
-- 함수 인자·반환 모양은 그대로 — 호출 코드(lib/payrollPayments.markPaid) 변경 없음.
--
-- 적용 대상: 운영 DB manage-item (mkcxpkblohioqboemmah)
-- ============================================================


-- ============================================================
-- 1) 지급완료 — 한 트랜잭션 (달 제한 없음)
--   검증: 요청 id 전부 존재 · 퇴근 기록 있음 · 근무 분 > 0 · 아직 미지급
--         지급일은 오늘(KST) 이하, 가장 늦은 근무일 이상
-- ============================================================
CREATE OR REPLACE FUNCTION public.payroll_mark_paid(
  p_record_ids uuid[],
  p_paid_date  date,
  p_note       text DEFAULT NULL
)
RETURNS json
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_ids         uuid[];
  v_found       integer;
  v_bad         integer;
  v_month       date;
  v_last_work   date;
  v_payment_id  uuid;
  v_minutes     bigint;
  v_today       date := (now() AT TIME ZONE 'Asia/Seoul')::date;
BEGIN
  -- ── 입력 ──
  SELECT array_agg(DISTINCT x) INTO v_ids FROM unnest(p_record_ids) AS x WHERE x IS NOT NULL;
  IF v_ids IS NULL OR cardinality(v_ids) = 0 THEN
    RAISE EXCEPTION 'payroll: 선택된 시간이 없습니다.';
  END IF;
  IF p_paid_date IS NULL THEN
    RAISE EXCEPTION 'payroll: 지급일이 필요합니다.';
  END IF;
  IF p_paid_date > v_today THEN
    RAISE EXCEPTION 'payroll: 지급일은 오늘(%) 이후로 지정할 수 없습니다.', v_today;
  END IF;

  -- ── 동시 지급 직렬화 + 대상 기록 잠금 (지급 중 시간 수정과 경합 방지) ──
  PERFORM pg_advisory_xact_lock(hashtext('payroll_payment'));
  PERFORM 1 FROM "invoiceManager_emplyee_records" WHERE id = ANY (v_ids) FOR UPDATE;

  SELECT count(*),
         count(*) FILTER (WHERE clock_out IS NULL OR coalesce(total_minutes, 0) <= 0 OR work_date IS NULL),
         min(date_trunc('month', work_date))::date,
         max(work_date)
    INTO v_found, v_bad, v_month, v_last_work
    FROM "invoiceManager_emplyee_records"
   WHERE id = ANY (v_ids);

  IF v_found <> cardinality(v_ids) THEN
    RAISE EXCEPTION 'payroll: 선택한 시간 중 % 건을 찾을 수 없습니다. 새로고침 후 다시 선택해 주세요.', cardinality(v_ids) - v_found;
  END IF;
  IF v_bad > 0 THEN
    RAISE EXCEPTION 'payroll: 퇴근 기록이 없거나 근무 시간이 0 인 시간 % 건은 지급완료할 수 없습니다.', v_bad;
  END IF;
  IF p_paid_date < v_last_work THEN
    RAISE EXCEPTION 'payroll: 지급일(%)이 마지막 근무일(%)보다 빠를 수 없습니다.', p_paid_date, v_last_work;
  END IF;
  IF EXISTS (
    SELECT 1 FROM "invoiceManager_payroll_payment_items"
     WHERE record_id = ANY (v_ids) AND canceled_at IS NULL
  ) THEN
    RAISE EXCEPTION 'payroll: 이미 지급완료된 시간이 포함되어 있습니다. 새로고침 후 다시 선택해 주세요.';
  END IF;

  -- ── 묶음 + 항목 (근무 분·시급 스냅샷) — payroll_month = 가장 이른 근무일의 달 ──
  INSERT INTO "invoiceManager_payroll_payments" (payroll_month, paid_date, note)
  VALUES (v_month, p_paid_date, nullif(btrim(coalesce(p_note, '')), ''))
  RETURNING id INTO v_payment_id;

  INSERT INTO "invoiceManager_payroll_payment_items"
         (payment_id, record_id, employee_id, work_date, minutes, hourly_wage)
  SELECT v_payment_id, r.id, r.employee_id, r.work_date, r.total_minutes, e.hourly_wage
    FROM "invoiceManager_emplyee_records" r
    LEFT JOIN "invoiceManager_employees" e ON e.id = r.employee_id
   WHERE r.id = ANY (v_ids);

  SELECT sum(minutes) INTO v_minutes
    FROM "invoiceManager_payroll_payment_items" WHERE payment_id = v_payment_id;

  RETURN json_build_object(
    'payment_id',    v_payment_id,
    'payroll_month', v_month,
    'paid_date',     p_paid_date,
    'record_count',  cardinality(v_ids),
    'total_minutes', v_minutes
  );
END;
$$;

REVOKE ALL ON FUNCTION public.payroll_mark_paid(uuid[], date, text) FROM PUBLIC, anon, authenticated;


-- ============================================================
-- 2) payroll_month 뜻 기록
-- ============================================================
COMMENT ON COLUMN public."invoiceManager_payroll_payments".payroll_month IS
  '묶음에서 가장 이른 근무일이 속한 달 (그 달 1일). 달을 넘는 묶음은 시작 달 — 귀속은 항목의 work_date 로 판단한다';


-- ============================================================
-- 되돌리기: supabase/hr/002_payroll_payments.sql 의 3) payroll_mark_paid 를 다시 실행한다.
--   (달을 넘는 묶음이 이미 만들어졌어도 되돌린 함수와 충돌하지 않는다 — 새 지급만 다시 한 달로 제한된다)
-- ============================================================

-- ============================================================
-- 직원 급여 주기 — 월급 / 주급
--   앞 단계: supabase/hr/002_payroll_payments.sql · 003_payroll_multi_month.sql
--
-- 목적:
--   급여장부 [월급엑셀] 은 "지급완료 안 된 시간 전부" 를 뽑는다.
--   주 단위로 지급하는 직원(주급)의 아직 지급 표시 안 한 한 주가 월급엑셀에 같이 들어가면
--   월급과 주급으로 두 번 지급될 수 있다.
--   → 직원마다 급여 주기를 두고, [월급엑셀] 은 월급 대상자만 뽑는다.
--     주급 대상자는 [부분엑셀] + [급여지급완료] 로 주마다 처리한다.
--
-- 값 (영문 코드 — status 칼럼과 같은 방식, 화면 표기는 i18n hr.employees.payCycles.*):
--   MONTHLY = 월급 (기본)
--   WEEKLY  = 주급
--   코드 쪽 정의: lib/payCycle.ts
--
-- 기존 데이터: 모두 MONTHLY 가 된다 → [월급엑셀] 결과는 지금과 같다.
--   주급 대상자는 직원관리에서 직접 주급으로 바꾼다.
-- 다른 경로의 INSERT: 칼럼을 주지 않으면 기본값 MONTHLY.
--
-- 적용 대상: 운영 DB manage-item (mkcxpkblohioqboemmah)
-- ============================================================

ALTER TABLE public."invoiceManager_employees"
  ADD COLUMN IF NOT EXISTS pay_cycle text NOT NULL DEFAULT 'MONTHLY';

ALTER TABLE public."invoiceManager_employees"
  DROP CONSTRAINT IF EXISTS invoicemanager_employees_pay_cycle_chk;
ALTER TABLE public."invoiceManager_employees"
  ADD CONSTRAINT invoicemanager_employees_pay_cycle_chk
  CHECK (pay_cycle IN ('MONTHLY', 'WEEKLY'));

COMMENT ON COLUMN public."invoiceManager_employees".pay_cycle IS
  '급여 주기 — MONTHLY(월급, 기본) / WEEKLY(주급). 급여장부 [월급엑셀] 은 MONTHLY 만 뽑는다';

-- ============================================================
-- 되돌리기:
--   ALTER TABLE public."invoiceManager_employees" DROP COLUMN IF EXISTS pay_cycle;
--   (코드가 이 칼럼을 읽으므로 코드를 먼저 되돌린다)
-- ============================================================

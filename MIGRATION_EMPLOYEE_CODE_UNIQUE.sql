-- ============================================================
-- 직원 코드(invoiceManager_employees.code) 유일 인덱스
--
--   코드 한 개가 로그인 · 출퇴근 스캔 · 잠금 해제에 같이 쓰이고, 세 곳 모두
--   "이 코드를 가진 직원 1명" 을 찾는다 — 두 사람이 같은 코드를 쓰면 셋 다 깨진다.
--   코드 변경(lib/employeeCode.ts)이 저장 전에 중복을 확인하지만, 두 요청이 동시에
--   같은 코드로 바꾸는 틈은 DB 가 막아야 한다.
--
--   · 코드가 비어 있는(null) 직원은 여러 명이어도 된다 → 부분 인덱스
--   · 실행 전 확인: 아래 조회가 0행이어야 한다 (겹치는 코드가 있으면 인덱스를 만들 수 없다)
--   · 인덱스가 없어도 화면 · API 는 동작한다 (lib/employeeCode.ts 가 23505 를 '중복' 으로 읽을 뿐)
-- ============================================================

-- ── 실행 전 확인: 겹치는 코드 (0행이어야 한다) ──
-- select code, count(*) from "invoiceManager_employees"
--  where code is not null group by code having count(*) > 1;

create unique index if not exists "invoiceManager_employees_code_uniq"
  on public."invoiceManager_employees" (code)
  where code is not null;

-- ── 되돌리기 ──
-- drop index if exists public."invoiceManager_employees_code_uniq";

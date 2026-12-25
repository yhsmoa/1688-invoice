// ============================================================
// 직원 코드 — 길이 · 형식 규칙 (순수 함수 · 서버와 화면이 같이 쓴다)
//
//   코드는 숫자 8자리 이상이다 (2026-12-25 — 예전에는 정확히 8자리).
//   길이를 바꿀 때는 이 파일만 고친다. 코드를 입력받는 곳이 모두 여기를 본다:
//     · 로그인               app/login/Login.tsx · app/api/auth/login
//     · 출퇴근 스캔           app/hr/attendance-scan/AttendanceScan.tsx
//     · 직원관리 · 급여 잠금   app/hr/employees/EmployeeManagement.tsx · app/hr/payroll/Payroll.tsx
//     · DB 관리 접근          component/DbAccessGate.tsx
//     · 장바구니 거절 확인     app/order-status-v2/components/CartRejectModal.tsx
//     · 코드 변경 · 재설정     component/ChangeCodeModal.tsx · app/hr/employees/components/EmployeeCodeReset.tsx
//
//   DB(supabase)를 부르지 않는다 — 화면('use client')에서 불러도 서버 키가 딸려 가지 않는다.
//   저장 · 중복 확인은 lib/employeeCode.ts (서버 전용)
// ============================================================

/** 가장 짧은 코드 */
export const EMPLOYEE_CODE_MIN_LENGTH = 8;
/** 가장 긴 코드 — 입력 칸 · 요청 크기의 상한 */
export const EMPLOYEE_CODE_MAX_LENGTH = 20;
/** 처음 코드의 길이 — 신분증 번호 뒤 몇 자리로 만드는지 (lib/employeeCode.ts codeFromIdentification) */
export const INITIAL_CODE_LENGTH = 8;

const DIGITS_RE = /^\d+$/;

/** 길이가 범위 안인지 (입력을 마쳤는지 — 버튼을 켜는 기준) */
export const isEmployeeCodeLength = (code: string): boolean =>
  code.length >= EMPLOYEE_CODE_MIN_LENGTH && code.length <= EMPLOYEE_CODE_MAX_LENGTH;

/** 새로 정하는 코드의 형식 — 숫자만 · 길이 범위 안 */
export const isEmployeeCodeFormat = (code: string): boolean => DIGITS_RE.test(code) && isEmployeeCodeLength(code);

/** 입력 칸 정리 — 숫자만 남기고 가장 긴 길이에서 자른다 */
export const toEmployeeCodeDigits = (raw: string): string =>
  raw.replace(/\D/g, '').slice(0, EMPLOYEE_CODE_MAX_LENGTH);

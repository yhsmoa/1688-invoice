import { supabase } from './supabase';
import { INITIAL_CODE_LENGTH, isEmployeeCodeFormat } from './employeeCodeRules';

// ============================================================
// 직원 코드 (invoiceManager_employees.code) — 규칙과 변경
//
//   코드는 숫자 8자리 이상이고 직원마다 달라야 한다 (길이 · 형식 규칙은 lib/employeeCodeRules.ts).
//   한 코드가 세 가지 일을 한다:
//     · 로그인            /api/auth/login
//     · 출퇴근 스캔        /api/hr/attendance/lookup
//     · 잠금 해제          /api/hr/verify-access · lib/dbAccess.ts
//   세 곳 모두 "이 코드를 가진 직원 1명" 을 찾으므로, 두 사람이 같은 코드를 쓰면 셋 다 깨진다.
//
//   처음 코드는 신분증 번호 뒤 8자리로 만든다 (codeFromIdentification — 직원 추가 때).
//   신분증 번호를 아는 사람은 이 코드를 알 수 있으므로, 바꿀 때는 그 값으로 되돌리지 못하게 한다.
//
//   바꾸는 길은 두 가지뿐이다:
//     · 본인이 바꾸기       POST /api/auth/change-code          (지금 코드를 알아야 한다)
//     · 관리자가 다시 정하기  PUT  /api/hr/employees/[id]/code    (직원관리 잠금 해제 필요 — 코드를 잊었을 때)
//   직원 정보 수정(PUT /api/hr/employees/[id])은 code 를 받지 않는다 (기존 그대로).
//
//   DB 에 유일 인덱스가 있으면(MIGRATION_EMPLOYEE_CODE_UNIQUE.sql) 동시에 같은 코드로 바꾸는 경우까지 막힌다.
//   인덱스가 없어도 아래 중복 확인은 동작한다 (동시 요청 사이의 틈만 남는다).
// ============================================================

const EMPLOYEE_TABLE = 'invoiceManager_employees';

/** Postgres unique_violation — 유일 인덱스가 중복을 막았을 때 */
const PG_UNIQUE_VIOLATION = '23505';

// ============================================================
// 규칙 (순수 함수)
// ============================================================

/**
 * 신분증 번호 → 처음 코드 (뒤 8자리, X 는 1 로)
 *   8자리보다 짧으면 번호 그대로, 없으면 null — 직원 추가(POST /api/hr/employees)의 기존 규칙
 */
export function codeFromIdentification(identification: string | null | undefined): string | null {
  if (!identification) return null;
  return identification.length >= INITIAL_CODE_LENGTH
    ? identification.slice(-INITIAL_CODE_LENGTH).replace(/X/gi, '1')
    : identification;
}

/** 직원 행에서 코드를 뺀 사본 — 화면으로 내보내는 응답에 쓴다 (코드는 어떤 화면에도 보여 주지 않는다) */
export function withoutEmployeeCode<T extends Record<string, unknown>>(row: T): Omit<T, 'code'> {
  const { code: _code, ...rest } = row;
  void _code;
  return rest;
}

/** 직책 '기업' — DB 관리 · 무역계좌 권한을 여는 직책 (lib/dbAccess.ts). 직원관리 화면으로는 줄 수 없다 */
export const OWNER_ROLE = '기업';
export const isOwnerRole = (role: unknown): boolean => role === OWNER_ROLE;

// ============================================================
// 변경
// ============================================================
export type ChangeCodeFailure =
  | 'FORMAT' // 숫자 8자리 이상이 아님
  | 'NOT_FOUND' // 그 직원이 없음
  | 'WRONG_CURRENT' // 지금 코드가 틀림 (본인 변경)
  | 'SAME' // 지금 코드와 같음
  | 'DEFAULT' // 신분증 번호로 만든 처음 코드
  | 'DUPLICATE'; // 다른 직원이 쓰는 코드

export type ChangeCodeResult = { ok: true } | { ok: false; reason: ChangeCodeFailure };

export interface ChangeCodeInput {
  employeeId: string;
  newCode: string;
  /**
   * 본인 변경이면 지금 코드를 넘긴다 — 맞아야 바꾼다.
   * 관리자 재설정이면 넘기지 않는다 (undefined).
   */
  currentCode?: string;
}

const fail = (reason: ChangeCodeFailure): ChangeCodeResult => ({ ok: false, reason });

/**
 * 직원 1명의 코드를 바꾼다.
 *   순서: 형식 → 직원 조회 → (본인 변경이면) 지금 코드 확인 → 같은 값 · 처음 코드 거부 → 중복 확인 → 저장
 *   저장은 "조회했을 때의 코드 그대로일 때만" 한다 — 그사이 다른 요청이 바꿨으면 0행 → WRONG_CURRENT/NOT_FOUND
 *   DB 오류는 예외로 던진다 (부르는 쪽이 500 으로 답한다)
 */
export async function changeEmployeeCode(input: ChangeCodeInput): Promise<ChangeCodeResult> {
  const { employeeId, newCode, currentCode } = input;
  const isSelfChange = currentCode !== undefined;

  if (!isEmployeeCodeFormat(newCode)) return fail('FORMAT');

  // ── 1. 직원 조회 ──
  const { data: employee, error: readError } = await supabase
    .from(EMPLOYEE_TABLE)
    .select('id, code, identification')
    .eq('id', employeeId)
    .maybeSingle();
  if (readError) throw readError;
  if (!employee) return fail('NOT_FOUND');

  const savedCode = (employee.code as string | null) ?? null;

  // ── 2. 지금 코드 확인 (본인 변경) ──
  if (isSelfChange && (savedCode === null || savedCode !== currentCode)) return fail('WRONG_CURRENT');

  // ── 3. 쓸 수 없는 값 ──
  if (savedCode === newCode) return fail('SAME');
  if (codeFromIdentification(employee.identification as string | null) === newCode) return fail('DEFAULT');

  // ── 4. 다른 직원이 쓰는 코드인지 (퇴사자 포함 — 출퇴근 조회 · 잠금 해제는 재직 여부를 보지 않는다) ──
  const { data: taken, error: dupError } = await supabase
    .from(EMPLOYEE_TABLE)
    .select('id')
    .eq('code', newCode)
    .neq('id', employeeId)
    .limit(1);
  if (dupError) throw dupError;
  if (taken && taken.length > 0) return fail('DUPLICATE');

  // ── 5. 저장 — 조회했을 때의 코드 그대로일 때만 ──
  let update = supabase.from(EMPLOYEE_TABLE).update({ code: newCode }).eq('id', employeeId);
  update = savedCode === null ? update.is('code', null) : update.eq('code', savedCode);

  const { data: updated, error: writeError } = await update.select('id');
  if (writeError) {
    if (writeError.code === PG_UNIQUE_VIOLATION) return fail('DUPLICATE');
    throw writeError;
  }
  if (!updated || updated.length === 0) return fail(isSelfChange ? 'WRONG_CURRENT' : 'NOT_FOUND');

  return { ok: true };
}

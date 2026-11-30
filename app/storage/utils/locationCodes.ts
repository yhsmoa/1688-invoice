// ============================================================
// 위치 번호 — 다듬기 · 검사 · 입력 풀기 · 묶기 ([위치라벨] · POST /api/ft/storage/locations 공용)
//
//   번호 규칙은 정해 두지 않는다 (BR-01 · BZ-1 · A-01-3 …). 여기서 아는 것은 하나뿐이다:
//     번호 = 앞부분 + 끝 숫자   (BR-01 → "BR-" + "01",  A-01-3 → "A-01-" + "3",  04 → "" + "04")
//   끝 숫자가 있으면 "이어진 번호"(BR-81~BR-100)와 "다음 번호"(BR-80 다음 → BR-81)를 만들 수 있다.
//   자릿수는 시작 번호를 따른다 (BR-01 → 두 자리, BZ-1 → 한 자리. 넘치면 자연히 늘어난다: BR-99 → BR-100)
//
//   쓸 수 있는 글자는 DB(ft_storage_location_register — supabase/storage/015)와 같다:
//     대문자로 바꾼 값이 영문 · 숫자 · 기호 1~20자 (한글 · 띄어쓰기 불가 — 라벨 바코드 Code128 로 찍고 다시 읽어야 한다)
// ============================================================

/** 위치 번호 최대 길이 (DB 함수의 검사와 같은 값) */
export const LOCATION_CODE_MAX_LENGTH = 20;

/** 한 번에 담아 인쇄 · 등록할 수 있는 위치 수 — 잘못 넣은 범위(BR-1~BR-99999)로 프린터가 계속 도는 일을 막는다 */
export const LOCATION_LABEL_LIMIT = 200;

/** 이어진 번호 표시 (BR-81~BR-100). 전각 물결표도 같은 뜻으로 받는다 */
const RANGE_MARK = '~';
const RANGE_MARK_ALIASES = /[～〜]/g;

/** 여러 번호를 나누는 글자 — 띄어쓰기 · 줄바꿈 · 쉼표 (전각 쉼표 포함) */
const TOKEN_SPLIT = /[\s,，、]+/;

/** 영문 · 숫자 · 기호 (ASCII 0x21~0x7E — 띄어쓰기와 제어문자를 뺀 한 바이트 글자) */
const CODE_PATTERN = /^[\x21-\x7E]+$/;

// ============================================================
// 다듬기 · 검사
// ============================================================

/** DB 와 같은 다듬기 — upper(trim) */
export const normalizeLocationCode = (raw: string): string => raw.trim().toUpperCase();

/** 다듬은 번호가 쓸 수 있는 번호인지 */
export const isValidLocationCode = (code: string): boolean =>
  code.length >= 1 && code.length <= LOCATION_CODE_MAX_LENGTH && CODE_PATTERN.test(code);

// ============================================================
// 번호 = 앞부분 + 끝 숫자
// ============================================================
export interface LocationCodeParts {
  prefix: string;
  /** 끝 숫자 (글자 그대로 — 자릿수를 알아야 한다). 없으면 빈 문자열 */
  digits: string;
}

export function splitLocationCode(code: string): LocationCodeParts {
  const m = /^(.*?)(\d*)$/.exec(code);
  return { prefix: m?.[1] ?? code, digits: m?.[2] ?? '' };
}

const joinCode = (prefix: string, n: number, width: number) => `${prefix}${String(n).padStart(width, '0')}`;

/** 보기 좋은 순서 — 앞부분 → 끝 숫자(수로) → 글자 */
export function compareLocationCodes(a: string, b: string): number {
  const pa = splitLocationCode(a);
  const pb = splitLocationCode(b);
  return pa.prefix.localeCompare(pb.prefix)
    || Number(pa.digits || -1) - Number(pb.digits || -1)
    || a.localeCompare(b);
}

// ============================================================
// 입력 풀기 — "BR-81~BR-100, BZ-2 A-01-1~4" → 번호 목록
//   · 이어진 번호의 끝은 온전한 번호(BR-100)나 숫자만(100) 둘 다 된다
// ============================================================
export interface LocationInputResult {
  /** 다듬은 번호 (넣은 순서, 겹침 없음) */
  codes: string[];
  /** 쓸 수 없는 번호 (글자 · 길이) */
  invalid: string[];
  /** 읽지 못한 이어진 번호 (끝이 숫자가 아님 · 앞부분이 다름 · 끝이 시작보다 작음) */
  badRanges: string[];
  /** 이어진 번호 하나가 LOCATION_LABEL_LIMIT 를 넘음 */
  tooLong: string[];
}

/** 이어진 번호 하나 → 번호 목록. 읽지 못하면 null, 너무 길면 'tooLong' */
function expandRange(token: string): string[] | 'tooLong' | null {
  const parts = token.split(RANGE_MARK);
  if (parts.length !== 2) return null;
  const start = normalizeLocationCode(parts[0]);
  const endRaw = normalizeLocationCode(parts[1]);
  const from = splitLocationCode(start);
  if (!start || !endRaw || !from.digits) return null;

  const to = /^\d+$/.test(endRaw) ? { prefix: from.prefix, digits: endRaw } : splitLocationCode(endRaw);
  if (!to.digits || to.prefix !== from.prefix) return null;

  const first = Number(from.digits);
  const last = Number(to.digits);
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || last < first) return null;
  if (last - first + 1 > LOCATION_LABEL_LIMIT) return 'tooLong';

  const out: string[] = [];
  for (let n = first; n <= last; n += 1) out.push(joinCode(from.prefix, n, from.digits.length));
  return out;
}

export function parseLocationInput(text: string): LocationInputResult {
  const result: LocationInputResult = { codes: [], invalid: [], badRanges: [], tooLong: [] };
  const seen = new Set<string>();
  const push = (code: string) => {
    if (!isValidLocationCode(code)) { result.invalid.push(code); return; }
    if (seen.has(code)) return;
    seen.add(code);
    result.codes.push(code);
  };

  for (const raw of text.replace(RANGE_MARK_ALIASES, RANGE_MARK).split(TOKEN_SPLIT)) {
    if (!raw) continue;
    if (!raw.includes(RANGE_MARK)) { push(normalizeLocationCode(raw)); continue; }
    const expanded = expandRange(raw);
    if (expanded === null) result.badRanges.push(raw);
    else if (expanded === 'tooLong') result.tooLong.push(raw);
    else expanded.forEach(push);
  }
  return result;
}

// ============================================================
// 묶기 — 등록된 위치를 앞부분이 같은 것끼리 (BR- 80개 · BZ- 1개 …)
//   끝 숫자가 없는 번호(RETURN 같은 이름)는 이어 붙일 수 없으니 한 묶음(numbered = false)에 모은다
// ============================================================
export interface LocationGroup {
  /** 화면 key — 숫자 묶음은 앞부분, 그 밖은 OTHER_GROUP_KEY */
  key: string;
  prefix: string;
  numbered: boolean;
  /** 보기 좋은 순서 */
  codes: string[];
}

/** 끝 숫자가 없는 번호의 묶음 key — 줄바꿈은 번호에 들어갈 수 없는 글자라 앞부분과 겹치지 않는다 */
export const OTHER_GROUP_KEY = '\n';

export function groupLocationCodes(codes: string[]): LocationGroup[] {
  const groups = new Map<string, LocationGroup>();
  for (const code of codes) {
    const { prefix, digits } = splitLocationCode(code);
    const numbered = digits !== '';
    const key = numbered ? prefix : OTHER_GROUP_KEY;
    const group = groups.get(key) ?? { key, prefix: numbered ? prefix : '', numbered, codes: [] };
    group.codes.push(code);
    groups.set(key, group);
  }
  const list = Array.from(groups.values());
  list.forEach((g) => g.codes.sort(compareLocationCodes));
  // 숫자 묶음을 앞부분 순으로, 그 밖의 번호는 맨 뒤
  return list.sort((a, b) => Number(b.numbered) - Number(a.numbered) || a.prefix.localeCompare(b.prefix));
}

/** 그 묶음의 다음 번호 count 개 — 가장 큰 번호의 다음부터, 자릿수는 그 번호를 따른다 */
export function nextLocationCodes(group: LocationGroup, count: number): string[] {
  if (!group.numbered || group.codes.length === 0 || count < 1) return [];
  const last = splitLocationCode(group.codes[group.codes.length - 1]);
  const start = Number(last.digits) + 1;
  if (!Number.isSafeInteger(start + count)) return [];
  const out: string[] = [];
  for (let i = 0; i < count; i += 1) out.push(joinCode(group.prefix, start + i, last.digits.length));
  return out;
}

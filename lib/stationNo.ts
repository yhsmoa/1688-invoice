// ============================================================
// PC-NO (작업 자리 번호) — 이 PC 브라우저에 기억
//
//   로그인할 때 고르고(app/login), 상품입고 화면의 PC-NO 가 이 값으로 시작한다.
//   사람이 아니라 자리의 번호라서 로그인 쿠키가 아닌 localStorage 에 둔다.
//   라벨 저장(invoiceManager_label)은 같은 번호의 기존 행을 지우고 넣으므로 자리마다 달라야 한다.
//
// ⚠️ 브라우저 전용. SSR 에서는 '고른 적 없음'(null) 을 돌려준다.
// ============================================================

export const PC_NO_OPTIONS = [1, 2, 3, 4];

/** 라벨을 뽑지 않는 기기 (휴대폰 · 사무실) */
export const NO_STATION = 'none';

export type StationChoice = number | typeof NO_STATION;

const STORAGE_KEY = 'inv_station_no_v1';

/** 이 PC 에서 고른 값 — 고른 적 없으면 null */
export function getStationChoice(): StationChoice | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === NO_STATION) return NO_STATION;
    const n = Number(raw);
    return PC_NO_OPTIONS.includes(n) ? n : null;
  } catch {
    return null; // 저장소를 읽을 수 없으면 다시 고르게 한다
  }
}

export function saveStationChoice(choice: StationChoice): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, String(choice));
  } catch (err) {
    console.error('PC-NO 저장 실패:', err);
  }
}

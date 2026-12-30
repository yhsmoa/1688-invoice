import type { DirectWork, PickInput } from '../../../storage/types';

// ============================================================
// /m/direct 서버 호출 (/api/ft/storage/requests/direct)
//
//   담기는 서버가 "미처리 요청일 때만" 하므로, 연결이 끊겨 다시 보내도 재고가 두 번 빠지지 않는다.
//   결과를 셋으로 나눠 돌려주고, 저장 여부를 모를 때의 확인은 부르는 쪽이 한다 (/m/putaway 와 같은 방식)
// ============================================================

const DIRECT_API = '/api/ft/storage/requests/direct';
/** 서버 오류로 보는 응답 번호의 시작 — 이때는 저장됐는지 알 수 없다 */
const SERVER_ERROR_STATUS = 500;

// ── 실패하면 던진다 (문구는 부르는 쪽이 정한다) ──
export async function fetchDirectWork(): Promise<DirectWork> {
  const res = await fetch(DIRECT_API, { cache: 'no-store' });
  const body = (await res.json()) as { success?: boolean; error?: string; data?: DirectWork };
  if (!res.ok || !body.success || !body.data) throw new Error(body.error || DIRECT_API);
  return body.data;
}

export interface DirectPickInput {
  request_id: string;
  order_item_id: string;
  picks: PickInput[];
  box_info_id: string;
  operator_name: string;
}

export type DirectPickResult =
  | { kind: 'saved' }
  /** 서버가 거절함 (저장 안 됨) — message 는 화면에 그대로 보여 줄 문구 */
  | { kind: 'rejected'; message: string }
  /** 연결이 끊겼거나 서버 오류 — 저장됐는지 알 수 없다 */
  | { kind: 'unsure' };

export async function postDirectPick(input: DirectPickInput): Promise<DirectPickResult> {
  try {
    const res = await fetch(DIRECT_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    const body = (await res.json()) as { success?: boolean; error?: string };
    if (res.status >= SERVER_ERROR_STATUS) return { kind: 'unsure' };
    return res.ok && body.success ? { kind: 'saved' } : { kind: 'rejected', message: body.error ?? '' };
  } catch (err) {
    console.error('다이렉트 X 담기 요청 오류:', err);
    return { kind: 'unsure' };
  }
}

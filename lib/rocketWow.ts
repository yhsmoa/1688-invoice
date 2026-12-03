// ============================================================
// 로켓 서버(immongRK_scan) 호출 — 와우출고 박스 나누기
//
//   왜 로켓을 부르나
//     와우 박스의 번호는 발주서 안에서 한국 박스와 같이 쓴다 → 새 번호는 로켓이 정한다.
//     그래서 박스 나누기는 로켓에 요청하고, 로켓이 구매 DB(ft_wow_box_split_* · supabase/storage/019_wow_box_split.sql)와
//     자기 박스를 순서대로 맞춘다 (로켓 routes/rkWowSplit.js)
//
//   설정 (env) — 둘 다 있어야 한다. 없으면 요청을 보내지 않는다
//     ROCKET_URL       로켓 서버 주소 (예: https://….up.railway.app)
//     WOW_SERVICE_KEY  로켓과 같은 값의 공유 열쇠 (로켓도 같은 이름의 env) — 요청 헤더 x-service-key 로 보낸다
//
//   결과는 넷 중 하나다. 부르는 쪽이 "바뀌었는가" 를 헷갈리지 않게 나눠 둔다
//     ok        나눠졌다
//     rejected  거절 — 아무것도 바뀌지 않았다 (code = WOW_… 오류 코드)
//     unknown   됐는지 모른다 — 연결 끊김 · 시간 초과 · 로켓 서버 오류 (화면을 새로 받아 확인해야 한다)
//     config    설정이 없거나 열쇠가 맞지 않는다 — 아무것도 바뀌지 않았다
// ============================================================

const ROCKET_URL = (process.env.ROCKET_URL ?? '').trim().replace(/\/+$/, '');
const SERVICE_KEY = (process.env.WOW_SERVICE_KEY ?? '').trim();

const SPLIT_PATH = '/api/wow/box-split';
/** 로켓이 두 DB 를 차례로 맞추는 데 보통 2~3초 — 그보다 넉넉히 기다린다 */
const SPLIT_TIMEOUT_MS = 30_000;
const UNAUTHORIZED_STATUS = 401;
const SERVER_ERROR_STATUS = 500;

// ============================================================
// 타입
// ============================================================

/** 새 박스로 옮길 카드 (박스 × 상품 × 선반) — plan_qty = 화면이 본 그 카드의 몫 · move_qty = 옮길 수량 */
export interface RocketSplitCard {
  product_id: string;
  location_id: string | null;
  plan_qty: number;
  move_qty: number;
}

export interface RocketSplitRequest {
  userId: string;
  orderNumber: string;
  fromBoxNo: number;
  boxSize: string;
  worker: string;
  cards: RocketSplitCard[];
}

export type RocketSplitResult =
  | { kind: 'ok'; newBoxNo: number; boxSize: string; movedQty: number }
  | { kind: 'rejected'; code: string | null; message: string }
  | { kind: 'unknown'; message: string }
  | { kind: 'config'; message: string };

interface RocketBody {
  ok?: boolean;
  code?: string;
  error?: string;
  newBoxNo?: number;
  boxSize?: string;
  movedQty?: number;
}

// ============================================================
// 박스 나누기 요청
// ============================================================
export async function requestRocketSplit(req: RocketSplitRequest): Promise<RocketSplitResult> {
  if (!ROCKET_URL || !SERVICE_KEY) {
    return { kind: 'config', message: '로켓 서버 연결 설정이 없습니다 (ROCKET_URL · WOW_SERVICE_KEY)' };
  }

  // ── 보내기 ──
  let res: Response;
  try {
    res = await fetch(`${ROCKET_URL}${SPLIT_PATH}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-service-key': SERVICE_KEY },
      body: JSON.stringify(req),
      cache: 'no-store',
      signal: AbortSignal.timeout(SPLIT_TIMEOUT_MS),
    });
  } catch (e) {
    return { kind: 'unknown', message: e instanceof Error ? e.message : String(e) };
  }

  // ── 응답 읽기 ──
  let body: RocketBody | null = null;
  try {
    body = (await res.json()) as RocketBody;
  } catch {
    body = null;
  }

  if (res.status === UNAUTHORIZED_STATUS) {
    return { kind: 'config', message: '로켓 서버가 요청을 받아 주지 않았습니다 (WOW_SERVICE_KEY 가 서로 다르거나 로켓에 없습니다)' };
  }
  if (res.status >= SERVER_ERROR_STATUS || !body) {
    return { kind: 'unknown', message: body?.error ?? `로켓 서버 응답 ${res.status}` };
  }
  if (!res.ok || !body.ok) {
    return { kind: 'rejected', code: body.code ?? null, message: body.error ?? '' };
  }
  if (!Number.isInteger(body.newBoxNo) || typeof body.boxSize !== 'string' || !Number.isInteger(body.movedQty)) {
    // 나눠졌다고 했는데 결과를 읽을 수 없다 — 화면을 새로 받아 확인하게 한다
    return { kind: 'unknown', message: '로켓 서버 응답을 읽을 수 없습니다' };
  }
  return { kind: 'ok', newBoxNo: body.newBoxNo as number, boxSize: body.boxSize, movedQty: body.movedQty as number };
}

// ============================================================
// 실패 횟수 제한 — 같은 키(IP · 직원)가 정해진 시간 안에 여러 번 틀리면 잠근다
//
//   코드 맞히기를 막는 데 쓴다: 로그인(/api/auth/login) · 코드 변경(/api/auth/change-code)
//   서버 메모리에 기록한다 — 서버가 한 대라 충분하다. 재시작하면 초기화된다.
//   경로마다 createFailureLimiter() 로 따로 만든다 (로그인 실패가 코드 변경을 잠그지 않게)
// ============================================================

export interface FailureLimiterOptions {
  /** 이 횟수만큼 틀리면 잠근다 */
  maxFailures: number;
  /** 첫 실패부터 이 시간(ms)이 지나면 기록을 지운다 */
  windowMs: number;
  /** 기록이 이 개수를 넘으면 지난 기록을 치운다 (메모리 보호) */
  sweepSize?: number;
}

export interface FailureLimiter {
  /** 지금 잠겨 있는지 (기간이 지난 기록은 여기서 지운다) */
  isLocked(key: string, now?: number): boolean;
  /** 실패 1회 기록 */
  recordFailure(key: string, now?: number): void;
  /** 성공했을 때 기록 지우기 */
  clear(key: string): void;
}

interface FailureRecord {
  count: number;
  resetAt: number;
}

const DEFAULT_SWEEP_SIZE = 5000;

export function createFailureLimiter(options: FailureLimiterOptions): FailureLimiter {
  const { maxFailures, windowMs, sweepSize = DEFAULT_SWEEP_SIZE } = options;
  const failures = new Map<string, FailureRecord>();

  return {
    isLocked(key, now = Date.now()) {
      const rec = failures.get(key);
      if (!rec) return false;
      if (rec.resetAt <= now) {
        failures.delete(key);
        return false;
      }
      return rec.count >= maxFailures;
    },

    recordFailure(key, now = Date.now()) {
      if (failures.size > sweepSize) {
        failures.forEach((rec, k) => {
          if (rec.resetAt <= now) failures.delete(k);
        });
      }
      const rec = failures.get(key);
      if (rec && rec.resetAt > now) rec.count += 1;
      else failures.set(key, { count: 1, resetAt: now + windowMs });
    },

    clear(key) {
      failures.delete(key);
    },
  };
}

/** Railway 프록시가 붙여 주는 실제 접속 IP (없으면 한 묶음으로 센다) */
export const clientIpOf = (request: { headers: Headers }): string =>
  request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';

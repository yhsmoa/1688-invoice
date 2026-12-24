'use client';

import { useEffect, useRef, useState } from 'react';

// ============================================================
// useLoginWorker — 담당자(Worker)를 로그인한 직원으로 자동 선택
//
//   workers 목록(/api/hr/workers: 매니저·검수)에 로그인한 직원이 있으면 화면을 열 때 한 번
//   onFound 를 부른다. 이후 사용자가 다른 담당자로 바꾸는 것은 막지 않는다.
//   목록에 없는 직원(포장·단기 등)이면 부르지 않는다 → 지금처럼 직접 고른다.
// ============================================================
export function useLoginWorker<W extends { id: string }>(workers: W[], onFound: (worker: W) => void) {
  const [loginId, setLoginId] = useState<string | null>(null);
  const doneRef = useRef(false);
  const onFoundRef = useRef(onFound);
  onFoundRef.current = onFound;

  // ── 로그인한 직원 조회 (쿠키가 HttpOnly 라 서버에 묻는다) ──
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/auth/me', { cache: 'no-store' });
        const json = await res.json();
        if (!cancelled && json.success) setLoginId(json.data.id);
      } catch (err) {
        console.error('로그인 직원 조회 오류:', err);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // ── 목록과 로그인 정보가 모두 온 뒤 한 번만 ──
  useEffect(() => {
    if (doneRef.current || !loginId || workers.length === 0) return;
    doneRef.current = true;
    const worker = workers.find((w) => String(w.id) === loginId);
    if (worker) onFoundRef.current(worker);
  }, [loginId, workers]);
}

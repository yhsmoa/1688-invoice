'use client';

import { useCallback, useEffect, useState } from 'react';
import type { StorageWorkCounts } from '../../storage/types';

// ============================================================
// useWorkCounts — 모바일 홈 메뉴의 남은 작업 수 (GET /api/ft/storage/work-counts)
//   · 홈을 열 때, 화면을 다시 볼 때(폰 잠금 해제 · 다른 앱에서 돌아옴), 켜 두는 동안 1분마다 새로 받는다
//   · null = 아직 모름 (건수를 보여 주지 않는다). 새로 받지 못하면 가지고 있던 수를 그대로 둔다
// ============================================================

const REFRESH_MS = 60 * 1000;

export function useWorkCounts(): StorageWorkCounts | null {
  const [counts, setCounts] = useState<StorageWorkCounts | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/ft/storage/work-counts', { cache: 'no-store' });
      const json = await res.json();
      if (!json.success) throw new Error(json.error);
      setCounts(json.data as StorageWorkCounts);
    } catch (err) {
      console.error('남은 작업 수 조회 오류:', err);
    }
  }, []);

  useEffect(() => {
    const loadIfVisible = () => { if (document.visibilityState === 'visible') load(); };
    load();
    const timer = window.setInterval(loadIfVisible, REFRESH_MS);
    document.addEventListener('visibilitychange', loadIfVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', loadIfVisible);
    };
  }, [load]);

  return counts;
}

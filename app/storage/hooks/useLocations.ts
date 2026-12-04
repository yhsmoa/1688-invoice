'use client';

import { useCallback, useEffect, useState } from 'react';
import type { StorageLocation } from '../types';

// ============================================================
// useLocations — 등록된 위치 목록 ([위치라벨] 창)
//   GET /api/ft/storage/locations (창고 공용 · 번호순)
//   registerLocations: 새 위치 등록 (POST — 이미 있는 번호는 그대로 둔다). 실패하면 안내 문구로 throw
//   removeLocations: 위치 삭제 (DELETE — 재고가 든 위치가 있으면 하나도 지우지 않는다). 실패하면 안내 문구로 throw
//   reload: 등록 · 삭제한 뒤 다시 읽어 "등록된 위치" 에 반영되게
// ============================================================

/** 새 위치 등록 — 등록한 수를 돌려준다 */
export async function registerLocations(codes: string[], operatorName: string): Promise<number> {
  const res = await fetch('/api/ft/storage/locations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ codes, operator_name: operatorName }),
  });
  const json = await res.json();
  if (!json.success) throw new Error(json.error || '위치 등록');
  return Number(json.registered ?? 0);
}

/** 위치 삭제 — 삭제한 수를 돌려준다 */
export async function removeLocations(codes: string[], operatorName: string): Promise<number> {
  const res = await fetch('/api/ft/storage/locations', {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ codes, operator_name: operatorName }),
  });
  const json = await res.json();
  if (!json.success) throw new Error(json.error || '위치 삭제');
  return Number(json.removed ?? 0);
}

export function useLocations() {
  const [locations, setLocations] = useState<StorageLocation[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const reload = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    try {
      const res = await fetch('/api/ft/storage/locations', { cache: 'no-store' });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || '위치 목록');
      setLocations((json.data ?? []) as StorageLocation[]);
    } catch (err) {
      console.error('위치 목록 조회 오류:', err);
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { reload(); }, [reload]);

  return { locations, loading, loadError, reload };
}

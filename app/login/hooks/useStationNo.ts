'use client';

import { useCallback, useEffect, useState } from 'react';
import { getStationChoice, saveStationChoice } from '../../../lib/stationNo';

// ============================================================
// useStationNo — 화면의 PC-NO 드롭박스 값 (로그인 때 고른 번호로 시작)
//   화면에서 번호를 바꾸면 이 PC 의 기억도 함께 바뀐다 (잘못 고른 번호를 바로 고칠 수 있게)
//   빈 칸으로 돌린 것은 기억하지 않는다 — '없음' 은 로그인 화면에서만 고른다
// ============================================================
export function useStationNo() {
  const [stationNo, setStationNoState] = useState<number | null>(null);

  // ── 마운트 후 읽기 (SSR 단계에서는 저장소 없음) ──
  useEffect(() => {
    const choice = getStationChoice();
    if (typeof choice === 'number') setStationNoState(choice);
  }, []);

  const setStationNo = useCallback((no: number | null) => {
    setStationNoState(no);
    if (no !== null) saveStationChoice(no);
  }, []);

  return [stationNo, setStationNo] as const;
}

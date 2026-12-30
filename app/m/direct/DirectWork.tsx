'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useTranslation } from 'react-i18next';
import { useLanguage } from '../../../contexts/LanguageContext';
import { useFtUsers } from '../../import-product-v2/hooks/useFtData';
import { useWorkers } from '../../shipment-v2/hooks/useWorkers';
import type { DirectBox, DirectRequest, DirectWork as DirectWorkData } from '../../storage/types';
import WorkerSelect from '../components/WorkerSelect';
import { useRememberedWorker } from '../hooks/useRememberedWorker';
import { useToast } from '../hooks/useToast';
import { fetchDirectWork } from './utils/directApi';
import RequestList from './components/RequestList';
import PickScreen from './components/PickScreen';
import '../Mobile.css';
import '../putaway/Putaway.css';
import './DirectWork.css';

// ============================================================
// /m/direct — 다이렉트 X 출고 작업 (모바일)
//   고객이 구매 페이지 재고관리에서 [쉽먼트 요청] 한 상품(DIRECT)을 선반에서 꺼내 X 박스에 담는다
//   서버: /api/ft/storage/requests/direct
//
//   담당자 선택 → 목록(미처리 요청, 위치 순) → 담기(위치별 수량 · X 박스) → 목록
//
//   화면은 주소를 바꾸지 않고 상태로 바꾼다 (/m/putaway 와 같은 방식 — 상품 줄 · 담기 화면 틀도 Putaway.css 를 같이 쓴다)
//   고른 박스는 사업자마다 기억한다 — 여러 상품을 같은 박스에 이어 담는 일이 대부분이다
// ============================================================

type View = 'wait' | 'worker' | 'list' | 'pick';

export default function DirectWork() {
  const { t } = useTranslation();
  const { language, changeLanguage } = useLanguage();
  const workers = useWorkers();
  const { operatorName, ready, choose } = useRememberedWorker(workers);
  const { users } = useFtUsers();
  const { toastText, notify } = useToast();

  const [changingWorker, setChangingWorker] = useState(false);
  /** null = 아직 받지 못함 */
  const [work, setWork] = useState<DirectWorkData | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [open, setOpen] = useState<DirectRequest | null>(null);
  /** 사업자 id → 마지막에 고른 박스 id */
  const [boxByUser, setBoxByUser] = useState<Record<string, string>>({});
  const seqRef = useRef(0);
  const workRef = useRef(work);
  workRef.current = work;

  const view: View =
    !ready ? 'wait'
    : !operatorName || changingWorker ? 'worker'
    : open ? 'pick'
    : 'list';

  // ============================================================
  // 목록 — 요청이 겹치면 마지막 요청의 결과만 쓴다. 실패해도 가지고 있던 목록은 그대로 둔다
  // ============================================================
  const refresh = useCallback(async (): Promise<DirectWorkData | null> => {
    const my = ++seqRef.current;
    setRefreshing(true);
    try {
      const data = await fetchDirectWork();
      if (my === seqRef.current) {
        setWork(data);
        setLoadFailed(false);
      }
      return data;
    } catch (err) {
      console.error('다이렉트 X 요청 조회 오류:', err);
      if (my === seqRef.current) {
        if (workRef.current) notify(t('storage.loadError'));
        else setLoadFailed(true);
      }
      return null;
    } finally {
      if (my === seqRef.current) setRefreshing(false);
    }
  }, [notify, t]);

  // ── 목록 화면에 들어올 때마다 새로 받는다 (담기 화면에서 돌아올 때 포함) ──
  useEffect(() => { if (view === 'list') refresh(); }, [view, refresh]);

  const mixedUsers = useMemo(() => new Set(work?.requests.map((r) => r.user_id)).size > 1, [work]);
  const userCodeOf = useCallback((userId: string) => users.find((u) => u.id === userId)?.user_code ?? '', [users]);

  // ============================================================
  // 담기 화면에서 부르는 일
  // ============================================================

  // ── 담았음 — 새로 받기 전에도 목록에 남아 있지 않게 바로 뺀다 ──
  const handleDone = useCallback((requestId: string, message: string) => {
    setWork((prev) => (prev ? { ...prev, requests: prev.requests.filter((r) => r.request_id !== requestId) } : prev));
    setOpen(null);
    notify(message);
  }, [notify]);

  const handleBoxCreated = useCallback((box: DirectBox) => {
    setWork((prev) => (prev
      ? { ...prev, boxes: [...prev.boxes, box].sort((a, b) => a.box_code.localeCompare(b.box_code)) }
      : prev));
    setBoxByUser((prev) => ({ ...prev, [box.user_id]: box.id }));
  }, []);

  // ============================================================
  // 화면
  // ============================================================
  return (
    <>
      {view === 'pick' && open ? (
        <PickScreen
          key={open.request_id}
          request={open}
          boxes={work?.boxes.filter((b) => b.user_id === open.user_id) ?? []}
          boxId={boxByUser[open.user_id] ?? ''}
          operatorName={operatorName}
          userCode={userCodeOf(open.user_id)}
          onSelectBox={(id) => setBoxByUser((prev) => ({ ...prev, [open.user_id]: id }))}
          onBoxCreated={handleBoxCreated}
          onReload={refresh}
          onDone={handleDone}
          onExit={() => setOpen(null)}
          notify={notify}
        />
      ) : (
        <div className="mob-page">
          <header className="mob-head">
            <Link href="/m" className="mob-back">‹ {t('mobile.home')}</Link>
            <div className="mob-head-title">{t('menu.directWork')}</div>
            <div className="mob-head-right">
              <select className="mob-lang" value={language} onChange={(e) => changeLanguage(e.target.value)} aria-label="language">
                <option value="ko">한국어</option>
                <option value="zh">中文</option>
              </select>
            </div>
          </header>

          {view === 'worker' && (
            <WorkerSelect
              workers={workers}
              current={operatorName}
              onChoose={(name) => { choose(name); setChangingWorker(false); }}
            />
          )}

          {view === 'list' && (
            <RequestList
              operatorName={operatorName}
              requests={work?.requests ?? null}
              refreshing={refreshing}
              loadFailed={loadFailed}
              userCodeOf={mixedUsers ? userCodeOf : null}
              onPick={setOpen}
              onRefresh={() => { refresh(); }}
              onChangeWorker={() => setChangingWorker(true)}
            />
          )}
        </div>
      )}

      {/* 잠깐 뜨는 안내 */}
      {toastText && <div className="mob-toast" role="status">{toastText}</div>}
    </>
  );
}

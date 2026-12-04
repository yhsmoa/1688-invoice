'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CHECK_ACTION_FROM,
  CHECK_IMAGE_ADD_FROM,
  CHECK_IMAGE_COUNT_FIELD,
  CHECK_IMAGE_FIELD,
  reopenTarget,
  type CheckAction,
  type CheckStatus,
  type CustomerCheckDetail,
} from '../../../lib/customerChecks';
import { CUSTOMER_CONFIRM_MAX_ATTACHMENTS } from '../../../lib/customerConfirm';
import type { Worker } from '../../import-product-v2/hooks/useWorkers';
import { useCheckAttachments } from '../hooks/useCheckAttachments';
import CheckAttachTray from './CheckAttachTray';
import { DecisionBadge, SizeBadge, StatusBadge, STATUS_DOT, TeamBadge } from './CheckBadges';
import CheckImageViewer from './CheckImageViewer';
import { chinaOptions, fmtDateTime, proxiedImage } from '../utils/format';

// ============================================================
// 고객 검수 확인 — 상세 슬라이드 패널
//
//   GET /api/ft/customer-checks/[id] 로 건·댓글·이미지·관련 요청을 가져온다.
//
//   상단 진행 단계: 답변 필요 → (재문의) → 답변완료 → 처리완료
//     재문의 단계는 지금 재문의 중일 때만 보인다 (지난 경로는 기록이 없어 그리지 않는다).
//
//   하단 작성칸 하나로:
//     · [댓글] / 재문의 중엔 [답변 보내기]  POST …/comments (상태 변화 없음)
//     · [사진 첨부]  확인요청·재문의에서만 (CHECK_IMAGE_ADD_FROM) — 고객이 "안쪽도 보여주세요" 처럼 다시 물었을 때
//                   고른 사진은 작성칸 위에 대기(CheckAttachTray)하다가 [댓글]/[답변 보내기] 때 함께 나간다:
//                   POST …/images (사진) → POST …/comments (글). 사진만 보내도 된다.
//                   사진이 먼저 올라가므로 고객이 답글을 볼 때는 사진이 이미 보인다
//     · [처리완료]  PATCH action=close  — 확인요청·재문의·답변완료에서. 작성칸 내용이 있으면 함께 댓글로
//                   고객이 아직 답하지 않은 확인요청을 닫을 때는 '회수' 확인을 한 번 더 묻는다
//     · [다시 열기] PATCH action=reopen — 처리완료에서. 고객 선택에 따라 원래 단계로
//   대기 중인 사진이 있으면 [처리완료]·[다시 열기] 는 막는다 (사진이 말없이 버려지지 않게)
//   서버가 409 를 주면(다른 사람이 먼저 바꿈) 안내 후 다시 불러온다.
// ============================================================

interface Props {
  checkId: string;
  onClose: () => void;
  /** 상태·댓글이 바뀐 뒤 목록 갱신 */
  onChanged: () => void;
  /** 관련 요청 클릭 → 그 건으로 이동 */
  onNavigate: (id: string) => void;
  /** 댓글 작성자 (Worker 이름) — 페이지가 기억·전달 */
  authorName: string;
  onAuthorChange: (name: string) => void;
  workers: Worker[];
}

type DetailState =
  | { phase: 'loading' }
  | { phase: 'error'; message: string }
  | { phase: 'ready'; data: CustomerCheckDetail };

/** 진행 단계 — 재문의는 지금 재문의일 때만 */
function stepsFor(status: CheckStatus): CheckStatus[] {
  return status === '재문의'
    ? ['확인요청', '재문의', '답변완료', '처리완료']
    : ['확인요청', '답변완료', '처리완료'];
}

const CheckDetailPanel: React.FC<Props> = ({
  checkId, onClose, onChanged, onNavigate, authorName, onAuthorChange, workers,
}) => {
  const { t } = useTranslation();
  const [state, setState] = useState<DetailState>({ phase: 'loading' });
  const [composer, setComposer] = useState('');
  const [busy, setBusy] = useState<CheckAction | 'comment' | null>(null);
  const [notice, setNotice] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null);
  const [viewer, setViewer] = useState<number | null>(null);
  const seqRef = useRef(0);
  const threadRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const attach = useCheckAttachments(CUSTOMER_CONFIRM_MAX_ATTACHMENTS);
  const { clear: clearAttachments, add: addAttachments } = attach;

  // ── 상세 조회 ──
  const load = useCallback(async (silent = false) => {
    const seq = ++seqRef.current;
    if (!silent) setState({ phase: 'loading' });
    try {
      const res = await fetch(`/api/ft/customer-checks/${checkId}`, { cache: 'no-store' });
      const json = await res.json();
      if (seq !== seqRef.current) return;
      if (!res.ok || !json.success) throw new Error(json.error || t('customerChecks.detail.loadError'));
      setState({ phase: 'ready', data: json as CustomerCheckDetail });
    } catch (e) {
      if (seq !== seqRef.current) return;
      console.error('customer-check 상세 조회 오류:', e);
      setState({ phase: 'error', message: e instanceof Error ? e.message : t('customerChecks.detail.loadError') });
    }
  }, [checkId, t]);

  useEffect(() => {
    setComposer('');
    setNotice(null);
    setViewer(null);
    clearAttachments();
    load();
  }, [load, clearAttachments]);

  // 댓글이 늘면 스레드 끝으로
  const commentCount = state.phase === 'ready' ? state.data.comments.length : 0;
  useEffect(() => {
    const el = threadRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [commentCount]);

  // ── Esc 닫기 (이미지 뷰어가 열려 있으면 뷰어가 먼저 닫힌다) ──
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && viewer === null && !busy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, viewer, busy]);

  // ── 이미지 목록 (상품 원본 → 첨부) ──
  const imageUrls = useMemo(() => {
    if (state.phase !== 'ready') return [] as { url: string; label: string; product: boolean }[];
    const list: { url: string; label: string; product: boolean }[] = [];
    const product = proxiedImage(state.data.check.img_url);
    if (product) list.push({ url: product, label: t('customerChecks.detail.productImage'), product: true });
    state.data.images.forEach((img, i) =>
      list.push({ url: img.public_url, label: `${t('customerChecks.detail.attached')} ${i + 1}`, product: false })
    );
    return list;
  }, [state, t]);

  // ── 전이 ──
  const runAction = useCallback(async (action: CheckAction) => {
    if (busy || state.phase !== 'ready') return;
    // 대기 중인 사진은 전이와 함께 나가지 않는다 — 버려지지 않게 먼저 보내거나 빼게 한다
    if (attach.attachments.length > 0) {
      setNotice({ kind: 'error', text: t('customerChecks.detail.attachPending') });
      return;
    }
    const cur = state.data.check;
    const body = composer.trim();
    if (action === 'close') {
      const msg = cur.status === '확인요청'
        ? t('customerChecks.detail.confirmWithdraw')
        : t('customerChecks.detail.confirmClose');
      if (!window.confirm(msg)) return;
    }

    setBusy(action);
    setNotice(null);
    try {
      const res = await fetch(`/api/ft/customer-checks/${checkId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, comment: body || null, author_name: authorName || null }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || t('customerChecks.detail.actionError'));
      setComposer('');
      const to = action === 'close' ? '처리완료' : reopenTarget(cur.decision);
      setNotice({ kind: 'ok', text: t('customerChecks.detail.moved', { status: t(`customerChecks.status.${to}`) }) });
      await load(true);
      onChanged();
    } catch (e) {
      console.error('customer-check 전이 오류:', e);
      setNotice({ kind: 'error', text: e instanceof Error ? e.message : t('customerChecks.detail.actionError') });
      await load(true);   // 409 등 — 최신 상태로 갱신
    } finally {
      setBusy(null);
    }
  }, [busy, state, composer, checkId, authorName, t, load, onChanged, attach.attachments.length]);

  // ============================================================
  // 사진 첨부 — 고르기 (줄이기는 useCheckAttachments)
  // ============================================================
  const onPickFiles = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = '';   // 같은 파일을 다시 고를 수 있게
    if (picked.length === 0) return;
    setNotice(null);
    const { nonImage, overflow, failed } = await addAttachments(picked);
    const lines = [
      nonImage > 0 && t('customerChecks.detail.attachNonImage', { count: nonImage }),
      overflow > 0 && t('customerChecks.detail.attachOverflow', { max: CUSTOMER_CONFIRM_MAX_ATTACHMENTS, count: overflow }),
      failed.length > 0 && t('customerChecks.detail.attachFailed', { names: failed.join(', ') }),
    ].filter(Boolean);
    if (lines.length > 0) setNotice({ kind: 'error', text: lines.join(' ') });
  }, [addAttachments, t]);

  // ============================================================
  // [댓글] / [답변 보내기] — 사진(있으면) → 글(있으면)
  // ============================================================
  const submitComment = useCallback(async () => {
    if (busy) return;
    const body = composer.trim();
    const files = attach.files;
    if (attach.compressing) {
      setNotice({ kind: 'error', text: t('customerChecks.detail.attachBusy') });
      return;
    }
    if (!body && files.length === 0) {
      const attachable = state.phase === 'ready' && CHECK_IMAGE_ADD_FROM.includes(state.data.check.status);
      setNotice({ kind: 'error', text: t(attachable ? 'customerChecks.detail.sendEmpty' : 'customerChecks.detail.commentEmpty') });
      return;
    }
    setBusy('comment');
    setNotice(null);
    let sentImages = 0;
    try {
      // ── 1. 사진 (있으면) — 글보다 먼저 ──
      if (files.length > 0) {
        const fd = new FormData();
        files.forEach((file) => fd.append(CHECK_IMAGE_FIELD, file, file.name));
        fd.append(CHECK_IMAGE_COUNT_FIELD, String(files.length));
        const res = await fetch(`/api/ft/customer-checks/${checkId}/images`, { method: 'POST', body: fd });
        const json = await res.json();
        if (!res.ok || !json.success) throw new Error(json.error || t('customerChecks.detail.attachError'));
        sentImages = files.length;
        clearAttachments();
      }
      // ── 2. 글 (있으면) ──
      if (body) {
        const res = await fetch(`/api/ft/customer-checks/${checkId}/comments`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ body, author_name: authorName || null }),
        });
        const json = await res.json();
        if (!res.ok || !json.success) throw new Error(json.error || t('customerChecks.detail.actionError'));
        setComposer('');
      }
      if (sentImages > 0) setNotice({ kind: 'ok', text: t('customerChecks.detail.attachSent', { count: sentImages }) });
      await load(true);
      onChanged();
    } catch (e) {
      console.error('customer-check 댓글·사진 오류:', e);
      setNotice({ kind: 'error', text: e instanceof Error ? e.message : t('customerChecks.detail.actionError') });
      // 사진만 올라가고 글이 실패했거나, 단계가 바뀌어 거절된 경우 — 최신 상태로 갱신
      await load(true);
      if (sentImages > 0) onChanged();
    } finally {
      setBusy(null);
    }
  }, [busy, state, composer, attach.files, attach.compressing, clearAttachments, checkId, authorName, t, load, onChanged]);

  // Ctrl/Cmd + Enter → 댓글
  const onComposerKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      submitComment();
    }
  };

  // ── 렌더 ──
  const data = state.phase === 'ready' ? state.data : null;
  const check = data?.check ?? null;
  const canClose = check ? CHECK_ACTION_FROM.close.includes(check.status) : false;
  const canReopen = check ? CHECK_ACTION_FROM.reopen.includes(check.status) : false;
  const steps = check ? stepsFor(check.status) : [];
  const stepIndex = check ? steps.indexOf(check.status) : -1;
  const isReinquiry = check?.status === '재문의';
  const canAttach = check ? CHECK_IMAGE_ADD_FROM.includes(check.status) : false;
  const attachFull = attach.attachments.length >= CUSTOMER_CONFIRM_MAX_ATTACHMENTS;

  return (
    <div className="cc-overlay" onClick={() => { if (!busy) onClose(); }}>
      <aside className="cc-panel" onClick={(e) => e.stopPropagation()} aria-label={t('customerChecks.detail.panelLabel')}>
        {/* ── 헤더 + 진행 단계 ── */}
        <header className="cc-panel-header">
          <div className="cc-panel-head-row">
            {check && <TeamBadge code={check.team_code} />}
            <h2 className="cc-panel-title">{check?.item_no || t('customerChecks.detail.noItemNo')}</h2>
            {check && <StatusBadge status={check.status} />}
            <button type="button" className="cc-panel-close" onClick={onClose} disabled={!!busy} aria-label={t('customerChecks.close')}>×</button>
          </div>
          {check && (
            <ol className="cc-steps" aria-label={t('customerChecks.detail.stepsLabel')}>
              {steps.map((s, i) => (
                <li
                  key={s}
                  className={`cc-step ${STATUS_DOT[check.status]} ${i < stepIndex ? 'is-past' : ''} ${i === stepIndex ? 'is-current' : ''}`}
                  aria-current={i === stepIndex ? 'step' : undefined}
                >
                  <span className="cc-step-bar" aria-hidden="true" />
                  <span className="cc-step-label">{t(`customerChecks.status.${s}`)}</span>
                </li>
              ))}
            </ol>
          )}
        </header>

        {/* ── 바디 ── */}
        <div className="cc-panel-body">
          {state.phase === 'loading' && <div className="cc-panel-state">{t('customerChecks.loading')}</div>}
          {state.phase === 'error' && (
            <div className="cc-panel-state is-error">
              {state.message}
              <button type="button" className="cc-btn cc-btn-ghost" onClick={() => load()}>{t('customerChecks.retry')}</button>
            </div>
          )}

          {data && check && (
            <>
              {/* 상품 */}
              <section className="cc-sec">
                {/* 중국 작업자용 — item_name + 중국어 옵션만 (한글 옵션명은 표시하지 않음) */}
                <div className="cc-item-title">{check.item_name || t('customerChecks.detail.noName')}</div>
                {chinaOptions(check.china_option1, check.china_option2) && (
                  <div className="cc-item-option">{chinaOptions(check.china_option1, check.china_option2)}</div>
                )}
                <div className="cc-item-sub">
                  <span>{t('customerChecks.detail.orderQty')} <b>{check.order_qty ?? '–'}</b></span>
                  <span>{t('customerChecks.detail.confirmQty')} <b>{check.confirm_qty ?? '–'}</b></span>
                  <span>{t('customerChecks.detail.arrivalQty')} <b>{check.arrival_qty ?? '–'}</b></span>
                  <SizeBadge code={check.size_code} />
                </div>
              </section>

              {/* 사진 */}
              {imageUrls.length > 0 && (
                <section className="cc-gallery">
                  {imageUrls.map((img, i) => (
                    <button
                      key={`${img.url}-${i}`}
                      type="button"
                      className={`cc-gallery-tile ${img.product ? 'is-product' : ''}`}
                      onClick={() => setViewer(i)}
                      aria-label={img.label}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={img.url} alt="" loading="lazy" />
                      <span className="cc-gallery-label">{img.label}</span>
                    </button>
                  ))}
                </section>
              )}

              {/* 확인 항목 + 고객 선택 */}
              <section className="cc-sec cc-row-wrap">
                <span className="cc-sec-label">{t('customerChecks.detail.attributes')}</span>
                {check.attributes.length === 0
                  ? <span className="cc-muted">{t('customerChecks.detail.noAttributes')}</span>
                  : check.attributes.map((a, i) => <span key={`${a}-${i}`} className="cc-attr is-lg">{a}</span>)}
              </section>
              {check.decision && (
                <section className="cc-sec cc-row-wrap">
                  <span className="cc-sec-label">{t('customerChecks.detail.customerDecision')}</span>
                  <DecisionBadge decision={check.decision} />
                  <span className="cc-muted">{fmtDateTime(check.answered_at)}</span>
                </section>
              )}

              {/* 대화 */}
              <section className="cc-sec">
                <span className="cc-sec-label">{t('customerChecks.detail.comments', { count: data.comments.length })}</span>
                <div className="cc-thread" ref={threadRef}>
                  {data.comments.length === 0 && <div className="cc-muted">{t('customerChecks.detail.noComments')}</div>}
                  {data.comments.map((c) => (
                    <div key={c.id} className={`cc-bubble is-${c.author_role}`}>
                      <div className="cc-bubble-meta">
                        <b>{t(`customerChecks.role.${c.author_role}`)}</b>
                        {c.author_name && <span>{c.author_name}</span>}
                        <span>{fmtDateTime(c.created_at)}</span>
                      </div>
                      <div className="cc-bubble-body">{c.body}</div>
                    </div>
                  ))}
                </div>
              </section>

              {/* 정보 */}
              <section className="cc-sec">
                <dl className="cc-facts">
                  <dt>{t('customerChecks.detail.orderNo')}</dt><dd className="cc-mono">{check.order_no || '–'}</dd>
                  <dt>{t('customerChecks.detail.productNo')}</dt><dd className="cc-mono">{check.product_no || '–'}</dd>
                  <dt>{t('customerChecks.detail.requestedBy')}</dt><dd>{check.requested_by || '–'}</dd>
                  <dt>{t('customerChecks.detail.createdAt')}</dt><dd className="cc-mono">{fmtDateTime(check.created_at)}</dd>
                  {check.closed_at && (<><dt>{t('customerChecks.detail.closedAt')}</dt><dd className="cc-mono">{fmtDateTime(check.closed_at)}</dd></>)}
                  {check.site_url && (
                    <>
                      <dt>{t('customerChecks.detail.siteUrl')}</dt>
                      <dd><a href={check.site_url} target="_blank" rel="noreferrer" className="cc-link">{t('customerChecks.detail.openSite')} ↗</a></dd>
                    </>
                  )}
                </dl>
              </section>

              {/* 같은 아이템번호의 다른 요청 */}
              {data.related.length > 0 && (
                <section className="cc-sec">
                  <span className="cc-sec-label">{t('customerChecks.detail.related', { count: data.related.length })}</span>
                  <ul className="cc-related">
                    {data.related.map((r) => (
                      <li key={r.id}>
                        <button type="button" className="cc-related-btn" onClick={() => onNavigate(r.id)}>
                          <span className="cc-mono">{fmtDateTime(r.created_at)}</span>
                          <TeamBadge code={r.team_code} />
                          <StatusBadge status={r.status} />
                          <DecisionBadge decision={r.decision} />
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}
        </div>

        {/* ── 작성칸 + 동작 ── */}
        {check && (
          <footer className="cc-panel-footer">
            {notice && <div className={`cc-notice is-${notice.kind}`} role="status">{notice.text}</div>}
            {/* 보내기 전 첨부 사진 — 단계가 바뀌어 더는 못 보내게 돼도 뺄 수 있게 항상 그린다 */}
            <CheckAttachTray
              attachments={attach.attachments}
              max={CUSTOMER_CONFIRM_MAX_ATTACHMENTS}
              disabled={!!busy}
              onRemove={attach.remove}
            />
            <textarea
              className="cc-composer"
              rows={2}
              value={composer}
              maxLength={2000}
              placeholder={isReinquiry ? t('customerChecks.detail.replyPlaceholder') : t('customerChecks.detail.composerPlaceholder')}
              aria-label={t('customerChecks.detail.composerLabel')}
              onChange={(e) => setComposer(e.target.value)}
              onKeyDown={onComposerKey}
              disabled={!!busy}
            />
            <div className="cc-footer-row">
              <select
                className="cc-author-select"
                value={authorName}
                onChange={(e) => onAuthorChange(e.target.value)}
                disabled={!!busy}
                aria-label={t('customerChecks.detail.author')}
              >
                <option value="">{t('customerChecks.detail.author')}</option>
                {workers.map((w) => {
                  const v = [w.name, w.name_kr].filter(Boolean).join(' ');
                  return <option key={w.id} value={v}>{v}</option>;
                })}
              </select>
              {canAttach && (
                <>
                  <button
                    type="button"
                    className="cc-btn cc-btn-ghost cc-attach-btn"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={!!busy || attachFull}
                    title={t('customerChecks.detail.attachHint', { max: CUSTOMER_CONFIRM_MAX_ATTACHMENTS })}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <rect x="3" y="5" width="18" height="14" rx="2" />
                      <circle cx="8.5" cy="10" r="1.5" />
                      <path d="M21 16l-5-5-8 8" />
                    </svg>
                    {t('customerChecks.detail.attach')}
                  </button>
                  <input
                    ref={fileInputRef}
                    className="cc-attach-input"
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={onPickFiles}
                    tabIndex={-1}
                    aria-hidden="true"
                  />
                </>
              )}
              <div className="cc-footer-actions">
                <button
                  type="button"
                  className={`cc-btn ${isReinquiry ? 'cc-btn-dark' : 'cc-btn-ghost'}`}
                  onClick={submitComment}
                  disabled={!!busy || attach.compressing}
                >
                  {busy === 'comment'
                    ? t('customerChecks.saving')
                    : isReinquiry ? t('customerChecks.detail.sendReply') : t('customerChecks.detail.addComment')}
                </button>
                {canClose && (
                  <button type="button" className={`cc-btn ${isReinquiry ? 'cc-btn-ghost' : 'cc-btn-dark'}`} onClick={() => runAction('close')} disabled={!!busy}>
                    {busy === 'close' ? t('customerChecks.saving') : t('customerChecks.action.close')}
                  </button>
                )}
                {canReopen && (
                  <button type="button" className="cc-btn cc-btn-ghost" onClick={() => runAction('reopen')} disabled={!!busy}>
                    {busy === 'reopen' ? t('customerChecks.saving') : t('customerChecks.action.reopen')}
                  </button>
                )}
              </div>
            </div>
          </footer>
        )}
      </aside>

      {viewer !== null && imageUrls.length > 0 && (
        <CheckImageViewer
          urls={imageUrls.map((i) => i.url)}
          index={Math.min(viewer, imageUrls.length - 1)}
          onChange={setViewer}
          onClose={() => setViewer(null)}
        />
      )}
    </div>
  );
};

export default CheckDetailPanel;

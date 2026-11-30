'use client';

import React, { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useStorage } from '../hooks/StorageContext';
import { registerLocations, useLocations } from '../hooks/useLocations';
import {
  compareLocationCodes,
  groupLocationCodes,
  LOCATION_CODE_MAX_LENGTH,
  LOCATION_LABEL_LIMIT,
  parseLocationInput,
} from '../utils/locationCodes';
import { printLocationLabels } from '../utils/printLocationLabels';
import { playErrorSound } from '../utils/storageFormat';
import LocationGroupCard from './LocationGroupCard';

// ============================================================
// LocationLabelModal — [재고] 의 [위치라벨]
//
//   위치 번호 + 바코드 라벨을 [라벨 설정] 의 '위치 라벨' 템플릿으로 바로 인쇄한다 (utils/printLocationLabels.ts)
//   담는 길은 세 가지 — 어느 길로 담아도 아래 한 목록(인쇄할 위치)에 모인다
//     1) 번호 넣기   : "BR-81~BR-100, BZ-2" — 쉼표 · 띄어쓰기로 여러 개, ~ 로 이어진 번호 (규칙은 자유)
//     2) 등록된 위치 : 앞부분이 같은 번호끼리 묶어 보여 준다 — 칩 하나씩 / 묶음째
//     3) 다음 번호   : 묶음의 가장 큰 번호 다음부터 n개 (BR-80 → BR-81 ~)
//   [재고] 표에서 체크한 칸이 있으면 그 위치가 미리 담겨 있다
//
//   아직 없는 번호 = 새 위치. 인쇄한 뒤 위치로 등록한다 (POST /api/ft/storage/locations)
//     · 그래야 다음에 [다음 번호] 가 이미 뽑은 번호를 건너뛴다
//     · 인쇄가 실패하면 등록하지 않는다 (라벨 없는 위치가 생기지 않게)
//     · 등록만 실패하면 알려 준다 — 그 위치는 첫 배치 때 자동으로 등록된다
// ============================================================

interface LocationLabelModalProps {
  /** 미리 담아 둘 위치 번호 ([재고] 표에서 체크한 칸의 위치) */
  initialCodes: string[];
  onClose: () => void;
}

interface Notice { kind: 'ok' | 'error' | 'warn'; text: string }

/** 위치마다 뽑는 장수의 최대 */
const COPIES_MAX = 10;

const LocationLabelModal: React.FC<LocationLabelModalProps> = ({ initialCodes, onClose }) => {
  const { t } = useTranslation();
  const { worker } = useStorage();
  const { locations, loading, loadError, reload } = useLocations();

  const [selected, setSelected] = useState<Set<string>>(() => new Set(initialCodes));
  const [text, setText] = useState('');
  const [copiesText, setCopiesText] = useState('1');
  const [printing, setPrinting] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  // ============================================================
  // 등록된 위치 · 새 위치
  // ============================================================
  const active = useMemo(() => locations.filter((l) => l.active), [locations]);
  const registered = useMemo(() => new Set(locations.map((l) => l.code)), [locations]);
  const qtyByCode = useMemo(() => new Map(active.map((l) => [l.code, l.qty])), [active]);
  const groups = useMemo(() => groupLocationCodes(active.map((l) => l.code)), [active]);

  /** 인쇄 순서 = 번호순 */
  const codes = useMemo(() => Array.from(selected).sort(compareLocationCodes), [selected]);
  const newCodes = useMemo(() => codes.filter((c) => !registered.has(c)), [codes, registered]);

  const copies = Number(copiesText);
  const copiesValid = Number.isInteger(copies) && copies >= 1 && copies <= COPIES_MAX;
  const ready = !loading && !loadError;
  const needWorker = newCodes.length > 0 && !worker;
  const canPrint = ready && !printing && codes.length > 0 && copiesValid && !needWorker;

  // ============================================================
  // 담기 · 빼기
  // ============================================================
  /** 여러 번호를 담는다 — 한도를 넘으면 하나도 담지 않고 알린다 */
  const addCodes = useCallback((list: string[]): boolean => {
    const next = new Set(selected);
    list.forEach((c) => next.add(c));
    if (next.size > LOCATION_LABEL_LIMIT) {
      setNotice({ kind: 'error', text: t('storage.locLabel.errLimit', { max: LOCATION_LABEL_LIMIT }) });
      return false;
    }
    setSelected(next);
    setNotice(null);
    return true;
  }, [selected, t]);

  const removeCodes = useCallback((list: string[]) => {
    setSelected((prev) => {
      const next = new Set(prev);
      list.forEach((c) => next.delete(c));
      return next;
    });
    setNotice(null);
  }, []);

  const toggle = useCallback((code: string) => {
    if (selected.has(code)) removeCodes([code]); else addCodes([code]);
  }, [selected, addCodes, removeCodes]);

  const setAll = useCallback((list: string[], on: boolean) => {
    if (on) addCodes(list); else removeCodes(list);
  }, [addCodes, removeCodes]);

  // ── 번호 넣기: 하나라도 읽지 못하면 담지 않고 고치게 한다 (입력은 그대로 둔다) ──
  const handleInput = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseLocationInput(text);
    const errors = [
      parsed.invalid.length > 0
        && t('storage.locLabel.errInvalid', { codes: parsed.invalid.join(', '), max: LOCATION_CODE_MAX_LENGTH }),
      parsed.badRanges.length > 0 && t('storage.locLabel.errRange', { tokens: parsed.badRanges.join(', ') }),
      parsed.tooLong.length > 0
        && t('storage.locLabel.errRangeLimit', { tokens: parsed.tooLong.join(', '), max: LOCATION_LABEL_LIMIT }),
    ].filter(Boolean);
    if (errors.length > 0) {
      setNotice({ kind: 'error', text: errors.join('\n') });
      return;
    }
    if (parsed.codes.length > 0 && addCodes(parsed.codes)) setText('');
  };

  // ============================================================
  // 인쇄 → 새 위치 등록
  // ============================================================
  const handlePrint = async () => {
    if (!canPrint) return;
    setPrinting(true);
    setNotice(null);
    try {
      const sheets = await printLocationLabels(codes, copies);

      let registerFailed = false;
      if (newCodes.length > 0) {
        try {
          await registerLocations(newCodes, worker);
        } catch (err) {
          console.error('새 위치 등록 오류:', err);
          registerFailed = true;
        }
        await reload();
      }

      setSelected(new Set());
      setNotice(registerFailed
        ? { kind: 'warn', text: t('storage.locLabel.registerFailed', { count: sheets }) }
        : {
          kind: 'ok',
          text: newCodes.length > 0
            ? t('storage.locLabel.doneNew', { count: sheets, added: newCodes.length })
            : t('storage.locLabel.done', { count: sheets }),
        });
    } catch (err) {
      playErrorSound();
      setNotice({ kind: 'error', text: err instanceof Error ? err.message : t('storage.locLabel.printError') });
    } finally {
      setPrinting(false);
    }
  };

  // ============================================================
  // 렌더
  // ============================================================
  return (
    <div className="storage-modal-overlay">
      <div className="storage-modal storage-modal--wide storage-loc-modal" role="dialog" aria-label={t('storage.locLabel.title')}>
        <div className="storage-modal-head">
          <h3>{t('storage.locLabel.title')}</h3>
          <button type="button" className="storage-modal-x" onClick={onClose} disabled={printing}>✕</button>
        </div>

        {/* ── 1) 번호 넣기 ── */}
        <form className="storage-loc-input-row" onSubmit={handleInput}>
          <input
            className="storage-input storage-input--location"
            value={text}
            autoFocus
            placeholder={t('storage.locLabel.inputPlaceholder')}
            onChange={(e) => setText(e.target.value)}
            disabled={printing}
          />
          <button type="submit" className="storage-btn" disabled={printing || !ready || !text.trim()}>
            {t('storage.locLabel.add')}
          </button>
        </form>
        <div className="storage-hint">{t('storage.locLabel.inputHint')}</div>

        {/* ── 새 위치 (아직 없는 번호) ── */}
        {ready && newCodes.length > 0 && (
          <div className="storage-loc-group is-new">
            <div className="storage-loc-group-head">
              <strong className="storage-loc-group-title">{t('storage.locLabel.newTitle', { count: newCodes.length })}</strong>
              <span className="storage-hint">{t('storage.locLabel.newHint')}</span>
              <button type="button" className="storage-link-btn" onClick={() => removeCodes(newCodes)} disabled={printing}>
                {t('storage.locLabel.clearAll')}
              </button>
            </div>
            <div className="storage-loc-chips">
              {newCodes.map((code) => (
                <button
                  key={code}
                  type="button"
                  className="storage-loc-chip is-on"
                  title={t('storage.locLabel.removeHint')}
                  onClick={() => removeCodes([code])}
                  disabled={printing}
                >
                  {code} ✕
                </button>
              ))}
            </div>
          </div>
        )}

        {/* ── 2) 등록된 위치 · 3) 다음 번호 ── */}
        <div className="storage-loc-list-head">
          <strong>{t('storage.locLabel.listTitle', { count: active.length })}</strong>
          <span className="storage-hint">{t('storage.locLabel.listHint')}</span>
        </div>
        {loadError ? (
          <div className="storage-message is-error">
            {t('storage.locLabel.loadError')}{' '}
            <button type="button" className="storage-link-btn" onClick={reload}>{t('storage.refresh')}</button>
          </div>
        ) : loading && locations.length === 0 ? (
          <div className="storage-empty">{t('storage.loading')}</div>
        ) : groups.length === 0 ? (
          <div className="storage-empty">{t('storage.locLabel.empty')}</div>
        ) : (
          <div className="storage-loc-list">
            {groups.map((group) => (
              <LocationGroupCard
                key={group.key}
                group={group}
                selected={selected}
                qtyByCode={qtyByCode}
                disabled={printing}
                onToggle={toggle}
                onSetAll={setAll}
                onAddNew={addCodes}
              />
            ))}
          </div>
        )}

        {notice && <div className={`storage-message is-${notice.kind}`}>{notice.text}</div>}
        {needWorker && <div className="storage-message is-error">{t('storage.locLabel.needWorkerNew')}</div>}

        {/* ── 장수 · 인쇄 ── */}
        <div className="storage-modal-actions storage-loc-actions">
          <span className="storage-loc-summary">
            {t('storage.locLabel.summary', { total: codes.length, added: newCodes.length })}
            {codes.length > 0 && (
              <button type="button" className="storage-link-btn" onClick={() => removeCodes(codes)} disabled={printing}>
                {t('storage.locLabel.clearSelected')}
              </button>
            )}
          </span>
          <label className="storage-loc-copies">
            {t('storage.locLabel.copiesBefore')}
            <input
              type="number"
              className={`storage-input storage-loc-count ${copiesValid ? '' : 'is-invalid'}`}
              min={1}
              max={COPIES_MAX}
              value={copiesText}
              onChange={(e) => setCopiesText(e.target.value)}
              onFocus={(e) => e.target.select()}
              disabled={printing}
            />
            {t('storage.locLabel.copiesAfter')}
          </label>
          <button type="button" className="storage-btn" onClick={onClose} disabled={printing}>
            {t('storage.close')}
          </button>
          <button type="button" className="storage-btn storage-btn--primary" onClick={handlePrint} disabled={!canPrint}>
            {printing
              ? t('storage.locLabel.printing')
              : t('storage.locLabel.print', { count: copiesValid ? codes.length * copies : 0 })}
          </button>
        </div>
      </div>
    </div>
  );
};

export default LocationLabelModal;

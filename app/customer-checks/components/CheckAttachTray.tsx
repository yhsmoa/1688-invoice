'use client';

import React from 'react';
import { useTranslation } from 'react-i18next';
import type { CheckAttachment } from '../hooks/useCheckAttachments';

// ============================================================
// CheckAttachTray — 작성칸 위의 첨부 사진 대기 목록 (보내기 전)
//
//   상세 패널 [사진 첨부] 로 고른 사진의 작은 미리보기 줄. ✕ = 그 장 빼기.
//   줄이는 중인 장은 점선 타일로 보인다 (끝나야 보낼 수 있다).
//   목록 · 압축은 hooks/useCheckAttachments, 올리기는 CheckDetailPanel 이 한다.
// ============================================================

interface Props {
  attachments: CheckAttachment[];
  /** 한 번에 보낼 수 있는 최대 장수 */
  max: number;
  disabled: boolean;
  onRemove: (key: number) => void;
}

const CheckAttachTray: React.FC<Props> = ({ attachments, max, disabled, onRemove }) => {
  const { t } = useTranslation();
  if (attachments.length === 0) return null;

  return (
    <div className="cc-attach">
      <span className="cc-attach-count">{t('customerChecks.detail.attachCount', { count: attachments.length, max })}</span>
      <ul className="cc-attach-list">
        {attachments.map((a, i) => (
          <li key={a.key} className={`cc-attach-tile ${a.compressing ? 'is-busy' : ''}`} title={a.sourceName}>
            {a.previewUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={a.previewUrl} alt={`${t('customerChecks.detail.attached')} ${i + 1}`} />
            )}
            <button
              type="button"
              className="cc-attach-remove"
              onClick={() => onRemove(a.key)}
              disabled={disabled}
              aria-label={t('customerChecks.detail.attachRemove')}
              title={t('customerChecks.detail.attachRemove')}
            >
              ×
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
};

export default CheckAttachTray;

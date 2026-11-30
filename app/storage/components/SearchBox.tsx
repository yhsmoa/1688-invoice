'use client';

import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';

// ============================================================
// SearchBox — 검색칸 + [검색] ([재고])
//
//   글자를 칠 때마다 거르지 않는다 — Enter 나 [검색] 을 눌렀을 때만 onSearch 를 부른다.
//     · 치는 중인 글자는 이 안에만 둔다 → 타자마다 표(수백 행 · 사진)가 다시 그려지지 않는다
//   적용된 검색어가 있으면 [전체 보기] 로 한 번에 지운다
// ============================================================

interface SearchBoxProps {
  placeholder: string;
  /** 지금 적용된 검색어 ('' = 전체) */
  applied: string;
  onSearch: (query: string) => void;
}

const SearchBox: React.FC<SearchBoxProps> = ({ placeholder, applied, onSearch }) => {
  const { t } = useTranslation();
  const [text, setText] = useState(applied);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    onSearch(text.trim());
  };

  const reset = () => {
    setText('');
    onSearch('');
  };

  return (
    <form className="storage-search-form" onSubmit={submit}>
      <input
        className="storage-search"
        value={text}
        placeholder={placeholder}
        title={placeholder}
        onChange={(e) => setText(e.target.value)}
      />
      <button type="submit" className="storage-btn">{t('storage.search')}</button>
      {applied && (
        <button type="button" className="storage-btn" onClick={reset}>{t('storage.searchReset')}</button>
      )}
    </form>
  );
};

export default SearchBox;

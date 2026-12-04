'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import { compressImage } from '../../../lib/compressImage';

// ============================================================
// useCheckAttachments — 상세 패널 작성칸의 첨부 사진 (보내기 전 대기 목록)
//
//   입고 [고객확인] 모달(V2CustomerConfirmModal)의 첨부와 같은 규칙:
//     · 이미지 파일만, 남은 자리(max − 현재 장수)만큼 받는다
//     · 고른 즉시 브라우저에서 JPEG 로 줄인다 (lib/compressImage, 목표 500KB 이하) — 압축본만 올린다
//     · 한 장씩 순서대로 줄인다 (큰 원본 여러 장을 한꺼번에 풀면 메모리가 크게 튄다)
//     · 읽지 못하는 형식은 그 장만 뺀다 — 원본을 대신 올리지 않는다
//   미리보기는 data URL (따로 해제할 것이 없다).
//
//   clear() 는 목록을 비우면서 진행 중이던 압축 결과도 버린다 (다른 건으로 옮겨 갔을 때 섞이지 않게).
//   안내 문구는 화면이 만든다 — add() 가 제외된 수 · 실패한 파일 이름을 돌려준다.
// ============================================================

export interface CheckAttachment {
  /** 목록 안에서 유일한 키 (crypto.randomUUID 는 http LAN 접속에서 없을 수 있어 쓰지 않는다) */
  key: number;
  /** 사용자가 고른 원본 이름 */
  sourceName: string;
  /** 올릴 파일 (압축본) — 줄이는 중이면 null */
  file: File | null;
  previewUrl: string | null;
  compressing: boolean;
}

export interface AddFilesResult {
  /** 이미지가 아니라서 뺀 파일 수 */
  nonImage: number;
  /** 최대 장수를 넘어 받지 않은 장수 */
  overflow: number;
  /** 줄이지 못해 뺀 파일 이름 */
  failed: string[];
}

const readAsDataUrl = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error('미리보기를 만들 수 없습니다.'));
    reader.readAsDataURL(file);
  });

export function useCheckAttachments(max: number) {
  const [attachments, setAttachments] = useState<CheckAttachment[]>([]);
  const seqRef = useRef(0);
  // 최신 목록 — 남은 자리 계산을 렌더 타이밍과 무관하게
  const listRef = useRef(attachments);
  listRef.current = attachments;
  // 압축 루프가 "이 장을 아직 처리해야 하는지" 판정
  //   sessionRef : clear() 마다 +1 → 이전 목록의 남은 압축은 버린다
  //   removedRef : ✕ 로 뺀 장의 키
  const sessionRef = useRef(0);
  const removedRef = useRef<Set<number>>(new Set());

  // ── 한 장 빼기 ──
  const remove = useCallback((key: number) => {
    removedRef.current.add(key);
    setAttachments((prev) => prev.filter((a) => a.key !== key));
  }, []);

  // ── 모두 비우기 (보낸 뒤 · 다른 건으로 이동) ──
  const clear = useCallback(() => {
    sessionRef.current += 1;
    removedRef.current = new Set();
    setAttachments([]);
  }, []);

  // ── 추가 ──
  const add = useCallback(async (picked: File[]): Promise<AddFilesResult> => {
    const images = picked.filter((f) => f.type.startsWith('image/'));
    const room = Math.max(0, max - listRef.current.length);
    const accepted = images.slice(0, room);
    const result: AddFilesResult = {
      nonImage: picked.length - images.length,
      overflow: images.length - accepted.length,
      failed: [],
    };
    if (accepted.length === 0) return result;

    const session = sessionRef.current;
    const isAlive = (key: number) => sessionRef.current === session && !removedRef.current.has(key);

    // '줄이는 중' 타일로 먼저 추가 (첨부 순서 = 고른 순서)
    const pending = accepted.map((source) => ({ key: ++seqRef.current, source }));
    setAttachments((prev) => [
      ...prev,
      ...pending.map(({ key, source }) => ({ key, sourceName: source.name, file: null, previewUrl: null, compressing: true })),
    ].slice(0, max));

    // 한 장씩 줄이기
    for (const { key, source } of pending) {
      if (!isAlive(key)) continue;
      try {
        const { file } = await compressImage(source);
        const previewUrl = await readAsDataUrl(file);
        setAttachments((prev) => prev.map((a) => (a.key === key ? { ...a, file, previewUrl, compressing: false } : a)));
      } catch (err) {
        console.error('첨부 사진 압축 오류:', err);
        if (!isAlive(key)) continue;
        remove(key);
        result.failed.push(source.name);
      }
    }
    return result;
  }, [max, remove]);

  /** 줄이는 중인 장이 있는지 — 있으면 보내지 않는다 (누락 · 원본 업로드 방지) */
  const compressing = useMemo(() => attachments.some((a) => a.compressing), [attachments]);
  /** 올릴 파일 (첨부 순서) */
  const files = useMemo(() => attachments.map((a) => a.file).filter((f): f is File => f !== null), [attachments]);

  return { attachments, files, compressing, add, remove, clear };
}

// ============================================================
// downloadPost — POST 응답으로 온 파일을 내려받는다
//   실패하면 서버 문구(없으면 fallback)로 throw
//   사용처: 와우출고(부착문서 · 동봉문서 · 택배엑셀) · 쉽먼트 V2 [부착문서] · [운송장 출력]
// ============================================================
export async function downloadPost(url: string, body: unknown, filename: string, fallback: string): Promise<void> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || fallback);
  const href = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(href);
}

// ============================================================
// logout — 로그인 쿠키를 지우고 로그인 화면으로 (공용 PC · 폰에서 자리를 뜰 때)
//   PC 상단 메뉴(component/TopsideMenu.tsx)와 모바일 홈(app/m/page.tsx)의 [로그아웃] 이 같이 쓴다.
//   요청이 실패해도 로그인 화면으로 보낸다 (쿠키가 남았으면 미들웨어가 원래 화면으로 돌려보낸다)
// ============================================================
const LOGIN_PATH = '/login';

export async function logout(): Promise<void> {
  try {
    await fetch('/api/auth/logout', { method: 'POST' });
  } finally {
    window.location.href = LOGIN_PATH;
  }
}

import { Suspense } from 'react';
import Login from './Login';

// useSearchParams(next=) 를 쓰므로 Suspense 로 감싼다 (Next.js 14 빌드 요구사항)
export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <Login />
    </Suspense>
  );
}

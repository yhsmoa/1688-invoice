import { Suspense } from 'react';
import OrderStatusV2 from './OrderStatusV2';

// 주소의 조건(useSearchParams — 홈 경과일 표에서 넘어옴)을 읽으므로 Suspense 경계가 필요하다
export default function OrderStatusV2Page() {
  return (
    <Suspense fallback={null}>
      <OrderStatusV2 />
    </Suspense>
  );
}

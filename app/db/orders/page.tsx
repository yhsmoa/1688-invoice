import DbAccessGate from '../../../component/DbAccessGate';
import OrderDataManage from './OrderDataManage';

export default function OrdersPage() {
  return (
    <DbAccessGate scope="orders" title="주문 데이터 관리">
      <OrderDataManage />
    </DbAccessGate>
  );
}

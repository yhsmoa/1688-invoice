// ============================================================
// 페이지 ↔ Supabase 테이블 매핑 정의
//
//   코드에서 직접 도출한 정적 매핑이다. (페이지 → 호출 API → .from('테이블'))
//   API route 를 추가/변경하면 이 파일도 함께 갱신한다.
//
//   · 기본 DB      : lib/supabase.ts        → SUPABASE_URL (manage-item)
//   · 보조 DB      : lib/stockSupabase.ts   → STOCK_SUPABASE_URL (stock_management)
//   · Google Sheets / Notion 은 테이블이 아니므로 external 로 표기
// ============================================================

// ── 데이터 소스 종류 ──
export type ExternalSource = 'Google Sheets' | 'Notion API' | 'Supabase Storage' | '엑셀 처리 전용';

// ── API route 1건과 그 route 가 접근하는 테이블 ──
export interface ApiUsage {
  route: string;
  tables: string[];
}

// ── 페이지 1건 ──
export interface PageEntry {
  name: string;
  route: string;
  file: string;
  apis: ApiUsage[];
  external?: ExternalSource[];
  note?: string;
}

// ── 좌측 메뉴 기준 그룹 ──
export interface PageGroup {
  group: string;
  desc: string;
  pages: PageEntry[];
}

// ============================================================
// 특수 표기 대상 테이블
// ============================================================

// 코드는 참조하지만 DB(manage-item)에 실제로 존재하지 않는 테이블
export const MISSING_TABLES = new Set<string>([
  'invoiceManager-label',
  'item_note',
  'items',
]);

// 기본 DB 가 아닌 별도 Supabase 프로젝트(stock_management)의 테이블
export const EXTERNAL_TABLES = new Set<string>([
  'si_users',
]);

// ============================================================
// 페이지 ↔ 테이블 매핑
// ============================================================
export const PAGE_TABLE_MAP: PageGroup[] = [
  // ── V2 (메인 플로우) ──────────────────────────────────────
  {
    group: 'V2 (메인)',
    desc: 'Supabase ft_* 테이블 기반 현행 플로우',
    pages: [
      {
        name: '주문상태',
        route: '/order-status-v2',
        file: 'app/order-status-v2/OrderStatusV2.tsx',
        apis: [
          { route: '/api/ft/users', tables: ['ft_users'] },
          { route: '/api/ft/order-items', tables: ['ft_order_items'] },
          {
            route: '/api/ft/fulfillments',
            tables: ['ft_fulfillment_inbounds', 'ft_fulfillment_outbounds', 'ft_cancel_details', 'ft_order_items', 'ft_storage_movements', 'ft_storage_locations'],
          },
          { route: '/api/ft/1688-delivery-status', tables: ['im_1688_orders_delivery_status'] },
          { route: '/api/ft/delivery-codes', tables: ['1688_invoice_deliveryInfo_check'] },
          { route: '/api/ft/order-items/arrival-route', tables: ['ft_order_items', 'ft_storage_movements'] },
          { route: '/api/ft/new-orders', tables: ['ft_carts', 'ft_cart_items', 'ft_users'] },
          { route: '/api/ft/new-orders/reject', tables: ['invoiceManager_employees', 'ft_carts'] },
        ],
      },
      {
        name: '상품입고',
        route: '/import-product-v2',
        file: 'app/import-product-v2/ItemCheck.tsx',
        apis: [
          { route: '/api/ft/users', tables: ['ft_users'] },
          { route: '/api/ft/order-items', tables: ['ft_order_items'] },
          { route: '/api/ft/order-items/match-order-id', tables: ['ft_order_items'] },
          { route: '/api/ft/order-items/export-xlsx', tables: ['ft_order_items'] },
          {
            route: '/api/ft/fulfillments',
            tables: ['ft_fulfillment_inbounds', 'ft_fulfillment_outbounds', 'ft_cancel_details', 'ft_order_items', 'ft_storage_movements', 'ft_storage_locations'],
          },
          { route: '/api/ft/cancel', tables: ['ft_fulfillment_inbounds', 'ft_cancel_details'] },
          { route: '/api/ft/classify-products', tables: ['ft_order_items'] },
          { route: '/api/ft/delivery-codes', tables: ['1688_invoice_deliveryInfo_check'] },
          { route: '/api/ft/v2-migration/upload-xlsx', tables: ['ft_users'] },
          { route: '/api/ft/personal-invoice-prints', tables: ['ft_personal_invoice_prints'] },
          { route: '/api/ft/personal-invoices/check', tables: ['si_users'] },
          { route: '/api/ft/personal-invoices/signed-urls', tables: ['si_users'] },
          { route: '/api/upload-delivery-excel', tables: ['1688_invoice_deliveryInfo_check'] },
          { route: '/api/upload-delivery-status-csv', tables: ['im_1688_orders_delivery_status', 'im_1688_delivery_history'] },
          { route: '/api/save-fashion-label', tables: ['invoiceManager_label'] },
          { route: '/api/hr/workers', tables: ['invoiceManager_employees'] },
          { route: '/api/ft/customer-checks', tables: ['ft_customer_checks', 'ft_customer_check_images', 'ft_customer_check_comments', 'ft_users'] },
          { route: '/api/ft/seller-inquiries', tables: ['ft_seller_inquiries', 'ft_seller_inquiry_items', 'ft_users'] },
        ],
        external: ['Supabase Storage'],
        note: '고객확인 모달 첨부 이미지는 Storage 버킷 customer-confirm, 개인통관 PDF 는 stock_management 프로젝트의 Storage 사용',
      },
      {
        name: '상품출고',
        route: '/export-product-v2',
        file: 'app/export-product-v2/ExportProduct.tsx',
        apis: [
          { route: '/api/ft/order-items', tables: ['ft_order_items'] },
          {
            route: '/api/ft/fulfillments',
            tables: ['ft_fulfillment_inbounds', 'ft_fulfillment_outbounds', 'ft_cancel_details', 'ft_order_items', 'ft_storage_movements', 'ft_storage_locations'],
          },
          { route: '/api/ft/box-info', tables: ['ft_box_info', 'ft_fulfillment_outbounds'] },
          { route: '/api/hr/workers', tables: ['invoiceManager_employees'] },
          { route: '/api/get-coupang-users', tables: ['users_api'] },
          { route: '/api/load-google-sheet-optimized', tables: ['invoice_import_googlesheet'] },
          { route: '/api/load-scan-data', tables: [] },
          { route: '/api/save-scan-data', tables: [] },
        ],
        external: ['Google Sheets'],
      },
      {
        name: '재고(보관)',
        route: '/storage',
        file: 'app/storage/layout.tsx',
        apis: [
          { route: '/api/ft/users', tables: ['ft_users'] },
          { route: '/api/hr/workers', tables: ['invoiceManager_employees'] },
          {
            route: '/api/ft/storage/pending',
            tables: ['ft_order_items', 'ft_fulfillment_inbounds', 'ft_fulfillment_outbounds', 'ft_storage_movements'],
          },
          { route: '/api/ft/storage/stock', tables: ['ft_storage_balance', 'ft_storage_available', 'ft_storage_locations', 'ft_order_items'] },
          { route: '/api/ft/storage/ledger', tables: ['ft_storage_movements', 'ft_storage_locations', 'ft_fulfillment_outbounds'] },
          { route: '/api/ft/storage/suggest', tables: ['ft_storage_balance', 'ft_storage_locations', 'ft_order_items'] },
          { route: '/api/ft/storage/putaway', tables: ['ft_storage_movements', 'ft_storage_locations', 'ft_fulfillment_inbounds', 'ft_order_items'] },
          {
            route: '/api/ft/storage/pick',
            tables: ['ft_storage_movements', 'ft_storage_locations', 'ft_fulfillment_outbounds', 'ft_box_info', 'ft_order_items', 'ft_storage_requests', 'ft_wow_items'],
          },
          {
            route: '/api/ft/storage/wow',
            tables: ['ft_wow_boxes', 'ft_wow_items', 'ft_wow_bags', 'ft_box_info', 'ft_fulfillment_outbounds', 'ft_shipments', 'ft_storage_movements', 'ft_order_items'],
          },
          {
            route: '/api/ft/storage/wow/work',
            tables: ['ft_wow_boxes', 'ft_wow_items', 'ft_wow_finds', 'ft_storage_balance', 'ft_storage_locations', 'ft_storage_movements', 'ft_fulfillment_outbounds', 'ft_order_items'],
          },
          { route: '/api/ft/storage/wow/docs', tables: ['ft_wow_boxes'] },
          { route: '/api/ft/storage/move', tables: ['ft_storage_movements', 'ft_storage_locations'] },
          { route: '/api/ft/storage/requests', tables: ['ft_storage_requests'] },
          {
            route: '/api/ft/storage/requests/direct',
            tables: ['ft_storage_requests', 'ft_storage_balance', 'ft_storage_locations', 'ft_storage_movements', 'ft_fulfillment_outbounds', 'ft_box_info', 'ft_order_items', 'ft_wow_boxes', 'ft_wow_finds'],
          },
          { route: '/api/ft/storage/work-counts', tables: ['ft_wow_boxes', 'ft_storage_requests'] },
          { route: '/api/ft/storage/adjust', tables: ['ft_storage_movements', 'ft_order_items'] },
          { route: '/api/ft/storage/locations', tables: ['ft_storage_locations', 'ft_storage_balance'] },
          { route: '/api/label-templates', tables: ['label_templates'] },
          { route: '/api/ft/box-info', tables: ['ft_box_info', 'ft_fulfillment_outbounds'] },
        ],
        external: ['Supabase Storage'],
        note: '보관(arrival_route=STOCK) 상품 전용. 원장 ft_storage_movements 쓰기는 DB 함수(supabase/storage/001~012)로만. 배치는 모바일 /m/putaway 에서도 한다(같은 API). 와우출고는 단계(신규·작업중·작업완료·서류준비·순서지정·합포장·출고준비·출고)를 박스 기록에서 읽어 낸다(010). 작업(찾음·부족·작업완료)은 모바일 /m/wow 에서 한다. 고객의 다이렉트(X) 쉽먼트 요청은 모바일 /m/direct 에서 담는다(024). [발주취소]는 박스를 없애고 꺼낸 상품을 배치 대기로 돌린다(012). 서류는 Storage 버킷 wow-docs',
      },
      {
        name: '쉽먼트',
        route: '/shipment-v2',
        file: 'app/shipment-v2/ShipmentV2.tsx',
        apis: [
          { route: '/api/ft/shipment-v2', tables: ['ft_order_items', 'ft_shipment_manual_items', 'ft_box_info', 'ft_fulfillment_outbounds', 'ft_fulfillment_inbounds', 'ft_move_requests', 'invoiceManager-Customs', 'ft_cp_item', 'ft_cp_shipment_size'] },
          { route: '/api/ft/shipment-v2/move', tables: ['ft_box_info', 'ft_fulfillment_outbounds'] },
          { route: '/api/ft/shipment-v2/manual', tables: ['ft_shipment_manual_items', 'ft_fulfillment_outbounds', 'ft_box_info'] },
          { route: '/api/ft/shipment-v2/attach-docs', tables: ['ft_box_info', 'ft_box_dest_regs'] },
          { route: '/api/ft/move-requests/[id]/complete', tables: ['ft_move_requests', 'ft_fulfillment_outbounds', 'ft_box_info'] },
          { route: '/api/ft/order-items', tables: ['ft_order_items'] },
          { route: '/api/ft/box-info', tables: ['ft_box_info', 'ft_fulfillment_outbounds'] },
          { route: '/api/ft/shipments', tables: ['ft_shipments', 'ft_box_info', 'ft_fulfillment_outbounds', 'ft_move_requests', 'ft_shipment_works'] },
          { route: '/api/ft/shipment-work', tables: ['ft_shipment_works'] },
          { route: '/api/ft/classify-products', tables: ['ft_order_items'] },
          { route: '/api/get-customs-data', tables: ['invoiceManager-Customs'] },
          { route: '/api/hr/workers', tables: ['invoiceManager_employees'] },
        ],
        note: '카드(A/B/C/P/X/요청) · 영문 품목 · 박스 사이즈 수정 · 고객 이동요청 처리완료(rpc ft_move_request_complete) · [생성] 부자재 행(rpc ft_shipment_manual_create) · [박스라벨] PDF · [부착문서] 고객이 출고지 등록(purchase-agent, rpc ft_box_dest_register)으로 올린 PDF 를 타입별로 모아 받기 — Storage 버킷 box-docs',
      },
      {
        name: '출고완료',
        route: '/shipment-complete-v2',
        file: 'app/shipment-complete-v2/ShipmentCompleteV2.tsx',
        apis: [
          { route: '/api/ft/shipments', tables: ['ft_shipments', 'ft_box_info', 'ft_fulfillment_outbounds'] },
          { route: '/api/ft/shipment-details', tables: ['ft_shipment_details'] },
          { route: '/api/ft/shipment-v2', tables: ['ft_order_items', 'ft_shipment_manual_items', 'ft_box_info', 'ft_fulfillment_outbounds', 'ft_fulfillment_inbounds', 'ft_move_requests', 'invoiceManager-Customs', 'ft_cp_item', 'ft_cp_shipment_size'] },
        ],
      },
      {
        name: '반품접수',
        route: '/return-product-v2',
        file: 'app/return-product-v2/ReturnProductV2.tsx',
        apis: [
          { route: '/api/ft/users', tables: ['ft_users'] },
          { route: '/api/ft/cancel-details', tables: ['ft_cancel_details'] },
          {
            route: '/api/ft/fulfillments',
            tables: ['ft_fulfillment_inbounds', 'ft_fulfillment_outbounds', 'ft_cancel_details', 'ft_order_items', 'ft_storage_movements', 'ft_storage_locations'],
          },
          { route: '/api/hr/workers', tables: ['invoiceManager_employees'] },
        ],
      },
    ],
  },

  // ── 계좌관리 ──────────────────────────────────────────────
  {
    group: '계좌관리',
    desc: '고객·무역 계좌 잔액 및 입출금 내역',
    pages: [
      {
        name: '고객계좌 (구)',
        route: '/invoice/payment-history',
        file: 'app/invoice/payment-history/PaymentHistory.tsx',
        apis: [
          { route: '/api/ft/users', tables: ['ft_users'] },
          { route: '/api/get-customer-balance', tables: ['invoiceManager_transactions', 'invoiceManager_balance', 'ft_users', 'ft_cancel_details'] },
          { route: '/api/get-payment-transactions', tables: ['invoiceManager_transactions'] },
        ],
        note: '구 원장 조회 전용 (2026-09-14 부터 기록 기능 제거). 충전·차감·적용일 수정은 고객계좌 (신)',
      },
      {
        name: '고객계좌 (신)',
        route: '/invoice/payment-history-v2',
        file: 'app/invoice/payment-history-v2/PaymentHistoryV2.tsx',
        apis: [
          { route: '/api/ft/users', tables: ['ft_users'] },
          { route: '/api/ft/user-transactions', tables: ['ft_user_transactions', 'ft_users', 'ft_balances'] },
          { route: '/api/ft/user-transactions/order-deduct', tables: ['ft_user_transactions', 'ft_users', 'ft_balances', 'ft_orders'] },
          { route: '/api/exchange-rate', tables: [] },
        ],
        note: '신 원장(ft_user_transactions)이 유일한 기준. 충전·차감·1688 주문 차감·적용일 수정은 DB 함수(record_manual_transaction_v2 / deduct_balance_and_record_transaction_v2)로 기록. 구 원장은 읽지 않음',
      },
      {
        name: '무역계좌',
        route: '/invoice/trade-account',
        file: 'app/invoice/trade-account/TradeAccount.tsx',
        apis: [
          { route: '/api/db/verify-access', tables: ['invoiceManager_employees'] },
          { route: '/api/trade-account/status', tables: ['ft_trade_settings', 'ft_trade_groups', 'ft_trade_transactions', 'ft_balances', 'ft_cancel_details', 'ft_trade_bank_checks'] },
          { route: '/api/trade-account/ledger', tables: ['ft_trade_transactions'] },
          { route: '/api/trade-account/pnl', tables: ['ft_trade_transactions'] },
          { route: '/api/trade-account/open', tables: ['ft_trade_settings', 'ft_trade_groups', 'ft_trade_transactions', 'ft_user_transactions'] },
          { route: '/api/trade-account/transactions', tables: ['ft_trade_transactions'] },
          { route: '/api/trade-account/reverse', tables: ['ft_trade_transactions'] },
          { route: '/api/trade-account/payroll/preview', tables: ['invoiceManager_emplyee_records', 'invoiceManager_employees', 'ft_trade_transactions'] },
          { route: '/api/trade-account/payroll/commit', tables: ['ft_trade_transactions'] },
          { route: '/api/trade-account/bank-check', tables: ['ft_trade_bank_checks', 'ft_trade_transactions'] },
          { route: '/api/ft/users', tables: ['ft_users'] },
          { route: '/api/exchange-rate', tables: [] },
        ],
        note: '회사 통장 원장 — 통장잔고 = 회사자산 + 고객 충전금. 고객 원장(ft_user_transactions) INSERT 트리거(trade_mirror_customer_tx)가 자동 미러링, 회사 행은 rpc trade_record/trade_record_payroll/trade_reverse. DB 관리 접근 코드 필요',
      },
      {
        name: '무역계좌 > invoice',
        route: '/invoice/trade-account/invoice',
        file: 'app/invoice/trade-account/invoice/TradeInvoice.tsx',
        apis: [
          { route: '/api/db/verify-access', tables: ['invoiceManager_employees'] },
          { route: '/api/trade-invoice/excel', tables: [] },
          { route: '/api/trade-invoice/stamp', tables: [] },
        ],
        external: ['엑셀 처리 전용'],
        note: 'PROFORMA INVOICE 생성 — assets/trade-invoice 템플릿에 금액·저장일을 넣어 엑셀(원본/개정본 EXCEL2)·JPG·PDF 저장. 테이블 접근 없음, DB 관리 접근 코드 필요',
      },
      {
        name: '주문 검사',
        route: '/db/order-inspect',
        file: 'app/db/order-inspect/OrderInspect.tsx',
        apis: [
          { route: '/api/db/verify-access', tables: ['invoiceManager_employees'] },
          { route: '/api/db/order-inspect', tables: ['ft_order_items'] },
          { route: '/api/ft/users', tables: ['ft_users'] },
          { route: '/api/ft/user-transactions', tables: ['ft_user_transactions', 'ft_balances'] },
          { route: '/api/trade-account/transactions', tables: ['ft_trade_transactions'] },
        ],
        note: '1688 주문 엑셀(A열 주문번호) ↔ ft_order_items.1688_order_id 매칭 — 미매칭 주문만 표시. J열 주문상태(거래/환불/취소 탭)·N열 받는 사람·U열 수량·AD열 구매자 메모 함께 표시. [비용처리] → 회사 부담(무역계좌 회사 거래 추가 모달) 또는 고객 부담(고객계좌(신) 차감 폼)으로 결제금액 기록, 참조키는 1688 주문번호 고정. 업로드 때 두 원장을 조회해 이미 기록된 주문은 배지로 표시. DB 관리 접근 코드 필요',
      },
      {
        name: '계좌정보',
        route: '/db/account-info',
        file: 'app/db/account-info/AccountInfo.tsx',
        apis: [
          { route: '/api/db/account-info', tables: ['ft_account_info'] },
        ],
        note: '회사이름·이름·연락처·은행·계좌번호·비고 등록/수정/삭제. 은행은 직원관리와 같은 목록(BANK_NAMES) 콤보박스. 테이블 RLS 정책 없음(서버 전용). 접근 코드 불필요',
      },
    ],
  },

  // ── 수출 송장 ─────────────────────────────────────────────
  {
    group: '수출 송장',
    desc: '통관 정보·서류 및 라벨 출력',
    pages: [
      {
        name: '통관정보',
        route: '/export-invoice/customs-info',
        file: 'app/export-invoice/customs-info/page.tsx',
        apis: [
          { route: '/api/get-customs-data', tables: ['invoiceManager-Customs'] },
          { route: '/api/upload-customs-excel', tables: ['invoiceManager-Customs'] },
          { route: '/api/add-customs-item', tables: ['invoiceManager-Customs'] },
        ],
      },
      {
        name: '통관서류',
        route: '/export-invoice/customs-document',
        file: 'app/export-invoice/customs-document/page.tsx',
        apis: [
          { route: '/api/search-order-info', tables: ['1688_invoice_deliveryInfo_check'] },
          { route: '/api/export-customs-excel', tables: ['invoiceManager-Customs'] },
          { route: '/api/process-delivery-excel', tables: [] },
        ],
        external: ['엑셀 처리 전용'],
      },
      {
        name: '박스 라벨',
        route: '/export-invoice/box-label',
        file: 'app/export-invoice/box-label/page.tsx',
        apis: [],
        note: 'API 호출 없음 — 클라이언트 전용 출력 화면',
      },
      {
        name: 'PDF 분할',
        route: '/export-invoice/pdf-split',
        file: 'app/export-invoice/pdf-split/page.tsx',
        apis: [],
        note: 'API 호출 없음 — 클라이언트 전용 PDF 처리',
      },
    ],
  },

  // ── 인사 관리 ─────────────────────────────────────────────
  {
    group: '인사 관리',
    desc: '직원·출퇴근·급여',
    pages: [
      {
        name: '출퇴근 스캔',
        route: '/hr/attendance-scan',
        file: 'app/hr/attendance-scan/AttendanceScan.tsx',
        apis: [
          { route: '/api/hr/attendance/daily', tables: ['invoiceManager_emplyee_records', 'invoiceManager_employees'] },
          { route: '/api/hr/attendance/lookup', tables: ['invoiceManager_employees', 'invoiceManager_emplyee_records'] },
          { route: '/api/hr/attendance/clock-in', tables: ['invoiceManager_emplyee_records'] },
          { route: '/api/hr/attendance/clock-out', tables: ['invoiceManager_emplyee_records'] },
        ],
      },
      {
        name: '직원관리',
        route: '/hr/employees',
        file: 'app/hr/employees/EmployeeManagement.tsx',
        apis: [
          { route: '/api/hr/verify-access', tables: ['invoiceManager_employees'] },
          { route: '/api/hr/employees', tables: ['invoiceManager_employees'] },
          { route: '/api/hr/employees/[id]', tables: ['invoiceManager_employees'] },
        ],
      },
      {
        name: '급여장부',
        route: '/hr/payroll',
        file: 'app/hr/payroll/Payroll.tsx',
        apis: [
          { route: '/api/hr/payroll', tables: ['invoiceManager_emplyee_records', 'invoiceManager_employees', 'invoiceManager_payroll_payment_items', 'invoiceManager_payroll_payments'] },
          { route: '/api/hr/payroll/export-excel', tables: ['invoiceManager_emplyee_records', 'invoiceManager_employees', 'invoiceManager_payroll_payment_items', 'invoiceManager_payroll_payments'] },
          { route: '/api/hr/payroll/payments', tables: ['invoiceManager_payroll_payments', 'invoiceManager_payroll_payment_items', 'invoiceManager_emplyee_records', 'invoiceManager_employees'] },
          { route: '/api/hr/payroll/payments/cancel', tables: ['invoiceManager_payroll_payment_items'] },
          { route: '/api/hr/verify-access', tables: ['invoiceManager_employees'] },
          { route: '/api/hr/attendance/create', tables: ['invoiceManager_emplyee_records'] },
          { route: '/api/hr/attendance/update-time', tables: ['invoiceManager_emplyee_records'] },
          { route: '/api/hr/attendance/[id]', tables: ['invoiceManager_emplyee_records'] },
        ],
      },
    ],
  },

  // ── DB 관리 ───────────────────────────────────────────────
  {
    group: 'DB 관리',
    desc: "데이터베이스 구조 관리 — 접근 권한: access_authorization + role='기업' (현재 YUHWA). 물량관리만 '매니저' 도 허용 (scope='volume')",
    pages: [
      {
        name: '주문 데이터 관리',
        route: '/db/orders',
        file: 'app/db/orders/OrderDataManage.tsx',
        apis: [
          {
            route: '/api/db/order-weekly',
            tables: [
              'ft_orders',
              'ft_order_items',
              'ft_fulfillment_inbounds',
              'ft_cancel_details',
              'im_1688_delivery_history',
              'ft_carts',
              'ft_cart_items',
            ],
          },
          { route: '/api/db/verify-access', tables: ['invoiceManager_employees'] },
        ],
        note: '일간/주간/월간 주문량 + 진행 현황(입고완료·입고대기·미도착) + 잠재 주문량 — rpc db_order_flow 로 집계, 수량은 ft_orders.total_qty 대신 품목(order_qty) 기준',
      },
      {
        name: '물량관리',
        route: '/db/volume',
        file: 'app/db/volume/VolumeManage.tsx',
        apis: [
          {
            route: '/api/db/volume-weekly',
            tables: [
              'ft_shipment_details',
              'ft_shipments',
              'ft_fulfillment_inbounds',
              'invoiceManager_emplyee_records',
              'invoiceManager_employees',
            ],
          },
          {
            route: '/api/db/process-speed',
            tables: [
              'ft_order_items',
              'ft_fulfillment_inbounds',
              'ft_fulfillment_outbounds',
              'ft_shipments',
              'ft_shipment_details',
              'im_1688_delivery_history',
            ],
          },
          {
            route: '/api/db/volume-forecast',
            tables: [
              'ft_order_items',
              'ft_fulfillment_inbounds',
              'ft_fulfillment_outbounds',
              'ft_shipment_details',
              'im_1688_delivery_history',
              'invoiceManager_emplyee_records',
              'invoiceManager_employees',
              'ft_users',
            ],
          },
          { route: '/api/db/verify-access', tables: ['invoiceManager_employees'] },
        ],
        note: '[물량처리] 일간/주간/월간 입고·포장(또는 출고)량 및 근무시간 대비 처리량 / [처리속도] 배송·입고·포장·출고 단계별 평균 소요일 (rpc db_process_speed) / [물량예측] 파이프라인·처리 능력·소진/유입 예측 (rpc db_volume_pipeline). 접근 범위 volume — 직책 기업·매니저',
      },
      {
        name: '데이터베이스 관리',
        route: '/db/database',
        file: 'app/db/database/DatabaseManage.tsx',
        apis: [{ route: '/api/db/verify-access', tables: ['invoiceManager_employees'] }],
        note: '이 페이지 — 정적 매핑 문서. 집계 DB 조회는 없고 접근 검증만 수행',
      },
    ],
  },

  // ── V1 (레거시) ───────────────────────────────────────────
  {
    group: 'V1 (레거시)',
    desc: 'Google Sheets 기반 구버전 — 현재도 병행 사용 중',
    pages: [
      {
        name: '주문 통계',
        route: '/order-stats',
        file: 'app/order-stats/page.tsx',
        apis: [
          { route: '/api/get-coupang-users', tables: ['users_api'] },
          { route: '/api/load-progress-stats', tables: [] },
        ],
        external: ['Google Sheets'],
      },
      {
        name: '중국주문',
        route: '/chinaorder',
        file: 'app/chinaorder/chinaorder-new.tsx',
        apis: [{ route: '/api/get-coupang-users', tables: ['users_api'] }],
      },
      {
        name: '주문검색',
        route: '/order-search',
        file: 'app/order-search/page.tsx',
        apis: [{ route: '/api/search-order-info', tables: ['1688_invoice_deliveryInfo_check'] }],
      },
      {
        name: '주문확인',
        route: '/order-check',
        file: 'app/order-check/OrderCheck.tsx',
        apis: [
          { route: '/api/get-coupang-users', tables: ['users_api'] },
          { route: '/api/get-all-delivery-info-check', tables: ['1688_invoice_deliveryInfo_check'] },
          { route: '/api/upload-order-check-excel', tables: ['1688_invoice_deliveryInfo_check'] },
          { route: '/api/load-google-sheet-order-check', tables: [] },
        ],
        external: ['Google Sheets'],
      },
      {
        name: '상품입고 (V1)',
        route: '/import-product',
        file: 'app/import-product/ItemCheck.tsx',
        apis: [
          { route: '/api/get-all-delivery-info', tables: ['1688_invoice_deliveryInfo_check'] },
          { route: '/api/get-1688-orders', tables: ['invoiceManager_1688_orders'] },
          { route: '/api/upload-delivery-excel', tables: ['1688_invoice_deliveryInfo_check'] },
          { route: '/api/upload-delivery-status-csv', tables: ['im_1688_orders_delivery_status', 'im_1688_delivery_history'] },
          { route: '/api/save-fashion-label', tables: ['invoiceManager_label'] },
          { route: '/api/save-barcode-to-db', tables: ['invoiceManager-label'] },
          { route: '/api/save-item-note', tables: ['item_note'] },
          { route: '/api/hr/workers', tables: ['invoiceManager_employees'] },
          { route: '/api/get-coupang-users', tables: ['users_api'] },
          { route: '/api/save-label-data', tables: [] },
          { route: '/api/save-cells-batch', tables: [] },
          { route: '/api/verify-saved-cells', tables: [] },
        ],
        external: ['Google Sheets'],
      },
      {
        name: '상품출고 (V1)',
        route: '/export-product',
        file: 'app/export-product/ExportProduct.tsx',
        apis: [
          { route: '/api/get-coupang-users', tables: ['users_api'] },
          { route: '/api/load-google-sheet-optimized', tables: ['invoice_import_googlesheet'] },
          { route: '/api/load-scan-data', tables: [] },
          { route: '/api/save-scan-data', tables: [] },
        ],
        external: ['Google Sheets'],
      },
      {
        name: '쉽먼트 (V1)',
        route: '/shipment',
        file: 'app/shipment/page.tsx',
        apis: [{ route: '/api/get-all-shipment-data', tables: ['1688_shipment'] }],
      },
      {
        name: '주문취소',
        route: '/invoice/order-refund',
        file: 'app/invoice/order-refund/OrderHistory.tsx',
        apis: [
          { route: '/api/get-coupang-users', tables: ['users_api'] },
          { route: '/api/get-invoice-balance', tables: ['invoiceManager_balance'] },
          { route: '/api/get-live-balance', tables: ['invoiceManager_transactions', 'invoiceManager_refundOrder'] },
          { route: '/api/get-refund-orders', tables: ['invoiceManager_refundOrder'] },
          { route: '/api/update-refund-status', tables: ['invoiceManager_refundOrder'] },
          { route: '/api/update-refund-amount', tables: ['invoiceManager_refundOrder'] },
          { route: '/api/delete-refund-orders', tables: ['invoiceManager_refundOrder'] },
          { route: '/api/sync-refund-orders-from-sheet', tables: ['invoiceManager_refundOrder'] },
          { route: '/api/search-1688-order', tables: ['invoiceManager_1688_orders', 'invoiceManager_refundOrder'] },
        ],
        external: ['Google Sheets'],
      },
    ],
  },

  // ── 기타 (좌측 메뉴 미노출) ───────────────────────────────
  {
    group: '기타 (메뉴 외)',
    desc: '상단 메뉴·직접 URL 로만 접근하는 화면',
    pages: [
      {
        name: '홈',
        route: '/',
        file: 'app/page.tsx',
        apis: [{ route: '/api/get-coupang-users', tables: ['users_api'] }],
      },
      {
        name: 'SHIPMENT 스캔',
        route: '/barcode-scan',
        file: 'app/barcode-scan/BarcodeScan.tsx',
        apis: [
          { route: '/api/get-coupang-users', tables: ['users_api'] },
          { route: '/api/load-scan-data', tables: [] },
          { route: '/api/save-scan-data', tables: [] },
        ],
        external: ['Google Sheets'],
      },
      {
        name: '[BARCODE] 바코드 자동 출력 (탑메뉴 모달)',
        route: '(모든 페이지 — 탑메뉴 버튼)',
        file: 'component/BarcodePrintModal.tsx',
        apis: [
          { route: '/api/ft/order-items/lookup', tables: ['ft_order_items', 'ft_users'] },
          { route: '/api/label-templates', tables: ['label_templates'] },
          { route: '/api/label-print-logs', tables: ['label_print_logs'] },
        ],
        note: 'QR(product_no)·바코드·아이템번호 스캔 → 수량 → QZ Tray 라벨 스티커 출력. 출력 경로는 입고 화면 printLabels 와 동일',
      },
      {
        name: '고객 검수 확인',
        route: '/customer-checks',
        file: 'app/customer-checks/CustomerChecks.tsx',
        apis: [
          { route: '/api/ft/customer-checks', tables: ['ft_customer_checks', 'ft_customer_check_comments', 'ft_customer_check_images'] },
          { route: '/api/ft/customer-checks/[id]', tables: ['ft_customer_checks', 'ft_customer_check_comments', 'ft_customer_check_images'] },
          { route: '/api/ft/customer-checks/[id]/comments', tables: ['ft_customer_check_comments'] },
          { route: '/api/ft/users', tables: ['ft_users'] },
          { route: '/api/hr/workers', tables: ['invoiceManager_employees'] },
        ],
        external: ['Supabase Storage'],
        note: '입고 [고객확인] 요청(Notion 상품확인 DB 대체) — 팀별 탭 · 고객 답변 확인 · 재확인요청/처리완료. 고객 답변은 purchase-agent /inspections (DB 함수 customer_check_answer)',
      },
      {
        name: '1688 판매자 문의',
        route: '/seller-inquiry',
        file: 'app/seller-inquiry/SellerInquiry.tsx',
        apis: [
          { route: '/api/ft/seller-inquiries', tables: ['ft_seller_inquiries', 'ft_seller_inquiry_items', 'ft_seller_inquiry_photos', '1688_invoice_deliveryInfo_check'] },
          { route: '/api/ft/seller-inquiries/[id]', tables: ['ft_seller_inquiries', 'ft_seller_inquiry_items', 'ft_seller_inquiry_photos', '1688_invoice_deliveryInfo_check'] },
        ],
        external: ['Supabase Storage'],
        note: '입고 [미입고](kind 미입고) · [1688 판매자 확인](kind 확인요청) 접수 목록 — 처리상태·구분 탭, 배송번호 옆 1688 계정 배지(1688_invoice_deliveryInfo_check), 사진은 Storage 버킷 seller-inquiry',
      },
      {
        name: '1688 판매자 문의 사진 (모바일)',
        route: '/m/seller-inquiry',
        file: 'app/m/seller-inquiry/page.tsx',
        apis: [
          { route: '/api/ft/seller-inquiries/by-delivery-code', tables: ['ft_seller_inquiries', 'ft_seller_inquiry_items', 'ft_seller_inquiry_photos'] },
          { route: '/api/ft/seller-inquiries/photos', tables: ['ft_seller_inquiries', 'ft_seller_inquiry_photos'] },
        ],
        external: ['Supabase Storage'],
        note: '운송장 바코드 촬영 → 열린 미입고 접수(kind 미입고)에 사진 첨부',
      },
      {
        name: '바코드 라벨',
        route: '/barcode-labels',
        file: 'app/barcode-labels/page.tsx',
        apis: [{ route: '/api/get-selected-products', tables: ['invoice_import_googlesheet'] }],
      },
      {
        name: '영수증 저장',
        route: '/invoice',
        file: 'app/invoice/InvoiceSave.tsx',
        apis: [
          { route: '/api/get-coupang-users', tables: ['users_api'] },
          { route: '/api/get-all-delivery-info-check', tables: ['1688_invoice_deliveryInfo_check'] },
          { route: '/api/get-invoice-balance', tables: ['invoiceManager_balance'] },
          { route: '/api/upload-chinaorder-excel', tables: ['chinaorder_original'] },
        ],
      },
      {
        name: '주문 이력',
        route: '/invoice/order-history',
        file: 'app/invoice/order-history/OrderHistory.tsx',
        apis: [
          { route: '/api/get-coupang-users', tables: ['users_api'] },
          { route: '/api/get-invoice-balance', tables: ['invoiceManager_balance'] },
          { route: '/api/upload-chinaorder-excel', tables: ['chinaorder_original'] },
        ],
      },
    ],
  },
];

// ============================================================
// 파생 데이터 helper
// ============================================================

/** 페이지 1건이 사용하는 테이블 목록 (중복 제거, 정렬) */
export function tablesOfPage(page: PageEntry): string[] {
  const set = new Set<string>();
  page.apis.forEach((api) => api.tables.forEach((t) => set.add(t)));
  return Array.from(set).sort();
}

/** 테이블 → 사용 페이지 역인덱스 */
export interface TableUsage {
  table: string;
  pages: { name: string; route: string; group: string }[];
}

export function buildTableIndex(): TableUsage[] {
  const map = new Map<string, TableUsage>();

  PAGE_TABLE_MAP.forEach((group) => {
    group.pages.forEach((page) => {
      tablesOfPage(page).forEach((table) => {
        if (!map.has(table)) map.set(table, { table, pages: [] });
        map.get(table)!.pages.push({ name: page.name, route: page.route, group: group.group });
      });
    });
  });

  return Array.from(map.values()).sort((a, b) => a.table.localeCompare(b.table));
}

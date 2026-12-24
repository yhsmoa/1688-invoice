'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import TopsideMenu from '../../component/TopsideMenu';
import LeftsideMenu from '../../component/LeftsideMenu';
import { useSaveContext } from '../../contexts/SaveContext';
import { useFtUsers, type FtOrderItem } from '../import-product-v2/hooks/useFtData';
import { resolveScanSizeCode, isStockRoute } from '../../lib/sizeCode';
import { useShipmentWork } from '../shipment-v2/hooks/useShipmentWork';
import { formatDateTime } from '../storage/utils/storageFormat';
import { useLoginWorker } from '../login/hooks/useLoginWorker';
import './ExportProduct.css';

// ============================================================
// 타입 정의
// ============================================================
interface CoupangUser {
  coupang_name: string;
  googlesheet_id: string;
  user_code?: string;
}

/** ft_order_items 기반 출고 준비 데이터 */
interface ExportOrderItem extends FtOrderItem {
  available_qty: number; // ARRIVAL - PACKED - CANCEL
  packed_qty: number;    // DB에 저장된 PACKED 합계
  size_code: string;     // A(Small) | B(Medium) | C(Large) | P(Personal) | X(Direct/null)
}

interface OrderData {
  order_number: string;
  product_name: string;
  option_name: string;
  china_option1: string;
  china_option2: string;
  image_url: string;
  import_qty: number;
  cancel_qty: number;
  available_qty: number;
  barcode: string;
  product_size: string;
}

interface ShipmentData {
  box_number: string;
  order_number: string;
  product_name: string;
  option_name: string;
  china_options: string;
  scanned_qty: number;
  barcode: string;
  available_qty: number;
  scan_method?: '스캔' | '입력';
  scan_time?: string;
  is_error?: boolean;
}

interface ScanSheetData {
  box_number: string;
  order_number: string;
  scanned_qty: number;
  row_index: number;
}

/** ft_box_info 박스 정보 */
interface BoxInfo {
  id: string;
  box_code: string;
  type: string;
  no: string;
  size: string;
  status: string;
  user_code: string;
}

// ============================================================
// 박스 타입 배지 — 사이트 공용 팔레트(globals.css .size-badge--*)와 동일
//   A/B/C 파랑 · P 주황 · X 검정 (order-status-v2 타입 버튼과 같은 색)
// ============================================================
const BOX_TYPES = ['A', 'B', 'C', 'P', 'X'] as const;
type BoxType = (typeof BOX_TYPES)[number];

// labelKey: i18n 키 (locales/*.json → exportProduct.box.type*)
const BOX_TYPE_META: Record<BoxType, { labelKey: string; badgeClass: string }> = {
  A: { labelKey: 'exportProduct.box.typeA', badgeClass: 'size-badge--blue' },
  B: { labelKey: 'exportProduct.box.typeB', badgeClass: 'size-badge--blue' },
  C: { labelKey: 'exportProduct.box.typeC', badgeClass: 'size-badge--blue' },
  P: { labelKey: 'exportProduct.box.typeP', badgeClass: 'size-badge--orange' },
  X: { labelKey: 'exportProduct.box.typeX', badgeClass: 'size-badge--black' },
};

const boxBadgeClass = (type: string): string =>
  BOX_TYPE_META[type as BoxType]?.badgeClass ?? 'size-badge--gray';

/** 박스 번호 2자리 표기 (기존 박스 1,204건 중 1,197건이 2자리) */
const padBoxNo = (no: string): string => {
  const digits = no.replace(/\D/g, '');
  return digits.length === 1 ? `0${digits}` : digits;
};

/**
 * 박스코드 표시 — 타입 글자만 배지색으로
 *   "BO-A-02" → BO- [A] -02
 */
const BoxCodeLabel: React.FC<{ code: string; className?: string }> = ({ code, className }) => {
  const parts = code.split('-');
  if (parts.length !== 3) return <span className={className}>{code}</span>;
  const [prefix, type, no] = parts;
  return (
    <span className={`v2-box-code ${className ?? ''}`}>
      <span className="v2-box-code-prefix">{prefix}</span>
      <span className="v2-box-code-dash">-</span>
      <span className={`v2-box-code-type ${boxBadgeClass(type)}`}>{type}</span>
      <span className="v2-box-code-dash">-</span>
      <span className="v2-box-code-no">{no}</span>
    </span>
  );
};

interface Worker {
  id: string;
  name: string;
  name_kr: string;
  role: string;
}

// ============================================================
// 한글 키보드 → 영문 대문자 변환 맵
// ============================================================
const KO_TO_EN: Record<string, string> = {
  'ㅂ':'Q','ㅈ':'W','ㄷ':'E','ㄱ':'R','ㅅ':'T','ㅛ':'Y','ㅕ':'U','ㅑ':'I','ㅐ':'O','ㅔ':'P',
  'ㅁ':'A','ㄴ':'S','ㅇ':'D','ㄹ':'F','ㅎ':'G','ㅗ':'H','ㅓ':'J','ㅏ':'K','ㅣ':'L',
  'ㅋ':'Z','ㅌ':'X','ㅊ':'C','ㅍ':'V','ㅠ':'B','ㅜ':'N','ㅡ':'M',
  'ㅃ':'Q','ㅉ':'W','ㄸ':'E','ㄲ':'R','ㅆ':'T','ㅒ':'O','ㅖ':'P',
};
/** 한글 포함 문자열 → 영문 대문자로 변환 */
const toEnglishUpper = (str: string): string =>
  str.split('').map((ch) => KO_TO_EN[ch] || ch).join('').toUpperCase();

const ExportProduct: React.FC = () => {
  const { t } = useTranslation();
  const { hasUnsavedChanges, setHasUnsavedChanges } = useSaveContext();

  const [barcodeInput, setBarcodeInput] = useState('');
  const [quantityInput, setQuantityInput] = useState('');
  // ── 박스번호: user_code (박스생성 모달에서 사업자코드로 사용) ──
  const [boxPrefix, setBoxPrefix] = useState('');   // ft_users.user_code 자동입력

  const [selectedSize, setSelectedSize] = useState('');
  const [selectedCoupangUser, setSelectedCoupangUser] = useState<string>('');
  const [selectedFtUserId, setSelectedFtUserId] = useState<string>('');
  const [customBoxSize, setCustomBoxSize] = useState<string>('');
  const [selectedPresetSize, setSelectedPresetSize] = useState<string>('');
  const [isResultBoardActive, setIsResultBoardActive] = useState(false); // 스캔결과 보드 활성화 상태
  const [isInputFormActive, setIsInputFormActive] = useState(false); // 입력폼 보드 활성화 상태
  const [boardBarcodeInput, setBoardBarcodeInput] = useState(''); // 보드용 바코드 입력
  const [isSheetLoaded, setIsSheetLoaded] = useState(false); // 시트 불러오기 완료 여부
  const [isHistoryPanelOpen, setIsHistoryPanelOpen] = useState(false); // 기록 패널 열림 상태
  const [scanHistory, setScanHistory] = useState<ShipmentData[]>([]); // 스캔 기록 (시트 불러온 후 스캔한 것만)

  // ============================================================
  // 단건 스캔 결과 (ft_order_items 기반)
  // ============================================================
  const [currentExportItem, setCurrentExportItem] = useState<ExportOrderItem | null>(null);
  const [lastScanSuccess, setLastScanSuccess] = useState<boolean | null>(null); // true=성공, false=실패, null=초기

  // 디버깅: 상태 변경 추적
  useEffect(() => {
    console.log('결과보드 활성화 상태:', isResultBoardActive);
  }, [isResultBoardActive]);

  // Ref for barcode input
  const barcodeInputRef = React.useRef<HTMLInputElement>(null);

  // ── 쉽먼트 작업 중인 사업자의 박스에는 담을 수 없다 (supabase/shipment/004_shipment_work.sql) ──
  //   막는 것은 DB 다. 여기서는 스캔하기 전에 알 수 있게 상태를 보여 주고 스캔 · 저장을 잠근다
  const { work: shipmentWork, reload: reloadShipmentWork } = useShipmentWork(selectedFtUserId);
  const packingLocked = !!shipmentWork;
  const quantityInputRef = React.useRef<HTMLInputElement>(null);
  const boardBarcodeInputRef = React.useRef<HTMLInputElement>(null);

  // 기본 상태
  const [loading, setLoading] = useState(false);
  const [alertMessage, setAlertMessage] = useState('');
  const [showAlert, setShowAlert] = useState(false);

  // 담당자 드롭박스 (invoiceManager_employees, /api/hr/workers)
  const [workers, setWorkers] = useState<Worker[]>([]);
  const [selectedOperator, setSelectedOperator] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch('/api/hr/workers');
        const json = await res.json();
        if (json.success) setWorkers(json.data);
      } catch (err) {
        console.error('workers 조회 오류:', err);
      }
    })();
  }, []);

  // 로그인한 직원으로 자동 선택
  useLoginWorker(workers, (w) => setSelectedOperator(`${w.name} ${w.name_kr}`));

  // P=X 모드: 체크 시 P/X 상호 허용 (타입 불일치 무시)
  const [isPxEqual, setIsPxEqual] = useState(false);
  // A=B=C=P=X 모드: 모든 타입 상호 허용
  const [isAllEqual, setIsAllEqual] = useState(false);

  // ── 박스 관리 상태 ──
  const [showBoxCreateModal, setShowBoxCreateModal] = useState(false);
  const [showBoxSelectModal, setShowBoxSelectModal] = useState(false);
  const [activeBoxInfo, setActiveBoxInfo] = useState<BoxInfo | null>(null);
  const [boxCreateType, setBoxCreateType] = useState('');
  const [boxCreateNo, setBoxCreateNo] = useState('');
  const [boxCreateSize, setBoxCreateSize] = useState('');
  const [availableBoxes, setAvailableBoxes] = useState<BoxInfo[]>([]);
  const [isDeletingBox, setIsDeletingBox] = useState(false);

  // ── selectedBox: activeBoxInfo의 box_code ──
  const selectedBox = activeBoxInfo?.box_code || '';

  // ft_users (V2 전용)
  const { users: ftUsers } = useFtUsers();

  // ============================================================
  // ft_order_items(PROCESSING) + fulfillment 기반 출고 준비 데이터
  // ============================================================
  const [exportItems, setExportItems] = useState<ExportOrderItem[]>([]);
  // 보관(STOCK) 상품의 product_no — 목록에서 빼고, 스캔하면 [재고] 메뉴 안내
  const [stockProductNos, setStockProductNos] = useState<Set<string>>(new Set());
  const [ftDataLoading, setFtDataLoading] = useState(false);

  /** 드롭박스 선택 시 ft_order_items + fulfillment 데이터 로드 */
  const fetchExportData = useCallback(async (userId: string) => {
    if (!userId) {
      setExportItems([]);
      setStockProductNos(new Set());
      return;
    }
    setFtDataLoading(true);
    try {
      // 1) ft_order_items (PROCESSING)
      const itemsRes = await fetch(`/api/ft/order-items?user_id=${userId}&status=PROCESSING`);
      const itemsJson = await itemsRes.json();
      if (!itemsJson.success) throw new Error(itemsJson.error);
      const items: FtOrderItem[] = itemsJson.data || [];

      if (items.length === 0) {
        setExportItems([]);
        return;
      }

      // 2) fulfillment 집계 (배치 POST)
      //    product_ids + user_id 동시 전달 → API 가 outbound 를 product_id 기준으로 조회
      //    (동일 product_id sibling 의 PACKED 이력 누락 방지)
      const orderItemIds = items.map((i) => i.id);
      const productIds = Array.from(
        new Set(items.map((i) => i.product_id).filter((v): v is string => !!v))
      );
      const ffRes = await fetch('/api/ft/fulfillments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          order_item_ids: orderItemIds,
          product_ids: productIds.length > 0 ? productIds : undefined,
          user_id: userId || undefined,
        }),
      });
      const ffJson = await ffRes.json();
      const ffRows: { order_item_id: string; quantity: number; type: string }[] =
        ffJson.success ? ffJson.data || [] : [];

      // 타입별 합계 맵 — order_item_id 기준 (sibling 별 잔량을 알아야 MIN 가능)
      const arrivalByOII = new Map<string, number>();
      const packedByOII = new Map<string, number>();
      const returnByOII = new Map<string, number>();
      ffRows.forEach((r) => {
        if (!r.order_item_id) return; // silently skip
        const map =
          r.type === 'ARRIVAL' ? arrivalByOII
          : r.type === 'PACKED'  ? packedByOII
          : r.type === 'RETURN'  ? returnByOII
          : null;
        if (map) map.set(r.order_item_id, (map.get(r.order_item_id) ?? 0) + r.quantity);
      });

      // 3) product_id 별 그룹핑 후 sibling 잔량의 MIN 으로 available_qty 계산
      //    공식: available = MIN over siblings of (ARRIVAL - PACKED - RETURN)
      //    - 단일 상품(1 sibling): MIN([x]) = x
      //    - 세트 상품(N siblings): 병목 컴포넌트 기준
      //    product_id NULL 행은 합산에서 silently skip (스캔 시 자연스럽게 에러 흐름 진입)
      const byProduct = new Map<string, typeof items>();
      for (const it of items) {
        if (!it.product_id) continue;
        const arr = byProduct.get(it.product_id) ?? [];
        arr.push(it);
        byProduct.set(it.product_id, arr);
      }

      const result: ExportOrderItem[] = [];
      const stockNos = new Set<string>();
      for (const [, rows] of byProduct) {
        // ── 보관(STOCK) 상품은 [재고] 메뉴에서 위치 배치 → 쉽먼트 (이 화면 대상 아님) ──
        //    경로는 상품 단위로 같게 저장되지만, 하나라도 STOCK 이면 제외 (안전 쪽)
        if (rows.some(isStockRoute)) {
          if (rows[0].product_no) stockNos.add(rows[0].product_no);
          continue;
        }
        const siblingAvail = rows.map((r) => {
          const a = arrivalByOII.get(r.id) ?? 0;
          const p = packedByOII.get(r.id) ?? 0;
          const rt = returnByOII.get(r.id) ?? 0;
          return a - p - rt;
        });
        const available = siblingAvail.length > 0 ? Math.min(...siblingAvail) : 0;
        if (available <= 0) continue;
        // 대표 row — 동일 product_id 면 item_name/option_name/product_no 동일 → 표시 차이 없음
        const rep = rows[0];
        result.push({
          ...rep,
          available_qty: available,
          packed_qty: packedByOII.get(rep.id) ?? 0,
          size_code: resolveScanSizeCode(rep.shipment_type, rep.coupang_shipment_size),
        });
      }

      setExportItems(result);
      setStockProductNos(stockNos);
      console.log(`출고 준비 데이터: ${result.length}개 product_id (전체 ${items.length}개 행 중 available > 0)`);
    } catch (err) {
      console.error('출고 데이터 로드 오류:', err);
      setExportItems([]);
    } finally {
      setFtDataLoading(false);
    }
  }, []);

  // 쿠팡 사용자 목록
  const [coupangUsers, setCoupangUsers] = useState<CoupangUser[]>([]);

  // 주문 데이터
  const [orderData, setOrderData] = useState<OrderData[]>([]);

  // 쉽먼트 데이터
  const [shipmentData, setShipmentData] = useState<ShipmentData[]>([]);

  // 체크박스 선택 상태
  const [selectedItems, setSelectedItems] = useState<Set<number>>(new Set());

  // 테이블 개수 수정 상태
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editingValue, setEditingValue] = useState<string>('');

  // 쿠팡 사용자 목록 가져오기
  const fetchCoupangUsers = async () => {
    try {
      const response = await fetch('/api/get-coupang-users');
      const result = await response.json();

      if (result.success && result.data) {
        setCoupangUsers(result.data);
      }
    } catch (error) {
      console.error('쿠팡 사용자 목록 가져오기 오류:', error);
    }
  };

  // 컴포넌트 마운트 시 데이터 로드
  useEffect(() => {
    fetchCoupangUsers();
  }, []);

  // 페이지 이탈 방지 (브라우저 닫기, 새로고침)
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (hasUnsavedChanges) {
        e.preventDefault();
        e.returnValue = ''; // Chrome에서 필요
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [hasUnsavedChanges]);

  // 드롭다운 변경 시 저장 확인
  const handleCoupangUserChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    if (hasUnsavedChanges) {
      const confirmed = window.confirm('저장하시겠습니까？\n你想保存吗？');
      if (confirmed) {
        saveAllData().then(() => {
          setSelectedCoupangUser(e.target.value);
        });
        return;
      }
      // 취소하면 변경사항 버리고 진행
      setHasUnsavedChanges(false);
    }
    setSelectedCoupangUser(e.target.value);
  };

  // 전역 클릭 이벤트로 보드 비활성화
  useEffect(() => {
    const handleGlobalClick = () => {
      setIsResultBoardActive(false);
      setIsInputFormActive(false);
    };

    document.addEventListener('mousedown', handleGlobalClick);

    return () => {
      document.removeEventListener('mousedown', handleGlobalClick);
    };
  }, []);

  // 스캔 시트 데이터와 주문 데이터를 매칭하는 함수
  const matchScanDataWithOrders = (scanData: ScanSheetData[], orderData: OrderData[]): ShipmentData[] => {
    return scanData.map(scanItem => {
      // 주문번호로 주문 데이터 찾기
      const matchedOrder = orderData.find(order => order.order_number === scanItem.order_number);

      if (matchedOrder) {
        return {
          box_number: scanItem.box_number,
          order_number: scanItem.order_number,
          product_name: matchedOrder.product_name,
          option_name: matchedOrder.option_name,
          china_options: [matchedOrder.china_option1, matchedOrder.china_option2].filter(Boolean).join(', '),
          scanned_qty: scanItem.scanned_qty,
          barcode: matchedOrder.barcode,
          available_qty: matchedOrder.available_qty
        };
      } else {
        // 매칭되는 주문이 없는 경우 기본값 설정
        return {
          box_number: scanItem.box_number,
          order_number: scanItem.order_number,
          product_name: '(주문 정보 없음)',
          option_name: '',
          china_options: '(주문 정보 없음)',
          scanned_qty: scanItem.scanned_qty,
          barcode: '',
          available_qty: 0
        };
      }
    });
  };

  // 시트 불러오기 함수
  const handleLoadGoogleSheet = async () => {
    // 저장하지 않은 변경사항이 있는지 확인
    if (hasUnsavedChanges) {
      const confirmSave = window.confirm('저장되지 않은 변경사항이 있습니다. 저장하시겠습니까?');
      if (confirmSave) {
        await saveAllData();
        return; // 저장 후 함수 종료 (저장 완료 후 다시 시트 불러오기를 수동으로 해야 함)
      }
      // 저장하지 않고 계속 진행
      setHasUnsavedChanges(false);
    }

    // 시트 불러오기 전 모든 상태 초기화
    setShipmentData([]);
    setScanHistory([]); // 스캔 기록 초기화
    setCurrentExportItem(null);
    setLastScanSuccess(null);
    setBarcodeInput('');
    setQuantityInput('');
    setBoardBarcodeInput('');

    if (!selectedCoupangUser) {
      setAlertMessage('쿠팡 사용자를 선택해주세요.');
      setShowAlert(true);
      setTimeout(() => setShowAlert(false), 2000);
      return;
    }

    const selectedUser = coupangUsers.find(user => user.coupang_name === selectedCoupangUser);
    if (!selectedUser || !selectedUser.googlesheet_id) {
      setAlertMessage('선택한 사용자의 구글 시트 ID를 찾을 수 없습니다.');
      setShowAlert(true);
      setTimeout(() => setShowAlert(false), 2000);
      return;
    }

    try {
      setLoading(true);

      // 1. 진행 시트에서 주문 데이터 로드
      const orderResponse = await fetch(`/api/load-google-sheet-optimized?googlesheet_id=${selectedUser.googlesheet_id}&coupang_name=${encodeURIComponent(selectedCoupangUser)}&cache=false`, {
        method: 'GET',
        headers: {
          'Cache-Control': 'no-cache',
        },
        cache: 'no-store'
      });

      const orderResult = await orderResponse.json();

      console.log('주문 데이터 API 응답:', orderResult);

      if (!orderResponse.ok || !orderResult.success) {
        const errorMessage = orderResult.error || '진행 시트 데이터를 불러오는데 실패했습니다.';
        console.error('주문 시트 로드 오류:', errorMessage);
        setAlertMessage(errorMessage);
        setShowAlert(true);
        setTimeout(() => setShowAlert(false), 3000);
        return;
      }

      // 주문 데이터 변환
      const dataArray = Array.isArray(orderResult.data) ? orderResult.data : Object.values(orderResult.data);
      const rawTransformed = dataArray.map((item: any) => ({
        order_number: item.order_number || '',
        product_name: item.product_name || '',
        option_name: item.product_name_sub || '',
        china_option1: item.china_option1 || '',
        china_option2: item.china_option2 || '',
        image_url: item.img_url || '',
        import_qty: parseInt(item.import_qty) || 0,
        cancel_qty: parseInt(item.cancel_qty) || 0,
        available_qty: parseInt(item.import_qty) || 0, // 입고개수만 사용 (취소개수 무시)
        barcode: item.barcode || '', // F열 바코드 추가
        product_size: item.product_size || '' // V열 분류상자코드 추가
      }));

      // 빈 주문번호 제외
      const filteredData = rawTransformed.filter((item: any) => {
        const orderNum = item.order_number.trim();
        return orderNum !== '';
      });

      // 세트상품 처리: 정규화된 주문번호로 그룹핑 후 최소 수량 계산
      // 세트상품 패턴: -S21, -S22, -S31, -S32, ... (마지막이 -Sxx 형태)
      const isSetProduct = (orderNum: string): boolean => {
        const parts = orderNum.split('-');
        if (parts.length >= 4) {
          const lastPart = parts[parts.length - 1].toUpperCase();
          return /^S\d{2}$/.test(lastPart); // S21, S22, S31 등
        }
        return false;
      };

      // 정규화 함수 (로컬)
      const normalizeOrderNum = (orderNum: string): string => {
        const parts = orderNum.split('-');
        if (parts.length > 3) {
          return parts.slice(0, 3).join('-');
        }
        return orderNum;
      };

      // 주문번호별 그룹핑
      const orderGroups = new Map<string, any[]>();
      filteredData.forEach((item: any) => {
        const normalized = normalizeOrderNum(item.order_number);
        if (!orderGroups.has(normalized)) {
          orderGroups.set(normalized, []);
        }
        orderGroups.get(normalized)!.push(item);
      });

      // 그룹별 처리: 세트상품은 최소 수량, 그 외는 첫 번째 아이템 사용
      const processedData: any[] = [];
      orderGroups.forEach((items, normalizedOrderNum) => {
        // 세트상품 여부 확인 (그룹 내 모든 아이템이 -Sxx 패턴인지)
        const setItems = items.filter((item: any) => isSetProduct(item.order_number));

        if (setItems.length > 1) {
          // 세트상품: 최소 입고 수량 계산
          const minImportQty = Math.min(...setItems.map((item: any) => item.import_qty));
          const minCancelQty = Math.min(...setItems.map((item: any) => item.cancel_qty));

          // 첫 번째 아이템 기준으로 정규화된 주문번호 사용
          const baseItem = setItems[0];
          processedData.push({
            ...baseItem,
            order_number: normalizedOrderNum, // 정규화된 주문번호 사용
            import_qty: minImportQty,
            cancel_qty: minCancelQty,
            available_qty: minImportQty
          });

          console.log(`세트상품 처리: ${normalizedOrderNum} (${setItems.length}개 아이템) → 입고수량: ${minImportQty}`);
        } else {
          // 일반 상품: 정규화된 주문번호로 저장
          items.forEach((item: any) => {
            processedData.push({
              ...item,
              order_number: normalizedOrderNum // 정규화된 주문번호 사용
            });
          });
        }
      });

      const transformedOrderData: OrderData[] = processedData.filter((item: OrderData) => item.order_number.trim() !== '');
      setOrderData(transformedOrderData);

      console.log(`진행 시트에서 ${transformedOrderData.length}개 주문 로드 완료`);

      // 2. 스캔 시트에서 기존 스캔 데이터 로드
      const scanResponse = await fetch(`/api/load-scan-data?googlesheet_id=${selectedUser.googlesheet_id}`, {
        method: 'GET',
        headers: {
          'Cache-Control': 'no-cache',
        },
        cache: 'no-store'
      });

      const scanResult = await scanResponse.json();

      console.log('스캔 데이터 API 응답:', scanResult);

      if (scanResponse.ok && scanResult.success) {
        const scanData: ScanSheetData[] = scanResult.data || [];
        console.log(`스캔 시트에서 ${scanData.length}개 데이터 로드 완료`);

        // 3. 스캔 데이터와 주문 데이터 매칭
        const matchedShipmentData = matchScanDataWithOrders(scanData, transformedOrderData);

        // 4. 박스번호로 정렬
        const sortedShipmentData = matchedShipmentData.sort((a, b) =>
          a.box_number.localeCompare(b.box_number)
        );

        setShipmentData(sortedShipmentData);

        console.log(`매칭된 쉽먼트 데이터: ${matchedShipmentData.length}개`);

        setAlertMessage(`주문 ${transformedOrderData.length}개, 스캔 ${scanData.length}개 데이터를 불러왔습니다.`);
        setShowAlert(true);
        setTimeout(() => setShowAlert(false), 3000);

        // 새 데이터 불러오기 후 저장 상태 초기화
        setHasUnsavedChanges(false);
        setIsSheetLoaded(true); // 시트 불러오기 완료
      } else {
        // 스캔 데이터 로드 실패는 경고만 표시
        console.warn('스캔 데이터 로드 실패:', scanResult.error);
        setShipmentData([]);

        setAlertMessage(`주문 ${transformedOrderData.length}개 데이터를 불러왔습니다. (스캔 데이터 없음)`);
        setShowAlert(true);
        setTimeout(() => setShowAlert(false), 3000);

        // 새 데이터 불러오기 후 저장 상태 초기화
        setHasUnsavedChanges(false);
        setIsSheetLoaded(true); // 시트 불러오기 완료
      }

    } catch (error) {
      console.error('시트 데이터 불러오기 오류:', error);
      setAlertMessage(`시트 데이터를 불러오는데 실패했습니다: ${error instanceof Error ? error.message : '알 수 없는 오류'}`);
      setShowAlert(true);
      setTimeout(() => setShowAlert(false), 3000);
    } finally {
      setLoading(false);
    }
  };

  // 주문번호로 주문 정보 찾기
  // 성공 소리 재생 함수 - 밝고 경쾌한 소리
  const playSuccessSound = () => {
    try {
      const audioContext = new (window.AudioContext || (window as any).webkitAudioContext)();

      // 첫 번째 비프음 (높은음)
      const osc1 = audioContext.createOscillator();
      const gain1 = audioContext.createGain();
      osc1.connect(gain1);
      gain1.connect(audioContext.destination);
      osc1.frequency.setValueAtTime(1200, audioContext.currentTime);
      osc1.type = 'sine';
      gain1.gain.setValueAtTime(0.5, audioContext.currentTime);
      gain1.gain.exponentialRampToValueAtTime(0.01, audioContext.currentTime + 0.1);
      osc1.start(audioContext.currentTime);
      osc1.stop(audioContext.currentTime + 0.1);

      // 두 번째 비프음 (더 높은음)
      const osc2 = audioContext.createOscillator();
      const gain2 = audioContext.createGain();
      osc2.connect(gain2);
      gain2.connect(audioContext.destination);
      osc2.frequency.setValueAtTime(1400, audioContext.currentTime + 0.15);
      osc2.type = 'sine';
      gain2.gain.setValueAtTime(0.5, audioContext.currentTime + 0.15);
      gain2.gain.exponentialRampToValueAtTime(0.01, audioContext.currentTime + 0.25);
      osc2.start(audioContext.currentTime + 0.15);
      osc2.stop(audioContext.currentTime + 0.25);

    } catch (error) {
      console.log('성공 소리 재생 실패:', error);
    }
  };

  // 에러 소리 재생 함수 - 더 확실한 소리
  const playErrorSound = () => {
    try {
      const audioContext = new (window.AudioContext || (window as any).webkitAudioContext)();

      // 첫 번째 비프음 (높은음)
      const osc1 = audioContext.createOscillator();
      const gain1 = audioContext.createGain();
      osc1.connect(gain1);
      gain1.connect(audioContext.destination);
      osc1.frequency.setValueAtTime(1000, audioContext.currentTime);
      osc1.type = 'square';
      gain1.gain.setValueAtTime(0.7, audioContext.currentTime);
      gain1.gain.exponentialRampToValueAtTime(0.01, audioContext.currentTime + 0.15);
      osc1.start(audioContext.currentTime);
      osc1.stop(audioContext.currentTime + 0.15);

      // 두 번째 비프음 (낮은음)
      const osc2 = audioContext.createOscillator();
      const gain2 = audioContext.createGain();
      osc2.connect(gain2);
      gain2.connect(audioContext.destination);
      osc2.frequency.setValueAtTime(600, audioContext.currentTime + 0.2);
      osc2.type = 'square';
      gain2.gain.setValueAtTime(0.7, audioContext.currentTime + 0.2);
      gain2.gain.exponentialRampToValueAtTime(0.01, audioContext.currentTime + 0.35);
      osc2.start(audioContext.currentTime + 0.2);
      osc2.stop(audioContext.currentTime + 0.35);

      // 세 번째 비프음 (높은음)
      const osc3 = audioContext.createOscillator();
      const gain3 = audioContext.createGain();
      osc3.connect(gain3);
      gain3.connect(audioContext.destination);
      osc3.frequency.setValueAtTime(1000, audioContext.currentTime + 0.4);
      osc3.type = 'square';
      gain3.gain.setValueAtTime(0.7, audioContext.currentTime + 0.4);
      gain3.gain.exponentialRampToValueAtTime(0.01, audioContext.currentTime + 0.55);
      osc3.start(audioContext.currentTime + 0.4);
      osc3.stop(audioContext.currentTime + 0.55);

    } catch (error) {
      console.log('오디오 재생 실패:', error);
    }
  };

  // 바코드 정규화 함수: 세 번째 - 이후 제거
  // 예: BZ-250926-0049-A01 → BZ-250926-0049
  // 예: BZ-250926-0049#1-S21 → BZ-250926-0049#1
  const normalizeBarcodeToOrderNumber = (barcode: string): string => {
    const trimmed = barcode.trim();
    const parts = trimmed.split('-');

    // - 가 3개 이상이면 앞의 3개만 사용
    if (parts.length > 3) {
      return parts.slice(0, 3).join('-');
    }

    return trimmed;
  };

  // 바코드에서 사이즈 코드 추출 (마지막 -A, -B, -C, -P, -X)
  const extractSizeCode = (barcode: string): string | null => {
    const trimmed = barcode.trim();
    const parts = trimmed.split('-');

    // 마지막 부분이 A, B, C, P, X 중 하나인지 확인
    if (parts.length > 3) {
      const lastPart = parts[parts.length - 1].toUpperCase();
      if (['A', 'B', 'C', 'P', 'X'].includes(lastPart)) {
        return lastPart;
      }
    }

    return null;
  };

  // V열(product_size)에서 사이즈 코드 변환 함수
  const getSizeCodeFromProductSize = (productSize: string | null | undefined): string | null => {
    if (!productSize || typeof productSize !== 'string' || !productSize.trim()) return 'X'; // 비어있으면 'X'

    const sizeLower = productSize.trim().toLowerCase();

    if (sizeLower.includes('small')) return 'A';
    if (sizeLower.includes('medium')) return 'B';
    if (sizeLower.includes('large')) return 'C';
    if (sizeLower.includes('p-')) return 'P';
    if (sizeLower.includes('direct')) return 'X';

    return 'X'; // 매칭되지 않는 경우도 'X'
  };

  // 박스 번호에서 사이즈 코드 추출 함수 (BZ-A-01 -> A, HI-P-01 -> P)
  const getSizeCodeFromBoxNumber = (boxNumber: string): string | null => {
    if (!boxNumber || typeof boxNumber !== 'string') return null;

    const parts = boxNumber.trim().split('-');

    // 최소 3개 부분이 있어야 함 (예: BZ-A-01)
    if (parts.length < 3) return null;

    // 두 번째 부분이 사이즈 코드 (A, B, C, P, X 중 하나)
    const sizeCode = parts[1].toUpperCase();
    if (['A', 'B', 'C', 'P', 'X'].includes(sizeCode)) {
      return sizeCode;
    }

    return null;
  };

  const findOrderByNumber = (orderNumber: string): ExportOrderItem | undefined => {
    // 1. 입력값 정규화 (BZ-250926-0049-A01 → BZ-250926-0049, BZ-250926-0049#1-S21 → BZ-250926-0049#1)
    const normalized = normalizeBarcodeToOrderNumber(orderNumber);

    // 2. exportItems에서 매칭 (product_no 기준)
    return exportItems.find(item => item.product_no === normalized);
  };

  // ============================================================
  // 단건 스캔: product_no 로 exportItems 에서 조회 → 카드 표시 + scanHistory 추가
  // ============================================================
  const handleSingleScan = useCallback((productNo: string) => {
    const trimmed = productNo.trim();
    if (!trimmed) return;

    const found = exportItems.find((item) => item.product_no === trimmed);
    if (!found) {
      playErrorSound();
      setAlertMessage('해당 주문번호(product_no)를 찾을 수 없습니다.');
      setShowAlert(true);
      setTimeout(() => setShowAlert(false), 2000);
      setCurrentExportItem(null);
      setLastScanSuccess(null);
      return;
    }

    if (!selectedBox) {
      playErrorSound();
      setAlertMessage('박스번호를 먼저 입력해주세요.');
      setShowAlert(true);
      setTimeout(() => setShowAlert(false), 2000);
      return;
    }

    // ── 박스 사이즈(A/B/C/P/X)와 상품 size_code 불일치 검증 ──
    //   박스코드(BO-A-08) 의 두번째 토큰을 사이즈로 사용. processScan 과 동일 기준.
    //   A=B=C=P=X 모드: 모든 사이즈 허용 / P=X 모드: P↔X 만 상호 허용
    const boxSizeCode = getSizeCodeFromBoxNumber(selectedBox);
    const productSizeCode = found.size_code || null;
    if (boxSizeCode && productSizeCode && boxSizeCode !== productSizeCode) {
      if (!isAllEqual) {
        const pxGroup = ['P', 'X'];
        const isAllowed = isPxEqual && pxGroup.includes(boxSizeCode) && pxGroup.includes(productSizeCode);
        if (!isAllowed) {
          playErrorSound();
          setCurrentExportItem(found);
          setLastScanSuccess(false);

          // scanHistory 에 에러 항목 추가 (processScan 라인 1095-1107 과 동일 형식)
          const scanTime = new Date().toLocaleString('ko-KR', {
            year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', second: '2-digit',
          });
          setScanHistory((prev) => [...prev, {
            box_number: selectedBox,
            order_number: trimmed,
            product_name: `${found.item_name || ''} [사이즈 불일치: 박스=${boxSizeCode}, 상품=${productSizeCode}]`,
            option_name: found.option_name || '',
            china_options: [found.china_option1, found.china_option2].filter(Boolean).join(', '),
            scanned_qty: 1,
            barcode: found.barcode || '',
            available_qty: found.available_qty,
            scan_method: '스캔',
            scan_time: scanTime,
            is_error: true,
          }]);
          return;
        }
      }
    }

    // 전체개수(DB + 로컬) 계산 — 준비개수 초과 시 실패 처리 (에러 항목 제외)
    const localScanned = scanHistory
      .filter((s) => !s.is_error && s.order_number === (found.product_no || ''))
      .reduce((sum, s) => sum + s.scanned_qty, 0);

    if (localScanned >= found.available_qty) {
      // 초과: 결과만 보여주고 스캔개수 증가 안 함
      playErrorSound();
      setCurrentExportItem(found);
      setLastScanSuccess(false);
      return;
    }

    // 스캔 기록 추가
    const scanTime = new Date().toLocaleString('ko-KR', {
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });

    const scanItem: ShipmentData = {
      box_number: selectedBox,
      order_number: found.product_no || '',
      product_name: found.item_name || '',
      option_name: found.option_name || '',
      china_options: [found.china_option1, found.china_option2].filter(Boolean).join(', '),
      scanned_qty: 1,
      barcode: found.barcode || '',
      available_qty: found.available_qty,
      scan_method: '스캔',
      scan_time: scanTime,
    };

    setScanHistory((prev) => [...prev, scanItem]);
    setCurrentExportItem(found);
    setLastScanSuccess(true);
    playSuccessSound();

    // shipmentData 에도 추가/업데이트
    setShipmentData((prev) => {
      const existIdx = prev.findIndex(
        (s) => s.box_number === selectedBox && s.order_number === (found.product_no || '')
      );
      if (existIdx >= 0) {
        const updated = [...prev];
        updated[existIdx] = { ...updated[existIdx], scanned_qty: updated[existIdx].scanned_qty + 1 };
        return updated;
      }
      return [...prev, { ...scanItem }];
    });

    setHasUnsavedChanges(true);
  }, [exportItems, selectedBox, scanHistory]);

  // ============================================================
  // ft_fulfillments 저장 (PACKED)
  // ============================================================
  const [isSavingFulfillment, setIsSavingFulfillment] = useState(false);
  const savingLockRef = React.useRef(false); // 더블클릭 방지 lock

  const handleFulfillmentSave = useCallback(async () => {
    // 더블클릭 방지: ref 기반 즉시 lock (state보다 빠름)
    if (savingLockRef.current) return;
    savingLockRef.current = true;

    if (!selectedOperator) {
      alert('담당자를 선택해주세요.');
      savingLockRef.current = false;
      return;
    }
    const validScans = scanHistory.filter(s => !s.is_error);
    if (validScans.length === 0) {
      alert('저장할 스캔 데이터가 없습니다.');
      savingLockRef.current = false;
      return;
    }
    if (!selectedFtUserId) {
      alert('사용자를 선택해주세요.');
      savingLockRef.current = false;
      return;
    }

    // (box_number, order_number) 기준으로 수량 합산 — is_error 항목 제외
    const groupMap = new Map<string, { box_number: string; order_number: string; qty: number }>();
    for (const s of scanHistory) {
      if (s.is_error) continue; // 에러 항목은 저장에서 제외
      const key = `${s.box_number}||${s.order_number}`;
      const existing = groupMap.get(key);
      if (existing) {
        existing.qty += s.scanned_qty;
      } else {
        groupMap.set(key, { box_number: s.box_number, order_number: s.order_number, qty: s.scanned_qty });
      }
    }

    const items: Record<string, unknown>[] = [];
    for (const group of groupMap.values()) {
      const exportItem = exportItems.find((e) => e.product_no === group.order_number);
      if (!exportItem) continue;
      items.push({
        order_item_id: exportItem.id,
        type: 'PACKED',
        quantity: group.qty,
        operator_name: selectedOperator,
        operator_id: null,
        order_no: exportItem.order_no,
        item_no: exportItem.item_no,
        shipment_no: null,
        shipment_id: null,
        user_id: selectedFtUserId,
        package_no: group.box_number,
        box_code: group.box_number,
        box_info_id: activeBoxInfo?.id || null,
        product_no: exportItem.product_no,
        product_id: exportItem.product_id || null,
      });
    }

    if (items.length === 0) {
      alert('매칭되는 출고 항목이 없습니다.');
      savingLockRef.current = false;
      return;
    }

    setIsSavingFulfillment(true);
    try {
      const res = await fetch('/api/ft/fulfillments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items }),
      });
      const json = await res.json();
      if (!json.success) throw new Error((json.error || '저장 실패') + (json.details ? ` [${json.details}]` : ''));
      alert(`${json.message}`);
      // 저장 완료 후 스캔 기록 초기화 (중복 저장 방지)
      setScanHistory([]);
      setShipmentData([]);
      setCurrentExportItem(null);
      setLastScanSuccess(null);
      setHasUnsavedChanges(false);
      // DB 반영된 최신 데이터 새로고침 (available_qty, packed_qty 갱신)
      await fetchExportData(selectedFtUserId);
    } catch (err) {
      console.error('fulfillment 저장 오류:', err);
      alert(err instanceof Error ? err.message : '저장 중 오류가 발생했습니다.');
      // 그 사이 쉽먼트 작업이 시작돼 거절됐을 수 있다 → 안내를 띄우도록 상태를 다시 받는다 (스캔 기록은 그대로 둔다)
      reloadShipmentWork();
    } finally {
      setIsSavingFulfillment(false);
      savingLockRef.current = false;
    }
  }, [selectedOperator, selectedFtUserId, scanHistory, exportItems, setHasUnsavedChanges, fetchExportData, reloadShipmentWork]);

  // ============================================================
  // 박스 관리 핸들러
  // ============================================================

  /** PACKING 상태 박스 목록 조회 (박스선택 모달용) */
  const fetchAvailableBoxes = useCallback(async () => {
    if (!selectedFtUserId) return;
    try {
      const res = await fetch(`/api/ft/box-info?user_id=${selectedFtUserId}&status=PACKING&shipment_id=null`);
      const json = await res.json();
      if (json.success) setAvailableBoxes(json.data || []);
    } catch (err) {
      console.error('박스 목록 조회 오류:', err);
    }
  }, [selectedFtUserId]);

  // ── 박스 생성 모달은 박스 선택 모달의 [+] 에서 연다 ──
  //   타입을 미리 채우고, 번호는 그 타입의 다음 번호를 제안 (사용자가 바꿀 수 있음)
  //   닫으면(취소) 박스 선택 모달로 돌아간다.
  const nextBoxNo = useCallback((type: string): string => {
    const nums = availableBoxes
      .filter((b) => b.type === type)
      .map((b) => parseInt(b.no, 10))
      .filter((n) => !isNaN(n));
    const next = nums.length > 0 ? Math.max(...nums) + 1 : 1;
    return padBoxNo(String(next));
  }, [availableBoxes]);

  const openBoxCreate = useCallback((type?: string) => {
    setBoxCreateType(type ?? '');
    setBoxCreateNo(type ? nextBoxNo(type) : '');
    setBoxCreateSize('');
    setShowBoxSelectModal(false);
    setShowBoxCreateModal(true);
  }, [nextBoxNo]);

  const closeBoxCreate = useCallback(() => {
    setShowBoxCreateModal(false);
    setShowBoxSelectModal(true);
  }, []);

  /** 타입 바꾸면 번호도 그 타입의 다음 번호로 다시 제안 */
  const handleBoxCreateTypeChange = useCallback((type: string) => {
    setBoxCreateType(type);
    setBoxCreateNo(nextBoxNo(type));
  }, [nextBoxNo]);

  /** 박스 생성 → ft_box_info INSERT → 자동 선택 */
  const handleBoxCreate = useCallback(async () => {
    if (!boxPrefix || !boxCreateType || !boxCreateNo) {
      alert(t('exportProduct.box.createMissingFields'));
      return;
    }
    const boxNo = padBoxNo(boxCreateNo);
    const newBoxCode = `${boxPrefix}-${boxCreateType}-${boxNo}`;
    try {
      const res = await fetch('/api/ft/box-info', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_code: boxPrefix,
          box_code: newBoxCode,
          type: boxCreateType,
          no: boxNo,
          size: boxCreateSize || null,
          user_id: selectedFtUserId,
        }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error);

      // 생성된 박스 자동 선택
      const created = json.data;
      setActiveBoxInfo(created);
      setSelectedSize(boxCreateSize);
      setShowBoxCreateModal(false);
      // 폼 초기화
      setBoxCreateType('');
      setBoxCreateNo('');
      setBoxCreateSize('');
    } catch (err) {
      alert(err instanceof Error ? err.message : t('exportProduct.box.createError'));
    }
  }, [boxPrefix, boxCreateType, boxCreateNo, boxCreateSize, selectedFtUserId, t]);

  /** 박스 선택 → activeBoxInfo 설정 + 입력폼 반영 */
  const handleBoxSelect = useCallback((box: BoxInfo) => {
    setActiveBoxInfo(box);
    setBoxPrefix(box.user_code);
    setSelectedSize(box.size || '');
    setShowBoxSelectModal(false);
  }, []);

  /** 박스 삭제 — 빈 박스만 삭제, 상품이 담겼으면 담당자 문의 안내 */
  const handleBoxDelete = useCallback(async () => {
    if (!activeBoxInfo) {
      alert(t('exportProduct.box.deleteSelectFirst'));
      return;
    }

    // ── 저장 전 스캔분도 '박스 안 상품' 이므로 삭제 차단 ──
    const pendingCount = scanHistory.filter(
      (s) => s.box_number === activeBoxInfo.box_code && !s.is_error
    ).length;
    if (pendingCount > 0) {
      alert(t('exportProduct.box.deletePendingScans', { count: pendingCount }));
      return;
    }

    if (!window.confirm(t('exportProduct.box.deleteConfirm', { code: activeBoxInfo.box_code }))) return;

    setIsDeletingBox(true);
    try {
      const res = await fetch(`/api/ft/box-info?id=${encodeURIComponent(activeBoxInfo.id)}`, {
        method: 'DELETE',
      });
      const json = await res.json();

      if (!json.success) {
        // 상품이 담긴 박스 → 담당자 문의 안내
        alert(json.error || t('exportProduct.box.deleteFailed'));
        return;
      }

      alert(t('exportProduct.box.deleted', { code: json.box_code || activeBoxInfo.box_code }));
      setActiveBoxInfo(null);
      setSelectedSize('');
      fetchAvailableBoxes();
    } catch (err) {
      console.error('박스 삭제 오류:', err);
      alert(t('exportProduct.box.deleteError'));
    } finally {
      setIsDeletingBox(false);
    }
  }, [activeBoxInfo, scanHistory, fetchAvailableBoxes, t]);

  // 보드용 스캔 처리 함수 (개수 자동 1)
  const handleBoardScan = (orderNumber: string) => {
    console.log('보드 스캔 - 입력된 주문번호:', `"${orderNumber}"`);

    if (!orderNumber) {
      playErrorSound();
      setAlertMessage('주문번호를 입력해주세요.');
      setShowAlert(true);
      setTimeout(() => setShowAlert(false), 2000);
      return;
    }

    if (!selectedBox) {
      playErrorSound();
      setAlertMessage('박스번호를 입력해주세요.');
      setShowAlert(true);
      setTimeout(() => setShowAlert(false), 2000);
      return;
    }

    processScan(orderNumber, 1, '스캔');
    setBoardBarcodeInput(''); // 보드 바코드 입력 초기화
  };

  // 입력폼용 스캔 처리 함수
  const handleScan = (e: React.FormEvent) => {
    e.preventDefault();

    const orderNumber = barcodeInput.trim();
    const quantity = quantityInput.trim() === '' ? 1 : parseInt(quantityInput);

    if (!orderNumber) {
      playErrorSound();
      setAlertMessage('주문번호를 입력해주세요.');
      setShowAlert(true);
      setTimeout(() => setShowAlert(false), 2000);
      return;
    }

    if (!selectedBox) {
      playErrorSound();
      setAlertMessage('박스번호를 입력해주세요.');
      setShowAlert(true);
      setTimeout(() => setShowAlert(false), 2000);
      return;
    }

    processScan(orderNumber, quantity, '입력');

    // 입력 필드 초기화
    setBarcodeInput('');
    setQuantityInput('');
  };

  // 공통 스캔 처리 로직 — exportItems(Supabase) 기반
  const processScan = (orderNumber: string, quantity: number, scanMethod: '스캔' | '입력') => {
    // 바코드 정규화
    const normalizedOrderNumber = normalizeBarcodeToOrderNumber(orderNumber);

    // exportItems에서 해당 주문번호 찾기
    const found = findOrderByNumber(orderNumber);

    if (!found) {
      playErrorSound();
      const isStock = stockProductNos.has(normalizedOrderNumber);
      setAlertMessage(
        isStock
          ? '보관 상품입니다. [재고(보관)] 메뉴에서 쉽먼트로 보내주세요.'
          : '해당 주문번호를 찾을 수 없습니다.'
      );
      setShowAlert(true);
      setTimeout(() => setShowAlert(false), 2000);
      setCurrentExportItem(null);
      setLastScanSuccess(null);

      const scanTime = new Date().toLocaleString('ko-KR', {
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
      });

      setScanHistory(prev => [...prev, {
        box_number: selectedBox,
        order_number: normalizedOrderNumber,
        product_name: isStock ? '보관 상품 — [재고(보관)] 에서 쉽먼트' : '주문번호를 찾을 수 없음',
        option_name: '',
        china_options: '',
        scanned_qty: quantity,
        barcode: '',
        available_qty: 0,
        scan_method: scanMethod,
        scan_time: scanTime,
        is_error: true,
      }]);

      return;
    }

    // 사이즈 코드 검증 (박스 타입 vs 상품 size_code)
    const boxSizeCode = getSizeCodeFromBoxNumber(selectedBox);
    const productSizeCode = found.size_code || null;

    if (boxSizeCode && productSizeCode && boxSizeCode !== productSizeCode) {
      // A=B=C=P=X 모드 / P=X 모드 체크
      if (!isAllEqual) {
        const pxGroup = ['P', 'X'];
        const isAllowed = isPxEqual && pxGroup.includes(boxSizeCode) && pxGroup.includes(productSizeCode);
        if (!isAllowed) {
          playErrorSound();
          setCurrentExportItem(found);
          setLastScanSuccess(false);

          const scanTime = new Date().toLocaleString('ko-KR', {
            year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', second: '2-digit',
          });

          setScanHistory(prev => [...prev, {
            box_number: selectedBox,
            order_number: normalizedOrderNumber,
            product_name: `${found.item_name || ''} [사이즈 불일치: 박스=${boxSizeCode}, 상품=${productSizeCode}]`,
            option_name: found.option_name || '',
            china_options: [found.china_option1, found.china_option2].filter(Boolean).join(', '),
            scanned_qty: quantity,
            barcode: found.barcode || '',
            available_qty: found.available_qty,
            scan_method: scanMethod,
            scan_time: scanTime,
            is_error: true,
          }]);

          return;
        }
      }
    }

    // 기존 스캔 수량 계산 (에러 항목 제외)
    const localScanned = scanHistory
      .filter(s => !s.is_error && s.order_number === (found.product_no || ''))
      .reduce((sum, s) => sum + s.scanned_qty, 0);

    if (localScanned + quantity > found.available_qty) {
      playErrorSound();
      setCurrentExportItem(found);
      setLastScanSuccess(false);

      const scanTime = new Date().toLocaleString('ko-KR', {
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
      });

      setScanHistory(prev => [...prev, {
        box_number: selectedBox,
        order_number: normalizedOrderNumber,
        product_name: found.item_name || '',
        option_name: found.option_name || '',
        china_options: [found.china_option1, found.china_option2].filter(Boolean).join(', '),
        scanned_qty: quantity,
        barcode: found.barcode || '',
        available_qty: found.available_qty,
        scan_method: scanMethod,
        scan_time: scanTime,
        is_error: true,
      }]);

      return;
    }

    // 성공
    playSuccessSound();

    const scanTime = new Date().toLocaleString('ko-KR', {
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });

    const scanItem: ShipmentData = {
      box_number: selectedBox,
      order_number: found.product_no || '',
      product_name: found.item_name || '',
      option_name: found.option_name || '',
      china_options: [found.china_option1, found.china_option2].filter(Boolean).join(', '),
      scanned_qty: quantity,
      barcode: found.barcode || '',
      available_qty: found.available_qty,
      scan_method: scanMethod,
      scan_time: scanTime,
    };

    setScanHistory(prev => [...prev, scanItem]);
    setCurrentExportItem(found);
    setLastScanSuccess(true);

    // shipmentData 추가/업데이트
    setShipmentData(prev => {
      const existIdx = prev.findIndex(
        s => s.box_number === selectedBox && s.order_number === (found.product_no || '')
      );
      let updatedData;
      if (existIdx >= 0) {
        updatedData = [...prev];
        updatedData[existIdx] = { ...updatedData[existIdx], scanned_qty: updatedData[existIdx].scanned_qty + quantity };
      } else {
        updatedData = [...prev, { ...scanItem }];
      }
      setHasUnsavedChanges(true);
      return updatedData.sort((a, b) => a.box_number.localeCompare(b.box_number));
    });
  };

  // 체크박스 관련 함수들
  const handleSelectItem = (index: number) => {
    const newSelected = new Set(selectedItems);
    if (newSelected.has(index)) {
      newSelected.delete(index);
    } else {
      newSelected.add(index);
    }
    setSelectedItems(newSelected);
  };

  const handleSelectAll = () => {
    if (selectedItems.size === shipmentData.length) {
      setSelectedItems(new Set());
    } else {
      setSelectedItems(new Set(shipmentData.map((_, index) => index)));
    }
  };

  const handleDeleteSelected = () => {
    const newShipmentData = shipmentData.filter((_, index) => !selectedItems.has(index));
    setShipmentData(newShipmentData);
    setSelectedItems(new Set());
    setHasUnsavedChanges(true); // 삭제 시 저장 필요 상태로 변경
  };

  // 개수 셀 클릭 핸들러
  const handleQtyClick = (index: number) => {
    setEditingIndex(index);
    setEditingValue(shipmentData[index].scanned_qty.toString());
  };

  // 개수 변경 핸들러
  const handleQtyChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setEditingValue(e.target.value);
  };

  // 개수 변경 완료 핸들러
  const handleQtyBlur = () => {
    if (editingIndex !== null) {
      const newQty = parseInt(editingValue);
      if (!isNaN(newQty) && newQty > 0) {
        const updatedData = [...shipmentData];
        updatedData[editingIndex] = {
          ...updatedData[editingIndex],
          scanned_qty: newQty
        };
        setShipmentData(updatedData);
        setHasUnsavedChanges(true);
      }
      setEditingIndex(null);
      setEditingValue('');
    }
  };

  // 개수 입력 중 엔터키 핸들러
  const handleQtyKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      handleQtyBlur();
    } else if (e.key === 'Escape') {
      setEditingIndex(null);
      setEditingValue('');
    }
  };

  const saveAllData = async () => {
    console.log('저장 클릭');

    if (!selectedCoupangUser) {
      setAlertMessage('쿠팡 사용자를 선택해주세요.');
      setShowAlert(true);
      setTimeout(() => setShowAlert(false), 2000);
      return;
    }

    if (shipmentData.length === 0) {
      setAlertMessage('저장할 스캔 데이터가 없습니다.');
      setShowAlert(true);
      setTimeout(() => setShowAlert(false), 2000);
      return;
    }

    const selectedUser = coupangUsers.find(user => user.coupang_name === selectedCoupangUser);
    if (!selectedUser || !selectedUser.googlesheet_id) {
      setAlertMessage('선택한 사용자의 구글 시트 ID를 찾을 수 없습니다.');
      setShowAlert(true);
      setTimeout(() => setShowAlert(false), 2000);
      return;
    }

    try {
      setLoading(true);

      // 스캔 데이터를 API에 전송
      const response = await fetch('/api/save-scan-data', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          googlesheet_id: selectedUser.googlesheet_id,
          scan_data: shipmentData.map(item => ({
            box_number: item.box_number,
            order_number: item.order_number,
            barcode: item.barcode,
            product_name: item.product_name,
            option_name: item.option_name,
            scanned_qty: item.scanned_qty,
            available_qty: item.available_qty
          }))
        }),
      });

      const result = await response.json();

      if (response.ok && result.success) {
        // 저장 후 검증: 구글 시트에서 데이터를 다시 조회해서 저장이 제대로 되었는지 확인
        console.log('저장 완료, 검증을 위해 데이터 재조회 중...');

        try {
          const verifyResponse = await fetch(`/api/load-scan-data?googlesheet_id=${selectedUser.googlesheet_id}`, {
            method: 'GET',
            headers: {
              'Cache-Control': 'no-cache',
            },
            cache: 'no-store'
          });

          const verifyResult = await verifyResponse.json();

          if (verifyResponse.ok && verifyResult.success) {
            const savedDataCount = verifyResult.data?.length || 0;
            const originalDataCount = shipmentData.length;

            if (savedDataCount >= originalDataCount) {
              // 저장 검증 성공
              setAlertMessage(`✅ 저장 완료! ${originalDataCount}개 데이터가 구글 시트에 성공적으로 저장되었습니다. (검증됨: ${savedDataCount}개)`);
              setShowAlert(true);
              setTimeout(() => setShowAlert(false), 4000);

              // 저장 성공 시 저장 필요 상태 해제
              setHasUnsavedChanges(false);
            } else {
              // 저장된 데이터 수가 예상보다 적음
              setAlertMessage(`⚠️ 저장 경고: ${originalDataCount}개를 저장했지만 ${savedDataCount}개만 확인됨. 다시 저장을 시도해주세요.`);
              setShowAlert(true);
              setTimeout(() => setShowAlert(false), 5000);
            }
          } else {
            // 검증 조회 실패
            setAlertMessage(`⚠️ 저장은 완료되었으나 검증 실패: ${result.message || '저장 확인 중 오류 발생'}`);
            setShowAlert(true);
            setTimeout(() => setShowAlert(false), 4000);
            setHasUnsavedChanges(false); // 저장은 성공했으므로 상태 해제
          }
        } catch (verifyError) {
          console.error('저장 검증 오류:', verifyError);
          setAlertMessage(`⚠️ 저장은 완료되었으나 검증 중 오류: ${verifyError instanceof Error ? verifyError.message : '검증 실패'}`);
          setShowAlert(true);
          setTimeout(() => setShowAlert(false), 4000);
          setHasUnsavedChanges(false); // 저장은 성공했으므로 상태 해제
        }
      } else {
        const errorMessage = result.error || '스캔 데이터 저장에 실패했습니다.';
        console.error('저장 오류:', errorMessage);
        setAlertMessage(errorMessage);
        setShowAlert(true);
        setTimeout(() => setShowAlert(false), 3000);
      }
    } catch (error) {
      console.error('스캔 데이터 저장 오류:', error);
      setAlertMessage(`스캔 데이터 저장 중 오류가 발생했습니다: ${error instanceof Error ? error.message : '알 수 없는 오류'}`);
      setShowAlert(true);
      setTimeout(() => setShowAlert(false), 3000);
    } finally {
      setLoading(false);
    }
  };

  // 박스번호 + 크기 둘 다 입력돼야 보드 활성화 가능 (쉽먼트 작업 중인 사업자면 잠근다)
  const canActivateBoards = selectedBox.trim() !== '' && selectedSize.trim() !== '' && !packingLocked;

  return (
    <div className="v2-export-layout">
      <TopsideMenu />
      <div className="v2-export-main-content">
        <LeftsideMenu />
        <main className="v2-export-content">
          <div className="v2-export-container">
            {/* ============================================================ */}
            {/* 헤더: 타이틀 왼쪽 | P=X, A=B=C=P=X, 담당자, 사업자 오른쪽 */}
            {/* ============================================================ */}
            <div className="v2-export-header-row">
              <h1 className="v2-export-title">{t('exportProduct.title')}</h1>
              <div className="v2-export-header-controls">
                {/* P=X 체크 */}
                <label style={{ display: 'flex', alignItems: 'center', gap: '5px', cursor: 'pointer', fontSize: '13px', fontWeight: 600, color: isPxEqual ? '#ea580c' : '#6b7280' }}>
                  <input type="checkbox" checked={isPxEqual} onChange={(e) => setIsPxEqual(e.target.checked)} style={{ width: '16px', height: '16px', cursor: 'pointer' }} />
                  P=X
                </label>
                {/* A=B=C=P=X 체크 */}
                <label style={{ display: 'flex', alignItems: 'center', gap: '5px', cursor: 'pointer', fontSize: '13px', fontWeight: 600, color: isAllEqual ? '#2563eb' : '#6b7280' }}>
                  <input type="checkbox" checked={isAllEqual} onChange={(e) => setIsAllEqual(e.target.checked)} style={{ width: '16px', height: '16px', cursor: 'pointer' }} />
                  A=B=C=P=X
                </label>
                {/* 담당자 드롭박스 (/api/hr/workers) */}
                <select className="v2-export-coupang-user-dropdown" value={selectedOperator} onChange={(e) => setSelectedOperator(e.target.value)}>
                  <option value="">담당자</option>
                  {workers.map((w) => (
                    <option key={w.id} value={`${w.name} ${w.name_kr}`}>
                      {w.name} {w.name_kr}
                    </option>
                  ))}
                </select>
                {/* 사업자 드롭박스 — 선택 시 prefix 자동입력 + 출고 데이터 로드 */}
                <select
                  className="v2-export-coupang-user-dropdown"
                  value={selectedFtUserId}
                  onChange={(e) => {
                    const userId = e.target.value;
                    setSelectedFtUserId(userId);
                    const user = ftUsers.find((u) => u.id === userId);
                    setBoxPrefix(user?.user_code?.toUpperCase() || '');
                    fetchExportData(userId);
                  }}
                >
                  <option value="">사용자</option>
                  {ftUsers.map((user) => (
                    <option key={user.id} value={user.id}>
                      {user.vender_name || user.full_name} {user.user_code}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* ============================================================ */}
            {/* 쉽먼트 작업 중 안내 — 이 사용자의 박스에 담을 수 없다      */}
            {/* ============================================================ */}
            {shipmentWork && (
              <div className="v2-export-work-lock" role="status">
                <span>
                  {t('exportProduct.shipmentWork.locked', {
                    name: shipmentWork.started_by,
                    time: formatDateTime(shipmentWork.started_at),
                  })}
                </span>
                <button type="button" className="v2-export-work-lock-btn" onClick={() => { reloadShipmentWork(); }}>
                  {t('exportProduct.shipmentWork.recheck')}
                </button>
              </div>
            )}

            {/* ============================================================ */}
            {/* 박스 액션 버튼 (세로 배치) + 선택된 박스 표시              */}
            {/* ============================================================ */}
            <div className="v2-export-box-action-col">
              {/* 박스 생성은 박스선택 모달 안의 [+] 로 이동 */}
              <button className="v2-export-box-action-btn" disabled={!selectedOperator || !selectedFtUserId} onClick={() => { fetchAvailableBoxes(); setShowBoxSelectModal(true); }}>{t('exportProduct.box.selectBtn')}</button>
              <button className="v2-export-box-action-btn" disabled={!selectedOperator || !selectedFtUserId} onClick={() => setIsHistoryPanelOpen(!isHistoryPanelOpen)}>{t('exportProduct.record')}</button>
              <button
                className="v2-export-box-action-btn v2-export-box-action-btn--delete"
                onClick={handleBoxDelete}
                disabled={!selectedOperator || !selectedFtUserId || !activeBoxInfo || isDeletingBox}
              >
                {isDeletingBox ? t('exportProduct.box.deleting') : t('exportProduct.box.delete')}
              </button>
              <button
                className={`v2-export-box-action-btn v2-export-box-action-btn--save ${hasUnsavedChanges ? 'has-changes' : ''}`}
                onClick={handleFulfillmentSave}
                disabled={!selectedOperator || !selectedFtUserId || isSavingFulfillment || packingLocked}
              >
                {isSavingFulfillment ? '저장 중...' : `저장${hasUnsavedChanges ? ' !' : ''}`}
              </button>
            </div>

            {/* 선택된 박스 표시 (보드 없이 텍스트만, 한줄) */}
            <div className="v2-export-active-box-text">
              {activeBoxInfo ? (
                <span className="v2-export-active-box">
                  <span className="v2-export-active-box-emoji" aria-hidden>📦</span>
                  <BoxCodeLabel code={activeBoxInfo.box_code} />
                  {activeBoxInfo.size && <span className="v2-export-active-box-size">{activeBoxInfo.size}</span>}
                </span>
              ) : (
                <span className="v2-export-active-box-empty">{t('exportProduct.box.activeEmpty')}</span>
              )}
            </div>

            {/* 박스코드/타입/번호/크기 입력은 모달로 이동됨 */}

            {/* 스캔 정보 보드 (결과 표시) */}
            <div
              className={`v2-export-scan-board ${isResultBoardActive ? 'active' : ''} ${!canActivateBoards ? 'board-disabled' : ''}`}
              onMouseDown={(e) => {
                if (!canActivateBoards) {
                  setAlertMessage(!selectedBox.trim() ? '박스 번호를 입력해주세요.' : '박스 크기를 선택해주세요.');
                  setShowAlert(true);
                  setTimeout(() => setShowAlert(false), 2000);
                  return;
                }
                console.log('결과보드 mousedown');
                e.stopPropagation();
                e.nativeEvent.stopImmediatePropagation();
                setIsResultBoardActive(true);
                setIsInputFormActive(false);
                setTimeout(() => {
                  boardBarcodeInputRef.current?.focus();
                }, 0);
              }}
              style={{
                cursor: canActivateBoards ? 'pointer' : 'not-allowed',
                border: isResultBoardActive ? '3px solid #4CAF50' : undefined,
                boxShadow: isResultBoardActive ? '0 0 10px rgba(76, 175, 80, 0.3)' : undefined,
                position: 'relative'
              }}
            >
              {/* 보드 활성화 시 바코드 스캔을 위한 숨겨진 입력 필드 */}
              {isResultBoardActive && (
                <input
                  ref={boardBarcodeInputRef}
                  type="text"
                  value={boardBarcodeInput}
                  onChange={(e) => setBoardBarcodeInput(toEnglishUpper(e.target.value))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      const barcode = boardBarcodeInput.trim();
                      if (barcode) {
                        // ft_order_items 기반 스캔 우선, 없으면 기존 로직
                        if (exportItems.length > 0) {
                          handleSingleScan(barcode);
                        } else {
                          handleBoardScan(barcode);
                        }
                        setBoardBarcodeInput('');
                      }
                    }
                  }}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '1px',
                    height: '1px',
                    opacity: 0,
                    pointerEvents: 'none'
                  }}
                  autoFocus
                />
              )}

              {/* 클릭 이벤트 캡처용 오버레이 */}
              <div
                onClick={(e) => {
                  e.stopPropagation();
                }}
                style={{ width: '100%', height: '390px' }}
              >
                {loading || ftDataLoading ? (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: '100%', height: '100%' }}>
                    <p style={{ fontSize: '18px', color: '#9ca3af' }}>데이터 로딩 중...</p>
                  </div>
                ) : currentExportItem ? (
                  /* ============================================================ */
                  /* 단건 스캔 결과 카드 — 4분할: 이미지 | 상품정보 | 수량 | 결과 */
                  /* ============================================================ */
                  <div style={{ display: 'grid', gridTemplateColumns: '3fr 3fr 3fr 2fr', width: '100%', height: '100%' }}>
                    {/* 1) 이미지 */}
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px', borderRight: '1px solid #e9ecef' }}>
                      {currentExportItem.img_url ? (
                        <img
                          src={`/api/image-proxy?url=${encodeURIComponent(currentExportItem.img_url)}`}
                          alt="상품 이미지"
                          style={{ width: '100%', height: '286px', objectFit: 'cover', borderRadius: '12px', display: 'block' }}
                          onError={(e) => { (e.target as HTMLImageElement).src = '/placeholder.svg'; }}
                        />
                      ) : (
                        <div style={{ width: '100%', height: '286px', borderRadius: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: '8px', color: '#adb5bd', border: '1px dashed #dee2e6' }}>
                          <svg width="36" height="36" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>
                          <span style={{ fontSize: '12px' }}>이미지 없음</span>
                        </div>
                      )}
                    </div>

                    {/* 2) 상품 정보 — 가운데+상단 정렬 */}
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-start', padding: '16px 20px', borderRight: '1px solid #e9ecef', overflow: 'hidden' }}>
                      <div style={{ fontSize: '38px', fontWeight: 700, color: '#111827', lineHeight: 1.2, wordBreak: 'break-all', letterSpacing: '-0.5px', textAlign: 'center' }}>
                        {currentExportItem.product_no}
                      </div>
                      {[currentExportItem.china_option1, currentExportItem.china_option2].filter(Boolean).length > 0 && (
                        <div style={{ marginTop: '12px', display: 'flex', flexWrap: 'wrap', gap: '6px', justifyContent: 'center' }}>
                          {[currentExportItem.china_option1, currentExportItem.china_option2].filter(Boolean).map((opt, i) => (
                            <span key={i} style={{ display: 'inline-block', padding: '4px 10px', borderRadius: '6px', background: '#f3f4f6', color: '#374151', fontSize: '24px', fontWeight: 500 }}>
                              {opt}
                            </span>
                          ))}
                        </div>
                      )}
                      {/* 사이즈 코드 배지: A/B/C(파란) P(주황) X(검정) — 4배 크기 */}
                      <div style={{ marginTop: '16px', display: 'flex', justifyContent: 'center', flex: 1, alignItems: 'center' }}>
                        <span style={{
                          display: 'inline-block',
                          padding: '6px 24px',
                          borderRadius: '12px',
                          fontSize: '144px',
                          fontWeight: 700,
                          lineHeight: 1,
                          color: '#fff',
                          background: ['A', 'B', 'C'].includes(currentExportItem.size_code) ? '#2563eb'
                            : currentExportItem.size_code === 'P' ? '#ea580c'
                            : '#111827',
                        }}>
                          {currentExportItem.size_code}
                        </span>
                      </div>
                    </div>

                    {/* 3) 수량 3개: 준비 / 스캔(이 박스 로컬) / 전체(DB + 로컬) */}
                    {(() => {
                      const localTotal = scanHistory.filter((s) => !s.is_error && s.order_number === currentExportItem.product_no).reduce((sum, s) => sum + s.scanned_qty, 0);
                      const boxScanned = scanHistory.filter((s) => !s.is_error && s.box_number === selectedBox && s.order_number === currentExportItem.product_no).reduce((sum, s) => sum + s.scanned_qty, 0);
                      const grandTotal = (currentExportItem.packed_qty || 0) + localTotal; // DB 저장분 + 로컬 스캔
                      const allDone = grandTotal > 0 && grandTotal >= (currentExportItem.available_qty + (currentExportItem.packed_qty || 0));
                      const numColor = allDone ? '#16a34a' : '#111827';
                      return (
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', borderRight: '1px solid #e9ecef' }}>
                          {[
                            { label: '준비', value: currentExportItem.available_qty },
                            { label: '스캔', value: boxScanned },
                            { label: '전체', value: grandTotal },
                          ].map((item, i) => (
                            <div key={i} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', borderLeft: i > 0 ? '1px solid #e9ecef' : undefined }}>
                              <div style={{ fontSize: '15px', fontWeight: 600, color: '#9ca3af', letterSpacing: '0.8px', marginBottom: '8px', textTransform: 'uppercase' }}>{item.label}</div>
                              <div style={{ fontSize: '73px', fontWeight: 700, color: numColor, lineHeight: 1 }}>{item.value}</div>
                            </div>
                          ))}
                        </div>
                      );
                    })()}

                    {/* 4) 성공/실패 이모지 */}
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', background: lastScanSuccess === true ? '#f0fdf4' : lastScanSuccess === false ? '#fef2f2' : 'transparent' }}>
                      <span style={{ fontSize: '72px', lineHeight: 1 }}>{lastScanSuccess === true ? '✅' : lastScanSuccess === false ? '❌' : '—'}</span>
                    </div>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', width: '100%', height: '100%', gap: '16px' }}>
                    <div style={{ fontSize: '48px', opacity: 0.25 }}>🔍</div>
                    <div style={{ fontSize: '15px', color: '#aaa', fontWeight: 500, letterSpacing: '0.3px' }}>보드를 클릭 후 바코드를 스캔하세요</div>
                    {exportItems.length > 0 && (
                      <div style={{ fontSize: '12px', color: '#6c7bff', background: '#eef1ff', padding: '4px 12px', borderRadius: '20px', fontWeight: 600 }}>
                        출고 준비 {exportItems.length}개
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* 바코드 입력 영역 */}
            <div className="v2-export-barcode-section">
              <div
                className={`v2-export-barcode-board ${!canActivateBoards ? 'board-disabled' : ''}`}
                onMouseDown={(e) => {
                  if (!canActivateBoards) {
                    setAlertMessage(!selectedBox.trim() ? '박스 번호를 입력해주세요.' : '박스 크기를 선택해주세요.');
                    setShowAlert(true);
                    setTimeout(() => setShowAlert(false), 2000);
                    return;
                  }
                  e.stopPropagation();
                  setIsInputFormActive(true);
                  setIsResultBoardActive(false);
                }}
                style={{
                  cursor: canActivateBoards ? 'default' : 'not-allowed',
                  border: isInputFormActive ? '3px solid #2196F3' : undefined,
                  boxShadow: isInputFormActive ? '0 0 10px rgba(33, 150, 243, 0.3)' : undefined
                }}
              >
                {/* 클릭 이벤트 캡처용 오버레이 */}
                <div
                  onClick={(e) => {
                    e.stopPropagation();
                  }}
                  style={{ width: '100%', height: '100%' }}
                >
                  {/* 입력폼과 버튼 */}
                  <div className="v2-export-input-row">
                    <input
                      ref={barcodeInputRef}
                      type="text"
                      placeholder="여러건 주문번호 처리"
                      className="v2-export-barcode-input"
                      value={barcodeInput}
                      disabled={!canActivateBoards}
                      onChange={(e) => {
                        setBarcodeInput(toEnglishUpper(e.target.value));
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          quantityInputRef.current?.focus();
                        }
                      }}
                    />
                    <input
                      ref={quantityInputRef}
                      type="number"
                      placeholder={t('exportProduct.quantityInput')}
                      className="v2-export-quantity-input"
                      value={quantityInput}
                      disabled={!canActivateBoards}
                      onChange={(e) => setQuantityInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          handleScan(e);
                        }
                      }}
                    />
                    <button
                      className={`v2-export-scan-button ${!canActivateBoards || !barcodeInput.trim() || !quantityInput.trim() ? 'disabled' : ''}`}
                      onClick={handleScan}
                      disabled={!canActivateBoards || !barcodeInput.trim() || !quantityInput.trim()}
                    >
                      {t('exportProduct.scan')}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </main>
      </div>

      {/* ============================================================ */}
      {/* 박스 생성 모달 — 박스선택 모달의 [+] 에서 열림, 닫으면 선택으로 복귀 */}
      {/*   태블릿 기준: 미리보기 카드 + 타입(배지색) + 번호(숫자패드) + 크기   */}
      {/* ============================================================ */}
      {showBoxCreateModal && (() => {
        const previewCode = boxCreateType
          ? `${boxPrefix}-${boxCreateType}-${boxCreateNo ? padBoxNo(boxCreateNo) : '__'}`
          : '';
        const canCreate = Boolean(boxPrefix && boxCreateType && boxCreateNo.replace(/\D/g, ''));
        const sizeParts = boxCreateSize.split('x');
        const setSizePart = (idx: number, v: string) => {
          const parts = boxCreateSize.split('x');
          while (parts.length < 3) parts.push('');
          parts[idx] = v.replace(/\D/g, '');
          setBoxCreateSize(parts.join('x'));
        };
        return (
          <div className="v2-export-box-modal-overlay" onClick={closeBoxCreate}>
            <div className="v2-box-modal v2-box-modal--create" onClick={(e) => e.stopPropagation()}>
              <div className="v2-box-modal-head">
                <h3>{t('exportProduct.box.newBox')}</h3>
                <button type="button" className="v2-box-modal-close" onClick={closeBoxCreate} aria-label={t('exportProduct.box.close')}>✕</button>
              </div>

              {/* 미리보기: 📦 / 박스명 / 박스 사이즈 */}
              <div className={`v2-box-preview ${boxCreateType ? `is-${boxCreateType}` : ''}`}>
                <span className="v2-box-preview-emoji" aria-hidden>📦</span>
                <div className="v2-box-preview-body">
                  {previewCode ? (
                    <BoxCodeLabel code={previewCode} className="v2-box-preview-code" />
                  ) : (
                    <span className="v2-box-preview-placeholder">{t('exportProduct.box.selectTypePrompt')}</span>
                  )}
                  <span className={`v2-box-preview-size ${boxCreateSize ? '' : 'is-empty'}`}>
                    {boxCreateSize || t('exportProduct.box.sizeEmpty')}
                  </span>
                </div>
              </div>

              <div className="v2-box-form">
                {/* 타입 — 배지색 버튼 */}
                <div className="v2-box-form-row">
                  <label>{t('exportProduct.box.type')}</label>
                  <div className="v2-box-type-btns">
                    {BOX_TYPES.map((tp) => (
                      <button
                        key={tp}
                        type="button"
                        className={`v2-box-type-btn ${boxCreateType === tp ? `active ${BOX_TYPE_META[tp].badgeClass}` : ''}`}
                        onClick={() => handleBoxCreateTypeChange(tp)}
                      >
                        <span className="v2-box-type-btn-code">{tp}</span>
                        <span className="v2-box-type-btn-label">{t(BOX_TYPE_META[tp].labelKey)}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* 번호 — 다음 번호 자동 제안, 숫자패드로 수정 */}
                <div className="v2-box-form-row">
                  <label>{t('exportProduct.box.no')}</label>
                  <div className="v2-box-no-field">
                    <input
                      type="text"
                      inputMode="numeric"
                      value={boxCreateNo}
                      onChange={(e) => setBoxCreateNo(e.target.value.replace(/\D/g, '').slice(0, 3))}
                      placeholder={t('exportProduct.box.no')}
                    />
                    <div className="v2-box-numpad">
                      {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((n) => (
                        <button key={n} type="button" onClick={() => setBoxCreateNo((prev) => (prev + n).slice(0, 3))}>{n}</button>
                      ))}
                      <button type="button" className="v2-box-numpad-fn" onClick={() => setBoxCreateNo((prev) => prev.slice(0, -1))}>⌫</button>
                      <button type="button" onClick={() => setBoxCreateNo((prev) => (prev + '0').slice(0, 3))}>0</button>
                      <button type="button" className="v2-box-numpad-fn" onClick={() => setBoxCreateNo('')}>C</button>
                    </div>
                  </div>
                </div>

                {/* 크기 — 가로 x 세로 x 높이 + 프리셋 */}
                <div className="v2-box-form-row">
                  <label>{t('exportProduct.box.size')} <span className="v2-box-form-hint">{t('exportProduct.box.sizeHint')}</span></label>
                  <div className="v2-box-size-inputs">
                    {['width', 'depth', 'height'].map((dim, i) => (
                      <React.Fragment key={dim}>
                        {i > 0 && <span className="v2-box-size-x">×</span>}
                        <input
                          type="text"
                          inputMode="numeric"
                          value={sizeParts[i] || ''}
                          onChange={(e) => setSizePart(i, e.target.value)}
                          placeholder={t(`exportProduct.box.${dim}`)}
                        />
                      </React.Fragment>
                    ))}
                  </div>
                  <div className="v2-box-size-presets">
                    {[
                      { label: '150', value: '60x50x40' },
                      { label: '145', value: '50x50x45' },
                      { label: '120', value: '50x40x30' },
                    ].map((s) => (
                      <button
                        key={s.label}
                        type="button"
                        className={`v2-box-size-btn ${boxCreateSize === s.value ? 'active' : ''}`}
                        onClick={() => setBoxCreateSize(s.value)}
                      >
                        <span className="v2-box-size-btn-label">{s.label}</span>
                        <span className="v2-box-size-btn-dim">{s.value.replace(/x/g, '×')}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="v2-box-modal-foot">
                <button type="button" className="v2-box-btn-ghost" onClick={closeBoxCreate}>{t('exportProduct.box.cancel')}</button>
                <button type="button" className="v2-box-btn-primary" onClick={handleBoxCreate} disabled={!canCreate}>
                  {canCreate ? t('exportProduct.box.createWithCode', { code: previewCode }) : t('exportProduct.box.create')}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ============================================================ */}
      {/* 박스 선택 모달 — 타입별 섹션(배지) + 박스 카드 + [+] 새 박스     */}
      {/*   태블릿 기준으로 넓게, 카드는 📦 / 박스명 / 크기                 */}
      {/* ============================================================ */}
      {showBoxSelectModal && (
        <div className="v2-export-box-modal-overlay" onClick={() => setShowBoxSelectModal(false)}>
          <div className="v2-box-modal v2-box-modal--select" onClick={(e) => e.stopPropagation()}>
            <div className="v2-box-modal-head">
              <h3>{t('exportProduct.box.selectTitle')} <span className="v2-box-modal-sub">{boxPrefix} · {t('exportProduct.box.packingCount', { count: availableBoxes.length })}</span></h3>
              <button type="button" className="v2-box-modal-close" onClick={() => setShowBoxSelectModal(false)} aria-label={t('exportProduct.box.close')}>✕</button>
            </div>

            <div className="v2-box-select-body">
              {BOX_TYPES.map((type) => {
                const boxes = availableBoxes.filter((b) => b.type === type);
                const meta = BOX_TYPE_META[type];
                return (
                  <section key={type} className={`v2-box-section ${boxes.length === 0 ? 'is-empty' : ''}`}>
                    <header className="v2-box-section-head">
                      <span className={`size-badge v2-box-section-badge ${meta.badgeClass}`}>{type}</span>
                      <span className="v2-box-section-label">{t(meta.labelKey)}</span>
                      <span className="v2-box-section-count">{t('exportProduct.box.count', { count: boxes.length })}</span>
                    </header>
                    <div className="v2-box-grid">
                      {boxes.map((box) => {
                        const isActive = activeBoxInfo?.id === box.id;
                        return (
                          <button
                            key={box.id}
                            type="button"
                            className={`v2-box-card is-${type} ${isActive ? 'is-active' : ''}`}
                            onClick={() => handleBoxSelect(box)}
                          >
                            <span className="v2-box-card-emoji" aria-hidden>📦</span>
                            <BoxCodeLabel code={box.box_code} className="v2-box-card-code" />
                            <span className="v2-box-card-size">{box.size || t('exportProduct.box.noSize')}</span>
                            {isActive && <span className="v2-box-card-check">{t('exportProduct.box.inUse')}</span>}
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        className={`v2-box-card v2-box-card--add is-${type}`}
                        onClick={() => openBoxCreate(type)}
                        title={t('exportProduct.box.newBoxOfType', { type })}
                      >
                        <span className="v2-box-card-add-icon">+</span>
                        <span className="v2-box-card-add-label">{t('exportProduct.box.newBox')}</span>
                      </button>
                    </div>
                  </section>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* 알림 모달 */}
      {showAlert && (
        <div className="v2-export-alert-modal">
          <div className="v2-export-alert-content">
            {alertMessage}
          </div>
        </div>
      )}

      {/* 쉽먼트 슬라이드 패널 */}
      <div className={`v2-export-history-panel ${isHistoryPanelOpen ? 'open' : ''}`}>
        <div className="v2-export-history-header">
          <h3>쉽먼트</h3>
          <button className="v2-export-history-close" onClick={() => setIsHistoryPanelOpen(false)}>
            ✕
          </button>
        </div>
        <div className="v2-export-history-content">
          {/* 쉽먼트 테이블 내용 */}
          <div className="v2-export-shipment-header" style={{ padding: '15px 20px', borderBottom: '1px solid #ddd' }}>
            <button
              className="v2-export-delete-btn"
              onClick={handleDeleteSelected}
              disabled={selectedItems.size === 0}
            >
              삭제 ({selectedItems.size})
            </button>
          </div>
          <div className="v2-export-table-board" style={{ padding: '0', margin: '0' }}>
            <table className="v2-export-table">
              <thead>
                <tr>
                  <th className="v2-export-checkbox-column">
                    <input
                      type="checkbox"
                      checked={shipmentData.length > 0 && selectedItems.size === shipmentData.length}
                      onChange={handleSelectAll}
                      disabled={shipmentData.length === 0}
                    />
                  </th>
                  <th>박스번호</th>
                  <th className="v2-export-order-number-column">주문번호</th>
                  <th className="v2-export-product-name-column">상품정보</th>
                  <th>준비</th>
                  <th>스캔</th>
                  <th>전체</th>
                </tr>
              </thead>
              <tbody>
                {shipmentData.length === 0 ? (
                  <tr><td colSpan={7} className="v2-export-empty-data">데이터 없음</td></tr>
                ) : (
                  // 역순으로 표시 (최신 스캔이 위에 오도록)
                  [...shipmentData].reverse().map((item, displayIndex) => {
                    // 원본 배열의 인덱스 계산 (체크박스와 편집을 위해 필요)
                    const originalIndex = shipmentData.length - 1 - displayIndex;
                    return (
                      <tr key={originalIndex}>
                        <td className="v2-export-checkbox-column">
                          <input
                            type="checkbox"
                            checked={selectedItems.has(originalIndex)}
                            onChange={() => handleSelectItem(originalIndex)}
                          />
                        </td>
                        <td>{item.box_number}</td>
                        <td>{item.order_number}</td>
                        <td style={{ lineHeight: '1.5' }}>
                          <div>{item.product_name}{item.option_name ? `, ${item.option_name}` : ''}</div>
                          {item.china_options && <div style={{ color: '#6b7280', fontSize: '0.85em' }}>{item.china_options}</div>}
                        </td>
                        <td>{item.available_qty}</td>
                        <td
                          className="v2-export-editable-cell"
                          onClick={() => handleQtyClick(originalIndex)}
                          style={{ cursor: 'pointer' }}
                        >
                          {editingIndex === originalIndex ? (
                            <input
                              type="number"
                              value={editingValue}
                              onChange={(e) => setEditingValue(e.target.value)}
                              onBlur={handleQtyBlur}
                              onKeyDown={handleQtyKeyDown}
                              autoFocus
                              className="v2-export-qty-input"
                            />
                          ) : (
                            <span>{item.scanned_qty}</span>
                          )}
                        </td>
                        <td>
                          {(() => {
                            const exportItem = exportItems.find((e) => e.product_no === item.order_number);
                            const dbPacked = exportItem?.packed_qty || 0;
                            const localTotal = scanHistory.filter((s) => !s.is_error && s.order_number === item.order_number).reduce((sum, s) => sum + s.scanned_qty, 0);
                            return dbPacked + localTotal;
                          })()}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* 기록 패널 오버레이 */}
      {isHistoryPanelOpen && (
        <div
          className="v2-export-history-overlay"
          onClick={() => setIsHistoryPanelOpen(false)}
        />
      )}
    </div>
  );
};

export default ExportProduct;

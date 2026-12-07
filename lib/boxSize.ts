// ============================================================
// 상자 크기 — "가로x세로x높이" (cm) 로 적는다 (ft_box_info.size · ft_wow_boxes.packed_dims)
//
//   자주 쓰는 크기 단추는 이 목록 하나를 같이 쓴다
//     · 상자 만들기 (component/BoxCreateModal.tsx — SIZE_PRESETS 로 다시 내보낸다)
//     · 쉽먼트 V2 상자 크기 수정 (app/shipment-v2/components/BoxSizeEditor.tsx)
//     · 와우출고 박스 크기 (모바일 /m/wow · PC [박스 나누기])
//   label = 세 변의 합 (창고에서 부르는 이름)
// ============================================================

export interface BoxSizePreset {
  /** 세 변의 합 (단추에 크게 보이는 이름) */
  label: string;
  /** "가로x세로x높이" */
  value: string;
}

export const BOX_SIZE_PRESETS: readonly BoxSizePreset[] = [
  { label: '150', value: '60x50x40' },
  { label: '145', value: '50x50x45' },
  { label: '120', value: '50x40x30' },
];

-- ============================================================
-- 021_wow_bag_remove.sql — 와우출고: 마대에서 박스 하나 빼기 (박스 줄의 [마대에서 빼기])
--
-- 왜
--   마대 하나에 발주서(박스) 여럿을 같이 담은 뒤, 그중 하나만 빼야 할 때가 있다 (잘못 담음 · 따로 보내야 함).
--   지금까지는
--     · 합포장 탭   : 박스를 체크하고 표 위 [합포장 취소] — 되긴 하지만 줄에 버튼이 없어 찾기 어렵다
--     · 출고준비 탭 : [출고준비 취소] → 합포장 탭으로 가서 체크 → [합포장 취소] 의 두 단계
--   → 마대에 담긴 박스 줄에서 한 번에 뺀다.
--
-- 하는 일 (새 규칙을 만들지 않고 있는 두 함수를 한 번에 묶는다 — 결과는 두 단계로 한 것과 같다)
--   1) 출고준비된 박스면 출고준비를 푼다       ft_wow_ready_set(…, false)   — 쉽먼트 작업 중이면 거절(SHIPMENT_WORK_LOCKED)
--   2) 합포장을 푼다                         ft_wow_pack_clear            — 마대 · 마킹 상자에서 그 박스만 뺀다
--        · 마대의 다른 박스는 그대로다 (출고준비된 마대면 마킹번호도 그대로)
--        · 뺀 박스가 마지막이면 빈 마대 · 빈 마킹 상자는 지운다
--   뺀 박스는 [합포장] 탭에 "아직 정하지 않은 박스" 로 남는다 → 다른 마대에 담거나 박스 그대로 출고준비
--
-- 잠금 순서는 합포장 함수들과 같다: 합포장 잠금(사업자) → 발주서 잠금 → 박스 행
-- 권한: service role 전용 (POST /api/ft/storage/wow  action=bag_remove)
-- 오류: WOW_INVALID_INPUT / WOW_BOX_NOT_FOUND / WOW_BOX_SHIPPED / WOW_NOT_IN_BAG (마대에 담기지 않은 박스)
--       SHIPMENT_WORK_LOCKED (출고준비된 박스 — 쉽먼트 작업 중)
-- 반환: { count: 뺀 박스 수, unready: 그중 출고준비를 푼 수 }
--
-- 건수 (2026-12-04): ft_wow_boxes 182 · 마대에 담긴 박스 44 (마대 3 — 모두 출고됨)
-- 적용 상태: 운영 DB(mkcxpkblohioqboemmah) 적용 (2026-12-04)
-- ============================================================

CREATE OR REPLACE FUNCTION public.ft_wow_bag_remove(
  p_wow_box_ids   uuid[],
  p_operator_name text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_ids   uuid[] := ARRAY(SELECT DISTINCT u FROM unnest(p_wow_box_ids) u WHERE u IS NOT NULL);
  v_user  uuid;
  v_ready uuid[];
BEGIN
  IF COALESCE(cardinality(v_ids), 0) = 0
     OR (SELECT count(DISTINCT user_id) FROM ft_wow_boxes WHERE id = ANY (v_ids)) <> 1 THEN
    RAISE EXCEPTION 'WOW_INVALID_INPUT';
  END IF;
  SELECT DISTINCT user_id INTO v_user FROM ft_wow_boxes WHERE id = ANY (v_ids);

  PERFORM pg_advisory_xact_lock(hashtext('ft_wow_pack:' || v_user::text));
  PERFORM ft_wow_lock_boxes(v_ids);

  -- ── 잠근 뒤 읽기: 마대에 담긴 박스만 ──
  IF EXISTS (SELECT 1 FROM ft_wow_boxes WHERE id = ANY (v_ids) AND bag_id IS NULL) THEN
    RAISE EXCEPTION 'WOW_NOT_IN_BAG';
  END IF;

  -- ── 1) 출고준비된 박스는 먼저 출고준비를 푼다 ──
  v_ready := ARRAY(SELECT id FROM ft_wow_boxes WHERE id = ANY (v_ids) AND ready_at IS NOT NULL);
  IF cardinality(v_ready) > 0 THEN
    PERFORM ft_wow_ready_set(v_ready, false, p_operator_name);
  END IF;

  -- ── 2) 합포장을 푼다 (마대 · 마킹 상자에서 뺀다) ──
  PERFORM ft_wow_pack_clear(v_ids, p_operator_name);

  RETURN jsonb_build_object('count', cardinality(v_ids), 'unready', cardinality(v_ready));
END;
$$;

REVOKE ALL ON FUNCTION public.ft_wow_bag_remove(uuid[], text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ft_wow_bag_remove(uuid[], text) TO service_role;

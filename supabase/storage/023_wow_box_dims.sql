-- ============================================================
-- 023_wow_box_dims.sql — 와우출고 박스 크기: 작업자가 실제 상자 치수(가로x세로x높이)를 적는다
--   앞 단계: supabase/storage/010_wow_flow.sql 8-b) 모바일 [박스 크기 변경] · 012_wow_cancel.sql (취소된 박스 보호)
--
-- 왜
--   지금까지는 로켓의 크기 등급(극소 · 소 · 중 · 대 · 대2) 중 하나를 고르게 했다 — 실제로 어떤 상자에 담았는지는 남지 않았다.
--   → 쉽먼트 V2 의 상자 크기(ft_box_info.size)와 같은 모양("60x50x40" · cm)으로 실제 치수를 적는다.
--     화면은 [비닐] · 자주 쓰는 치수 단추 · [직접 입력] 으로 고른다 (lib/boxSize.ts · app/storage/utils/wowBoxSize.ts).
--
-- 저장 방식
--   ft_wow_boxes.packed_dims      작업자가 적은 실제 치수. NULL = 적지 않음 (비닐이거나, 로켓이 준 등급 그대로)
--   ft_wow_boxes.packed_box_size  등급은 지금처럼 남는다 — 로켓(한국)의 화면 · 서류 · 박스 자동 배정이 등급을 쓴다.
--                                 치수를 적으면 등급은 서버가 세 변의 합으로 정해 같이 넘긴다 (등급 목록 · 기준은 지금처럼 서버가 가진다).
--   · 치수를 적은 박스는 등급도 반드시 packed_box_size 에 적는다 (로켓 등급과 같아도 NULL 로 되돌리지 않는다)
--     → 로켓이 나중에 자기 등급을 바꿔도 작업자가 적은 치수와 등급이 어긋나지 않는다 (로켓 끌어오기가 packed_box_size 로 다시 맞춘다)
--   · 박스 라벨 · 택배엑셀에 찍히는 값은 지금처럼 등급이다 → 등급이 바뀔 때만 라벨 출력 기록을 지운다 (치수만 바뀌면 그대로)
--
-- 로켓(immongRK_scan)은 바꾸지 않는다 — 로켓은 지금처럼 packed_box_size(등급)만 읽는다.
-- 박스 나누기(019 · 022)도 바꾸지 않는다 — 새 박스는 등급으로 만들어지고, 치수는 나눈 직후 서버가 이 함수로 적는다.
--
-- 건수 (2026-12-07): ft_wow_boxes 209 (packed_box_size 를 적은 박스 7)
-- 권한: 010 과 같다 (서버만 부른다 — service_role)
-- 호환: 치수 없이 부르던 호출(p_wow_box_id · p_size · p_operator_name)은 그대로 된다 (치수를 지우고 등급만 적는다)
--
-- 적용 상태: 운영 DB(mkcxpkblohioqboemmah) 적용 (2026-12-07)
--   적용할 때 자체 시험(치수 적기 · 비닐로 되돌리기 · 등급이 바뀔 때만 라벨 기록 지움 · 틀린 모양 거절 · 취소된 박스 거절 → 전부 되돌림)을 같이 돌렸다
-- ============================================================

-- ============================================================
-- 1) 치수 칸
-- ============================================================
ALTER TABLE public.ft_wow_boxes
  ADD COLUMN IF NOT EXISTS packed_dims text;

COMMENT ON COLUMN public.ft_wow_boxes.packed_dims IS
  '작업자가 적은 실제 상자 치수 "가로x세로x높이" (cm · ft_box_info.size 와 같은 모양). NULL = 적지 않음 (비닐이거나 로켓이 준 등급 그대로). 적었으면 packed_box_size 에 그 등급이 같이 있다';

-- 모양: 1~999 숫자 셋을 x 로 이은 것 · 치수가 있으면 등급도 있다
ALTER TABLE public.ft_wow_boxes DROP CONSTRAINT IF EXISTS ft_wow_boxes_packed_dims_chk;
ALTER TABLE public.ft_wow_boxes
  ADD CONSTRAINT ft_wow_boxes_packed_dims_chk
  CHECK (packed_dims IS NULL
         OR (packed_dims ~ '^[1-9][0-9]{0,2}x[1-9][0-9]{0,2}x[1-9][0-9]{0,2}$' AND packed_box_size IS NOT NULL));

-- ============================================================
-- 2) 취소된 박스 보호 — 012 의 트리거 함수에 치수 칸을 더한다 (취소된 박스는 치수도 바뀌지 않는다)
-- ============================================================
CREATE OR REPLACE FUNCTION public.ft_wow_cancelled_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF (NEW.cancelled_at, NEW.work_started_at, NEW.picked_at, NEW.packed_box_size, NEW.packed_dims, NEW.ship_seq, NEW.attached_at,
      NEW.packed_at, NEW.bag_id, NEW.ready_at, NEW.box_info_id)
     IS DISTINCT FROM
     (OLD.cancelled_at, OLD.work_started_at, OLD.picked_at, OLD.packed_box_size, OLD.packed_dims, OLD.ship_seq, OLD.attached_at,
      OLD.packed_at, OLD.bag_id, OLD.ready_at, OLD.box_info_id) THEN
    RAISE EXCEPTION 'WOW_BOX_CANCELLED';
  END IF;
  RETURN NEW;
END;
$$;

-- ============================================================
-- 3) [박스 크기 변경] — 010 의 8-b) 를 바꾼다: 등급(p_size)과 함께 실제 치수(p_dims)를 적는다
--   p_size  등급 (로켓의 크기 목록 중 하나 — 목록 검사 · 치수 → 등급 계산은 서버가 한다)
--   p_dims  실제 치수 "가로x세로x높이". NULL = 치수 없음 (비닐 · 등급만 고름) → 적혀 있던 치수를 지운다
--   돌려주는 값: prev · size (등급) · prev_dims · dims (치수) · changed (등급이나 치수가 바뀜) · relabel (등급이 바뀜 = 박스 라벨을 다시 뽑아야 함)
--   순서지정 전까지만 바꿀 수 있다 (그 뒤에는 택배엑셀 · 서류가 그 크기로 나갔다) — WOW_SIZE_LOCKED
-- ============================================================
DROP FUNCTION IF EXISTS public.ft_wow_box_size_set(uuid, text, text);

CREATE OR REPLACE FUNCTION public.ft_wow_box_size_set(
  p_wow_box_id    uuid,
  p_size          text,
  p_operator_name text DEFAULT NULL,
  p_dims          text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_box     ft_wow_boxes%ROWTYPE;
  v_size    text := NULLIF(trim(COALESCE(p_size, '')), '');
  v_dims    text := NULLIF(trim(COALESCE(p_dims, '')), '');
  v_prev    text;
  v_relabel boolean;
  v_changed boolean;
BEGIN
  IF v_size IS NULL OR (v_dims IS NOT NULL AND v_dims !~ '^[1-9][0-9]{0,2}x[1-9][0-9]{0,2}x[1-9][0-9]{0,2}$') THEN
    RAISE EXCEPTION 'WOW_INVALID_INPUT';
  END IF;
  SELECT * INTO v_box FROM ft_wow_boxes WHERE id = p_wow_box_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'WOW_BOX_NOT_FOUND';
  END IF;
  PERFORM ft_wow_lock(v_box.user_id, v_box.order_number, '{}'::uuid[]);

  SELECT * INTO v_box FROM ft_wow_boxes WHERE id = p_wow_box_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'WOW_BOX_NOT_FOUND';
  END IF;
  IF v_box.ship_seq IS NOT NULL OR v_box.ready_at IS NOT NULL THEN
    RAISE EXCEPTION 'WOW_SIZE_LOCKED';
  END IF;

  v_prev    := COALESCE(v_box.packed_box_size, v_box.box_size);
  v_relabel := v_prev IS DISTINCT FROM v_size;
  v_changed := v_relabel OR v_box.packed_dims IS DISTINCT FROM v_dims;

  IF v_changed THEN
    UPDATE ft_wow_boxes
       SET packed_box_size  = CASE WHEN v_dims IS NULL AND v_size IS NOT DISTINCT FROM box_size THEN NULL ELSE v_size END,
           packed_dims      = v_dims,
           label_printed_at = CASE WHEN v_relabel THEN NULL ELSE label_printed_at END,
           label_printed_by = CASE WHEN v_relabel THEN NULL ELSE label_printed_by END,
           updated_at       = now()
     WHERE id = p_wow_box_id;
  END IF;

  RETURN jsonb_build_object('prev', v_prev, 'size', v_size, 'prev_dims', v_box.packed_dims, 'dims', v_dims,
                            'changed', v_changed, 'relabel', v_relabel);
END;
$$;

-- ============================================================
-- 4) 권한 — 010 과 같다 (함수를 새로 만들었으므로 다시 준다)
-- ============================================================
REVOKE ALL ON FUNCTION public.ft_wow_box_size_set(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ft_wow_box_size_set(uuid, text, text, text) TO service_role;

-- ============================================================
-- 되돌리기 (필요할 때만 — 치수 기록이 사라진다)
--   DROP FUNCTION IF EXISTS public.ft_wow_box_size_set(uuid, text, text, text);
--   → 010_wow_flow.sql 의 8-b) ft_wow_box_size_set(uuid, text, text) 와 권한 · 012_wow_cancel.sql 의 ft_wow_cancelled_guard 를 다시 적용
--   ALTER TABLE public.ft_wow_boxes DROP CONSTRAINT IF EXISTS ft_wow_boxes_packed_dims_chk;
--   ALTER TABLE public.ft_wow_boxes DROP COLUMN IF EXISTS packed_dims;
-- ============================================================

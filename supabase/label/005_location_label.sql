-- ============================================================
-- 위치 라벨 (label_type = 'location') — [재고] 의 [위치라벨] 용
--
-- 재고 위치(선반 · 박스)에 붙이는 라벨도 다른 라벨과 같은 길로 뽑는다:
--   [라벨 설정] 템플릿 → 데이터 바인딩 → TSPL → QZ Tray (app/storage/utils/printLocationLabels.ts)
-- 그래서 라벨 종류에 'location' 을 더하고, 바로 쓸 수 있는 기본 템플릿을 하나 넣는다.
--
-- 1) label_templates.label_type 에 'location' 허용
-- 2) 기본 템플릿 "위치 라벨 50×70 가로" — 공용(user_ids NULL) · 기본
--    용지 · 인쇄 설정은 와우출고 박스 라벨과 같다 (50×67.5 스티커, TSPL2, 203dpi, 틈 2mm, 농도 8, 속도 1, 매 장 절단)
--    가로로 읽는 라벨이다 — 두 요소를 270° 돌려 놓았다 (용지 아래쪽에서 위로 읽는다. 마킹라벨과 같은 방향)
--      읽는 방향으로 보면 67.5 × 50:
--        위   : 위치 번호 (큰 글씨, 가운데) — 길면 한 줄에 들어가도록 글씨가 줄어든다
--        아래 : Code128 바코드 = 위치 번호 — 배치 · 이동 · 모바일(/m/putaway)이 찍는 값
--               (좁은 바 3 dots → BR-01 은 약 34mm. 11자쯤까지 라벨 안에 들어간다)
--    필드 이름은 lib/labelTypes.ts 의 LOCATION_FIELDS 와 같다 (loc_code)
--    양식은 [라벨 설정] 에서 자유롭게 고친다 — 다시 실행해도 이미 있는 템플릿은 덮어쓰지 않는다
--
-- 적용: 2026-11-30 (운영 DB mkcxpkblohioqboemmah)
-- ============================================================

alter table public.label_templates drop constraint if exists label_templates_label_type_check;
alter table public.label_templates
  add constraint label_templates_label_type_check check (label_type in ('care', 'barcode', 'box', 'location'));

insert into public.label_templates (
  name, label_type, printer_lang, width_mm, height_mm, gap_mm, dpi, density, speed,
  media, cutter, is_default, user_ids, audiences, description, layout
)
select
  '위치 라벨 50×70 가로', 'location', 'TSPL2', 50, 67.5, 2, 203, 8, 1,
  'gap', 'each', true,
  null, array['adult'],
  '库位标签 50×70 横向（库位号 + 条码）',
  $layout$[
    {"id":"loc_code","name":"위치 번호","type":"text","field":"loc_code","x_mm":5,"y_mm":3,"h_mm":18,"max_w_mm":61.5,"align":"center","v_align":"middle","size_pt":40,"min_pt":14,"bold":true,"font_family":"NanumSquare","rotate":270},
    {"id":"loc_barcode","name":"바코드 (위치 번호)","type":"barcode","field":"loc_code","symbology":"128","x_mm":27,"y_mm":3,"h_mm":18,"narrow":3,"wide":3,"max_w_mm":61.5,"align":"center","human_readable":false,"rotate":270}
  ]$layout$::jsonb
where not exists (select 1 from public.label_templates t where t.label_type = 'location');

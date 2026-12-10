-- Stage 1 only: 2027 Korean public holidays (17 original + 7 substitute dates).
-- Official 2027 calendar almanac, Korea AeroSpace Administration, 2026-06-29:
-- https://www.kasa.go.kr/prog/plcyBrf/brief/kor/sub01_01_04/view.do?plcyBrfNo=431
-- Ordinary weekends are excluded; holidays that fall on a weekend are included.
-- Keep the existing shared calendar schema, 2026 rows and academy overrides intact.
-- Existing global dates are preserved; no deletes or updates.
insert into public.olli_schedule_calendar_days
  (academy_id, session_date, day_type, name, kind, source)
values
  (null, date '2027-01-01', 'holiday', '1월 1일', 'holiday', '대한민국 2027 공휴일'),
  (null, date '2027-02-06', 'holiday', '설날 연휴', 'holiday', '대한민국 2027 공휴일'),
  (null, date '2027-02-07', 'holiday', '설날', 'holiday', '대한민국 2027 공휴일'),
  (null, date '2027-02-08', 'holiday', '설날 연휴', 'holiday', '대한민국 2027 공휴일'),
  (null, date '2027-02-09', 'holiday', '대체공휴일(설날)', 'substitute', '대한민국 2027 공휴일'),
  (null, date '2027-03-01', 'holiday', '3·1절', 'holiday', '대한민국 2027 공휴일'),
  (null, date '2027-05-01', 'holiday', '노동절', 'holiday', '대한민국 2027 공휴일'),
  (null, date '2027-05-03', 'holiday', '대체공휴일(노동절)', 'substitute', '대한민국 2027 공휴일'),
  (null, date '2027-05-05', 'holiday', '어린이날', 'holiday', '대한민국 2027 공휴일'),
  (null, date '2027-05-13', 'holiday', '부처님오신날', 'holiday', '대한민국 2027 공휴일'),
  (null, date '2027-06-06', 'holiday', '현충일', 'holiday', '대한민국 2027 공휴일'),
  (null, date '2027-07-17', 'holiday', '제헌절', 'holiday', '대한민국 2027 공휴일'),
  (null, date '2027-07-19', 'holiday', '대체공휴일(제헌절)', 'substitute', '대한민국 2027 공휴일'),
  (null, date '2027-08-15', 'holiday', '광복절', 'holiday', '대한민국 2027 공휴일'),
  (null, date '2027-08-16', 'holiday', '대체공휴일(광복절)', 'substitute', '대한민국 2027 공휴일'),
  (null, date '2027-09-14', 'holiday', '추석 연휴', 'holiday', '대한민국 2027 공휴일'),
  (null, date '2027-09-15', 'holiday', '추석', 'holiday', '대한민국 2027 공휴일'),
  (null, date '2027-09-16', 'holiday', '추석 연휴', 'holiday', '대한민국 2027 공휴일'),
  (null, date '2027-10-03', 'holiday', '개천절', 'holiday', '대한민국 2027 공휴일'),
  (null, date '2027-10-04', 'holiday', '대체공휴일(개천절)', 'substitute', '대한민국 2027 공휴일'),
  (null, date '2027-10-09', 'holiday', '한글날', 'holiday', '대한민국 2027 공휴일'),
  (null, date '2027-10-11', 'holiday', '대체공휴일(한글날)', 'substitute', '대한민국 2027 공휴일'),
  (null, date '2027-12-25', 'holiday', '기독탄신일', 'holiday', '대한민국 2027 공휴일'),
  (null, date '2027-12-27', 'holiday', '대체공휴일(기독탄신일)', 'substitute', '대한민국 2027 공휴일')
on conflict (session_date) where academy_id is null do nothing;

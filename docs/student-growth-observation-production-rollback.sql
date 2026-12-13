-- REVIEW ONLY. NOT EXECUTED. Applied migration 20261213035111 (original candidate 20261213013346).
-- Only for a verified pre-launch installation, before ANY real observation.
-- Confirm project, exact object ownership and migration identity separately.
-- Stop on any dependency mismatch; never use CASCADE.
-- Do not execute if the migration has not been applied. If it has real records,
-- this is NOT an acceptable rollback; preserve records and use a reviewed fix.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '15s';
DO $guard$
BEGIN
  IF to_regclass('public.olli_student_growth_observations') IS NULL
     OR to_regclass('private.olli_growth_observation_policy') IS NULL THEN
    RAISE EXCEPTION 'Expected new tables missing; rollback blocked';
  END IF;
  LOCK TABLE public.olli_student_growth_observations IN ACCESS EXCLUSIVE MODE;
  LOCK TABLE private.olli_growth_observation_policy IN ACCESS EXCLUSIVE MODE;
  IF EXISTS (SELECT 1 FROM public.olli_student_growth_observations) THEN
    RAISE EXCEPTION 'Observation rows exist; preserve all rows; rollback blocked';
  END IF;
  IF (SELECT count(*) FROM private.olli_growth_observation_policy) <> 1 THEN
    RAISE EXCEPTION 'Unexpected policy row count; rollback blocked';
  END IF;
END
$guard$;
DROP FUNCTION public.olli_student_growth_observation_access(text,uuid,uuid,text,integer,integer,uuid,date,text,integer,jsonb,text,bigint,date,text,text,text) RESTRICT;
DROP FUNCTION private.olli_growth_observation_eligibility_v1(public.students,date,date,text,text,text,text) RESTRICT;
DROP FUNCTION private.olli_growth_observation_queue_v1(public.students,date,date) RESTRICT;
DROP FUNCTION private.olli_growth_observation_pending_v1(public.students,date,date[]) RESTRICT;
DROP FUNCTION private.olli_growth_observation_pause_months(uuid,uuid,date,date) RESTRICT;
DROP FUNCTION private.olli_growth_observation_schedule_v1(date,text,date[]) RESTRICT;
-- Indexes, constraints and the FK's generated referential triggers are removed
-- by dropping the newly created table. No old table is dropped or truncated.
DROP TABLE public.olli_student_growth_observations RESTRICT;
DROP FUNCTION private.olli_growth_observation_answers_v1_valid(jsonb,boolean) RESTRICT;
DROP TABLE private.olli_growth_observation_policy RESTRICT;
COMMIT;
-- Migration history reconciliation requires separate review of the actual
-- recorded version. Do not delete migration history as part of this script.

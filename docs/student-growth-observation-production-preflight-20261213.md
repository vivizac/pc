# STEP 7 production preflight — STOPPED before any write (2026-12-13)

Approved target: vivizac - feedback (fvkxipjwgeyosgnfhdnx), PostgreSQL 17.6.
Candidate migration: supabase/migrations/20261213013346_student_growth_observations.sql
Git blob e1fccbd156293838db8685ba0b5c1262caad1780, source commit 9d66a8523b0f6464327426d33e6fdc3355703f8e.
No DDL/DML, fixture, new member, new session, real AI call, deploy or merge has occurred in this run. Stop condition invoked on unexpected production dependencies.

## Baseline captured by read-only queries
2026-12-13 03:43:49 UTC (12:43:49 KST).
All rows, including soft deleted: students 209; feedbacks 1672; summary_feedbacks 84; private.ai_prompt_versions 17; academies 8; academy_members 18.
No new observation/policy relations or growth observation functions found.
Existing students(id,academy_id) unique and feedbacks bigint primary key found.
Second snapshot 03:44:27 UTC: inspection events 247; tuition first registrations 205; timetable sync revisions 8.

## Stop reasons
1. Actual students triggers: private.olli_inspection_record_student_event inserts registration history, private.olli_tuition_capture_registration inserts first registration, private.olli_schedule_bump_sync_revision updates or inserts per-academy revision on insert/update/delete. Simply deleting named fixture students does not reverse these side effects. Never disable triggers or decrement existing revisions.
2. Candidate migration adds FK to students(id,academy_id), default NO ACTION, and feedbacks(id) ON DELETE SET NULL. FK adds system-generated referential integrity triggers on referenced tables and may acquire write-conflicting locks. Physical student deletion may be blocked; physical feedback deletion can clear observation links. Existing application code paths must be assessed before production installation. Read-only search did not find an existing public/private function containing a direct DELETE FROM students/feedbacks pattern; absence is not proof that all application paths are safe.
3. Policy activated_on defaults to migration day, not approved launch day. This can create prelaunch carryover eligibility after a delayed app rollout. Need explicit activation decision before application.

## Execution audit
Only BEGIN READ ONLY / SELECT / COMMIT:
- project metadata and branch migration inspection (connector reads).
- count six baseline tables, discover new relations/functions in pg_class/pg_proc, inspect dependencies in information_schema.columns, constraints and user triggers.
- read definitions for three student triggers and existing session validator.
- count three dependent tables and search public/private function definitions for direct physical DELETE patterns.
- final read-only baseline comparison to be reported separately.
No fixture IDs created or deleted. No migration history written.
The accompanying rollback SQL is a review-only new-object-only script, with empty observation table and singleton policy guards, lock timeouts and RESTRICT; it has not been run or PostgreSQL tested. If real observation rows exist, do not use it. No old object DROP, no CASCADE, no migration history removal.

## Safe options for subsequent approval
Prefer previously documented isolated DB. If production must be used, use a rollback-only single connection transaction, fully synthetic academy/account/session/student/feedback records, explicitly set positive fixture feedback ID without advancing production identity sequence, inspect ALL fixture table triggers and FK dependencies first, no transaction commit of fixture rows, no disabling triggers, and no production credentials used by browser. Uncommitted fixtures not visible across independent transactions: this cannot prove DB-06/07 real cross-connection behavior or real REST/DB-12. Those tests need an isolated DB or separate specifically approved test design. Decide rollout policy and FK impact first. Do not claim all DB tests passed merely by proving SQL compilation or permission branching. 
DB-01..12 not executed: preflight only. Existing STEP 7 offline tests are separate. STEP 8 files remain drafts. STEP 9 is not started.

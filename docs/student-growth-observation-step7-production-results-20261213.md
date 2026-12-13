# STEP 7 production database execution — 2026-12-13

Target vivizac - feedback, fvkxipjwgeyosgnfhdnx, PostgreSQL 17.6. User approved additive DDL and rollback-only fixture tests. No main merge, production deployment, model/API calls, paid execution environment, AI prompt changes, or STEP 9. Feature remains disabled.

## Applied DDL
Supabase apply_migration returned success; version 20261213035111, name student_growth_observations, one recorded statement, MD5 of statement text 41891dee8be4c24eb9b9b735e7000483. Live comparison of statements[1] with exact submitted text returned true. File renamed from pre-application candidate to actual migration version (no replay or history modification). Submitted SQL includes lock_timeout 2s and statement_timeout 30s. Existing user triggers, application RPCs, columns, and rows not deliberately altered; the two new FKs add normal PostgreSQL referential triggers on referenced tables. Both new tables have RLS enabled with no client policies; direct access revoked, service_role SELECT on observation records only, public scoped RPC accepts valid custom Olli session. Private helper EXECUTE revoked for public/anon/authenticated/service_role.

Tables:
- public.olli_student_growth_observations (0 rows)
- private.olli_growth_observation_policy (singleton=true, first_kinder_week_offset=3, activated_on=NULL)

Functions (7): private.olli_growth_observation_answers_v1_valid, private.olli_growth_observation_schedule_v1, private.olli_growth_observation_pause_months, private.olli_growth_observation_pending_v1, private.olli_growth_observation_queue_v1, private.olli_growth_observation_eligibility_v1, public.olli_student_growth_observation_access.
Indexes (6): olli_student_growth_observations_pkey, olli_growth_observation_revision_unique, olli_growth_observation_request_unique, olli_growth_observation_one_completion_idx, olli_growth_observation_one_feedback_link_idx, olli_growth_observation_policy_pkey (two explicit indexes + four PK/unique indexes).

## SQL execution log
1. Read-only baseline 03:48:11 UTC, inspect pg_class/pg_proc, constraints, table columns, grants, existing student soft-delete RPC and trigger definitions. Counts below. Transaction-local SET/SELECT/ROLLBACK probe proved one-call transaction scope.
2. Apply exact new-object Migration (20261213035111). Policy begins NULL. Read-only post-install object/grant and count verification.
3. Inspect fixture-related triggers, including realtime: private.olli_realtime_topic_for_academy creates transactional topic rows; realtime.send inserts realtime.messages; no external API invoked. Registration/tuition/schedule records and their synthetic rows are transactional. Feedbacks identity IDs supplied explicitly with OVERRIDING SYSTEM VALUE, no nextval invoked by fixture inserts. No disabling triggers.
4. First fixture transaction failed with SQLSTATE 42601 (duplicate p_feedback_target_month named argument in the QA script; not Migration syntax). Immediately stopped and queried existing counts, policy and fixture markers: all unchanged, zero residue. Corrected ONLY the duplicate argument and retried once. The failed attempt did not return fixture IDs.
5. Corrected single transaction in student-growth-observation-step7-rollback-verification.sql: BEGIN; SET LOCAL; synthetic academies/accounts/sessions/members/students; test helpers; temporarily set new policy future and past within transaction; SET LOCAL ROLE anon; test actual session RPCs; insert 3 synthetic feedbacks with explicit IDs; test link, reads, soft/hard deletion behavior on fixtures only; SELECT assertion results; ROLLBACK. 124/124 assertions returned. No fixture COMMIT. All fixture names prefix [검증] STEP7.
6. Final independent read-only postcheck (student-growth-observation-step7-postcheck.sql), 03:57:58 UTC: all known IDs absent including trigger-generated inspection, tuition, schedule and realtime topics; name-marker counts zero; policy NULL; observation count zero; 126 active non-deleted non-stat-only students checked, 126 inactive, 0 eligible, 0 pending/review.
7. Read-only migration-history check: version matches exact recorded SQL. No historical record modified. No additional DDL or DML.

## Counts (all rows including soft-deleted)
| Table | Before | After install | After rollback |
|---|---:|---:|---:|
| students | 209 | 209 | 209 |
| feedbacks | 1672 | 1672 | 1672 |
| summary_feedbacks | 84 | 84 | 84 |
| private.ai_prompt_versions | 17 | 17 | 17 |
| academies | 8 | 8 | 8 |
| academy_members | 18 | 18 | 18 |
| olli_accounts | 30 | 30 | 30 |
| olli_account_sessions | 111 | 111 | 111 |
| private.olli_inspection_student_events | 247 | 247 | 247 |
| private.olli_tuition_first_registration | 205 | 205 | 205 |
| olli_schedule_sync_revisions | 8 | 8 | 8 |

Counts are not byte-for-byte fingerprints of every production row. DDL did not update pre-existing business rows; test SQL restricted writes to synthetic IDs and new policy within rolled-back transaction. No persisted fixture rows, including first failed transaction (marker checks).

## DB-01–12
| ID | Status | Evidence / limitation |
|---|---|---|
| DB-01 | PASS for installation | Actual PG compiled and installed exact additive migration; tables/functions/indexes/RLS and pre/post counts confirmed. No comprehensive pre/post schema fingerprint of every old object. |
| DB-02 | PASS for tested cases | 15/59 IDs, required/missing, unknown, empty/mixed/duplicate/wrong/single selection; invalid completion rejected. |
| DB-03 | PARTIAL | NULL/future inactivity, real helper dates/22–28/leap/pause-month calculation, kinder/elementary DUE, carryover, incomplete pause, excluded flows. Actual recorded lifecycle transition fixtures and every date permutation not tested. |
| DB-04 | PASS for tested SQL session cases | Actual role anon + Olli custom session resolver; owner/manager/teacher, same-academy correction, other draft redacted, history admin only, invalid/expired/revoked/disabled/cross-academy/student denied. No actual browser/HTTP key request. |
| DB-05 | PARTIAL | Actual anon direct SELECT denied and direct write grants absent; authenticated and service_role grant matrix read; private tables protected; real REST/HTTP and other role direct DML not exercised. |
| DB-06 | PARTIAL | Actual draft/replay/fingerprint/complete/stale conflict and uniqueness design. No two independent transactions. |
| DB-07 | PARTIAL | Actual revision correction, original preservation, stale rejection, replay refresh; no two independent transactions. |
| DB-08 | PARTIAL | Actual completion target_month, exact subsequent synthetic feedback link, reject foreign/wrong-month-and-mutation, recover/replay/duplicate link, existing feedback read. Existing insert RPC not called because identity sequence is not rolled back. Wrong month case also mismatched mutation ID; independent month rejection not isolated. |
| DB-09 | NOT TESTED | Cross-device AI execution lease not implemented; no model call; concurrent duplicate feedback inserts not tested. |
| DB-10 | PARTIAL | Existing feedback read and existing student soft-delete RPC exercised on fixtures; broader memo/CAS/schedule/UI regression still pending. |
| DB-11 | PASS for tested cases | Exact linked list, hidden soft-deleted feedback without losing link, physical synthetic feedback deletion clears links and preserves revisions, physical synthetic student deletion rejected by FK, actual soft-delete succeeds and retained observations. |
| DB-12 | NOT TESTED | Uncommitted fixtures cannot be used by independent browser/REST connections. Earlier Chromium mock tests only. |

Normal PC/mobile deletion paths: apps/pc/olli-data-student-operations.js and apps/mobile/olli-data-student-operations.js invoke student_soft_delete; both storage cores use soft_delete. Existing live RPC updates is_deleted, no physical DELETE in inspected normal paths. Test confirmed soft-delete and observation retention. Privileged hard deletes remain possible outside normal UI and new student FK blocks physical removal if referenced. Academy cascade can also be affected. Do not switch to SET NULL blindly (student_id is NOT NULL and part of revision/membership scope); if physical purge is explicitly required, design detached immutable identity snapshot or other approved archival strategy first.

## Fixture IDs (all checked absent after ROLLBACK)
- Academies (2): f657ac32-8fc0-4033-807f-3fa1a601eabe, f3655742-ca93-4618-86bc-9b75adbc19f5.
- Students (5): 2d48ee3e-ab45-4a1a-bf56-54a761dda910, 5183e17a-4758-45b3-bd40-0952a144cb83, c6a9c987-b64b-4247-b841-c8d2dfcbdab4, d3350a18-657e-4c1b-aed7-8edf3ddd5185, 5a14f681-a869-48c7-b5a0-69aeff9b789d.
- Feedbacks (3): 8000000000000000, 8000000000000001, 8000000000000002.
- Members (6): 57f29c1a-76e7-4e38-a71b-62e95b8a5492, a07f4449-1353-4182-bab4-59ca18f2874c, 92ed5c15-9221-4015-9f86-007a34e3e806, b4b8ae00-5c73-4e5a-9936-74fc75b07472, 2a2be0c6-7b5e-4942-b74a-ee1945f2fff3, d5cf7eef-caf1-42cb-9ffe-e76be436afa6.
- Accounts (6): eb3d4368-8a65-4b33-92fe-721ad775bd03, 9192350a-49a1-42db-8f2f-5f243f01b418, 5c5f2cde-b84f-4c57-8257-a7a779300407, 2300950f-b6f4-4bdc-b6bb-cac89aa769b5, 5a6467e8-8c54-4b8b-9f83-e52155fe232b, c58263c0-a074-482a-969e-7c0edc312edc.
- Sessions (8): 57342737-d571-4c40-8936-ddb9dddc6a68, 9bdf1818-46ae-406c-b13b-0ec0d2743a47, a4e0e332-11de-4a18-a4c0-b1846838871f, 7a0b10a5-3eb6-41bd-8c05-5b56669c07d9, 714c1765-0088-4f20-9b24-6af7420b1378, 94d7e8f6-9e93-4698-a2e7-e250bc2e8cbb, 576b67ef-1628-4168-a2e3-697178d886dc, 0b39b3fe-d8e5-4c69-be11-b421007603c9.
- Observation revisions (6): 738d2f01-f0f1-44ce-9456-8e876d79ab9a, 88b481e5-e850-48d2-a649-bf7c028433f2, 5773a17a-73ea-4ea0-85bb-e9f1a04dbb3c, a67e2111-0710-4760-ab62-cd1599ae7fba, 65605fc3-c355-4a4f-b696-c18480b88821, f5dd3b6a-5075-4419-badf-89f91bd49728.

No tokens or credentials recorded. First failed transaction marker/count checks also zero.

## Remaining gates
No actual production user is eligible. Leave policy NULL. Launch activation must be a separate reviewed migration in STEP 9, not today's date or automatic app call. No STEP 9 start. Real two-connection concurrency and REST/browser integration, actual save RPC idempotency, lifecycle fixture edge cases, independent target-month mismatch, broad regression re-run and AI exactly-once concern remain. Do not represent single-transaction checks as cross-connection tests. If cleanup rollback is ever required, use existing guarded rollback document only with explicit authorization and no actual observation rows; migration history reconciliation separately reviewed.

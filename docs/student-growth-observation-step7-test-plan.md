# Student growth observation — STEP 7 isolated database verification handoff

Status: **NOT EXECUTED**. The production database, production keys, main and all
Vercel deployments are out of scope. Creating any database table/RPC, including
a local test database, requires a separate approval. The browser tests use only
synthetic RPC responses; they are not PostgreSQL transaction evidence.

## Environment and permissions

Preferred: a new, disposable Supabase project (same PostgreSQL major version and
extensions as the existing deployment), disconnected from all production apps.
Alternative: a local Supabase CLI/Docker stack on an isolated machine; this can
also exercise PostgREST, custom sessions and multi-connection concurrency.
Plain isolated PostgreSQL is enough for SQL compilation, constraints and locks
but not for the full Supabase REST/session boundary. Do not use PGlite as proof
of two independent PostgreSQL connections/advisory transaction locks.

Before any DDL, obtain approval for the exact test project reference, location,
billing/cleanup ownership and source commit. Confirm it is not the production
project. Keep the test URL/key in a separate test shell, never in production
Vercel configuration, and disable jobs, webhooks, messaging and AI integrations.
Use only synthetic student/account/member/feedback records. No production data,
passwords or tokens should be copied. Use reviewed schema-only migrations or a
reviewed schema-only snapshot; audit old migrations for hard-coded project URLs,
cron, network calls, data backfills and production-specific IDs before replay.

Minimum installer rights, only in the isolated DB: a migration owner with
CREATE on the required public/private/extension schemas, ownership/REFERENCES
on fixture objects for the composite and feedback foreign keys, CREATE FUNCTION,
GRANT/REVOKE authority over new objects and permission to install pgcrypto if
not already installed. Supabase's test-project database owner is sufficient.
The installer connection is not used to prove access control. Browser tests
use only the test publishable/anon key and fake Olli account sessions through the
existing gateway; do not expose service_role or database-owner credentials.
Test with anon/authenticated REST roles, a separate service_role read test,
owner/manager/teacher account sessions, invalid/expired/revoked sessions,
inactive memberships, and another academy. Use two independent connections
for real concurrency; pooler session/transaction modes must not accidentally
serialize both test clients.

## Prerequisite schema (inspect before applying the candidate migration)

- public.students with id, academy_id, enrolled_at (date), division, status,
  paused_at, is_deleted, is_stat_only; unique (id, academy_id).
- public.feedbacks with id bigint, academy_id, student_id, feedback_type,
  target_month (YYYY-MM), client_mutation_id, created_at, date, content, is_deleted;
  existing unique academy/client_mutation_id and existing protected save RPC.
- public.academies (id, status, deleted_at), public.academy_members (id,
  academy_id, account_id, role, status, display_name), and the actual existing
  account/session tables plus public.olli_account_id_from_session(text).
  A fabricated always-valid session resolver is insufficient for permission tests.
- private.olli_student_lifecycle_requests with academy_id, student_id, state,
  effective_date, target_status, expected_status, expected_paused_at, applied_at,
  id and the existing lifecycle semantics; private schema; extensions.digest
  from pgcrypto in the extensions schema; anon/authenticated/service_role roles.
- The existing read-only public.olli_schedule_week(text,uuid,date) and existing
  feedback save/read RPCs for browser integration. Do not invoke the timetable
  bootstrap/apply-due writer merely to check observation eligibility.
- Capture schema/privileges/index fingerprints and synthetic fixture counts
  before the candidate. Inspect candidate migration transaction/rollback; do
  not run any unrelated historical backfill against production. Set activation
  date explicitly for fixtures and test the default 4-week offset (3).

## Execution checklist (after approval only)

| ID | Independent acceptance assertion |
| --- | --- |
| DB-01 | Entire candidate migration compiles in a clean isolated baseline; only new objects are added, old table schemas, functions and rows unchanged. |
| DB-02 | V1 15 IDs, 59 base choices, 13 required, 5 single/10 multiple; reject empty arrays, invalid IDs, mixed not_observed, wrong version, overlong notes; allow missing optional and explicit not_observed. |
| DB-03 | Enrollment day 22–28, leap/month-end, 6/12/24/36, pause-month deduction, incomplete pause and rollout cutoff; compare fixture dates to expected values. |
| DB-04 | Same-academy active owner, manager, teacher list/correct; owner/manager audit history only; another teacher draft redacted; cross-academy/student mismatch, inactive member and invalid/expired/revoked session denied. |
| DB-05 | Direct anon/authenticated/service_role INSERT/UPDATE/DELETE rejected; service_role SELECT intentional; permitted RPC calls checked through actual REST with test anon/publishable key and valid Olli session. |
| DB-06 | Draft save -> replay -> complete; two independent transactions same milestone/revision, one commits, one conflict; immutable first completion and request UUID replay, divergent reuse denied. |
| DB-07 | Two independent transactions correcting same completed revision, first wins, second conflict; correction keeps prior rows, observer and linked feedback. Retry after response loss returns same revision, not extra row. |
| DB-08 | Existing feedback saved after observation, exact client_mutation_id and actual server ID; link only after committed feedback; reject unrelated student/academy/type/month/old row; duplicate link idempotent; recover lost link without regeneration. |
| DB-09 | Two completed-observation retries before a feedback row exists can still duplicate AI invocation (no cross-device server AI lease in current design). Verify duplicate feedback rows are prevented by existing index, quantify remaining duplicate AI risk; do not claim exactly-once AI. |
| DB-10 | Existing target_month saves and ordinary feedback / observation memo CAS, pending, blocked, read-only, offline/reconnect, academy switch and old data unaffected; compare baseline definitions/counts. |
| DB-11 | Five-period list, redacted draft, missing/deleted feedback, target-month correction mismatch; soft deletion retains link, physical deletion currently clears FK link via ON DELETE SET NULL; verify observation and revision records survive. |
| DB-12 | Two browsers against the test Supabase REST gateway with fake data and mocked AI; no production service calls. Verify UI failures, pending recovery and scoped cleanup. |

For DB-06/07 run both transactions with distinct connection/session IDs and a
barrier before commit; assert lock waits and final rows from a third connection.
For replay verify identical request UUID and fingerprint; for mismatched retry
change one payload field. Record SQLSTATE, RPC code, row counts/revisions and
constraint names, never actual child data or tokens.

## Evidence / release gate

Retain exact commit, PG version, project reference (not secrets), migration log,
schema diff, each assertion and actual result, two-connection race transcript,
REST permission matrix and rollback/cleanup checklist. Verify baseline and
candidate without touching production. Existing regression failures need triage,
not deletion/skip to manufacture green results. If any data loss, permission
leak, duplicate completed row or new regression occurs, do not merge or deploy.
Stop after the approved test-project run; STEP 8 and STEP 9 remain separate.


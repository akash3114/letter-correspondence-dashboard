-- Append-only enforcement for history tables (AmountRevision, WorkflowEvent,
-- WorkflowStageDecision, WorkflowRoutingEvent, AuditEvent). This is a DBA
-- script, NOT a Prisma migration: it is intentionally
-- not part of prisma/migrations and must be applied after migrations by a
-- superuser/table owner in each environment. Safe to re-run.
--
-- Production: the application must connect as `letters_app` (provision its
-- password/credentials out of band, never in this repository). That role can
-- SELECT and INSERT history rows but cannot UPDATE or DELETE them.
-- Local development: Docker/PostgreSQL uses the database owner, which is
-- intentionally unrestricted so migrations, seeds and fixtures can overwrite
-- history rows. This script does not change that owner's privileges.
--
-- The role also needs the normal CRUD grants on business tables; those are
-- managed separately by the DBA and are outside this script's scope.
--
-- Ownership and role membership matter: a role that owns these tables, or that
-- inherits from a role holding UPDATE/DELETE, can bypass table grants. The DBA
-- must keep the tables owned by the migration/DBA role and must not grant
-- letters_app a broader inherited role. Prisma migrations stay owned by the
-- migration role; this script is never run by the app entrypoint.

DO $append_only$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'letters_app') THEN
    CREATE ROLE letters_app LOGIN;
  END IF;
END
$append_only$;

GRANT USAGE ON SCHEMA public TO letters_app;

-- Clear stale direct grants first so this script always leaves exactly the
-- intended privilege set, even if a previous DBA granted ALL on these tables.
REVOKE ALL PRIVILEGES ON TABLE
  "AmountRevision",
  "WorkflowEvent",
  "WorkflowStageDecision",
  "WorkflowRoutingEvent",
  "AuditEvent"
FROM letters_app;

-- PUBLIC grants would be inherited by letters_app, so deny DML there too.
-- This is idempotent and does not affect business tables.
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE
  "AmountRevision",
  "WorkflowEvent",
  "WorkflowStageDecision",
  "WorkflowRoutingEvent",
  "AuditEvent"
FROM PUBLIC;

GRANT SELECT, INSERT ON TABLE
  "AmountRevision",
  "WorkflowEvent",
  "WorkflowStageDecision",
  "WorkflowRoutingEvent",
  "AuditEvent"
TO letters_app;

-- Explicit, idempotent re-affirmation of the append-only rule. TRUNCATE is
-- included for completeness even though it normally requires ownership.
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE
  "AmountRevision",
  "WorkflowEvent",
  "WorkflowStageDecision",
  "WorkflowRoutingEvent",
  "AuditEvent"
FROM letters_app;

-- Verify (optional): the app role must have INSERT/SELECT and no UPDATE/DELETE.
-- SELECT grantee, table_name, privilege_type
-- FROM information_schema.role_table_grants
-- WHERE grantee = 'letters_app'
--   AND table_name IN (
--     'AmountRevision', 'WorkflowEvent', 'WorkflowStageDecision',
--     'WorkflowRoutingEvent', 'AuditEvent'
--   )
-- ORDER BY table_name, privilege_type;

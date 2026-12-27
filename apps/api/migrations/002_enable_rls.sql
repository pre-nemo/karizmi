-- Karizmi by Terakarsa — Migration 002: PostgreSQL FORCE Row-Level Security (PRD SEC-004, X12)
-- Every tenant-scoped table enforces tenant_id isolation at database level even for table owners.

DO $$
DECLARE
  tbl TEXT;
  tenant_tables TEXT[] := ARRAY[
    'classes',
    'users',
    'sessions',
    'questions',
    'exams',
    'exam_question_snapshots',
    'exam_accommodations',
    'exam_attempts',
    'attempt_answers',
    'attempt_idempotency_keys',
    'attempt_events',
    'appeals',
    'audit_logs'
  ];
BEGIN
  FOREACH tbl IN ARRAY tenant_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_%I ON %I', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_%I ON %I FOR ALL USING (tenant_id::text = current_setting(''app.current_tenant'', true)) WITH CHECK (tenant_id::text = current_setting(''app.current_tenant'', true))',
      tbl, tbl
    );
  END LOOP;
END
$$;

-- Append-only guard for audit_logs when app role exists (cannot UPDATE or DELETE audit rows)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'karizmi_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO karizmi_app;
    REVOKE UPDATE, DELETE ON TABLE audit_logs FROM karizmi_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO karizmi_app;
  END IF;
END
$$;

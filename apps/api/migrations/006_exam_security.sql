BEGIN;
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS login_failures integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS login_last_failure timestamptz,
  ADD COLUMN IF NOT EXISTS login_blocked_until timestamptz;
ALTER TABLE exam_attempts
  ADD COLUMN IF NOT EXISTS unlock_pin_failed_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS active_session_id uuid,
  ADD COLUMN IF NOT EXISTS last_telemetry_at timestamptz;
ALTER TABLE attempt_violations ADD COLUMN IF NOT EXISTS client_event_id text;
CREATE UNIQUE INDEX IF NOT EXISTS violation_once ON attempt_violations(attempt_id,client_event_id)
 WHERE client_event_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS attempts_pending_deadline ON exam_attempts(tenant_id, exam_id)
  WHERE started_at IS NOT NULL AND status IN ('AKTIF','JEDA_AMAN','TERKUNCI_PELANGGARAN');
CREATE UNIQUE INDEX IF NOT EXISTS exams_tenant_exam ON exams(tenant_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS users_tenant_user ON users(tenant_id,id);
CREATE TABLE IF NOT EXISTS exam_staff (
 tenant_id uuid NOT NULL,
 exam_id uuid NOT NULL,
 user_id uuid NOT NULL,
 PRIMARY KEY (tenant_id,exam_id,user_id),
 FOREIGN KEY (tenant_id,exam_id) REFERENCES exams(tenant_id,id) ON DELETE CASCADE,
 FOREIGN KEY (tenant_id,user_id) REFERENCES users(tenant_id,id) ON DELETE CASCADE
);
ALTER TABLE exam_staff ENABLE ROW LEVEL SECURITY;
ALTER TABLE exam_staff FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON exam_staff;
CREATE POLICY tenant_isolation ON exam_staff FOR ALL
 USING (tenant_id::text = current_setting('app.current_tenant',true))
 WITH CHECK (tenant_id::text = current_setting('app.current_tenant',true));
GRANT SELECT, INSERT, DELETE ON exam_staff TO karizmi_app;
COMMIT;

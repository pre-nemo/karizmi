-- Karizmi by Terakarsa — Migration 003: Pure-Web Exam Guard & Server-Authoritative Locking
-- Idempotent migration safe for both fresh PGlite/Postgres and existing Phase 1-3 databases.

-- 1. Institution-level Pure-Web Guard defaults & proctor unlock governance
ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS default_security_profile TEXT NOT NULL DEFAULT 'WEB_STRICT',
  ADD COLUMN IF NOT EXISTS default_web_guard_policy_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS proctor_can_unlock BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS max_proctor_unlocks INTEGER NOT NULL DEFAULT 3;

ALTER TABLE tenants
  ALTER COLUMN allowed_profiles SET DEFAULT ARRAY['WEB_STRICT', 'WEB_MODERATE', 'WEB_PRACTICE'];

UPDATE tenants
SET allowed_profiles = ARRAY['WEB_STRICT', 'WEB_MODERATE', 'WEB_PRACTICE']
WHERE allowed_profiles @> ARRAY['P1_MONITORED']::text[];

-- 2. Migrate exams.security_profile cleanly to WEB_STRICT | WEB_MODERATE | WEB_PRACTICE
DO $$
DECLARE
  con_name TEXT;
BEGIN
  FOR con_name IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    WHERE t.relname = 'exams'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%security_profile%'
  LOOP
    EXECUTE format('ALTER TABLE exams DROP CONSTRAINT IF EXISTS %I', con_name);
  END LOOP;
END
$$;

UPDATE exams
SET security_profile = CASE
  WHEN security_profile IN ('P2_SEB', 'P3_MANAGED_KIOSK') THEN 'WEB_STRICT'
  WHEN security_profile = 'P1_MONITORED' THEN 'WEB_MODERATE'
  WHEN security_profile IN ('WEB_STRICT', 'WEB_MODERATE', 'WEB_PRACTICE') THEN security_profile
  ELSE 'WEB_STRICT'
END;

ALTER TABLE exams
  ALTER COLUMN security_profile SET DEFAULT 'WEB_STRICT',
  ADD CONSTRAINT exams_security_profile_check
    CHECK (security_profile IN ('WEB_STRICT', 'WEB_MODERATE', 'WEB_PRACTICE'));

-- 3. Extend exam_attempts for server-authoritative locking & one-time 6-digit unlock PIN
DO $$
DECLARE
  con_name TEXT;
BEGIN
  FOR con_name IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    WHERE t.relname = 'exam_attempts'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE exam_attempts DROP CONSTRAINT IF EXISTS %I', con_name);
  END LOOP;
END
$$;

ALTER TABLE exam_attempts
  ADD CONSTRAINT exam_attempts_status_check
    CHECK (status IN (
      'TERJADWAL', 'PRA_CEK', 'DITAHAN_PRASYARAT', 'AKTIF',
      'TERKUNCI_PELANGGARAN', 'JEDA_AMAN', 'FINALISASI',
      'SELESAI', 'REKONSILIASI_TERTUNDA', 'DIBATALKAN_SAH'
    ));

ALTER TABLE exam_attempts
  ADD COLUMN IF NOT EXISTS locked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS lock_reason TEXT,
  ADD COLUMN IF NOT EXISTS lock_violation_type TEXT,
  ADD COLUMN IF NOT EXISTS violation_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS dismissed_violation_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS unlock_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS unlock_pin_hash TEXT,
  ADD COLUMN IF NOT EXISTS unlock_pin_expires_at TIMESTAMPTZ;

-- 4. Structured violation & exemption history table (FORCE RLS)
CREATE TABLE IF NOT EXISTS attempt_violations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  exam_id UUID NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  attempt_id UUID NOT NULL REFERENCES exam_attempts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  violation_type TEXT NOT NULL,
  is_exemption BOOLEAN NOT NULL DEFAULT FALSE,
  exemption_reason TEXT NOT NULL DEFAULT '',
  triggered_lock BOOLEAN NOT NULL DEFAULT FALSE,
  dismissed_as_false_positive BOOLEAN NOT NULL DEFAULT FALSE,
  dismissed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  dismissed_reason TEXT NOT NULL DEFAULT '',
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_violations_tenant_exam
  ON attempt_violations(tenant_id, exam_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_violations_tenant_attempt
  ON attempt_violations(tenant_id, attempt_id, created_at DESC);

ALTER TABLE attempt_violations ENABLE ROW LEVEL SECURITY;
ALTER TABLE attempt_violations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_attempt_violations ON attempt_violations;
CREATE POLICY tenant_isolation_attempt_violations ON attempt_violations
  FOR ALL
  USING (tenant_id::text = current_setting('app.current_tenant', true))
  WITH CHECK (tenant_id::text = current_setting('app.current_tenant', true));

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'karizmi_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE attempt_violations TO karizmi_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO karizmi_app;
  END IF;
END
$$;

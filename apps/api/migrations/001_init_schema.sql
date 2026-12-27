-- Karizmi by Terakarsa — Migration 001: Core Multi-Tenant CBT Schema (Phase 1-3)
-- Explicit SQL DDL (PRD §16.2 & §17). Uses core PostgreSQL 13+ gen_random_uuid() (no extension required).

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS tenants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'Asia/Jakarta',
  default_locale TEXT NOT NULL DEFAULT 'id',
  allowed_profiles TEXT[] NOT NULL DEFAULT ARRAY['P1_MONITORED', 'P2_SEB', 'P3_MANAGED_KIOSK'],
  retention_days INTEGER NOT NULL DEFAULT 365,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS classes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  grade_level TEXT NOT NULL,
  academic_year TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, name, academic_year)
);

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  class_id UUID REFERENCES classes(id) ON DELETE SET NULL,
  identifier TEXT NOT NULL,
  full_name TEXT NOT NULL,
  email TEXT,
  role TEXT NOT NULL CHECK (role IN ('STUDENT', 'TEACHER', 'PROCTOR', 'INSTITUTION_ADMIN', 'PLATFORM_ADMIN')),
  password_hash TEXT NOT NULL,
  is_minor BOOLEAN NOT NULL DEFAULT FALSE,
  mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  mfa_secret_enc TEXT,
  locale TEXT NOT NULL DEFAULT 'id' CHECK (locale IN ('id', 'en')),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, identifier)
);

CREATE INDEX IF NOT EXISTS idx_users_tenant_role ON users(tenant_id, role);
CREATE INDEX IF NOT EXISTS idx_users_tenant_class ON users(tenant_id, class_id);

CREATE TABLE IF NOT EXISTS sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  csrf_token TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sessions_tenant_user ON sessions(tenant_id, user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  subject TEXT NOT NULL,
  topic TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL CHECK (type IN ('MULTIPLE_CHOICE', 'MULTIPLE_SELECT', 'TRUE_FALSE', 'SHORT_ANSWER', 'ESSAY')),
  stem TEXT NOT NULL,
  image_url TEXT,
  image_alt TEXT,
  options_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  correct_option_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  accepted_answers JSONB NOT NULL DEFAULT '[]'::jsonb,
  points NUMERIC(8,2) NOT NULL DEFAULT 10,
  rubric TEXT NOT NULL DEFAULT '',
  explanation TEXT NOT NULL DEFAULT '',
  archived BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_questions_tenant_subject ON questions(tenant_id, subject) WHERE archived = FALSE;

CREATE TABLE IF NOT EXISTS exams (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  class_id UUID REFERENCES classes(id) ON DELETE SET NULL,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  subject TEXT NOT NULL,
  instructions TEXT NOT NULL DEFAULT '',
  room_code TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PUBLISHED', 'CLOSED', 'RESULTS_RELEASED')),
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes >= 5),
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  security_profile TEXT NOT NULL DEFAULT 'P1_MONITORED' CHECK (security_profile IN ('P1_MONITORED', 'P2_SEB', 'P3_MANAGED_KIOSK')),
  security_policy_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  require_proctor_approval BOOLEAN NOT NULL DEFAULT FALSE,
  randomize_questions BOOLEAN NOT NULL DEFAULT TRUE,
  randomize_options BOOLEAN NOT NULL DEFAULT TRUE,
  allow_back_navigation BOOLEAN NOT NULL DEFAULT TRUE,
  show_review_before_submit BOOLEAN NOT NULL DEFAULT TRUE,
  show_results_after_close BOOLEAN NOT NULL DEFAULT FALSE,
  grace_period_seconds INTEGER NOT NULL DEFAULT 60,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  published_at TIMESTAMPTZ,
  UNIQUE (tenant_id, room_code)
);

CREATE INDEX IF NOT EXISTS idx_exams_tenant_status ON exams(tenant_id, status, starts_at);

CREATE TABLE IF NOT EXISTS exam_question_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  exam_id UUID NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  source_question_id UUID REFERENCES questions(id) ON DELETE SET NULL,
  order_index INTEGER NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('MULTIPLE_CHOICE', 'MULTIPLE_SELECT', 'TRUE_FALSE', 'SHORT_ANSWER', 'ESSAY')),
  stem TEXT NOT NULL,
  image_url TEXT,
  image_alt TEXT,
  options_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  correct_option_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  accepted_answers JSONB NOT NULL DEFAULT '[]'::jsonb,
  points NUMERIC(8,2) NOT NULL DEFAULT 10,
  rubric TEXT NOT NULL DEFAULT '',
  explanation TEXT NOT NULL DEFAULT '',
  UNIQUE (exam_id, order_index)
);

CREATE INDEX IF NOT EXISTS idx_snapshots_tenant_exam ON exam_question_snapshots(tenant_id, exam_id);

CREATE TABLE IF NOT EXISTS exam_accommodations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  exam_id UUID NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  extra_minutes INTEGER NOT NULL DEFAULT 0 CHECK (extra_minutes >= 0),
  allow_screen_reader_mode BOOLEAN NOT NULL DEFAULT FALSE,
  notes TEXT NOT NULL DEFAULT '',
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (exam_id, user_id)
);

CREATE TABLE IF NOT EXISTS exam_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  exam_id UUID NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'TERJADWAL' CHECK (status IN (
    'TERJADWAL', 'PRA_CEK', 'DITAHAN_PRASYARAT', 'AKTIF',
    'JEDA_AMAN', 'FINALISASI', 'SELESAI', 'REKONSILIASI_TERTUNDA', 'DIBATALKAN_SAH'
  )),
  seed TEXT NOT NULL,
  active_lease_token_hash TEXT,
  lease_version INTEGER NOT NULL DEFAULT 0,
  approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  started_at TIMESTAMPTZ,
  paused_at TIMESTAMPTZ,
  total_paused_seconds INTEGER NOT NULL DEFAULT 0,
  extra_minutes INTEGER NOT NULL DEFAULT 0,
  submitted_at TIMESTAMPTZ,
  final_receipt_code TEXT UNIQUE,
  final_idempotency_key TEXT,
  last_committed_revision INTEGER NOT NULL DEFAULT 0,
  auto_score NUMERIC(10,2),
  manual_score NUMERIC(10,2),
  total_score NUMERIC(10,2),
  max_score NUMERIC(10,2),
  last_heartbeat_at TIMESTAMPTZ,
  last_security_report_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, exam_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_attempts_tenant_exam ON exam_attempts(tenant_id, exam_id, status);

CREATE TABLE IF NOT EXISTS attempt_answers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  attempt_id UUID NOT NULL REFERENCES exam_attempts(id) ON DELETE CASCADE,
  question_snapshot_id UUID NOT NULL REFERENCES exam_question_snapshots(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK (revision >= 1),
  answer_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_correct BOOLEAN,
  auto_points NUMERIC(8,2),
  manual_points NUMERIC(8,2),
  feedback TEXT NOT NULL DEFAULT '',
  graded_by UUID REFERENCES users(id) ON DELETE SET NULL,
  graded_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (attempt_id, question_snapshot_id)
);

CREATE INDEX IF NOT EXISTS idx_answers_tenant_attempt ON attempt_answers(tenant_id, attempt_id);

CREATE TABLE IF NOT EXISTS attempt_idempotency_keys (
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  attempt_id UUID NOT NULL REFERENCES exam_attempts(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  operation_type TEXT NOT NULL CHECK (operation_type IN ('SAVE_ANSWER', 'SUBMIT_FINAL')),
  payload_hash TEXT NOT NULL,
  response_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (attempt_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS attempt_events (
  id BIGSERIAL PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  exam_id UUID NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  attempt_id UUID REFERENCES exam_attempts(id) ON DELETE CASCADE,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  evidence_source TEXT NOT NULL CHECK (evidence_source IN ('SERVER_VERIFIED', 'ADMIN_CONFIG', 'CLIENT_SIGNAL', 'HUMAN_OBSERVATION')),
  message TEXT NOT NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_events_tenant_exam_id ON attempt_events(tenant_id, exam_id, id);

CREATE TABLE IF NOT EXISTS appeals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  exam_id UUID NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  attempt_id UUID NOT NULL REFERENCES exam_attempts(id) ON DELETE CASCADE,
  submitted_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('GANGGUAN_TEKNIS', 'WAKTU_UJIAN', 'TINJAUAN_NILAI', 'KEJADIAN_RUANG', 'LAINNYA')),
  statement TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'DIAJUKAN' CHECK (status IN ('DIAJUKAN', 'DITINJAU', 'DISETUJUI', 'DITOLAK')),
  decision_note TEXT NOT NULL DEFAULT '',
  adjusted_score NUMERIC(10,2),
  decided_by UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_appeals_tenant_status ON appeals(tenant_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGSERIAL PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  before_json JSONB,
  after_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_tenant_created ON audit_logs(tenant_id, created_at DESC);

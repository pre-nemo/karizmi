-- Karizmi by Terakarsa — Migration 004: Teacher Suite (7 Question Types, Collections, Participant Whitelist, Live Revisions, Announcements)
-- Idempotent transactional migration safe for fresh PGlite/Postgres and existing databases.

BEGIN;

-- 1. Reusable Question Bank Collections
CREATE TABLE IF NOT EXISTS question_collections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  subject TEXT NOT NULL DEFAULT 'Umum',
  description TEXT NOT NULL DEFAULT '',
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, name)
);

CREATE INDEX IF NOT EXISTS idx_qcollections_tenant ON question_collections(tenant_id, subject);

-- 2. Extend questions & exam_question_snapshots for 7 question types (adding MATCHING & ORDERING), collections, difficulty, tags, config_json, live versioning & bonus flag
DO $$
DECLARE
  con_name TEXT;
BEGIN
  FOR con_name IN
    SELECT c.conname FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    WHERE t.relname = 'questions' AND c.contype = 'c' AND pg_get_constraintdef(c.oid) ILIKE '%type%'
  LOOP
    EXECUTE format('ALTER TABLE questions DROP CONSTRAINT IF EXISTS %I', con_name);
  END LOOP;

  FOR con_name IN
    SELECT c.conname FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    WHERE t.relname = 'exam_question_snapshots' AND c.contype = 'c' AND pg_get_constraintdef(c.oid) ILIKE '%type%'
  LOOP
    EXECUTE format('ALTER TABLE exam_question_snapshots DROP CONSTRAINT IF EXISTS %I', con_name);
  END LOOP;
END
$$;

ALTER TABLE questions
  ADD CONSTRAINT questions_type_check
    CHECK (type IN ('MULTIPLE_CHOICE', 'MULTIPLE_SELECT', 'TRUE_FALSE', 'SHORT_ANSWER', 'MATCHING', 'ORDERING', 'ESSAY')),
  ADD COLUMN IF NOT EXISTS collection_id UUID REFERENCES question_collections(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS difficulty TEXT NOT NULL DEFAULT 'MEDIUM' CHECK (difficulty IN ('EASY', 'MEDIUM', 'HARD')),
  ADD COLUMN IF NOT EXISTS tags TEXT[] NOT NULL DEFAULT ARRAY[]::text[],
  ADD COLUMN IF NOT EXISTS config_json JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_questions_collection ON questions(tenant_id, collection_id) WHERE archived = FALSE;

ALTER TABLE exam_question_snapshots
  ADD CONSTRAINT exam_question_snapshots_type_check
    CHECK (type IN ('MULTIPLE_CHOICE', 'MULTIPLE_SELECT', 'TRUE_FALSE', 'SHORT_ANSWER', 'MATCHING', 'ORDERING', 'ESSAY')),
  ADD COLUMN IF NOT EXISTS difficulty TEXT NOT NULL DEFAULT 'MEDIUM',
  ADD COLUMN IF NOT EXISTS config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS is_bonus BOOLEAN NOT NULL DEFAULT FALSE;

-- 3. Live Question Revision History (audit + re-scoring traceability)
CREATE TABLE IF NOT EXISTS exam_question_revisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  exam_id UUID NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  question_snapshot_id UUID NOT NULL REFERENCES exam_question_snapshots(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  edited_by UUID REFERENCES users(id) ON DELETE SET NULL,
  reason TEXT NOT NULL,
  student_note TEXT NOT NULL DEFAULT '',
  before_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  after_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (question_snapshot_id, version)
);

CREATE INDEX IF NOT EXISTS idx_qrevisions_exam ON exam_question_revisions(tenant_id, exam_id, created_at DESC);

-- 4. Exam Participant Eligibility (ALL_STUDENTS | CLASS | SELECTED per-student whitelist)
ALTER TABLE exams
  ADD COLUMN IF NOT EXISTS eligibility_mode TEXT NOT NULL DEFAULT 'CLASS'
    CHECK (eligibility_mode IN ('ALL_STUDENTS', 'CLASS', 'SELECTED')),
  ADD COLUMN IF NOT EXISTS class_ids UUID[] NOT NULL DEFAULT ARRAY[]::uuid[];

UPDATE exams
SET eligibility_mode = CASE WHEN class_id IS NULL THEN 'ALL_STUDENTS' ELSE 'CLASS' END,
    class_ids = CASE WHEN class_id IS NOT NULL AND array_length(class_ids, 1) IS NULL THEN ARRAY[class_id] ELSE class_ids END
WHERE eligibility_mode = 'CLASS' AND array_length(class_ids, 1) IS NULL;

CREATE TABLE IF NOT EXISTS exam_participants (
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  exam_id UUID NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  added_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (exam_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_exam_participants_tenant ON exam_participants(tenant_id, exam_id);
CREATE INDEX IF NOT EXISTS idx_exam_participants_user ON exam_participants(tenant_id, user_id);

-- 5. Live Room Announcements
CREATE TABLE IF NOT EXISTS exam_announcements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  exam_id UUID NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  message TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_exam_announcements_exam ON exam_announcements(tenant_id, exam_id, created_at DESC);

-- 6. FORCE ROW LEVEL SECURITY & app role grants for all new tenant tables
DO $$
DECLARE
  tbl TEXT;
  new_tables TEXT[] := ARRAY[
    'question_collections',
    'exam_question_revisions',
    'exam_participants',
    'exam_announcements'
  ];
BEGIN
  FOREACH tbl IN ARRAY new_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_%I ON %I', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_%I ON %I FOR ALL USING (tenant_id::text = current_setting(''app.current_tenant'', true)) WITH CHECK (tenant_id::text = current_setting(''app.current_tenant'', true))',
      tbl, tbl
    );
  END LOOP;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'karizmi_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
      question_collections,
      exam_participants,
      exam_announcements
    TO karizmi_app;
    -- Append-only audit trail for live question revisions
    REVOKE UPDATE, DELETE ON TABLE exam_question_revisions FROM karizmi_app;
    GRANT SELECT, INSERT ON TABLE exam_question_revisions TO karizmi_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO karizmi_app;
  END IF;
END
$$;

COMMIT;

-- Mapel mandiri dan tautan tambahan. Bank asal di questions.collection_id tetap berlaku.
BEGIN;
CREATE TABLE IF NOT EXISTS school_subjects (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
 name_key TEXT NOT NULL,
 created_by UUID REFERENCES users(id) ON DELETE SET NULL,
 UNIQUE(tenant_id, name_key)
);

CREATE UNIQUE INDEX IF NOT EXISTS questions_tenant_question ON questions (tenant_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS collections_tenant_collection ON question_collections (tenant_id, id);
CREATE TABLE IF NOT EXISTS question_bank_links (
 tenant_id UUID NOT NULL,
 question_id UUID NOT NULL,
 collection_id UUID NOT NULL,
 PRIMARY KEY (tenant_id, question_id, collection_id),
 FOREIGN KEY (tenant_id, question_id) REFERENCES questions(tenant_id, id) ON DELETE CASCADE,
 FOREIGN KEY (tenant_id, collection_id) REFERENCES question_collections(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS links_by_bank ON question_bank_links (tenant_id, collection_id);

DO $$
DECLARE tbl TEXT;
BEGIN
 FOREACH tbl IN ARRAY ARRAY['school_subjects','question_bank_links'] LOOP
   EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
   EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
   EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', tbl);
   EXECUTE format(
     'CREATE POLICY tenant_isolation ON %I FOR ALL USING (tenant_id::text = current_setting(''app.current_tenant'', true)) WITH CHECK (tenant_id::text = current_setting(''app.current_tenant'', true))', tbl
   );
 END LOOP;
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'karizmi_app') THEN
   GRANT SELECT, INSERT ON school_subjects TO karizmi_app;
   GRANT SELECT, INSERT, DELETE ON question_bank_links TO karizmi_app;
 END IF;
END $$;
COMMIT;

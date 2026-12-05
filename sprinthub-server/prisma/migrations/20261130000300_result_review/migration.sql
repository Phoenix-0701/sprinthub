ALTER TABLE complaint_orders ADD COLUMN proposed_change JSONB;
ALTER TABLE complaint_evidences ADD COLUMN file_content BYTEA, ADD COLUMN original_name TEXT;
ALTER TABLE e_certificates ADD COLUMN pdf_content BYTEA;

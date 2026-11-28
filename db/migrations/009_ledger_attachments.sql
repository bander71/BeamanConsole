-- An expense can carry one attached invoice (a PDF or picture of it).
--
-- The file is kept in the database so it is covered by the same backups as the
-- entry. It sits in its own table so listing the ledger never loads the files;
-- ledger_entries only holds the file's name, to show which entries have one.

ALTER TABLE ledger_entries ADD COLUMN attachment_name text NOT NULL DEFAULT '';

CREATE TABLE ledger_attachments (
  entry_id      uuid PRIMARY KEY REFERENCES ledger_entries (id) ON DELETE CASCADE,
  content_type  text NOT NULL CHECK (content_type IN ('application/pdf', 'image/png', 'image/jpeg', 'image/gif', 'image/webp')),
  content       bytea NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

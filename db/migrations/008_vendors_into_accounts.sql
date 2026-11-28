-- Vendors become accounts.
--
-- * An account can now have several types, so `type` becomes the list `types`.
--   A company can be, say, both a Client and a Vendor.
-- * Every vendor becomes (or joins) an account with the Vendor type. What only a
--   vendor needs (tax, payment and bank details) moves to account_vendor_details,
--   one row per account. It stays a separate table so the general /accounts
--   endpoints can never return the encrypted columns.
-- * The vendors table is dropped.

ALTER TABLE accounts ADD COLUMN types text[] NOT NULL DEFAULT '{}';
UPDATE accounts SET types = ARRAY[type] WHERE type IS NOT NULL;
ALTER TABLE accounts DROP COLUMN type;
ALTER TABLE accounts ADD CONSTRAINT accounts_types_check CHECK (
  types <@ ARRAY['Client', 'Prospect', 'Partner', 'Vendor', 'Network', 'Community', 'Internal']::text[]);

-- The name, phone, website, mailing address and notes are the account's own.
CREATE TABLE account_vendor_details (
  account_id             uuid PRIMARY KEY REFERENCES accounts (id) ON DELETE CASCADE,
  vendor_number          integer NOT NULL UNIQUE DEFAULT nextval('vendor_number_seq'),
  legal_name             text NOT NULL DEFAULT '',   -- blank = the account name
  category               text NOT NULL DEFAULT 'Supplier' CHECK (category IN (
                           'Supplier', 'Contractor', 'Service provider', 'Professional services',
                           'Software & subscriptions', 'Utility', 'Government / tax agency', 'Other')),
  status                 text NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Inactive', 'On hold')),
  contact_name           text NOT NULL DEFAULT '',
  email                  text NOT NULL DEFAULT '',

  remit_same_as_mailing  boolean NOT NULL DEFAULT true,  -- true = pay to the account's address
  remit_street           text NOT NULL DEFAULT '',
  remit_city             text NOT NULL DEFAULT '',
  remit_state            text NOT NULL DEFAULT '',
  remit_postal_code      text NOT NULL DEFAULT '',
  remit_country          text NOT NULL DEFAULT '',

  tax_id_encrypted       text,
  tax_id_last4           text NOT NULL DEFAULT '',
  is_1099                boolean NOT NULL DEFAULT false,
  tax_form               text NOT NULL DEFAULT '' CHECK (tax_form IN ('', 'W-9', 'W-8BEN', 'W-8BEN-E', 'W-8 (other)')),
  tax_form_received      date,

  payment_terms          text NOT NULL DEFAULT 'Net 30' CHECK (payment_terms IN (
                           'Due on receipt', 'Net 10', 'Net 15', 'Net 30', 'Net 45', 'Net 60', 'Net 90')),
  payment_method         text NOT NULL DEFAULT '' CHECK (payment_method IN ('', 'ACH', 'Check', 'Card', 'Wire')),
  currency               text NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
  bank_details_encrypted text,
  bank_summary           text NOT NULL DEFAULT '',

  created_at             timestamptz NOT NULL DEFAULT now(),
  created_by             uuid REFERENCES users (id) ON DELETE SET NULL,
  updated_at             timestamptz NOT NULL DEFAULT now(),
  updated_by             uuid REFERENCES users (id) ON DELETE SET NULL
);
ALTER SEQUENCE vendor_number_seq OWNED BY account_vendor_details.vendor_number;
CREATE TRIGGER account_vendor_details_updated_at BEFORE UPDATE ON account_vendor_details
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Move each vendor. One whose legal or display name matches an account's name or
-- other names joins that account; the rest get a new account.
DO $$
DECLARE
  v        vendors%ROWTYPE;
  acct     accounts%ROWTYPE;
  acct_id  uuid;
  new_name text;
  mailing  text;
BEGIN
  FOR v IN SELECT * FROM vendors ORDER BY vendor_number LOOP
    SELECT a.id INTO acct_id FROM accounts a
    WHERE NOT EXISTS (SELECT 1 FROM account_vendor_details d WHERE d.account_id = a.id)
      AND EXISTS (SELECT 1 FROM unnest(ARRAY[a.name] || a.aliases) AS n
                  WHERE lower(btrim(n)) IN (lower(btrim(v.legal_name)), lower(NULLIF(btrim(v.display_name), ''))))
    ORDER BY (lower(btrim(a.name)) IN (lower(btrim(v.legal_name)), lower(btrim(v.display_name)))) DESC, a.created_at
    LIMIT 1;

    -- The country alone (filled in by default) isn't an address.
    mailing := CASE WHEN btrim(v.mail_street || v.mail_city || v.mail_state || v.mail_postal_code) = '' THEN '' ELSE
      concat_ws(', ', NULLIF(v.mail_street, ''), NULLIF(v.mail_city, ''),
        NULLIF(btrim(v.mail_state || ' ' || v.mail_postal_code), ''), NULLIF(v.mail_country, '')) END;

    IF acct_id IS NULL THEN
      new_name := COALESCE(NULLIF(btrim(v.display_name), ''), btrim(v.legal_name));
      IF EXISTS (SELECT 1 FROM accounts WHERE lower(name) = lower(new_name)) THEN new_name := btrim(v.legal_name); END IF;
      IF EXISTS (SELECT 1 FROM accounts WHERE lower(name) = lower(new_name)) THEN
        new_name := new_name || ' (V-' || v.vendor_number || ')';
      END IF;
      INSERT INTO accounts (name, types, phone, website, address, notes, source, date_added, created_at)
      VALUES (new_name, '{Vendor}', v.phone, v.website, mailing, v.notes, 'Vendors', v.created_at::date, v.created_at)
      RETURNING id INTO acct_id;
    ELSE
      SELECT * INTO acct FROM accounts WHERE id = acct_id;
      -- Blank account fields are filled; a value that differs is kept in the notes.
      UPDATE accounts SET
        types = CASE WHEN 'Vendor' = ANY (types) THEN types ELSE types || 'Vendor'::text END,
        phone = COALESCE(NULLIF(phone, ''), v.phone),
        website = COALESCE(NULLIF(website, ''), v.website),
        address = COALESCE(NULLIF(address, ''), mailing),
        notes = concat_ws(E'\n\n', NULLIF(notes, ''), NULLIF(v.notes, ''),
          CASE WHEN acct.phone <> '' AND v.phone <> '' AND v.phone <> acct.phone THEN 'Vendor phone: ' || v.phone END,
          CASE WHEN acct.website <> '' AND v.website <> '' AND v.website <> acct.website THEN 'Vendor website: ' || v.website END,
          CASE WHEN acct.address <> '' AND mailing <> '' AND mailing <> acct.address THEN 'Vendor mailing address: ' || mailing END)
      WHERE id = acct_id;
    END IF;

    SELECT * INTO acct FROM accounts WHERE id = acct_id;
    INSERT INTO account_vendor_details (
      account_id, vendor_number, legal_name, category, status, contact_name, email,
      remit_same_as_mailing, remit_street, remit_city, remit_state, remit_postal_code, remit_country,
      tax_id_encrypted, tax_id_last4, is_1099, tax_form, tax_form_received, payment_terms, payment_method, currency,
      bank_details_encrypted, bank_summary, created_at, created_by, updated_at, updated_by)
    VALUES (
      acct_id, v.vendor_number, CASE WHEN lower(v.legal_name) = lower(acct.name) THEN '' ELSE v.legal_name END,
      v.type, v.status, v.contact_name, v.email,
      v.remit_same_as_mailing, v.remit_street, v.remit_city, v.remit_state, v.remit_postal_code, v.remit_country,
      v.tax_id_encrypted, v.tax_id_last4, v.is_1099, v.tax_form, v.tax_form_received, v.payment_terms, v.payment_method, v.currency,
      v.bank_details_encrypted, v.bank_summary, v.created_at, v.created_by, v.updated_at, v.updated_by);
  END LOOP;
END $$;

DROP TABLE vendors;

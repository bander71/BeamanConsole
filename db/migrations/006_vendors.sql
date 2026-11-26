-- Vendors: companies and people Beaman pays (suppliers, contractors, service providers).
--
-- Vendor ID is vendor_number, a number from its own sequence (shown as V-1001).
--
-- The tax ID and bank details are never stored as plain text. The server
-- encrypts them (AES-256-GCM, src/secrets.ts) with a key kept outside the
-- database, so a copy or backup of the database alone can't read them.
-- Only a masked hint (last 4 characters, bank name) is stored in the clear for lists.
--
-- Remit-to (where payments go) can differ from the mailing/ordering address;
-- remit_same_as_mailing says to use the mailing address for both.

CREATE SEQUENCE vendor_number_seq START 1001;

CREATE TABLE vendors (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_number          integer NOT NULL UNIQUE DEFAULT nextval('vendor_number_seq'),
  legal_name             text NOT NULL CHECK (btrim(legal_name) <> ''),
  display_name           text NOT NULL DEFAULT '',
  type                   text NOT NULL DEFAULT 'Supplier' CHECK (type IN (
                           'Supplier', 'Contractor', 'Service provider', 'Professional services',
                           'Software & subscriptions', 'Utility', 'Government / tax agency', 'Other')),
  status                 text NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Inactive', 'On hold')),

  contact_name           text NOT NULL DEFAULT '',
  email                  text NOT NULL DEFAULT '',
  phone                  text NOT NULL DEFAULT '',
  website                text NOT NULL DEFAULT '',

  mail_street            text NOT NULL DEFAULT '',
  mail_city              text NOT NULL DEFAULT '',
  mail_state             text NOT NULL DEFAULT '',
  mail_postal_code       text NOT NULL DEFAULT '',
  mail_country           text NOT NULL DEFAULT 'United States',
  remit_same_as_mailing  boolean NOT NULL DEFAULT true,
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

  notes                  text NOT NULL DEFAULT '',
  created_at             timestamptz NOT NULL DEFAULT now(),
  created_by             uuid REFERENCES users (id) ON DELETE SET NULL,
  updated_at             timestamptz NOT NULL DEFAULT now(),
  updated_by             uuid REFERENCES users (id) ON DELETE SET NULL
);
ALTER SEQUENCE vendor_number_seq OWNED BY vendors.vendor_number;
CREATE UNIQUE INDEX vendors_legal_name_key ON vendors (lower(legal_name));
CREATE INDEX vendors_status_idx ON vendors (status);
CREATE TRIGGER vendors_updated_at BEFORE UPDATE ON vendors FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- The new Vendors area for the built-in roles that already exist
-- (new databases get these from DEFAULT_ROLES in src/auth/permissions.ts).
INSERT INTO role_permissions (role_id, area, can_create, can_read, can_update, can_delete)
SELECT id, 'vendors', g.c, true, g.u, g.d
FROM roles JOIN (VALUES ('Accounting', true, true, true), ('Manager', false, false, false), ('Viewer', false, false, false))
  AS g (name, c, u, d) ON g.name = roles.name
WHERE roles.built_in AND NOT roles.is_admin
ON CONFLICT (role_id, area) DO NOTHING;

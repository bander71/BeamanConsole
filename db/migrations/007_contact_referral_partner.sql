-- Marks the contacts who send business Beaman's way.
ALTER TABLE contacts ADD COLUMN referral_partner boolean NOT NULL DEFAULT false;

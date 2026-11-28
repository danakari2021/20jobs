-- Localised payment instructions per configured storefront method.
-- Kept separate because 003 may already be applied on existing databases.
ALTER TABLE storefront_settings
  ADD COLUMN IF NOT EXISTS payment_instructions jsonb NOT NULL DEFAULT '{}'::jsonb;

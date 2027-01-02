CREATE TABLE IF NOT EXISTS shops (
  shop TEXT PRIMARY KEY,
  access_token TEXT NOT NULL,
  scope TEXT NOT NULL,
  plan TEXT NOT NULL DEFAULT 'free',
  refresh_token TEXT,
  token_expires_at TIMESTAMPTZ,
  refresh_token_expires_at TIMESTAMPTZ,
  monthly_variant_count INTEGER NOT NULL DEFAULT 0,
  usage_month TEXT,
  monthly_revert_count INTEGER NOT NULL DEFAULT 0,
  revert_usage_month TEXT,
  locale_preference TEXT NOT NULL DEFAULT 'auto',
  installed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE shops ADD COLUMN IF NOT EXISTS refresh_token TEXT;
ALTER TABLE shops ADD COLUMN IF NOT EXISTS token_expires_at TIMESTAMPTZ;
ALTER TABLE shops ADD COLUMN IF NOT EXISTS refresh_token_expires_at TIMESTAMPTZ;
ALTER TABLE shops ADD COLUMN IF NOT EXISTS monthly_variant_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE shops ADD COLUMN IF NOT EXISTS usage_month TEXT;
ALTER TABLE shops ADD COLUMN IF NOT EXISTS monthly_revert_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE shops ADD COLUMN IF NOT EXISTS revert_usage_month TEXT;
ALTER TABLE shops ADD COLUMN IF NOT EXISTS locale_preference TEXT NOT NULL DEFAULT 'auto';

CREATE TABLE IF NOT EXISTS price_jobs (
  id TEXT PRIMARY KEY,
  shop TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('price', 'tags', 'flash_sale', 'market_price', 'csv_import', 'catalog', 'inventory')),
  title TEXT NOT NULL,
  rule_summary TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('applied', 'reverted')),
  affected_count INTEGER NOT NULL DEFAULT 0,
  has_snapshot BOOLEAN NOT NULL DEFAULT TRUE,
  snapshot_count INTEGER NOT NULL DEFAULT 0,
  market_meta JSONB,
  config_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reverted_at TIMESTAMPTZ
);

ALTER TABLE price_jobs ADD COLUMN IF NOT EXISTS has_snapshot BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE price_jobs ADD COLUMN IF NOT EXISTS snapshot_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE price_jobs ADD COLUMN IF NOT EXISTS market_meta JSONB;
ALTER TABLE price_jobs ADD COLUMN IF NOT EXISTS config_json JSONB;
ALTER TABLE price_jobs ADD COLUMN IF NOT EXISTS revert_lease_token TEXT;
ALTER TABLE price_jobs ADD COLUMN IF NOT EXISTS revert_lease_until TIMESTAMPTZ;
ALTER TABLE price_jobs DROP CONSTRAINT IF EXISTS price_jobs_kind_check;
ALTER TABLE price_jobs ADD CONSTRAINT price_jobs_kind_check CHECK (kind IN ('price', 'tags', 'flash_sale', 'market_price', 'csv_import', 'catalog', 'inventory'));

CREATE INDEX IF NOT EXISTS idx_price_jobs_shop_created
  ON price_jobs (shop, created_at DESC);

CREATE TABLE IF NOT EXISTS price_snapshots (
  id BIGSERIAL PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES price_jobs(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL,
  variant_id TEXT NOT NULL,
  product_title TEXT NOT NULL,
  variant_title TEXT NOT NULL,
  prev_price DOUBLE PRECISION NOT NULL,
  new_price DOUBLE PRECISION NOT NULL,
  prev_compare_at DOUBLE PRECISION,
  new_compare_at DOUBLE PRECISION,
  prev_cost DOUBLE PRECISION,
  new_cost DOUBLE PRECISION,
  prev_tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  new_tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  inventory_item_id TEXT,
  prev_market_fixed BOOLEAN,
  new_market_fixed BOOLEAN,
  prev_title TEXT,
  new_title TEXT,
  prev_status TEXT,
  new_status TEXT,
  prev_vendor TEXT,
  new_vendor TEXT,
  prev_product_type TEXT,
  new_product_type TEXT,
  location_id TEXT,
  location_name TEXT,
  prev_inventory INTEGER,
  new_inventory INTEGER
);

ALTER TABLE price_snapshots ADD COLUMN IF NOT EXISTS inventory_item_id TEXT;
ALTER TABLE price_snapshots ADD COLUMN IF NOT EXISTS prev_market_fixed BOOLEAN;
ALTER TABLE price_snapshots ADD COLUMN IF NOT EXISTS new_market_fixed BOOLEAN;
ALTER TABLE price_snapshots ADD COLUMN IF NOT EXISTS prev_title TEXT;
ALTER TABLE price_snapshots ADD COLUMN IF NOT EXISTS new_title TEXT;
ALTER TABLE price_snapshots ADD COLUMN IF NOT EXISTS prev_status TEXT;
ALTER TABLE price_snapshots ADD COLUMN IF NOT EXISTS new_status TEXT;
ALTER TABLE price_snapshots ADD COLUMN IF NOT EXISTS prev_vendor TEXT;
ALTER TABLE price_snapshots ADD COLUMN IF NOT EXISTS new_vendor TEXT;
ALTER TABLE price_snapshots ADD COLUMN IF NOT EXISTS prev_product_type TEXT;
ALTER TABLE price_snapshots ADD COLUMN IF NOT EXISTS new_product_type TEXT;
ALTER TABLE price_snapshots ADD COLUMN IF NOT EXISTS location_id TEXT;
ALTER TABLE price_snapshots ADD COLUMN IF NOT EXISTS location_name TEXT;
ALTER TABLE price_snapshots ADD COLUMN IF NOT EXISTS prev_inventory INTEGER;
ALTER TABLE price_snapshots ADD COLUMN IF NOT EXISTS new_inventory INTEGER;

CREATE INDEX IF NOT EXISTS idx_price_snapshots_job
  ON price_snapshots (job_id);

CREATE TABLE IF NOT EXISTS scheduled_sales (
  id TEXT PRIMARY KEY,
  shop TEXT NOT NULL,
  name TEXT NOT NULL,
  filter_json JSONB NOT NULL,
  rule_json JSONB NOT NULL,
  schedule_type TEXT NOT NULL DEFAULT 'once',
  timezone TEXT,
  weekly_days JSONB,
  weekly_start_time TEXT,
  weekly_end_time TEXT,
  last_triggered_window_key TEXT,
  sync_new_products BOOLEAN NOT NULL DEFAULT FALSE,
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  auto_revert BOOLEAN NOT NULL DEFAULT TRUE,
  status TEXT NOT NULL CHECK (status IN ('scheduled', 'active', 'reverted')),
  job_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE scheduled_sales ADD COLUMN IF NOT EXISTS schedule_type TEXT NOT NULL DEFAULT 'once';
ALTER TABLE scheduled_sales ADD COLUMN IF NOT EXISTS timezone TEXT;
ALTER TABLE scheduled_sales ADD COLUMN IF NOT EXISTS weekly_days JSONB;
ALTER TABLE scheduled_sales ADD COLUMN IF NOT EXISTS weekly_start_time TEXT;
ALTER TABLE scheduled_sales ADD COLUMN IF NOT EXISTS weekly_end_time TEXT;
ALTER TABLE scheduled_sales ADD COLUMN IF NOT EXISTS last_triggered_window_key TEXT;
ALTER TABLE scheduled_sales ADD COLUMN IF NOT EXISTS sync_new_products BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE scheduled_sales ADD COLUMN IF NOT EXISTS lease_token TEXT;
ALTER TABLE scheduled_sales ADD COLUMN IF NOT EXISTS lease_until TIMESTAMPTZ;
ALTER TABLE scheduled_sales ALTER COLUMN starts_at DROP NOT NULL;
ALTER TABLE scheduled_sales ALTER COLUMN ends_at DROP NOT NULL;

CREATE INDEX IF NOT EXISTS idx_scheduled_sales_due
  ON scheduled_sales (status, starts_at, ends_at);

CREATE TABLE IF NOT EXISTS omnibus_price_ledger (
  shop TEXT NOT NULL,
  variant_id TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'DEFAULT',
  product_id TEXT NOT NULL,
  title TEXT NOT NULL,
  variant_title TEXT NOT NULL,
  sku TEXT NOT NULL DEFAULT '',
  lowest_price_30d DOUBLE PRECISION,
  lowest_recorded_at TIMESTAMPTZ,
  latest_price DOUBLE PRECISION NOT NULL,
  latest_compare_at_price DOUBLE PRECISION,
  observation_count INTEGER NOT NULL DEFAULT 0,
  entries_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (shop, variant_id, currency)
);

CREATE INDEX IF NOT EXISTS idx_omnibus_ledger_shop
  ON omnibus_price_ledger (shop);

CREATE TABLE IF NOT EXISTS margin_drift_configs (
  shop TEXT PRIMARY KEY,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  min_margin_pct DOUBLE PRECISION NOT NULL DEFAULT 20,
  fee_pct DOUBLE PRECISION NOT NULL DEFAULT 2.9,
  fixed_fee DOUBLE PRECISION NOT NULL DEFAULT 0.3,
  shipping_cost DOUBLE PRECISION NOT NULL DEFAULT 0,
  cadence_hours INTEGER NOT NULL DEFAULT 24 CHECK (cadence_hours IN (6, 12, 24)),
  webhook_url TEXT,
  last_checked_at TIMESTAMPTZ,
  last_alert_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_margin_drift_configs_enabled
  ON margin_drift_configs (enabled, last_checked_at);

CREATE TABLE IF NOT EXISTS margin_drift_alerts (
  id TEXT PRIMARY KEY,
  shop TEXT NOT NULL,
  checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  loss_count INTEGER NOT NULL DEFAULT 0,
  below_floor_count INTEGER NOT NULL DEFAULT 0,
  missing_cost_count INTEGER NOT NULL DEFAULT 0,
  worst_unit_loss DOUBLE PRECISION NOT NULL DEFAULT 0,
  top_risks_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  webhook_status TEXT NOT NULL DEFAULT 'none' CHECK (webhook_status IN ('none', 'sent', 'failed', 'blocked')),
  acknowledged BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_margin_drift_alerts_shop_checked
  ON margin_drift_alerts (shop, checked_at DESC);

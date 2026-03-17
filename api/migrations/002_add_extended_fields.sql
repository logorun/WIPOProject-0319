-- Migration 002: Add extended WIPO data fields
-- 002_add_extended_fields.sql
-- Adds new data fields for enhanced trademark information

-- Add new columns to cache table for extended data fields
ALTER TABLE cache ADD COLUMN image_path TEXT;
ALTER TABLE cache ADD COLUMN image_url TEXT;
ALTER TABLE cache ADD COLUMN goods_services TEXT; -- JSON array of {class, description}
ALTER TABLE cache ADD COLUMN priority_date TEXT;
ALTER TABLE cache ADD COLUMN priority_number TEXT;
ALTER TABLE cache ADD COLUMN priority_country TEXT;
ALTER TABLE cache ADD COLUMN trademark_type TEXT; -- Word, Figurative, 3D, Sound, etc.
ALTER TABLE cache ADD COLUMN agent_name TEXT;
ALTER TABLE cache ADD COLUMN agent_country TEXT;
ALTER TABLE cache ADD COLUMN renewal_history TEXT; -- JSON array of renewal dates
ALTER TABLE cache ADD COLUMN expiry_date TEXT;
ALTER TABLE cache ADD COLUMN is_detailed BOOLEAN DEFAULT 0; -- Flag for detailed scrape

-- Add indexes for new fields
CREATE INDEX IF NOT EXISTS idx_cache_trademark_type ON cache(trademark_type);
CREATE INDEX IF NOT EXISTS idx_cache_expiry_date ON cache(expiry_date);
CREATE INDEX IF NOT EXISTS idx_cache_is_detailed ON cache(is_detailed);

-- Add columns to tasks table for detailed extraction option
ALTER TABLE tasks ADD COLUMN options TEXT; -- JSON: {detailed: boolean, includeImages: boolean}

-- Notes:
-- - goods_services: JSON array [{"class": "25", "description": "Clothing, footwear..."}]
-- - renewal_history: JSON array ["2020-01-15", "2030-01-15"]
-- - options: task-level configuration for extraction depth

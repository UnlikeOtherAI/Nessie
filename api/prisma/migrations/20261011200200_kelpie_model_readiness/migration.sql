ALTER TABLE kelpie_devices ADD COLUMN model_installed boolean NOT NULL DEFAULT false;
ALTER TABLE kelpie_devices ADD COLUMN model_capabilities text[] NOT NULL DEFAULT '{}';

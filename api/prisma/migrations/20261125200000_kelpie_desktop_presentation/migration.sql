ALTER TABLE kelpie_devices DROP CONSTRAINT kelpie_devices_lifecycle_check,
  ADD CONSTRAINT kelpie_devices_lifecycle_check CHECK (lifecycle IN ('ready','standby','paused','signed_out')),
  ADD CONSTRAINT kelpie_devices_standby_presentation CHECK (lifecycle <> 'standby' OR
    (platform IN ('macos','windows') AND 'browser.present.v1' = ANY(capabilities)));

ALTER TABLE kelpie_jobs DROP CONSTRAINT kelpie_jobs_operation_check,
  ADD CONSTRAINT kelpie_jobs_operation_check CHECK (operation IN
    ('present','control','tabs','open','navigate','snapshot','click','type','scroll','back','forward','reload','extract')),
  DROP CONSTRAINT kelpie_jobs_tab_pin,
  ADD CONSTRAINT kelpie_jobs_tab_pin CHECK (CASE WHEN operation = 'present' THEN tab_id IS NULL AND tab_version IS NULL
    ELSE operation IN ('control','tabs','open') OR (tab_id IS NOT NULL AND tab_version IS NOT NULL) END);

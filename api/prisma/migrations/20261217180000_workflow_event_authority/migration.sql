-- The same opaque UOA assurance reference used for scheduled triggers.
-- A binding cannot retroactively consume events predating a person's consent.
ALTER TABLE workflow_installations_v2 ADD COLUMN grant_origin jsonb, ADD COLUMN authorized_at timestamp(3);
ALTER TABLE workflow_bindings ADD COLUMN created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
CREATE INDEX workflow_bindings_installation_id_idx ON workflow_bindings(installation_id);

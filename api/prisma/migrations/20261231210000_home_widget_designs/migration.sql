-- The Home Screen widgets a person made on an Android phone
-- (docs/standards/home-widgets.md). An iPhone keeps them in iCloud instead.
CREATE TABLE home_widget_designs (
  user_id uuid NOT NULL,
  team_id uuid NOT NULL,
  widget_id uuid NOT NULL,
  organization_id uuid NOT NULL,
  design jsonb,
  picture_id uuid,
  picture bytea,
  changed_at timestamp(3) NOT NULL,
  expires_at timestamp(3) NOT NULL,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT home_widget_designs_pkey PRIMARY KEY (user_id, team_id, widget_id),
  CONSTRAINT home_widget_designs_organization_id_fkey FOREIGN KEY (organization_id)
    REFERENCES organizations(id) ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX home_widget_designs_organization_id_user_id_idx ON home_widget_designs(organization_id, user_id);
CREATE INDEX home_widget_designs_expires_at_idx ON home_widget_designs(expires_at);

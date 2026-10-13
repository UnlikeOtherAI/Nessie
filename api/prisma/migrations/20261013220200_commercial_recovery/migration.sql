-- Operational receipts and scheduling only. UOA remains the payment and identity authority.
ALTER TABLE organization_storage_usage ADD COLUMN measurement_retry_at TIMESTAMP(3);

CREATE TABLE commercial_work_state (
  organization_id UUID PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  next_poll_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  lease_token UUID,
  lease_until TIMESTAMP(3),
  synchronized_revision BIGINT,
  CHECK (synchronized_revision IS NULL OR synchronized_revision >= 0)
);
CREATE INDEX commercial_work_due_idx ON commercial_work_state(next_poll_at, lease_until);

CREATE TABLE commercial_delivery_receipts (
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  incident_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  recipient_sub TEXT NOT NULL,
  stage TEXT NOT NULL,
  channel TEXT NOT NULL CHECK(channel IN ('alert', 'personal_assistant')),
  receipt_id UUID NOT NULL,
  accepted_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  acknowledged_at TIMESTAMP(3),
  PRIMARY KEY (organization_id, incident_id, recipient_sub, stage, channel)
);

CREATE TABLE commercial_phone_releases (
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  incident_id TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  number_id UUID NOT NULL REFERENCES sms_numbers(id) ON DELETE RESTRICT,
  account_sid TEXT NOT NULL,
  phone_number_sid TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('dispatching', 'uncertain', 'provider_released', 'ended')),
  dispatched_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  provider_released_at TIMESTAMP(3),
  ended_at TIMESTAMP(3),
  lease_token UUID,
  lease_until TIMESTAMP(3),
  PRIMARY KEY(organization_id, incident_id),
  UNIQUE(resource_id)
);

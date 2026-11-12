CREATE TABLE uoa_provisioning_operations (
  id UUID PRIMARY KEY, organization_id UUID NOT NULL, user_id UUID NOT NULL,
  action TEXT NOT NULL, idempotency_key TEXT NOT NULL, request_digest TEXT NOT NULL,
  external_org_id TEXT, external_team_id TEXT, audit_delivered_at TIMESTAMP(3),
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX uoa_provisioning_operation_scope_key
  ON uoa_provisioning_operations(organization_id, user_id, action, idempotency_key);

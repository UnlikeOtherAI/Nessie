ALTER TABLE agents ADD COLUMN model_funding_version UUID NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE runs ADD COLUMN model_funding_version UUID, ADD COLUMN model_subscription_model TEXT;
CREATE UNIQUE INDEX model_subscriptions_organization_id_id_user_id_key ON model_subscriptions(organization_id,id,user_id);
CREATE TABLE model_subscription_agent_grants (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  agent_id UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE ON UPDATE CASCADE,
  organization_id UUID NOT NULL, scope_user_id VARCHAR(36) NOT NULL DEFAULT '',
  supplier_user_id UUID NOT NULL, subscription_id UUID NOT NULL,
  provider TEXT NOT NULL, model TEXT NOT NULL, version UUID NOT NULL DEFAULT gen_random_uuid(),
  CONSTRAINT model_subscription_agent_grants_organization_id_subscripti_fkey FOREIGN KEY (organization_id,subscription_id,supplier_user_id)
    REFERENCES model_subscriptions(organization_id,id,user_id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT model_subscription_agent_grants_organization_id_agent_id_sc_key UNIQUE(organization_id,agent_id,scope_user_id)
);
CREATE INDEX model_subscription_agent_grants_organization_id_supplier_us_idx ON model_subscription_agent_grants(organization_id,supplier_user_id);
INSERT INTO model_subscription_agent_grants(organization_id,agent_id,supplier_user_id,subscription_id,provider,model,version)
SELECT a.organization_id,a.id,s.user_id,s.id,a.provider,a.model,a.model_funding_version
FROM agents a JOIN model_subscriptions s ON a.model_subscription_id=s.id AND a.organization_id=s.organization_id
WHERE NOT a.system_managed AND a.owner_user_id=s.user_id AND a.model IS NOT NULL AND a.provider IS NOT NULL;

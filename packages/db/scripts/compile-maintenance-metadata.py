"""Compile source-captured scalar maintenance metadata and private subscription audiences."""
from reference_sql import ROOT, function_registry, lit

sql = ['-- Core35: original subscription credentials, immutable retirement sources, and content-free maintenance metadata.']
for name in ['maintenance-source-metadata.sql', 'personal-subscription-audiences.sql']:
    sql.append((ROOT/'packages/db/scripts/templates'/name).read_text())
functions = ['capture_import_staging_presence', 'capture_agent_card_maintenance_metadata',
             'capture_subscription_retirement_source', 'subscription_credential_origin_visible',
             'capture_subscription_credential_origin']
sql.append(function_registry(functions))
sql.append("SELECT security.record_table_contracts('public',ARRAY[" + ','.join(lit(t) for t in [
    'agent_cards', 'comms_customer_import_batches', 'model_subscriptions', 'model_subscription_credentials',
    'model_subscription_auth_states', 'model_subscription_vault_tombstones']) + ']);')
sql.append("SELECT security.record_table_contracts('security',ARRAY['subscription_credential_origins']);")
out = ROOT/'api/prisma/migrations/20260930103500_original_maintenance_source_metadata/migration.sql'
out.parent.mkdir(exist_ok=True)
compiled = '\n'.join(sql)+'\n'
if out.exists():
    assert out.read_text() == compiled, 'Published migration is immutable; add a correction.'
else:
    out.write_text(compiled)
print('Compiled personal subscription privacy and three fixed maintenance metadata sources.')

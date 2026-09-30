"""Logical core38, after the immutable114000 table producer, exact private epoch."""
import json
from schema_catalogue import ROOT, read_models
from reference_sql import function_registry

name = 'ModelSubscriptionModelRestriction'
table = 'model_subscription_model_restrictions'
entry = {'model': name, 'table': table, 'class': 'T', 'orgField': 'organizationId',
         'orgColumn': 'organization_id', 'teamField': 'teamId', 'teamColumn': 'team_id'}
models = read_models()
assert models[name]['table'] == table
assert {'isolationState', 'organizationId', 'teamId', 'subscriptionId', 'epoch', 'model'} <= set(models[name]['fields'])
catalogue_file = ROOT/'packages/db/scripts/isolation-catalogue.json'
catalogue = json.loads(catalogue_file.read_text())
if not any(row['model'] == name for row in catalogue):
    at = next(i for i, row in enumerate(catalogue) if row['model'] == 'ModelSubscription')+1
    catalogue.insert(at, entry)
    catalogue_file.write_text('[\n'+',\n'.join(json.dumps(row, separators=(',', ':')) for row in catalogue)+'\n]\n')
# Core39 follows its own later producer. This compiler proves only its explicit
# tranche; serving catalogue attestation still refuses either uncovered table.
pending = {'AgentTriggerMcpDependency', 'McpCredentialFailure'}
assert set(models)-{row['model'] for row in catalogue} <= pending
assert not {row['model'] for row in catalogue}-set(models)
typescript_file = ROOT/'packages/db/src/tenant-models.ts'
typescript = typescript_file.read_text()
if f'  {name}:' not in typescript:
    marker = next(line for line in typescript.splitlines(True) if line.startswith('  ModelSubscription:'))
    typescript = typescript.replace(marker, marker+'  '+name+': '+json.dumps(
        {key: value for key, value in entry.items() if key != 'model'}, separators=(',', ':'))+',\n')
    typescript_file.write_text(typescript)
sql = (ROOT/'packages/db/scripts/templates/subscription-model-restriction.sql').read_text()
sql += '\n'+function_registry(['subscription_model_restriction_visible', 'enforce_subscription_model_restriction_parent'])
sql += "\nSELECT security.record_table_contracts('public',ARRAY['model_subscription_model_restrictions','model_subscriptions']);\n"
destination = ROOT/'api/prisma/migrations/20260930114030_subscription_model_restriction_isolation/migration.sql'
destination.parent.mkdir(exist_ok=True)
if destination.exists():
    assert destination.read_text() == sql, 'Published migration is immutable; add a correction.'
else:
    destination.write_text(sql)
keys = [{'model': name, 'table': table, 'index': table+'_pkey', 'columns': ['subscription_id', 'epoch', 'model'],
         'contract': 'immutable_private_subscription_epoch_provider_model_namespace'}]
(ROOT/'packages/db/scripts/subscription-restriction-unique-index-coverage.json').write_text(json.dumps(keys, indent=2)+'\n')
print('Closed original private subscription model restrictions after their real producer.')

"""Compile exhaustive structural reference checks with metadata-only private lookups.

Published SQL is immutable. No serving role receives a lookup function, generic
table selector, owner membership or unconstrained control privilege.
"""
import json
from collections import defaultdict
from reference_sql import MODELS, PLAN, OWNERS, GRANTS, q, lit, column, val, owner, target_exists, array_exists
from reference_sql import exists_by_columns, function_registry
from polymorphic_reference_rules import compile_union
from schema_catalogue import ROOT

checks = defaultdict(list)
coverage = []
by_table = {m['table']: n for n, m in MODELS.items()}


def record(model, identifier, expression, contract):
    if expression:
        checks[model].append(expression)
    coverage.append({'id': identifier, 'model': model, 'contract': contract,
                     'validator': 'security.valid_'+MODELS[model]['table']+'_references',
                     'check': 'conjunctive_metadata' if expression else 'non_authoritative_or_other_fixed_contract'})


for edge in PLAN['owningForeignKeys']:
    source, target, contract = edge['sourceModel'], edge['targetModel'], edge['contract']
    if contract == 'retire_team_project_anchor':
        record(source, edge['id'], None, contract)
        continue
    if contract == 'retire_identity_content_asset':
        expression = val(source, edge['localFields'][0])+' IS NULL'
    elif OWNERS[source]['class'] == 'X':
        expression = 'false'
    else:
        expression = target_exists(source, target, edge['localFields'], edge['targetFields'],
                                   descriptor=contract in ('descriptor_union', 'descriptor_parent'))
    if source == 'AuditLog' and edge['field'] == 'team':
        expression = f"(r->>'chain_version'='1' OR ({expression}))"
    record(source, edge['id'], expression, contract)

for edge in PLAN['sqlOnlyForeignKeys']:
    source, target = by_table[edge['sourceTable']], by_table[edge['targetTable']]
    if edge['contract'] == 'legacy_member_projection':
        # The approved immutable FK migration already substitutes stable User.id.
        expression = target_exists(source, 'User', ['custodianUserId'])
    else:
        expression = exists_by_columns(source, target, edge['localColumns'], edge['targetColumns'])
    record(source, edge['id'], expression, edge['contract'])

union_ids = set(PLAN['polymorphicUnions'])
for reference in PLAN['undeclaredReferences']:
    source, field, contract = reference['sourceModel'], reference['field'], reference['contract']
    target = reference.get('target')
    if isinstance(target, str) and target.endswith('[]'):
        target = target[:-2]
    expression = None
    if reference['id'] in union_ids:
        expression = compile_union(reference['id'], PLAN['polymorphicUnions'][reference['id']])
    elif contract in ('scalar_content_fk', 'scalar_subject', 'real_team_binding', 'organization_binding', 'descriptor_union'):
        assert isinstance(target, str) and target in MODELS, reference['id']
        if reference['array']:
            expression = array_exists(source, field, target, descriptor=contract == 'descriptor_union')
        else:
            expression = target_exists(source, target, [field], descriptor=contract == 'descriptor_union')
    elif contract == 'array_content_refs':
        expression = array_exists(source, field, target, descriptor=True)
    elif contract == 'retired_reference':
        expression = val(source, field)+' IS NULL'
    elif contract == 'reserved_future_agent':
        # A future allocation is not an existing Agent authority. Its server-minted
        # reservation is checked by the configured-agent fixed contract below.
        expression = f"({val(source,field)} IS NULL OR {val(source,field)} ~ '^[0-9a-f-]{{36}}$')"
    record(source, reference['id'], expression, contract)

for identifier, union in PLAN['polymorphicUnions'].items():
    if not any(c['id'] == identifier for c in coverage):
        record(identifier.split('.')[0], identifier, compile_union(identifier, union), 'closed_union')

# Every content row's direct owner is a verified real Team, independently of its parents.
for model, rule in OWNERS.items():
    if 'teamColumn' in rule:
        checks[model].append(target_exists(model, 'Team', [rule['teamField']], nullable=False))
        if rule.get('teamKinds') and rule['class'] == 'M':
            # Control branches have no content owner; their fixed broker guard
            # supplies closed kind/provenance/shape. Private branches require real Team.
            checks[model][-1] = '(r->>\'data_kind\' NOT IN (' + ','.join(lit(k) for k in rule['teamKinds']) \
                + ') OR '+checks[model][-1]+')'

# Purpose-bound local assets never point into Attachment or a UOA profile.
GRANTS['local_directory_assets'].update(['id', 'organization_id', 'user_id', 'purpose'])
GRANTS['users'].update(['id', 'uoa_sub'])
GRANTS['organizations'].update(['id', 'external_org_id'])
checks['User'].append("(r->>'local_avatar_asset_id' IS NULL OR (r->>'uoa_sub' IS NULL AND EXISTS(SELECT 1 FROM public.local_directory_assets a "
                      "WHERE a.id::text=r->>'local_avatar_asset_id' AND a.user_id::text=r->>'id' AND a.purpose='local_profile')))" )
checks['Organization'].append("(r->>'local_brand_asset_id' IS NULL OR (r->>'external_org_id' IS NULL AND EXISTS(SELECT 1 FROM public.local_directory_assets a "
                              "WHERE a.id::text=r->>'local_brand_asset_id' AND a.organization_id::text=r->>'id' AND a.user_id IS NULL AND a.purpose='local_org_brand')))" )
checks['LocalDirectoryAsset'].extend([
    "EXISTS(SELECT 1 FROM public.organizations o WHERE o.id::text=r->>'organization_id' AND o.external_org_id IS NULL)",
    "((r->>'purpose'='local_org_brand' AND r->>'user_id' IS NULL) OR (r->>'purpose'='local_profile' AND EXISTS(SELECT 1 FROM public.users u "
    "WHERE u.id::text=r->>'user_id' AND u.uoa_sub IS NULL)))",
])

sql = ['''-- Fixed reference guard owner: metadata columns only, no serving membership.
DO $role$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='nessie_reference_guard_owner') THEN
  CREATE ROLE nessie_reference_guard_owner NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
 END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='nessie_reference_guard_owner' AND
   (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN
  RAISE EXCEPTION 'Unsafe reference guard role';
 END IF;
END $role$;
GRANT USAGE ON SCHEMA public,security TO nessie_reference_guard_owner;
GRANT EXECUTE ON FUNCTION security.verified_scope() TO nessie_reference_guard_owner;
''']
names = []
tables = []
for model, schema in MODELS.items():
    table = schema['table']
    validator = 'valid_'+table+'_references'
    guard = 'enforce_'+table+'_references'
    expressions = list(dict.fromkeys(checks[model]))
    sql.append(f'CREATE FUNCTION security.{validator}(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER '
               'SET search_path=pg_catalog,security AS $references$\n SELECT COALESCE('
               + (' AND\n  '.join('('+e+')' for e in expressions) if expressions else 'true') + ',false)\n$references$;')
    sql.append(f'ALTER FUNCTION security.{validator}(jsonb) OWNER TO nessie_reference_guard_owner;\n'
               f'REVOKE ALL ON FUNCTION security.{validator}(jsonb) FROM PUBLIC;')
    sql.append(f'''CREATE FUNCTION security.{guard}() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,security AS $guard$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF NOT security.{validator}(to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Scoped reference integrity refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $guard$;
ALTER FUNCTION security.{guard}() OWNER TO nessie_reference_guard_owner;
REVOKE ALL ON FUNCTION security.{guard}() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER isolation_100_references AFTER INSERT OR UPDATE ON public.{q(table)}
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.{guard}();''')
    tables.append(table)
    names.extend([validator, guard])

for table, columns in sorted(GRANTS.items()):
    assert columns <= {f['column'] for f in MODELS[by_table[table]]['fields'].values()}, table
    sql.append('GRANT SELECT('+','.join(q(c) for c in sorted(columns))+') ON public.'+q(table)+' TO nessie_reference_guard_owner;')
    sql.append('CREATE POLICY reference_metadata ON public.'+q(table)+' TO nessie_reference_guard_owner USING(true);')
sql.append(function_registry(names))
sql.append(function_registry(['verified_scope'], update=True))
sql.append("SELECT security.record_table_contracts('public',ARRAY["+','.join(lit(t) for t in tables)+']);')
destination = ROOT / 'api/prisma/migrations/20260930101600_exhaustive_reference_guard_base/migration.sql'
destination.parent.mkdir(exist_ok=True)
compiled = '\n'.join(sql)+'\n'
if destination.exists():
    assert destination.read_text() == compiled, 'Published migration is immutable; add a new migration.'
else:
    destination.write_text(compiled)
(ROOT / 'packages/db/scripts/reference-guard-coverage.json').write_text('[\n'+',\n'.join(json.dumps(c,separators=(',',':')) for c in coverage)+'\n]\n')
print(f'Compiled {len(MODELS)} fixed guards, {len(coverage)} structural reference dispositions, {len(GRANTS)} metadata-only target grants.')

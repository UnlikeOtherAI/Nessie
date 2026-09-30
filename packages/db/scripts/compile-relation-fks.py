"""Compile immutable canonical FK constraints from the approved exhaustive edge manifest.

Original existence constraints remain deferred NO ACTION to prevent cascade into
sealed legacy rows. Active scoped cascades include isolation_state as well as the
exact org/team. State/owner updates never cascade into unproven descendants.
"""
import hashlib
import json
from pathlib import Path
from schema_catalogue import ROOT, read_models

models = read_models()
plan = json.loads((ROOT / 'docs/plans/2026-09-30-team-isolation/relation-integrity-manifest.json').read_text())
ownership = {m['model']: m for m in json.loads((ROOT / 'packages/db/scripts/isolation-catalogue.json').read_text())}
by_table = {m['table']: name for name, m in models.items()}
sql = ['-- Generated from every approved owning FK; unknown structural edges fail the coverage check.']
coverage = []
indexes = set()
constraints = set()
changed = set()

def quote(value):
    return '"' + value.replace('"', '""') + '"'

def literal(value):
    return "'" + value.replace("'", "''") + "'"

def columns(values):
    return ','.join(quote(v) for v in values)

def retire_old(source, target, local, remote, replace):
    """Match by structural column tuple, never guessed constraint names."""
    sql.append(f'''DO $edge$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid='public.{source}'::regclass AND c.confrelid='public.{target}'::regclass
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.conkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.num)=ARRAY[{','.join(literal(v) for v in local)}]::text[]
 AND (SELECT array_agg(a.attname::text ORDER BY k.pos) FROM unnest(c.confkey) WITH ORDINALITY k(num,pos)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.num)=ARRAY[{','.join(literal(v) for v in remote)}]::text[] LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I',{literal(source)},item.conname);
''' + (f'''  definition := regexp_replace(definition,' ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,' ON UPDATE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
    {literal(source)},item.conname,definition);
''' if replace else '') + ' END LOOP; END $edge$;')
    changed.add(source)

edges = list(plan['owningForeignKeys'])
for edge in plan['sqlOnlyForeignKeys']:
    edges.append({**edge, 'sourceModel': by_table[edge['sourceTable']], 'targetModel': by_table[edge['targetTable']],
                  'onDelete': 'Restrict' if edge['id']=='task_sets_source_version_retention' else 'Cascade'})
assert len(edges) == 739
for edge in edges:
    source, target = edge['sourceModel'], edge['targetModel']
    src, dst = models[source], models[target]
    contract = edge['contract']
    local, remote = edge['localColumns'], edge['targetColumns']
    record = {'id': edge['id'], 'source': source, 'target': target, 'contract': contract}
    if contract == 'retire_team_project_anchor':
        assert 'projectId' not in src['fields']
        record['implementation'] = '20260930100100:sealed_inverse_anchor_then_drop'
    elif contract == 'legacy_member_projection':
        retire_old(src['table'], dst['table'], local, remote, False)
        subject = local[remote.index('user_id')]
        name = 'iso_subject_' + hashlib.sha256(edge['id'].encode()).hexdigest()[:20]
        sql.append(f'ALTER TABLE public.{quote(src["table"])} ADD CONSTRAINT {quote(name)} '
                   f'FOREIGN KEY({quote(subject)}) REFERENCES public.users(id) ON DELETE NO ACTION NOT VALID;')
        record['implementation'] = name
    elif edge['id']=='AutomaticMembershipRule.domain':
        assert ownership[target]['class']=='O' and ownership[source]['class']=='T'
        record['implementation']='typed_guard:security.enforce_automatic_membership_rules_references'
        record['correction']='exact_org_verified_control_domain_parent; target has no content/team branch'
    elif contract in ('team_fk', 'private_descriptor_parent', 'pairing_scoped_executor', 'queue_scoped_payload'):
        s, t = ownership[source], ownership[target]
        assert 'teamColumn' in s and 'teamColumn' in t, edge['id']
        key = list(zip(local, remote))
        for pair in [(s['orgColumn'], t['orgColumn']), (s['teamColumn'], t['teamColumn']),
                     ('isolation_state', 'isolation_state')]:
            existing = next((i for i, value in enumerate(key) if value[1]==pair[1]), None)
            if existing is not None:
                key[existing] = pair
            elif pair not in key:
                key.append(pair)
        local_key, target_key = [x[0] for x in key], [x[1] for x in key]
        assert len(local_key)==len(set(local_key)) and len(target_key)==len(set(target_key)), edge['id']
        digest = hashlib.sha256(json.dumps([src['table'], local_key, dst['table'], target_key]).encode()).hexdigest()[:20]
        unique = 'iso_ref_' + hashlib.sha256(json.dumps([dst['table'], target_key]).encode()).hexdigest()[:20]
        if unique not in indexes:
            sql.append(f'CREATE UNIQUE INDEX {quote(unique)} ON public.{quote(dst["table"])}({columns(target_key)});')
            indexes.add(unique); changed.add(dst['table'])
        name = 'iso_fk_' + digest
        if name not in constraints:
            retire_old(src['table'], dst['table'], local, remote, True)
            action = edge.get('onDelete', 'NoAction')
            delete = {'Cascade':'CASCADE', 'Restrict':'RESTRICT', 'SetNull':'SET NULL',
                      'PrismaDefault':'NO ACTION', 'NoAction':'NO ACTION'}.get(action)
            assert delete, edge['id']
            # SET NULL applies only to original nullable resource keys, not canonical owners.
            if action=='SetNull':
                nullable = [col for col in local if any(f['column']==col and f['nullable'] for f in src['fields'].values())
                            and col not in (s['orgColumn'],s['teamColumn'])]
                assert nullable, edge['id']
                delete += ' (' + columns(nullable) + ')'
            sql.append(f'ALTER TABLE public.{quote(src["table"])} ADD CONSTRAINT {quote(name)} '
                       f'FOREIGN KEY({columns(local_key)}) REFERENCES public.{quote(dst["table"])}({columns(target_key)}) '
                       f'ON DELETE {delete} ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;')
            constraints.add(name); changed.add(src['table'])
        record.update({'implementation':name,'local':local_key,'remote':target_key})
    else:
        # Closed descriptor/control/identity edges have their existing existence FK and a named typed guard.
        record['implementation'] = 'typed_guard:security.enforce_' + src['table'] + '_references'
    coverage.append(record)

sql.append("SELECT security.record_table_contracts('public',ARRAY[" + ','.join(literal(v) for v in sorted(changed)) + ']);')
out = ROOT / 'api/prisma/migrations/20260930101000_canonical_reference_foreign_keys'
out.mkdir(parents=True, exist_ok=True)
compiled = '\n'.join(sql)+'\n'
if (out/'migration.sql').exists():
    assert (out/'migration.sql').read_text()==compiled, 'Migration immutable; create a new migration.'
else:
    (out/'migration.sql').write_text(compiled)
target = ROOT / 'packages/db/scripts/reference-fk-coverage.json'
target.write_text('[\n'+',\n'.join(json.dumps(v,separators=(',',':')) for v in coverage)+'\n]\n')
print(f'Closed {len(coverage)} owning FK dispositions; {len(constraints)} exact owner/state constraints, {len(indexes)} target keys.')

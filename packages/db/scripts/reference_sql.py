"""Compile fixed metadata predicates; no generic serving lookup is created."""
import json
from collections import defaultdict
from schema_catalogue import ROOT, read_models

MODELS = read_models()
PLAN = json.loads((ROOT / 'docs/plans/2026-09-30-team-isolation/relation-integrity-manifest.json').read_text())
OWNERS = {m['model']: m for m in json.loads((ROOT / 'packages/db/scripts/isolation-catalogue.json').read_text())}
GRANTS = defaultdict(set)


def q(value):
    return '"' + value.replace('"', '""') + '"'


def lit(value):
    return "'" + value.replace("'", "''") + "'"


def column(model, field):
    return MODELS[model]['fields'][field]['column']


def val(model, field, row='r'):
    return f'{row}->>{lit(column(model, field))}'


def owner(model, axis, row='r'):
    key = OWNERS[model].get(axis+'Column')
    if model == 'Team' and axis == 'team':
        key = 'id'
    return f'{row}->>{lit(key)}' if key else 'NULL::text'


def target_exists(source, target, local_fields, target_fields=None, row='r', nullable=True, descriptor=False):
    """Every lookup has compiled table/columns and returns only a Boolean."""
    target_fields = target_fields or ['id']
    if target in ('OrganizationMember', 'TeamMember'):
        i = target_fields.index('userId')
        local_fields, target_fields, target = [local_fields[i]], ['id'], 'User'
    dst = MODELS[target]
    rule = OWNERS[target]
    conditions = []
    for local, remote in zip(local_fields, target_fields):
        c = column(target, remote)
        GRANTS[dst['table']].add(c)
        conditions.append(f't.{q(c)}::text={val(source, local, row)}')
    if target == 'Organization':
        conditions.append(f't.id::text={owner(source,"org",row)}')
        GRANTS[dst['table']].add('id')
    elif target == 'Team':
        conditions.extend([f't.id::text={owner(source,"team",row)}',
                           f't.organization_id::text={owner(source,"org",row)}', 'NOT t.system_managed'])
        GRANTS[dst['table']].update(['id', 'organization_id', 'system_managed'])
    elif 'teamColumn' in rule:
        org, team = rule['orgColumn'], rule['teamColumn']
        GRANTS[dst['table']].update([org, team, 'isolation_state'])
        private = f't.{q(org)}::text={owner(source,"org",row)} AND t.{q(team)}::text={owner(source,"team",row)}'
        if rule.get('teamKinds'):
            GRANTS[dst['table']].add('data_kind')
            private += ' AND t.data_kind IN (' + ','.join(lit(k) for k in rule['teamKinds']) + ')'
            if descriptor:
                GRANTS[dst['table']].add('control_provenance_digest')
                public = PLAN['immutableKinds'][target]
                trusted = ('t.data_kind IN (' + ','.join(lit(k) for k in public) + ')'
                           + ' AND t.control_provenance_digest ~ ' + lit('^[0-9a-f]{64}$')
                           + f' AND t.{q(team)} IS NULL AND (t.{q(org)} IS NULL OR t.{q(org)}::text={owner(source,"org",row)})')
                private = f'(({private}) OR ({trusted}))'
        conditions.extend(["t.isolation_state='active'", '('+private+')'])
    elif rule.get('orgColumn'):
        c = rule['orgColumn']
        GRANTS[dst['table']].add(c)
        conditions.append(f't.{q(c)}::text={owner(source,"org",row)}')
    expression = 'EXISTS(SELECT 1 FROM public.'+q(dst['table'])+' t WHERE '+' AND '.join(conditions)+')'
    if nullable:
        expression = '('+' OR '.join(val(source, x, row)+' IS NULL' for x in local_fields)+' OR '+expression+')'
    return expression


def array_exists(source, field, target, descriptor=False):
    base = val(source, field, 'r')
    expression = target_exists(source, target, [field], descriptor=descriptor, row='r', nullable=False)
    expression = expression.replace(base, "item#>>'{}'")
    c = column(source, field)
    return (f"(r->{lit(c)} IS NULL OR r->{lit(c)}='null'::jsonb OR (jsonb_typeof(r->{lit(c)})='array' "
            f"AND jsonb_array_length(r->{lit(c)})<=10000 AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r->{lit(c)}) item "
            f"WHERE jsonb_typeof(item)<>'string' OR NOT ({expression}))))")


def exists_by_columns(source, target, local_columns, target_columns, descriptor=False):
    sf = {v['column']: k for k, v in MODELS[source]['fields'].items()}
    tf = {v['column']: k for k, v in MODELS[target]['fields'].items()}
    return target_exists(source, target, [sf[c] for c in local_columns], [tf[c] for c in target_columns], descriptor=descriptor)


def function_registry(names, update=False):
    if update:
        return ("UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),"
                "privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') "
                "FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ("
                + ','.join(lit(x) for x in names) + ") AND r.schema_name=n.nspname AND r.object_name=p.proname "
                "AND r.object_kind='function' AND r.signature=p.proargtypes::text;")
    return ("INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest) "
            "SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),"
            "encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') "
            "FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN ("
            + ','.join(lit(x) for x in names) + ');')

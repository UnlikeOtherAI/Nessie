"""Compile metadata-only selectors from the reviewed sweep and graph manifests."""
import json
import re
from collections import defaultdict
from schema_catalogue import ROOT, read_models


def quote(value):
    return '"' + value.replace('"', '""') + '"'


def literal(value):
    return "'" + value.replace("'", "''") + "'"


MODELS = {m['table']: m for m in read_models().values()}
OPERATIONS = json.loads((ROOT / 'worker/src/sweeps/manifest.json').read_text())['operations']
GRAPHS = json.loads((ROOT / 'worker/src/sweeps/mechanical-graphs.json').read_text())['graphs']
GRANTS = defaultdict(set)


def columns(table):
    return {f['column'] for f in MODELS[table]['fields'].values()}


def variants():
    for operation in OPERATIONS:
        if operation['lane'] != 'team':
            continue
        primary = {**operation, 'variant': operation.get('defaultSourceVariant', 'primary')}
        yield primary
        for variant in operation.get('sourceVariants', []):
            yield {**operation, **variant, 'joins': variant.get('joins', []),
                   'targetRevisionColumns': variant.get('targetRevisionColumns', [])}


def root_columns(operation):
    result = set(operation['candidateColumns']) | set(operation.get('targetRevisionColumns', []))
    result |= set(operation['authority']['sourceFenceColumns'])
    result |= {operation['key'], 'organization_id', 'team_id', 'isolation_state'}
    predicate = re.sub(r"'(?:[^']|'')*'", '', operation['predicate'])
    result |= set(re.findall(r'\b[a-z_]+\b', predicate)) & columns(operation['table'])
    if operation['authority'].get('authorizerColumn'):
        result.add(operation['authority']['authorizerColumn'])
    for join in operation.get('joins', []):
        if '.' not in join['key']:
            result.add(join['key'])
    graph = next((g for g in GRAPHS if g['kind'] == operation['kind']
                  and g['sourceVariant'] == operation['variant']), None)
    if graph:
        for grant in graph['grants']:
            for source, key, _, _ in grant['equalityPath']:
                if source == 'root':
                    result.add(key)
        for effect in graph.get('effects', []):
            for key in ['resourceId', 'providerId', 'instancePath']:
                path = effect.get(key, '')
                if path.startswith('root.'):
                    result.add(path[5:])
            path = effect.get('refPath', '')
            match = re.match(r'^root\.([a-z_]+)', path)
            if match:
                result.add(match[1])
    assert result <= columns(operation['table']), (operation['kind'], result - columns(operation['table']))
    return result


def json_columns(fields, alias):
    return 'jsonb_build_object(' + ','.join(
        literal(c) + ',' + alias + '.' + quote(c) for c in sorted(fields)) + ')'


def owner_floor(alias):
    return (f"{alias}.isolation_state='active' AND {alias}.organization_id IS NOT NULL "
            f'AND {alias}.team_id IS NOT NULL')


def selector(operation):
    table, kind, variant = operation['table'], operation['kind'], operation['variant']
    fields = root_columns(operation)
    GRANTS[table] |= fields
    # Closed correlated predicates may inspect only their declared scalar metadata.
    # These reads never join provider/configuration bodies into the candidate envelope.
    for structural in operation.get('fixedStructuralReads', []):
        structural_table = structural['table']
        structural_fields = set(structural['columns']) | {'organization_id', 'team_id', 'isolation_state'}
        assert structural['key'] in fields, (kind, structural['key'])
        assert structural_fields <= columns(structural_table), (kind, structural_table, structural_fields)
        assert 'public.' + structural_table in operation['predicate'], (kind, structural_table)
        GRANTS[structural_table] |= structural_fields
    selected = ','.join(quote(c) for c in sorted(fields))
    ctes = [f'root AS (SELECT {selected},({operation["predicate"]}) AS due '
            f'FROM public.{quote(table)} WHERE {owner_floor(quote(table))} '
            f'AND (target_key IS NULL OR {quote(operation["key"])}::text=target_key))']
    from_clause = 'root r'
    metadata = json_columns(fields, 'r')
    due = ['r.due']
    aliases = {}
    parent_floors = []
    for index, parent in enumerate(operation.get('joins', [])):
        alias = 'p' + str(index)
        parent_table = parent['table']
        parent_fields = set(parent['columns']) | {'id', 'organization_id', 'team_id', 'isolation_state'}
        predicate = re.sub(r"'(?:[^']|'')*'", '', parent['predicate'])
        parent_fields |= set(re.findall(r'\b[a-z_]+\b', predicate)) & columns(parent_table)
        for later in operation.get('joins', [])[index + 1:]:
            if later['key'].startswith(parent_table + '.'):
                parent_fields.add(later['key'].split('.')[1])
        assert parent_fields <= columns(parent_table), (kind, parent_table, parent_fields - columns(parent_table))
        GRANTS[parent_table] |= parent_fields
        ctes.append(f'{alias}_rows AS (SELECT ' + ','.join(quote(c) for c in sorted(parent_fields))
                    + f',({parent["predicate"]}) AS due FROM public.{quote(parent_table)})')
        source_key = parent['key'].split('.')
        source = 'r.' + quote(source_key[0]) if len(source_key) == 1 else (
            aliases[source_key[0]] + '.' + quote(source_key[1]))
        from_clause += f' LEFT JOIN {alias}_rows {alias} ON {alias}.id={source}'
        aliases[parent_table] = alias
        parent_floors.append(f'({alias}.id IS NULL OR ({owner_floor(alias)} '
                             f'AND {alias}.organization_id=r.organization_id AND {alias}.team_id=r.team_id))')
        metadata += f' || jsonb_build_object({literal(parent_table)},{json_columns(parent_fields, alias)})'
        # Missing parents are eligible only for the two explicit orphan-delete operations.
        due.append(f'COALESCE({alias}.due,{str(kind in ["deleted_message_embedding", "deleted_task_embedding"]).lower()})')
    eligibility = ('r.due AND (' + ' OR '.join(due[1:]) + ')' if kind == 'deleted_task_embedding'
                   else ' AND '.join(due))
    ref = 'r.source_authority_ref' if operation['authority']['mode'] == 'configured_human' else 'NULL::uuid'
    fence = 'r.source_authority_fence' if operation['authority']['mode'] == 'configured_human' else 'NULL::text'
    base = (f"jsonb_build_object('kind',{literal(kind)},'sourceVariant',{literal(variant)},"
            f"'targetTable',{literal(table)},'targetKey',r.{quote(operation['key'])}::text,"
            "'organizationId',r.organization_id,'teamId',r.team_id,"
            f"'authorityMode',{literal(operation['authority']['mode'])},"
            f"'sourceAuthorityRef',{ref},'sourceAuthorityFence',{fence},'metadata',({metadata}))")
    floor = ' AND '.join(parent_floors) or 'true'
    if operation['authority']['mode'] == 'configured_human':
        floor += (f' AND {ref} IS NOT NULL AND {fence} IS NOT NULL AND EXISTS('
                  'SELECT 1 FROM security.source_authority_grants g WHERE g.id=' + ref
                  + ' AND security.source_authority_active(g.id,' + fence
                  + ',r.organization_id,r.team_id,g.principal_kind,g.principal_id,g.subject_version::text))')
    live = ("NOT EXISTS(SELECT 1 FROM security.sweep_claim_receipts live WHERE live.target_id=target.id "
            "AND live.settled_at IS NULL AND live.lease_expires_at>statement_timestamp())")
    return f''' IF input_kind={literal(kind)} AND input_variant={literal(variant)} THEN
  RETURN QUERY WITH {','.join(ctes)}, selected AS (
   SELECT {base} AS data FROM {from_clause} LEFT JOIN security.sweep_target_refs target
    ON target.kind={literal(kind)} AND target.source_variant={literal(variant)}
     AND target.target_table={literal(table)} AND target.target_key=r.{quote(operation['key'])}::text
     AND target.organization_id=r.organization_id AND target.team_id=r.team_id
   WHERE {floor} AND (NOT eligible OR (({eligibility}) AND {live}))
   ORDER BY target.last_claimed_at NULLS FIRST,r.{quote(operation['key'])} LIMIT {operation['maxLimit']})
   SELECT data || jsonb_build_object('revision',encode(public.digest((data->'metadata')::text,'sha256'),'hex'))
   FROM selected;
  RETURN;
 END IF;'''


def compile_selectors():
    branches = [selector(o) for o in variants()]
    sql = ['''CREATE FUNCTION security.dispatch_candidate_rows(
 input_kind text,input_variant text,target_key text,eligible boolean
) RETURNS SETOF jsonb LANGUAGE plpgsql SECURITY DEFINER VOLATILE
 SET search_path=pg_catalog,security AS $candidates$
BEGIN''', *branches, ''' RAISE EXCEPTION 'Uncompiled sweep selector' USING ERRCODE='42501';
END $candidates$;''', '''CREATE FUNCTION security.dispatch_candidate_current(kind text,variant text,target_key text)
 RETURNS jsonb LANGUAGE sql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $current$
 SELECT candidate FROM security.dispatch_candidate_rows(kind,variant,target_key,false) candidate LIMIT 1
$current$;''']
    for table, fields in sorted(GRANTS.items()):
        sql.append('GRANT SELECT(' + ','.join(quote(c) for c in sorted(fields))
                   + f') ON public.{quote(table)} TO nessie_dispatch_broker_owner;')
        sql.append(f'CREATE POLICY fixed_sweep_metadata ON public.{quote(table)} FOR SELECT '
                   f'TO nessie_dispatch_broker_owner USING({owner_floor(quote(table))});')
    return sql, sorted(GRANTS)

"""Compile complete structural private-assistant lineage, including cycles.

Serving callers get fixed per-model Boolean predicates. A NOLOGIN metadata
owner traverses compiled tables/columns only; no JSON, bodies or credentials.
UNION deduplicates typed IDs, giving cyclic provenance a finite closure.
"""
import json
from collections import defaultdict
from reference_sql import ROOT, MODELS, OWNERS, PLAN, column, lit, q, function_registry

ROOTS = {'Agent', 'Channel', 'Thread', 'Run', 'Message', 'KnowledgePage', 'KnowledgePageVersion',
         'CloudBrowserConnection', 'MailboxConnection', 'AgentBrowser'}
REVERSE = [('Channel', 'AgentBinding', 'Agent', 'channelId', 'agentId'),
           ('KnowledgePage', 'AgentCoreDocument', 'Agent', 'pageId', 'agentId'),
           ('KnowledgePage', 'PersonalAgentCoreOverlay', 'PersonalAgentCoreOverlay', 'pageId', 'id')]
EDGES = []
GRANTS = defaultdict(set)


def is_team(model):
    return model in OWNERS and 'teamColumn' in OWNERS[model]


def add(source, target, field, reference, discriminator=None, array=False):
    # Core31 proved this namespace at the Browserbase provider call site.
    # The historical audit manifest is immutable evidence, not the live graph.
    if (source, target, field) == ('CloudBrowserConnection', 'Project', 'projectId'):
        return
    if is_team(source) and is_team(target):
        EDGES.append((source, target, field, reference, discriminator, array))


for edge in PLAN['owningForeignKeys']:
    if 'id' in edge['targetFields']:
        field = edge['localFields'][edge['targetFields'].index('id')]
        add(edge['sourceModel'], edge['targetModel'], field, edge['id'])
for ref in PLAN['undeclaredReferences']:
    source, field = ref['sourceModel'], ref['field']
    union = PLAN['polymorphicUnions'].get(ref['id'])
    if union and union['discriminator'] in MODELS[source]['fields']:
        for kind, target in union['branches'].items():
            add(source, target, field, ref['id']+'|'+kind, (union['discriminator'], kind))
    elif not union and ref['contract'] in ('scalar_content_fk', 'array_content_refs'):
        target = ref.get('target')
        if isinstance(target, str):
            add(source, target.removesuffix('[]'), field, ref['id'], array=ref['array'])

models = set(ROOTS)
while True:
    expanded = models | {source for source, target, *_ in EDGES if target in models}
    if expanded == models:
        break
    models = expanded
edges = [edge for edge in EDGES if edge[0] in models and edge[1] in models]
targets = {target for _, target, *_ in edges} | ROOTS | {target for _, _, target, _, _ in REVERSE}
assert all('id' in MODELS[model]['fields'] for model in targets)


def grant(model, field):
    name = column(model, field)
    GRANTS[MODELS[model]['table']].add(name)
    return name


def own(model, alias='t'):
    rule = OWNERS[model]
    GRANTS[MODELS[model]['table']].update([rule['orgColumn'], rule['teamColumn'], 'isolation_state'])
    return (alias+'.'+q(rule['orgColumn'])+"::text=s->>'organizationId' AND "
            +alias+'.'+q(rule['teamColumn'])+"::text=s->>'teamId' AND "+alias+".isolation_state='active'")


def intrinsic(model, alias='t'):
    if model == 'Agent':
        kind, owner, visibility = grant(model, 'agentKind'), grant(model, 'ownerUserId'), grant(model, 'visibility')
        return ('(('+alias+'.'+q(kind)+"<>'personal_assistant' AND "+alias+'.'+q(visibility)+"<>'private') "
                +"OR (s->>'principalKind'='user' AND "
                +alias+'.'+q(owner)+"::text=s->>'principalId'))")
    if model in ('MailboxConnection', 'AgentBrowser'):
        field = 'ownerUserId' if model == 'MailboxConnection' else 'principalUserId'
        user = alias+'.'+q(grant(model, field))
        return '('+user+" IS NULL OR (s->>'principalKind'='user' AND "+user+"::text=s->>'principalId'))"
    if model == 'CloudBrowserConnection':
        scope, user = grant(model, 'scope'), grant(model, 'userId')
        return ('('+alias+'.'+q(scope)+"<>'user' OR (s->>'principalKind'='user' AND "
                +alias+'.'+q(user)+"::text=s->>'principalId'))")
    if model in ('PersonalAgentCoreOverlay', 'AgentConversationSuggestions'):
        user = grant(model, 'userId')
        return "(s->>'principalKind'='user' AND "+alias+'.'+q(user)+"::text=s->>'principalId')"
    return 'true'


def node_exists(model):
    table, rule = MODELS[model]['table'], OWNERS[model]
    grant(model, 'id')
    audience = '('+own(model)+')'
    if rule.get('teamKinds'):
        GRANTS[table].update(['data_kind', 'control_provenance_digest'])
        shared = PLAN['immutableKinds'][model]
        audience += (" OR (t.isolation_state='active' AND t."+q(rule['teamColumn'])+' IS NULL AND '
                     +'(t.'+q(rule['orgColumn'])+" IS NULL OR t."+q(rule['orgColumn'])+"::text=s->>'organizationId') "
                     +'AND t.data_kind IN ('+','.join(lit(k) for k in shared)+') '
                     +"AND t.control_provenance_digest ~ '^[0-9a-f]{64}$')")
    return ('EXISTS(SELECT 1 FROM public.'+q(table)+' t WHERE t.id=n.node_id AND ('+audience
            +') AND '+intrinsic(model)+')')


def wrapper(model):
    return 'private_pa_'+MODELS[model]['table']+'_visible'


def value(source, field, discriminator=None, alias='t'):
    result = alias+'.'+q(grant(source, field))+'::uuid'
    if discriminator:
        field, kind = discriminator
        result = 'CASE WHEN '+alias+'.'+q(grant(source, field))+'::text='+lit(kind)+' THEN '+result+' ELSE NULL::uuid END'
    return result


adjacency = []
for source in sorted(targets):
    candidates = [edge for edge in edges if edge[0] == source]
    scalar = [(target, value(source, field, discriminator)) for _, target, field, _, discriminator, array in candidates if not array]
    table = MODELS[source]['table']
    if scalar:
        entries = ','.join('('+lit(target)+'::text,'+expression+')' for target, expression in sorted(set(scalar)))
        adjacency.append('SELECT p.kind,p.node_id FROM public.'+q(table)+' t CROSS JOIN LATERAL (VALUES '
                         +entries+') p(kind,node_id) WHERE n.kind='+lit(source)+' AND t.id=n.node_id AND '
                         +own(source)+' AND p.node_id IS NOT NULL')
    for _, target, field, _, _, array in candidates:
        if array:
            name = grant(source, field)
            adjacency.append('SELECT '+lit(target)+'::text,p.node_id::uuid FROM public.'+q(table)
                             +' t CROSS JOIN LATERAL unnest(t.'+q(name)+') p(node_id) WHERE n.kind='+lit(source)
                             +' AND t.id=n.node_id AND '+own(source)+' AND p.node_id IS NOT NULL')

# Actual private room/core-document bindings provide these narrow reverse edges.
for source, through, target, local, remote in REVERSE:
    adjacency.append('SELECT '+lit(target)+'::text,t.'+q(grant(through, remote))+'::uuid FROM public.'
                     +q(MODELS[through]['table'])+' t WHERE n.kind='+lit(source)+' AND t.'+q(grant(through, local))
                     +'=n.node_id AND '+own(through))

sql = ['-- Complete structural private assistant closure; fixed Boolean metadata predicates only.']
sql.append('''-- A real Team PA belongs to its original human; UOA memberships are never mirrored here.
CREATE OR REPLACE FUNCTION public.reject_private_agent_binding() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public,security AS $binding$
DECLARE bound_agent record; home record; original jsonb;
BEGIN
 original:=security.verified_scope();
 SELECT id,agent_kind,organization_id,team_id,owner_user_id,visibility INTO bound_agent
 FROM public.agents WHERE id=NEW.agent_id;
 IF NOT FOUND OR original IS NULL THEN
  RAISE EXCEPTION 'The private binding was refused' USING ERRCODE='23514';
 END IF;
 SELECT id,organization_id,team_id,type,visibility,system_channel_type,dm_key INTO home
 FROM public.channels WHERE id=NEW.channel_id;
 IF NOT FOUND OR home.organization_id IS DISTINCT FROM bound_agent.organization_id
  OR home.team_id IS DISTINCT FROM bound_agent.team_id
  OR home.organization_id::text IS DISTINCT FROM original->>'organizationId'
  OR home.team_id::text IS DISTINCT FROM original->>'teamId' THEN
  RAISE EXCEPTION 'The private binding was refused' USING ERRCODE='23514';
 END IF;
 IF NEW.principal_user_id IS NOT NULL AND (
  home.system_channel_type IS NOT NULL OR bound_agent.agent_kind<>'personal_assistant'
  OR original->>'principalKind' IS DISTINCT FROM 'user'
  OR NEW.principal_user_id::text IS DISTINCT FROM original->>'principalId'
  OR bound_agent.owner_user_id IS DISTINCT FROM NEW.principal_user_id
  OR NOT EXISTS(SELECT 1 FROM public.channel_members m WHERE m.channel_id=home.id
    AND m.user_id=NEW.principal_user_id AND m.organization_id=home.organization_id
    AND m.team_id=home.team_id AND m.isolation_state='active')) THEN
  RAISE EXCEPTION 'The private binding was refused' USING ERRCODE='23514';
 END IF;
 IF bound_agent.visibility='private' AND (
  original->>'principalKind' IS DISTINCT FROM 'user'
  OR bound_agent.owner_user_id::text IS DISTINCT FROM original->>'principalId'
  OR home.type<>'dm' OR home.visibility<>'private' OR home.system_channel_type IS NOT NULL
  OR home.dm_key IS DISTINCT FROM 'agent:'||bound_agent.organization_id::text||':'
    ||bound_agent.owner_user_id::text||':'||bound_agent.id::text
  OR (SELECT count(*) FROM public.channel_members m WHERE m.channel_id=home.id
    AND m.organization_id=home.organization_id AND m.team_id=home.team_id AND m.isolation_state='active')<>1
  OR NOT EXISTS(SELECT 1 FROM public.channel_members m WHERE m.channel_id=home.id
    AND m.user_id=bound_agent.owner_user_id AND m.organization_id=home.organization_id
    AND m.team_id=home.team_id AND m.isolation_state='active')) THEN
  RAISE EXCEPTION 'The private binding was refused' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$binding$;
UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),
 privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'
 AND p.proname='reject_private_agent_binding' AND r.schema_name=n.nspname AND r.object_name=p.proname
 AND r.object_kind='function' AND r.signature=p.proargtypes::text;''')
internal = 'private_pa_lineage_visible'
sql.append('CREATE FUNCTION security.'+internal+'(root_kind text,root_id uuid) RETURNS boolean\n'
           'LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $privacy$\n'
           ' WITH RECURSIVE original AS (SELECT security.verified_scope() s),\n'
           ' lineage(kind,node_id) AS (SELECT root_kind,root_id UNION\n'
           ' SELECT p.kind,p.node_id FROM lineage n CROSS JOIN original CROSS JOIN LATERAL (\n'
           +'\n UNION ALL\n'.join(adjacency)+'\n ) p)\n'
           ' SELECT s IS NOT NULL AND (SELECT count(*)<=10000 FROM lineage) AND NOT EXISTS(\n'
           ' SELECT 1 FROM lineage n WHERE NOT CASE n.kind\n'
           +'\n'.join(' WHEN '+lit(model)+' THEN '+node_exists(model) for model in sorted(targets))
           +'\n ELSE false END) FROM original\n$privacy$;\n'
           'ALTER FUNCTION security.'+internal+'(text,uuid) OWNER TO nessie_reference_guard_owner;\n'
           'REVOKE ALL ON FUNCTION security.'+internal+'(text,uuid) FROM PUBLIC;\n'
           'GRANT EXECUTE ON FUNCTION security.'+internal+'(text,uuid) TO nessie_reference_guard_owner;')
names = [internal]
for model in sorted(targets):
    name = wrapper(model)
    assert len(name) <= 63
    sql.append('CREATE FUNCTION security.'+name+'(target_id uuid) RETURNS boolean\n'
               'LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $privacy$\n'
               ' SELECT security.'+internal+'('+lit(model)+',target_id)\n$privacy$;\n'
               'ALTER FUNCTION security.'+name+'(uuid) OWNER TO nessie_reference_guard_owner;\n'
               'REVOKE ALL ON FUNCTION security.'+name+'(uuid) FROM PUBLIC;\n'
               'GRANT EXECUTE ON FUNCTION security.'+name+'(uuid) TO nessie_runtime,nessie_reference_guard_owner;')
    names.append(name)

predicates, coverage = defaultdict(set), defaultdict(set)
for source, target, field, reference, discriminator, array in edges:
    name = q(column(source, field))
    if array:
        predicate = 'NOT EXISTS(SELECT 1 FROM unnest('+name+') item WHERE NOT security.'+wrapper(target)+'(item::uuid))'
    else:
        expression = name+'::uuid'
        predicate = '('+expression+' IS NULL OR security.'+wrapper(target)+'('+expression+'))'
        if discriminator:
            field, kind = discriminator
            predicate = 'CASE WHEN '+q(column(source, field))+'::text='+lit(kind)+' THEN '+predicate+' ELSE true END'
    predicates[source].add(predicate)
    coverage[source].add(reference)
for model in ('Agent', 'AgentBrowser', 'MailboxConnection', 'CloudBrowserConnection',
              'PersonalAgentCoreOverlay', 'AgentConversationSuggestions'):
    predicates[model].add(intrinsic(model, MODELS[model]['table']))
bindings = defaultdict(list)
for model, through, target, local, remote in REVERSE:
    bindings[model].append('NOT EXISTS(SELECT 1 FROM public.'+q(MODELS[through]['table'])+' t WHERE t.'
                           +q(column(through, local))+'=target_id AND '+own(through)
                           +' AND NOT security.'+wrapper(target)+'(t.'+q(column(through, remote))+'))')
    coverage[model].add('reverse_private_binding|'+through)
for model, checks in sorted(bindings.items()):
    name = 'private_pa_'+MODELS[model]['table']+'_bindings_visible'
    sql.append('CREATE FUNCTION security.'+name+'(target_id uuid) RETURNS boolean\n'
               'LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,security AS $privacy$\n'
               ' WITH original AS (SELECT security.verified_scope() s)\n'
               ' SELECT COALESCE(s IS NOT NULL AND ('+' AND '.join(checks)+'),false) FROM original\n$privacy$;\n'
               'ALTER FUNCTION security.'+name+'(uuid) OWNER TO nessie_reference_guard_owner;\n'
               'REVOKE ALL ON FUNCTION security.'+name+'(uuid) FROM PUBLIC;\n'
               'GRANT EXECUTE ON FUNCTION security.'+name+'(uuid) TO nessie_runtime,nessie_reference_guard_owner;')
    predicates[model].add('security.'+name+'(id)')
    names.append(name)

tables = []
for model in sorted(predicates):
    table = MODELS[model]['table']
    predicate = ' AND '.join('('+part+')' for part in sorted(predicates[model]))
    predicate = predicate.replace("s->>", "security.verified_scope()->>")
    if OWNERS[model].get('teamKinds'):
        predicate = '(data_kind NOT IN ('+','.join(lit(k) for k in OWNERS[model]['teamKinds'])+') OR ('+predicate+'))'
    sql.append('CREATE POLICY private_pa_original_lineage ON public.'+q(table)
               +' AS RESTRICTIVE FOR ALL TO nessie_runtime USING('+predicate+') WITH CHECK('+predicate+');')
    tables.append(table)
for table, columns in sorted(GRANTS.items()):
    sql.append('GRANT SELECT('+','.join(q(c) for c in sorted(columns))+') ON public.'+q(table)+' TO nessie_reference_guard_owner;')
    sql.append('CREATE POLICY private_pa_metadata ON public.'+q(table)+' TO nessie_reference_guard_owner USING(true);')
    tables.append(table)
sql.append(function_registry(names))
sql.append("SELECT security.record_table_contracts('public',ARRAY["+','.join(lit(t) for t in sorted(set(tables)))+']);')

destination = ROOT/'api/prisma/migrations/20260930103200_private_assistant_descendant_lineage/migration.sql'
destination.parent.mkdir(exist_ok=True)
compiled = '\n'.join(sql)+'\n'
if destination.exists():
    assert destination.read_text() == compiled, 'Published migration is immutable; add a new migration.'
else:
    destination.write_text(compiled)
report = [{'model': model, 'table': MODELS[model]['table'], 'operations': ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
           'structuralReferences': sorted(coverage[model]), 'privateScope': 'original_human_no_service_waiver'}
          for model in sorted(predicates)]
(ROOT/'packages/db/scripts/private-assistant-lineage.json').write_text(json.dumps(report, indent=2)+'\n')
print(f'Compiled complete private-human lineage for {len(report)} exact tables and {len(names)} Boolean metadata helpers.')

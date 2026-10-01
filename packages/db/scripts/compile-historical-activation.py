"""Fixed offline structural snapshot; published SQL and its baseline are immutable."""
import hashlib
import json
import re
import subprocess
from collections import defaultdict
from pathlib import Path
from schema_catalogue import ROOT, read_models

DIRECTORY = ROOT / 'packages/db/scripts/lineage'
BASELINE = DIRECTORY / 'snapshot-registry.json'
LEARNING = DIRECTORY / 'snapshot-learning-extension.json'
AUDIT = DIRECTORY / 'snapshot-audit-extension.json'
DESTINATION = ROOT / 'api/prisma/migrations/20260930180000_offline_historical_activation/migration.sql'
PLAN_PATH = ROOT / 'docs/plans/2026-09-30-team-isolation/relation-integrity-manifest.json'
PLAN = json.loads(PLAN_PATH.read_text())


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def q(value):
    return '"' + value.replace('"', '""') + '"'


def lit(value):
    return "'" + value.replace("'", "''") + "'"


def array(values):
    return 'ARRAY[' + ','.join(lit(v) for v in values) + ']::text[]'


def primary_keys(source, models):
    keys = {}
    for name, body in re.findall(r'^model (\w+)\s*\{([\s\S]*?)^\}', source, re.M):
        compound = re.search(r'@@id\(\[([^\]]+)\]', body)
        fields = [s.strip() for s in compound[1].split(',')] if compound else [
            field for field, spec in models[name]['fields'].items() if re.search(r'(?<!@)@id\b', spec['attrs'])]
        assert fields, f'Unregistered primary identity: {name}'
        keys[name] = [models[name]['fields'][field]['column'] for field in fields]
    return keys


def freeze():
    source = (ROOT / 'api/prisma/schema.prisma').read_text()
    models = read_models(source)
    catalogue = json.loads((ROOT / 'packages/db/scripts/isolation-catalogue.json').read_text())
    assert {m['model'] for m in catalogue} == set(models) and len(models) == 305
    old_source = subprocess.check_output(['git', 'show', PLAN['auditedBase'] + ':api/prisma/schema.prisma'], cwd=ROOT).decode()
    assert digest(old_source) == PLAN['schemaSha256'], 'Original producer schema changed'
    old_models, keys = read_models(old_source), primary_keys(source, models)
    references = defaultdict(list)
    represented = set()
    for edge in PLAN['owningForeignKeys']:
        if edge['contract'] in ('retire_team_project_anchor', 'retire_identity_content_asset'):
            continue
        references[edge['sourceModel']].append({'id': edge['id'], 'contract': edge['contract'],
            'columns': edge['localColumns'], 'target': edge['targetModel'], 'targetColumns': edge['targetColumns']})
        represented.update((edge['sourceModel'], f) for f in edge['localFields'])
    by_table = {m['table']: name for name, m in models.items()}
    for edge in PLAN['sqlOnlyForeignKeys']:
        references[by_table[edge['sourceTable']]].append({'id': edge['id'], 'contract': edge['contract'],
            'columns': edge['localColumns'], 'target': by_table[edge['targetTable']], 'targetColumns': edge['targetColumns']})
    for edge in PLAN['undeclaredReferences']:
        if (edge['sourceModel'], edge['field']) in represented:
            continue
        rule = {'id': edge['id'], 'contract': edge['contract'], 'columns': [edge['column']], 'array': edge['array']}
        if edge['id'] in PLAN['polymorphicUnions']:
            union = PLAN['polymorphicUnions'][edge['id']]
            rule['union'] = union
        elif isinstance(edge.get('target'), str) and edge['target'].removesuffix('[]') in models:
            target = edge['target'].removesuffix('[]')
            remote = ['id'] if 'id' in models[target]['fields'] else keys[target]
            assert len(remote) == 1, f'Unregistered scalar target key: {edge["id"]}'
            rule.update(target=target, targetColumns=remote)
        references[edge['sourceModel']].append(rule)
    # Only named, already reviewed schema extensions may add structural edges.
    extensions = set(models) - set(old_models)
    assert extensions == {'LocalDirectoryAsset', 'HubspotSyncConnection', 'HubspotSyncLink', 'HubspotSyncRun',
        'HubspotSyncItem', 'CommsCustomerImportBatch', 'CommsCustomerImportRow', 'ModelSubscriptionModelRestriction',
        'AgentTriggerMcpDependency', 'McpCredentialFailure'}
    for name in extensions:
        for field, spec in models[name]['fields'].items():
            if spec['type'] not in models:
                continue
            relation = re.search(r'fields:\s*\[([^\]]+)\].*references:\s*\[([^\]]+)\]', spec['attrs'])
            if not relation:
                continue
            local = [f.strip() for f in relation[1].split(',')]
            remote = [f.strip() for f in relation[2].split(',')]
            references[name].append({'id': name + '.' + field, 'contract': 'reviewed_extension_reference',
                'columns': [models[name]['fields'][f]['column'] for f in local], 'target': spec['type'],
                'targetColumns': [models[spec['type']]['fields'][f]['column'] for f in remote]})
    jsons = defaultdict(list)
    for spec in PLAN['jsonReferences']:
        jsons[spec['sourceModel']].append({'id': spec['id'], 'column': spec['column'], 'contract': spec['contract'],
            'type': spec['type']})
    for name in extensions:
        for field, spec in models[name]['fields'].items():
            if spec['type'] == 'Json':
                jsons[name].append({'id': name + '.' + field, 'column': spec['column'],
                    'contract': 'EXTENSION_SOURCE_UNPROVEN', 'type': 'Json'})
    entries = []
    for owner in catalogue:
        name, model = owner['model'], models[owner['model']]
        columns = {f['column'] for f in model['fields'].values() if f['type'] not in models}
        original = old_models.get(name, model)
        preserved = {f['column'] for f in original['fields'].values() if f['type'] not in old_models and f['type'] not in models}
        # Only owner/state sidecars may change. V1's hashed original Team stays.
        preserved -= {'isolation_state', owner.get('orgColumn'), owner.get('teamColumn')}
        if name == 'AuditLog':
            preserved.update({'organization_id', 'team_id'})
        entries.append({**owner, 'keyColumns': keys[name], 'columns': sorted(columns),
            'fieldColumns': {f: s['column'] for f, s in model['fields'].items() if s['column'] in columns},
            'preservedColumns': sorted(preserved & columns), 'references': references[name], 'json': jsons[name]})
    return {'version': 'offline-lineage-v1', 'originalManifestDigest': digest(PLAN_PATH.read_text()),
        'originalSchemaDigest': PLAN['schemaSha256'], 'frozenSchemaDigest': digest(source), 'models': entries}


if not BASELINE.exists():
    BASELINE.write_text(json.dumps(freeze(), indent=2) + '\n')
registry = json.loads(BASELINE.read_text())
assert registry['originalManifestDigest'] == digest(PLAN_PATH.read_text())
MODELS = {m['model']: m for m in registry['models']}
assert len(MODELS) == 305
if not LEARNING.exists():
    from historical_learning import freeze_learning
    LEARNING.write_text(json.dumps(freeze_learning(), indent=2) + '\n')
extension = json.loads(LEARNING.read_text())
assert extension['namespace'] == 'reviewed-learning-storage-v1'
assert extension['correctionDigest'] == '6fb3e7c8e559b05a8beceb6cbdbee940d253ac3e985215f44dcbf639b219de8c'
assert not set(MODELS) & {m['model'] for m in extension['models']}
MODELS.update({m['model']: m for m in extension['models']})
audit_extension = json.loads(AUDIT.read_text())
assert audit_extension['namespace'] == 'original-v1-audit-ownership-v1'
codec_source = (ROOT / 'packages/db/src/audit-chain.ts').read_text()
codec_start = codec_source.index('export const stableStringify =')
codec_end = codec_source.index(".digest('hex')", codec_source.index('export const computeEntryHash =')) + len(".digest('hex')")
assert digest(codec_source[codec_start:codec_end]) == audit_extension['originalCodecDigest']
from historical_foreign_keys import compile_foreign_keys, BASELINE as FK_BASELINE
physical_constraints = compile_foreign_keys(MODELS, q, lit)
from historical_generated_state import compile_generated_guards, BASELINE as BEFORE_BASELINE
generated_guards = compile_generated_guards(lit)
REGISTRY_DIGEST = digest(BASELINE.read_text() + '\n' + LEARNING.read_text() + '\n' + AUDIT.read_text() + '\n'
    + FK_BASELINE.read_text() + '\n' + BEFORE_BASELINE.read_text())


def key(model, alias='t'):
    return lit(MODELS[model]['table'] + ':') + '||encode(public.digest(jsonb_build_array(' + \
        ','.join(alias + '.' + q(c) for c in MODELS[model]['keyColumns']) + ")::text,'sha256'),'hex')"


def selected_condition(target, alias):
    model = MODELS[target]
    if target == 'AuditLog':
        return alias + '.chain_version=1'
    if not model.get('teamKinds'):
        return 'true'
    kinds = PLAN['immutableKinds'].get(target, [])
    if not kinds:
        return 'true'  # Every unproved mixed row appears in the protected quarantine preview.
    return 'NOT COALESCE((' + alias + '.data_kind IN (' + ','.join(lit(x) for x in kinds) + ')' \
        + ' AND ' + alias + ".isolation_state='active' AND " + alias + '.' + q(model['teamColumn']) \
        + ' IS NULL AND ' + alias + ".control_provenance_digest~'^[0-9a-f]{64}$'),false)"


def retained_descriptor(target, alias, source_model):
    spec = MODELS[target]
    if not spec.get('teamKinds'):
        return 'true'
    kinds = PLAN['immutableKinds'].get(target, [])
    if not kinds:
        return selected_condition(target, alias)  # Unproved mechanical/control variants never supply an edge exemption.
    return '(' + selected_condition(target, alias) + ' OR (' + alias + ".isolation_state='active' AND " \
        + alias + '.' + q(spec['teamColumn']) + ' IS NULL AND (' + alias + '.' + q(spec['orgColumn']) \
        + ' IS NULL OR ' + alias + '.' + q(spec['orgColumn']) + '::text=t.' + q(MODELS[source_model]['orgColumn']) \
        + '::text) AND ' + alias + '.data_kind IN (' + ','.join(lit(k) for k in kinds) \
        + ') AND ' + alias + ".control_provenance_digest~'^[0-9a-f]{64}$'))"


def roots(model):
    if model == 'AuditLog':
        return """(SELECT COALESCE(jsonb_agg(jsonb_build_object('kind','original_source_receipt',
          'owner',jsonb_build_object('organizationId',b.organization_id,'teamId',b.team_id),
          'proofDigest',encode(public.digest(b.proof_digest||':'||c.migration_receipt_digest,
           'sha256'),'hex')) ORDER BY b.team_id),'[]'::jsonb)
         FROM security.offline_verified_team_bindings b JOIN security.audit_v1_checkpoints c
          ON c.organization_id=b.organization_id JOIN security.offline_activation_batches walk ON walk.id=b.batch_id
         WHERE b.batch_id=batch_id AND b.organization_id=t.organization_id AND b.team_id=t.team_id
          AND t.chain_version=1 AND t.entry_hash IS NOT NULL
          AND walk.audit_walks->t.organization_id::text->>'checkpointDigest'=c.migration_receipt_digest)"""
    if model != 'Project':
        return "'[]'::jsonb"
    canonical = """SELECT 'canonical_real_team'::text AS kind,b.organization_id,b.team_id,b.proof_digest
     FROM security.offline_verified_team_bindings b WHERE b.batch_id=batch_id
      AND b.organization_id=t.organization_id AND b.team_id=t.team_id
      AND (NOT EXISTS(SELECT 1 FROM security.migration_receipts a WHERE a.object_kind='legacy_team_project_anchor'
        AND a.evidence->>'projectId'=t.id::text) OR EXISTS(SELECT 1 FROM security.migration_receipts a
        WHERE a.object_kind='legacy_team_project_anchor' AND a.evidence->>'projectId'=t.id::text
         AND a.evidence->>'canonicalProjectTeamId'=t.team_id::text))"""
    inverse = """SELECT 'unique_legacy_inverse'::text AS kind,b.organization_id,b.team_id,
      encode(public.digest(b.proof_digest||':'||a.id::text||':'||a.evidence::text,'sha256'),'hex') AS proof_digest
     FROM security.migration_receipts a JOIN security.offline_verified_team_bindings b
      ON b.team_id::text=a.object_id AND b.batch_id=batch_id AND b.organization_id=t.organization_id
     WHERE a.object_kind='legacy_team_project_anchor' AND a.evidence->>'projectId'=t.id::text
      AND a.evidence->>'systemManaged'='false' AND a.evidence->>'projectOrganizationId'=t.organization_id::text
      AND (t.team_id IS NULL OR t.team_id=b.team_id)
      AND (SELECT count(*) FROM security.migration_receipts other
       WHERE other.object_kind='legacy_team_project_anchor' AND other.evidence->>'projectId'=t.id::text
        AND other.evidence->>'systemManaged'='false')=1"""
    return "(SELECT COALESCE(jsonb_agg(jsonb_build_object('kind',r.kind,'owner',jsonb_build_object(" \
        "'organizationId',r.organization_id,'teamId',r.team_id),'proofDigest',r.proof_digest) ORDER BY r.kind,r.proof_digest),'[]'::jsonb) FROM (" \
        + canonical + ' UNION ALL ' + inverse + ') r)'


def edge_expression(model, rule, target, local, remote, additional='true'):
    if target in ('OrganizationMember', 'TeamMember'):
        index = remote.index('user_id')
        target, local, remote = 'User', [local[index]], ['id']
    assert target in MODELS and len(local) == len(remote)
    target_spec = MODELS[target]
    match = ' AND '.join('x.' + q(r) + '::text=t.' + q(c) + '::text' for c, r in zip(local, remote))
    null = ' OR '.join('t.' + q(c) + ' IS NULL' for c in local)
    if rule.get('array'):
        assert len(local) == 1
        match = 'x.' + q(remote[0]) + '::text=v::text'
        source = 'unnest(t.' + q(local[0]) + ') v LEFT JOIN public.' + q(target_spec['table']) + ' x ON ' + match
        absent = 'x.' + q(target_spec['keyColumns'][0]) + ' IS NULL'
        expression = key(target, 'x') if target_spec.get('teamColumn') else 'NULL::text'
        return '(CASE WHEN cardinality(t.' + q(local[0]) + ')>10000 THEN ' + array(['missing:' + rule['id']]) \
            + ' ELSE ARRAY(SELECT CASE WHEN ' + absent + ' OR NOT (' + retained_descriptor(target, 'x', model) \
            + ') THEN ' + lit('missing:' + rule['id']) + \
            ' ELSE CASE WHEN ' + selected_condition(target, 'x') + ' THEN ' + expression + \
            ' ELSE NULL::text END END FROM ' + source + ') END)'
    source = 'public.' + q(target_spec['table']) + ' x WHERE ' + match
    if target_spec.get('teamColumn'):
        values = 'ARRAY(SELECT ' + key(target, 'x') + ' FROM ' + source + ' AND ' + selected_condition(target, 'x') + ')'
    else:
        values = 'ARRAY[]::text[]'
    return ('(CASE WHEN (' + null + ') OR NOT (' + additional + ') THEN ARRAY[]::text[] '
        + 'WHEN NOT EXISTS(SELECT 1 FROM ' + source + ' AND ' + retained_descriptor(target, 'x', model) + ') THEN '
        + array(['missing:' + rule['id']]) + ' ELSE ' + values + ' END)')


def sources(model):
    expressions, unknown = [], []
    if model == 'AuditLog':
        # Original v1 IDs are immutable snapshots, not manufactured live foreign keys.
        for column, target in [('project_id', 'Project'), ('channel_id', 'Channel')]:
            expressions.append('ARRAY(SELECT ' + key(target, 'x') + ' FROM public.'
                + q(MODELS[target]['table']) + ' x WHERE x.id=t.' + q(column) + ')')
        # This is a named original producer contract, never UUID/content inference.
        expressions.append(edge_expression(model, {'id': 'AuditLog.originalProjectResource'}, 'Project',
            ['resource_id'], ['id'], "t.resource_type='project'"))
        unknown.extend(["t.chain_version<>1 OR t.entry_hash IS NULL",
            "NOT EXISTS(SELECT 1 FROM security.offline_activation_batches walk JOIN security.audit_v1_checkpoints c"
            " ON c.organization_id=t.organization_id WHERE walk.id=batch_id AND"
            " walk.audit_walks->t.organization_id::text->>'checkpointDigest'=c.migration_receipt_digest)",
            "t.team_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM security.offline_verified_team_bindings b"
            " WHERE b.batch_id=batch_id AND b.organization_id=t.organization_id AND b.team_id=t.team_id)",
            "t.resource_id IS NOT NULL AND t.resource_type<>'project'"])
        return ('(SELECT COALESCE(array_agg(DISTINCT source ORDER BY source),ARRAY[]::text[]) FROM unnest('
                + '||'.join(expressions) + ') source)'), unknown
    for rule in MODELS[model]['references']:
        if model == 'CloudBrowserConnection' and rule['id'] == 'CloudBrowserConnection.projectId':
            continue  # Browserbase's actual opaque provider project; immutable core31.
        if 'union' in rule:
            union = rule['union']
            discriminator = union['discriminator']
            schema = MODELS[model]['fieldColumns']
            if discriminator not in schema:
                unknown.append('t.' + q(rule['columns'][0]) + ' IS NOT NULL')
                continue
            column = schema[discriminator]
            for tag, target in union['branches'].items():
                if target in MODELS:
                    expressions.append(edge_expression(model, rule, target, rule['columns'], ['id'],
                        't.' + q(column) + '::text=' + lit(tag)))
            unknown.append('(t.' + q(rule['columns'][0]) + ' IS NOT NULL AND t.' + q(column) + '::text NOT IN (' +
                ','.join(lit(tag) for tag in union['branches']) + '))')
        elif rule.get('target') and rule['contract'] not in ('external_provider_id', 'audit_identity_snapshot'):
            expressions.append(edge_expression(model, rule, rule['target'], rule['columns'], rule['targetColumns']))
        elif rule['contract'] in ('retired_reference', 'closed_cross_team_share', 'reserved_future_agent',
                                  'control_binding', 'cryptographic_key_binding', 'vault_reference', 'auth_family'):
            unknown.append('t.' + q(rule['columns'][0]) + ' IS NOT NULL')
    # Actual home/core-document placements preserve privacy in both directions.
    reverse = {'Channel': [('AgentBinding', 'channel_id')],
        'KnowledgePage': [('AgentCoreDocument', 'page_id'), ('PersonalAgentCoreOverlay', 'page_id')]}
    for through, local in reverse.get(model, []):
        expressions.append('ARRAY(SELECT ' + key(through, 'x') + ' FROM public.' + q(MODELS[through]['table'])
            + ' x WHERE x.' + q(local) + '=t.id)')
    if model == 'Channel':
        expressions.append("ARRAY(SELECT " + key('ChannelMember', 'x') + " FROM public.channel_members x WHERE x.channel_id=t.id"
            " AND t.type='dm' AND t.visibility='private' AND (t.dm_key LIKE 'agent:%' OR t.dm_key LIKE 'pa:%'))")
    result = 'array_remove(' + ('||'.join(expressions) if expressions else 'ARRAY[]::text[]') + ',NULL)'
    return '(SELECT COALESCE(array_agg(DISTINCT source ORDER BY source),ARRAY[]::text[]) FROM unnest(' + result + ') source)', unknown


def audience(model):
    spec = MODELS[model]
    columns = spec['columns']
    # These are intrinsic audience selectors, never authorship/role inference.
    always_user = {'KnowledgePage': 'user_id', 'ModelSubscription': 'user_id', 'MailboxConnection': 'owner_user_id',
        'McpCatalogEntry': 'owner_user_id', 'Agent': 'owner_user_id', 'CloudBrowserConnection': 'owner_user_id',
        'BrowserPersonalAccessGrant': 'user_id', 'AgentTodoTemplate': 'principal_user_id', 'AgentTodo': 'principal_user_id',
        'RunCoreDocumentSnapshot': 'principal_user_id', 'PersonalAgentCoreOverlay': 'user_id',
        'AgentConversationSuggestions': 'user_id', 'AgentBrowser': 'principal_user_id',
        'UserAlert': 'user_id', 'LearningEvidenceStream': 'user_id', 'LearningEvidenceEvent': 'user_id',
        'LearningReview': 'user_id', 'LearningRunMemory': 'user_id', 'LearningSourceGrant': 'user_id'}
    if model == 'Agent':
        return "CASE WHEN t.agent_kind='personal_assistant' OR t.visibility='private' THEN t.owner_user_id::text END"
    if model == 'McpCatalogEntry':
        return "CASE WHEN t.visibility='private' THEN t.owner_user_id::text END"
    if model in always_user and always_user[model] in columns:
        return 't.' + q(always_user[model]) + '::text'
    if model == 'McpServerInstance':
        return "CASE WHEN t.scope_type='user' THEN t.scope_id::text END"
    if model == 'McpServerCredentialOverride':
        return "CASE WHEN t.principal_type='user' THEN t.principal_id::text END"
    if model == 'KnowledgeSpace':
        return "CASE WHEN t.visibility='private' THEN t.user_id::text END"
    if model == 'CloudBrowserConnection':
        return "CASE WHEN t.scope='user' THEN t.user_id::text END"
    if model in ('LearningCohort', 'LearningEvaluationProof'):
        return "CASE WHEN t.scope='personal' THEN t.user_id::text END"
    return 'NULL::text'


sql = physical_constraints + generated_guards + [(DIRECTORY / 'offline-registry.sql').read_text()]
names = []
for model, spec in MODELS.items():
    if not spec.get('teamColumn'):
        continue
    name, table = 'offline_snapshot_' + spec['table'], spec['table']
    assert len(name) <= 63
    source, unknown = sources(model)
    unknown.append('cardinality(' + source + ')>10000')
    if spec.get('teamKinds'):
        unknown.append('NOT COALESCE(t.data_kind IN (' + ','.join(lit(k) for k in spec['teamKinds']) + '),false)')
    if model == 'Agent':
        unknown.append("(t.agent_kind='personal_assistant' OR t.visibility='private') AND t.owner_user_id IS NULL")
    if model == 'Channel':
        unknown.append("EXISTS(SELECT 1 FROM public.agent_bindings binding JOIN public.agents a ON a.id=binding.agent_id"
            " WHERE binding.channel_id=t.id AND (a.visibility='private' OR a.agent_kind='personal_assistant')"
            " AND (a.owner_user_id IS NULL OR t.type<>'dm' OR t.visibility<>'private'"
            " OR (a.agent_kind='personal_assistant' AND (t.system_channel_type IS DISTINCT FROM 'personal_assistant'"
            " OR t.dm_key IS DISTINCT FROM 'pa:'||a.organization_id::text||':'||a.owner_user_id::text))"
            " OR (a.agent_kind<>'personal_assistant' AND (t.system_channel_type IS NOT NULL"
            " OR t.dm_key IS DISTINCT FROM 'agent:'||a.organization_id::text||':'||a.owner_user_id::text||':'||a.id::text))"
            " OR (SELECT count(*) FROM public.channel_members member WHERE member.channel_id=t.id)<>1"
            " OR NOT EXISTS(SELECT 1 FROM public.channel_members member WHERE member.channel_id=t.id AND member.user_id=a.owner_user_id)))")
    if model == 'Project':
        unknown.append("(SELECT count(*) FROM security.migration_receipts a WHERE a.object_kind='legacy_team_project_anchor'"
            " AND a.evidence->>'projectId'=t.id::text AND a.evidence->>'systemManaged'='false')>1")
        unknown.append("EXISTS(SELECT 1 FROM security.migration_receipts a WHERE a.object_kind='legacy_team_project_anchor'"
            " AND a.evidence->>'projectId'=t.id::text AND a.evidence->>'systemManaged'='false' AND t.team_id IS NOT NULL"
            " AND a.object_id IS DISTINCT FROM t.team_id::text)")
    unsafe_json = [j for j in spec['json'] if j['contract'] not in ('OPAQUE_CONTENT', 'PROVIDER_PAYLOAD')]
    unknown.extend('t.' + q(j['column']) + " IS NOT NULL" + (
        " AND t." + q(j['column']) + " <> 'null'::jsonb" if j['type'] == 'Json' else '') for j in unsafe_json)
    reason = '(' + ' OR '.join('(' + x + ')' for x in unknown) + ')' if unknown else 'false'
    original = '(SELECT jsonb_object_agg(k,to_jsonb(t)->k) FROM unnest(' + array(spec['preservedColumns']) + ') k)'
    sql.append(f'''CREATE FUNCTION security.{name}(batch_id uuid,after_key text,take integer,target_key text DEFAULT NULL) RETURNS SETOF jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $snapshot$
#variable_conflict use_variable
BEGIN
 IF NOT pg_has_role(session_user,'nessie_data_owner','MEMBER') OR take NOT BETWEEN 1 AND 256
  OR (after_key IS NOT NULL AND after_key !~ '^[a-z][a-z0-9_]*:[0-9a-f]{{64}}$')
  OR (target_key IS NOT NULL AND target_key !~ '^[a-z][a-z0-9_]*:[0-9a-f]{{64}}$')
  OR NOT EXISTS(SELECT 1 FROM security.offline_activation_batches b WHERE b.id=batch_id
   AND b.registry_digest={lit(REGISTRY_DIGEST)} AND b.state IN ('snapshot','preview','applied')) THEN
  RAISE EXCEPTION 'Frozen offline snapshot required' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT jsonb_build_object('key',{key(model)},
  'revisionDigest',encode(public.digest(to_jsonb(t)::text,'sha256'),'hex'),
  'preservedDigest',encode(public.digest(COALESCE({original},'{{}}'::jsonb)::text,'sha256'),'hex'),
  'state',t.isolation_state,'organizationId',t.{q(spec['orgColumn'])},'teamId',t.{q(spec['teamColumn'])},
  'privateUserId',{audience(model)},'audienceType',{'CASE WHEN t.scope=\'shared\' THEN \'team\' ELSE \'inherited\' END' if model in ('LearningCohort', 'LearningEvaluationProof') else lit('team' if model == 'AuditLog' else 'inherited')},
  'sources',to_jsonb(CASE WHEN cardinality({source})<=10000 THEN {source} ELSE ARRAY[]::text[] END),
  'roots',{roots(model).replace('=batch_id', '=' + name + '.batch_id')},
  'refusals',CASE WHEN {reason} OR {lit(spec['class'])}='X' THEN jsonb_build_array('SOURCE_PROVENANCE_UNPROVEN')
   ELSE '[]'::jsonb END)
 FROM public.{q(table)} t WHERE {selected_condition(model, 't')}
  AND (target_key IS NULL OR {key(model)}=target_key)
  AND (after_key IS NULL OR {key(model)}>after_key) ORDER BY {key(model)} LIMIT take;
END $snapshot$;
ALTER FUNCTION security.{name}(uuid,text,integer,text) OWNER TO nessie_data_owner;
REVOKE ALL ON FUNCTION security.{name}(uuid,text,integer,text) FROM PUBLIC;
''')
    names.append(name)
from historical_apply import compile_apply
commands, command_names = compile_apply(MODELS, key, q, lit, REGISTRY_DIGEST, selected_condition)
sql.extend(commands)
names.extend(command_names)
sql.append("INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest) "
    "SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),"
    "encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') "
    "FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN (" +
    ','.join(lit(n) for n in names) + ');')
compiled = '\n'.join(sql) + '\n'
if DESTINATION.exists():
    assert DESTINATION.read_text() == compiled, 'Published migration is immutable; add a correction.'
else:
    DESTINATION.parent.mkdir(exist_ok=True)
    DESTINATION.write_text(compiled)
print(f'Compiled {len(names)-len(command_names)} fixed offline snapshots and {len(command_names)} closed commands.')

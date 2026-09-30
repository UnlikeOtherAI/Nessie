"""Extend only the approved eight learning models after their real producers.

Historical compilers, registry snapshots and migrations stay immutable. No
legacy actor/binding JSON is interpreted as identity or original admission.
"""
import hashlib
import json
from schema_catalogue import ROOT, read_models
from reference_sql import function_registry, lit, q

MODELS = read_models()
NAMES = ['LearningCohort', 'LearningEvidenceStream', 'LearningEvidenceEvent',
         'LearningSourceGrant', 'LearningReview', 'LearningRunMemory',
         'LearningAuthorityRequest', 'LearningEvaluationProof']
REPLAY = 'LearningAuthorityRequest'
OWNER = ['organization_id', 'team_id', 'isolation_state']
TABLES = {name: MODELS[name]['table'] for name in NAMES}
catalogue_file = ROOT/'packages/db/scripts/isolation-catalogue.json'
catalogue = json.loads(catalogue_file.read_text())
typescript_file = ROOT/'packages/db/src/tenant-models.ts'
typescript = typescript_file.read_text()
for name in NAMES:
    entry = {'model': name, 'table': TABLES[name], 'class': 'I' if name == REPLAY else 'T'}
    if name != REPLAY:
        entry.update(orgField='organizationId', orgColumn='organization_id', teamField='teamId', teamColumn='team_id')
        assert set(OWNER) <= {value['column'] for value in MODELS[name]['fields'].values()}
    existing = next((row for row in catalogue if row['model'] == name), None)
    assert existing is None or existing == entry, 'Learning classification may not replace another contract.'
    if existing is None:
        catalogue.append(entry)
    if f'  {name}:' not in typescript:
        typescript = typescript.replace('\n})', '\n  '+name+': '+json.dumps(
            {key: value for key, value in entry.items() if key != 'model'}, separators=(',', ':'))+',\n})')
assert set(MODELS) == {row['model'] for row in catalogue}
catalogue_file.write_text('[\n'+',\n'.join(json.dumps(row, separators=(',', ':')) for row in catalogue)+'\n]\n')
typescript_file.write_text(typescript)

sql = ['-- Exact original Team/private-source learning, after the 140000 and 170000 producers.']
for name in NAMES:
    if name == REPLAY:
        continue
    table = TABLES[name]
    additions = ["ADD COLUMN isolation_state text NOT NULL DEFAULT 'sealed'"]
    # Existing columns remain unchanged; new owner columns permit sealed history only.
    if name in ('LearningEvidenceEvent', 'LearningSourceGrant', 'LearningReview'):
        additions.append('ADD COLUMN organization_id uuid')
    if name != 'LearningCohort':
        additions.append('ADD COLUMN team_id uuid')
    if name in ('LearningEvidenceEvent', 'LearningSourceGrant', 'LearningReview', 'LearningRunMemory', 'LearningEvaluationProof'):
        additions.append('ADD COLUMN user_id uuid')
    if name in ('LearningSourceGrant', 'LearningRunMemory'):
        additions.append('ADD COLUMN agent_id uuid')
    if name == 'LearningSourceGrant':
        additions += ['ADD COLUMN original_authority_kind text', 'ADD COLUMN original_authority_ref uuid',
                      'ADD COLUMN original_authority_fence text', 'ADD COLUMN original_subject_version bigint',
                      'ADD COLUMN original_expires_at timestamptz']
    sql += [f'ALTER TABLE public.{q(table)} '+', '.join(additions)+';',
            f'ALTER TABLE public.{q(table)} ADD CONSTRAINT learning_original_owner_floor CHECK('
            "isolation_state IN ('active','sealed','quarantined') AND (isolation_state<>'active' OR "
            '(organization_id IS NOT NULL AND team_id IS NOT NULL)));',
            f'INSERT INTO security.quarantine_entries(table_name,row_locator,reason_code) SELECT {lit(table)},'
            f"jsonb_build_object('id',id),'LEARNING_ORIGINAL_TEAM_SOURCE_UNPROVEN' FROM public.{q(table)};",
            f'ALTER TABLE public.{q(table)} ENABLE ROW LEVEL SECURITY;',
            f'ALTER TABLE public.{q(table)} FORCE ROW LEVEL SECURITY;',
            f'ALTER TABLE public.{q(table)} OWNER TO nessie_data_owner;',
            f'REVOKE ALL ON public.{q(table)} FROM PUBLIC,nessie_runtime;',
            f'GRANT SELECT,INSERT'+(',UPDATE,DELETE' if name != 'LearningSourceGrant' else '')
            +f' ON public.{q(table)} TO nessie_runtime;',
            'INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_name,model_class,org_column,team_column)'
            +f" VALUES('public',{lit(table)},'table',{lit(name)},'T','organization_id','team_id');",
            f'CREATE TRIGGER isolation_000_owner BEFORE INSERT OR UPDATE ON public.{q(table)} FOR EACH ROW '
            "EXECUTE FUNCTION security.guard_content_owner('organization_id','team_id','');",
            f'CREATE TRIGGER isolation_015_learning_original_capture BEFORE INSERT ON public.{q(table)} FOR EACH ROW '
            'EXECUTE FUNCTION security.capture_learning_original();' if name not in ('LearningCohort', 'LearningEvidenceStream',
                                                                                   'LearningEvaluationProof') else '',
            f'CREATE INDEX {q("learning_owner_"+table)} ON public.{q(table)}(organization_id,team_id) '
            "WHERE isolation_state='active';"]

# Remove only the superseded personal-without-Team check, not other mode/scope checks.
sql += ["""DO $old_personal$ DECLARE c record; BEGIN
 FOR c IN SELECT conname FROM pg_constraint WHERE conrelid='public.learning_cohorts'::regclass
  AND contype='c' AND pg_get_constraintdef(oid) LIKE '%team_id IS NULL%' LOOP
  EXECUTE format('ALTER TABLE public.learning_cohorts DROP CONSTRAINT %I',c.conname);
 END LOOP;
END $old_personal$;""",
        "ALTER TABLE public.learning_cohorts ADD CONSTRAINT learning_cohort_audience CHECK(isolation_state<>'active' OR "
        "(scope='personal' AND user_id IS NOT NULL OR scope='shared' AND user_id IS NULL));",
        "ALTER TABLE public.learning_source_grants ADD CONSTRAINT learning_original_grant_floor CHECK(isolation_state<>'active' OR "
        "(user_id IS NOT NULL AND agent_id IS NOT NULL AND original_authority_kind IN ('human_session','job_claim') "
        'AND original_authority_ref IS NOT NULL AND original_authority_fence IS NOT NULL '
        'AND original_subject_version IS NOT NULL AND original_expires_at IS NOT NULL AND expires_at<=original_expires_at));',
        'ALTER TABLE public.learning_evaluation_proofs RENAME COLUMN run_id TO fixture_run_id;',
        'ALTER TABLE public.learning_evaluation_proofs RENAME COLUMN conversation_id TO fixture_conversation_id;',
        'ALTER TABLE public.learning_evaluation_proofs RENAME COLUMN browser_session_id TO fixture_browser_session_id;',
        "ALTER TABLE public.learning_evaluation_proofs ADD CONSTRAINT learning_fixture_audience CHECK(isolation_state<>'active' OR "
        "(scope='personal' AND user_id IS NOT NULL OR scope='shared' AND user_id IS NULL));"]

stable = {
    'LearningCohort': 'id,scope,user_id,agent_id',
    'LearningEvidenceStream': 'id,cohort_id,user_id,agent_id,thread_id',
    'LearningEvidenceEvent': 'id,stream_id,user_id,sequence,event_key,source_kind,source_id,source_revision,source_root_id,source_epoch,source_anchor,actor_context,run_id,task_id',
    'LearningReview': 'id,stream_id,user_id,after_sequence,through_sequence,manifest_hash,policy_version',
    'LearningRunMemory': 'id,run_id,user_id,agent_id,revision_id,bundle_hash',
    'LearningSourceGrant': 'id,user_id,agent_id,original_authority_kind,original_authority_ref,original_authority_fence,original_subject_version,original_expires_at,binding,actor_context,admission,request,expires_at',
    'LearningEvaluationProof': 'id,user_id,agent_id,scope,owner_hash,cohort_hash,body_hash,fixture_run_id,fixture_conversation_id,fixture_browser_session_id,verification,observation,observation_hash',
}
# Functions precede their triggers, but table producers precede every function body.
capture_triggers = [item for item in sql if item.startswith('CREATE TRIGGER isolation_015_learning_original_capture')]
sql = [item for item in sql if item not in capture_triggers and item]
sql.append((ROOT/'packages/db/scripts/templates/learning-original-parents.sql').read_text())
sql.extend(capture_triggers)
for name, fields in stable.items():
    table = TABLES[name]
    sql += [f'CREATE TRIGGER isolation_035_learning_identity BEFORE UPDATE ON public.{q(table)} FOR EACH ROW '
            f'EXECUTE FUNCTION security.guard_stable_primary_key({lit(fields)});',
            f'CREATE TRIGGER isolation_090_parent_serial BEFORE INSERT OR UPDATE OR DELETE ON public.{q(table)} '
            'FOR EACH ROW EXECUTE FUNCTION security.serialize_parent_metadata('
            +lit(fields+',organization_id,team_id,isolation_state')+');']
    for operation in ('select', 'insert', 'update', 'delete'):
        if name == 'LearningSourceGrant' and operation in ('update', 'delete'):
            continue
        predicate = f"security.learning_row_visible({lit(table)},to_jsonb({q(table)})) AND "
        predicate += f"security.scope_row_permitted({lit(table)},to_jsonb({q(table)}),{lit(operation)})"
        clause = f'WITH CHECK({predicate})' if operation == 'insert' else f'USING({predicate})'
        if operation == 'update':
            clause += f' WITH CHECK({predicate})'
        sql.append(f'CREATE POLICY learning_original_{operation} ON public.{q(table)} '
                   +f'FOR {operation.upper()} TO nessie_runtime {clause};')

# The fixed callback replay ledger is auth metadata. No runtime ORM or content scope can reach it.
replay = TABLES[REPLAY]
sql += [f'ALTER TABLE public.{replay} ENABLE ROW LEVEL SECURITY;',
        f'ALTER TABLE public.{replay} FORCE ROW LEVEL SECURITY;',
        f'ALTER TABLE public.{replay} OWNER TO nessie_auth_broker_owner;',
        f'REVOKE ALL ON public.{replay} FROM PUBLIC,nessie_runtime,nessie_auth_control;',
        f'CREATE POLICY learning_callback_replay ON public.{replay} TO nessie_auth_broker_owner USING(true) WITH CHECK(true);',
        'INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_name,model_class)'
        +f" VALUES('public',{lit(replay)},'table',{lit(REPLAY)},'I');"]

keys = []
def add_key(model, columns, label, active=False, nulls=False):
    table = TABLES[model] if model in TABLES else MODELS[model]['table']
    key = 'learning_'+label
    predicate = "isolation_state='active'" if active else None
    sql.append(f'CREATE UNIQUE INDEX {q(key)} ON public.{q(table)}('+','.join(q(c) for c in columns)+')'
               +(' NULLS NOT DISTINCT' if nulls else '')+(' WHERE '+predicate if predicate else '')+';')
    keys.append({'model': model, 'table': table, 'index': key, 'columns': columns,
                 'predicate': predicate, 'contract': 'active_original_owner_key' if active else 'immutable_original_owner_reference'})
    return key

# Retire old unscoped natural indexes by exact column sets. Legacy rows remain sealed and cannot reserve live keys.
old_keys = {
    'LearningCohort': [['organization_id', 'user_id', 'team_id', 'agent_id', 'scope']],
    'LearningEvidenceEvent': [['event_key']],
    'LearningRunMemory': [['run_id', 'revision_id']],
    'LearningEvaluationProof': [['body_hash'], ['fixture_run_id'], ['fixture_conversation_id'], ['fixture_browser_session_id']],
}
for name, groups in old_keys.items():
    for columns in groups:
        sql.append(f"""DO $old_key$ DECLARE c record; BEGIN
 FOR c IN SELECT x.conname FROM pg_constraint x WHERE x.conrelid='public.{TABLES[name]}'::regclass AND x.contype='u'
 AND (SELECT array_agg(a.attname::text ORDER BY k.ordinality) FROM unnest(x.conkey) WITH ORDINALITY k(attnum,ordinality)
 JOIN pg_attribute a ON a.attrelid=x.conrelid AND a.attnum=k.attnum)=ARRAY[{','.join(lit(c) for c in columns)}]::text[] LOOP
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I',{lit(TABLES[name])},c.conname);
 END LOOP;
END $old_key$;""")
add_key('LearningCohort', ['organization_id', 'team_id', 'user_id', 'agent_id', 'scope'], 'cohort_original_key', True, True)
add_key('LearningEvidenceEvent', ['organization_id', 'team_id', 'user_id', 'event_key'], 'event_original_owner_key', True)
add_key('LearningRunMemory', ['run_id', 'revision_id'], 'run_original_revision_key', True)
for field, label in [('body_hash', 'body'), ('fixture_run_id', 'run'),
                     ('fixture_conversation_id', 'conversation'), ('fixture_browser_session_id', 'browser')]:
    add_key('LearningEvaluationProof', ['organization_id', 'team_id', 'user_id', field], 'fixture_original_'+label+'_key', True, True)

edges = [
    ('LearningCohort', 'agent_id', 'Agent', 'NO ACTION'),
    ('LearningEvidenceStream', 'cohort_id', 'LearningCohort', 'CASCADE'),
    ('LearningEvidenceStream', 'agent_id', 'Agent', 'NO ACTION'),
    ('LearningEvidenceStream', 'thread_id', 'Thread', 'NO ACTION'),
    ('LearningEvidenceEvent', 'stream_id', 'LearningEvidenceStream', 'CASCADE'),
    ('LearningEvidenceEvent', 'run_id', 'Run', 'NO ACTION'),
    ('LearningEvidenceEvent', 'task_id', 'Task', 'NO ACTION'),
    ('LearningReview', 'stream_id', 'LearningEvidenceStream', 'CASCADE'),
    ('LearningSourceGrant', 'agent_id', 'Agent', 'NO ACTION'),
    ('LearningRunMemory', 'run_id', 'Run', 'CASCADE'),
    ('LearningRunMemory', 'agent_id', 'Agent', 'NO ACTION'),
    ('LearningEvaluationProof', 'agent_id', 'Agent', 'NO ACTION'),
]
for model in ('LearningEvidenceStream', 'LearningEvidenceEvent', 'LearningReview'):
    table = TABLES[model]
    # Existing broad FKs become non-cascading; only exact active owner tuples cascade.
    sql.append(f"""DO $old_fk$ DECLARE c record; definition text; BEGIN
 FOR c IN SELECT oid,conname FROM pg_constraint WHERE conrelid='public.{table}'::regclass AND contype='f' LOOP
  definition:=pg_get_constraintdef(c.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I',{lit(table)},c.conname);
  definition:=regexp_replace(definition,' ON (DELETE|UPDATE) (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition:=regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
   {lit(table)},c.conname,definition);
 END LOOP;
END $old_fk$;""")
for target in sorted({edge[2] for edge in edges} & set(NAMES)):
    add_key(target, ['id']+OWNER, 'reference_'+MODELS[target]['table'])
for source, local, target, action in edges:
    key = 'learning_fk_'+hashlib.sha256((source+local+target).encode()).hexdigest()[:20]
    sql.append(f'ALTER TABLE public.{q(TABLES[source])} ADD CONSTRAINT {q(key)} '
               +f'FOREIGN KEY({q(local)},'+','.join(q(c) for c in OWNER)+') '
               +f'REFERENCES public.{q(MODELS[target]["table"])}(id,'+','.join(q(c) for c in OWNER)+') '
               +f'ON DELETE {action} ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;')
for name in NAMES:
    if name == REPLAY:
        continue
    sql.append(f'ALTER TABLE public.{q(TABLES[name])} ADD CONSTRAINT learning_real_team '
               +'FOREIGN KEY(team_id,organization_id) REFERENCES public.teams(id,organization_id) '
               +'ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;')
changed = set(TABLES.values()) | {MODELS[target]['table'] for _, _, target, _ in edges}
sql += [function_registry(['learning_parent_visible', 'learning_native_source_matches', 'learning_row_visible', 'capture_learning_original']),
        "SELECT security.record_table_contracts('public',ARRAY["+','.join(lit(t) for t in sorted(changed))+']);']
out = ROOT/'api/prisma/migrations/20260930170030_learning_team_isolation/migration.sql'
compiled = '\n'.join(sql)+'\n'
if out.exists():
    assert out.read_text() == compiled, 'Published learning migration is immutable.'
else:
    out.parent.mkdir(exist_ok=True)
    out.write_text(compiled)
for name in NAMES:
    keys.append({'model': name, 'table': TABLES[name], 'index': TABLES[name]+'_pkey',
                 'columns': ['jti'] if name == REPLAY else ['id'],
                 'contract': 'fixed_issuer_callback_replay_namespace' if name == REPLAY else 'globally_generated_original_row_uuid'})
for name, index, columns in [
    ('LearningEvidenceStream', 'learning_evidence_streams_cohort_id_user_id_thread_id_key', ['cohort_id', 'user_id', 'thread_id']),
    ('LearningEvidenceEvent', 'learning_evidence_events_stream_id_sequence_key', ['stream_id', 'sequence']),
    ('LearningReview', 'learning_reviews_stream_id_after_sequence_through_sequence__key',
     ['stream_id', 'after_sequence', 'through_sequence', 'policy_version']),
]:
    keys.append({'model': name, 'table': TABLES[name], 'index': index, 'columns': columns,
                 'contract': 'immutable_original_parent_namespace'})
(ROOT/'packages/db/scripts/learning-unique-index-coverage.json').write_text(json.dumps(keys, indent=2)+'\n')
print('Compiled seven original-Team/private learning tables and one broker-only callback replay ledger.')

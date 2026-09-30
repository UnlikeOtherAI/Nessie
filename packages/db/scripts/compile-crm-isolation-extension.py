"""Source-evidenced core33 closure for the six CRM/import models added on main.

Published migrations and the historical audit snapshot remain immutable. This
compiler uses fixed metadata projections; provider payload IDs are never guessed
into Nessie references. Existing rows remain sealed until offline proof.
"""
import hashlib
import json
from schema_catalogue import ROOT, read_models
from reference_sql import q, lit, function_registry

MODELS = read_models()
NAMES = ['HubspotSyncConnection', 'HubspotSyncLink', 'HubspotSyncRun', 'HubspotSyncItem',
         'CommsCustomerImportBatch', 'CommsCustomerImportRow']
CATALOGUE = json.loads((ROOT/'packages/db/scripts/isolation-catalogue.json').read_text())
assert {x['model'] for x in CATALOGUE} == set(MODELS) and len(CATALOGUE) == 302
OWNER = ['organization_id', 'team_id', 'isolation_state']
META = {
 'HubspotSyncConnection': ['id', 'portal_id', 'connection_ref'],
 'HubspotSyncLink': ['id', 'connection_id'],
 'HubspotSyncRun': ['id', 'connection_id', 'requester_user_id', 'portal_id', 'state'],
 'HubspotSyncItem': ['id', 'run_id'],
 'CommsCustomerImportBatch': ['id', 'owner_subject', 'authority_id', 'authority_updated_at', 'provider',
  'source_page_id', 'source_version_id', 'source_attachment_id', 'source_attachment_fingerprint'],
 'CommsCustomerImportRow': ['id', 'batch_id'],
}
TARGETS = {
 'Team': ['id', 'organization_id', 'system_managed'], 'Organization': ['id'], 'User': ['id'],
 'McpOAuthSecret': ['ref']+OWNER, 'CommsCrmAuthority': ['id', 'provider', 'updated_at', 'external_org_id', 'external_team_id']+OWNER,
 'KnowledgePage': ['id']+OWNER, 'KnowledgePageVersion': ['id', 'page_id', 'attachment_id']+OWNER,
 'Attachment': ['id', 'storage_key', 'content_digest', 'content_byte_length', 'size_bytes', 'created_at']+OWNER,
 'KnowledgePageVersionBasisScope': ['version_id', 'scope_type', 'scope_id'],
 'KnowledgePageVersionDisclosureSource': ['version_id'],
}
SCOPED_EDGES = [
 ('HubspotSyncConnection', ['connection_ref'], 'McpOAuthSecret', ['ref'], 'NO ACTION'),
 ('HubspotSyncLink', ['connection_id'], 'HubspotSyncConnection', ['id'], 'CASCADE'),
 ('HubspotSyncRun', ['connection_id'], 'HubspotSyncConnection', ['id'], 'CASCADE'),
 ('HubspotSyncItem', ['run_id'], 'HubspotSyncRun', ['id'], 'CASCADE'),
 ('CommsCustomerImportBatch', ['authority_id'], 'CommsCrmAuthority', ['id'], 'NO ACTION'),
 ('CommsCustomerImportBatch', ['source_page_id'], 'KnowledgePage', ['id'], 'NO ACTION'),
 ('CommsCustomerImportBatch', ['source_version_id'], 'KnowledgePageVersion', ['id'], 'NO ACTION'),
 ('CommsCustomerImportBatch', ['source_attachment_id'], 'Attachment', ['id'], 'NO ACTION'),
 ('CommsCustomerImportRow', ['batch_id'], 'CommsCustomerImportBatch', ['id'], 'CASCADE'),
]
NATURAL_KEYS = [
 ('HubspotSyncConnection', ['organization_id','team_id'], 'true'),
 ('HubspotSyncLink', ['connection_id','object_group','hubspot_id'], 'true'),
 ('HubspotSyncLink', ['connection_id','object_group','deepcrm_id'], 'true'),
 ('HubspotSyncRun', ['connection_id'], "state NOT IN ('completed','stopped','failed')"),
 ('HubspotSyncItem', ['run_id','object_group','source_side','source_id'], 'true'),
 ('CommsCustomerImportRow', ['batch_id','ordinal'], 'true'),
]
KEY_NAMES = [
 'hubspot_sync_connections_organization_id_team_id_key',
 'hubspot_sync_links_connection_id_object_group_hubspot_id_key',
 'hubspot_sync_links_connection_id_object_group_deepcrm_id_key', 'hubspot_sync_runs_one_active',
 'hubspot_sync_items_run_id_object_group_source_side_source_id_key',
 'comms_customer_import_rows_batch_id_ordinal_key',
]
sql = ['-- Core33: exact-Team CRM/import ownership; original-human imports and editor consent lineage.']
functions, changed, keys = [], set(), []


def table(model):
 return MODELS[model]['table']


def columns(names):
 return ','.join(q(name) for name in names)


def projected(model, alias='x'):
 return 'jsonb_build_object('+','.join(lit(c)+','+alias+'.'+q(c) for c in META[model]+OWNER)+')'


def active_target(target, local, remote='id'):
 return ('EXISTS(SELECT 1 FROM public.'+q(table(target))+' t WHERE t.'+q(remote)+"::text=r->>"+lit(local)
  +" AND t.organization_id::text=r->>'organization_id' AND t.team_id::text=r->>'team_id' AND t.isolation_state='active')")


for model in NAMES:
 spec = MODELS[model]; name = table(model); fields = spec['fields']
 assert {f['column'] for f in fields.values()} >= set(META[model]+OWNER)
 if model not in ('HubspotSyncConnection','CommsCustomerImportBatch'):
  sql += [f'ALTER TABLE public.{q(name)} ADD COLUMN organization_id uuid, ADD COLUMN team_id uuid;']
 sql += [f"ALTER TABLE public.{q(name)} ADD COLUMN isolation_state text NOT NULL DEFAULT 'sealed';",
  f"ALTER TABLE public.{q(name)} ADD CONSTRAINT {q('iso33_'+name+'_owner')} CHECK(isolation_state IN ('active','sealed','quarantined')"
  +" AND (isolation_state<>'active' OR (organization_id IS NOT NULL AND team_id IS NOT NULL)));",
  f"INSERT INTO security.quarantine_entries(table_name,row_locator,reason_code) SELECT {lit(name)},jsonb_build_object('id',id),"
  +f"'PREISOLATION_CRM_CONTENT_UNADMITTED' FROM public.{q(name)};",
  f'REVOKE ALL ON public.{q(name)} FROM PUBLIC;',
  f'ALTER TABLE public.{q(name)} ENABLE ROW LEVEL SECURITY;', f'ALTER TABLE public.{q(name)} FORCE ROW LEVEL SECURITY;',
  f'ALTER TABLE public.{q(name)} OWNER TO nessie_data_owner;',
  'INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,model_name,model_class,org_column,team_column) VALUES('
  +','.join(lit(v) for v in ['public',name,'table',model,'T','organization_id','team_id'])+');',
  f'GRANT SELECT,INSERT,UPDATE,DELETE ON public.{q(name)} TO nessie_runtime;',
  f"CREATE TRIGGER isolation_000_owner BEFORE INSERT OR UPDATE ON public.{q(name)} FOR EACH ROW EXECUTE FUNCTION "
  +"security.guard_content_owner('organization_id','team_id','');",
  f"CREATE TRIGGER isolation_030_stable_identity BEFORE UPDATE ON public.{q(name)} FOR EACH ROW EXECUTE FUNCTION security.guard_stable_primary_key('id');",
  f"CREATE TRIGGER isolation_090_parent_serial BEFORE INSERT OR UPDATE OR DELETE ON public.{q(name)} FOR EACH ROW EXECUTE FUNCTION "
  +'security.serialize_parent_metadata('+lit(','.join(META[model]+OWNER))+');',
  f"CREATE INDEX {q('iso33_'+name+'_owner_idx')} ON public.{q(name)}(organization_id,team_id) WHERE isolation_state='active';"]
 changed.add(name)
 keys.append({'table':name,'model':model,'index':name+'_pkey','columns':['id'],'contract':'stable_global_row_identity'})

sql += ['ALTER TABLE public.comms_customer_import_batches ADD COLUMN source_page_id uuid, ADD COLUMN source_version_id uuid;',
 'ALTER TABLE public.agent_local_inference_bindings ADD COLUMN prepared_editor_session_id uuid, ADD COLUMN prepared_editor_scope_generation bigint;',
 "ALTER TABLE public.agent_local_inference_bindings ADD CONSTRAINT iso33_prepared_editor_pair CHECK("
 +"(prepared_editor_session_id IS NULL)=(prepared_editor_scope_generation IS NULL)"
 +" AND (prepared_editor_scope_generation IS NULL OR prepared_editor_scope_generation>=0)"
 +" AND (isolation_state<>'active' OR status NOT IN ('consented_pending_activation','active') OR "
 +"(prepared_editor_user_id IS NOT NULL AND prepared_editor_session_id IS NOT NULL AND prepared_editor_scope_generation IS NOT NULL)));",
 (ROOT/'packages/db/scripts/templates/crm-import-boundaries.sql').read_text()]
functions += ['normalize_customer_import_source','customer_import_pins_visible','customer_import_row_visible','guard_customer_import_record_key','capture_prepared_editor_session']
changed.add('agent_local_inference_bindings')
sql += ["CREATE TRIGGER isolation_015_document_source BEFORE INSERT OR UPDATE ON public.comms_customer_import_batches "
        'FOR EACH ROW EXECUTE FUNCTION security.normalize_customer_import_source();']

# Fixed current-row deferred validation never validates stale NEW after a later edit or cascade.
for model in NAMES:
 name=table(model); predicates=["EXISTS(SELECT 1 FROM public.teams t WHERE t.id::text=r->>'team_id'"
  +" AND t.organization_id::text=r->>'organization_id' AND NOT t.system_managed)"]
 for source,local,target,remote,_ in SCOPED_EDGES:
  if source==model:
   predicate=active_target(target,local[0],remote[0])
   if MODELS[model]['fields'][next(f for f,v in MODELS[model]['fields'].items() if v['column']==local[0])]['nullable']:
    predicate="(r->>"+lit(local[0])+' IS NULL OR '+predicate+')'
   predicates.append(predicate)
 if model=='HubspotSyncRun':
  predicates += ["EXISTS(SELECT 1 FROM public.users u WHERE u.id::text=r->>'requester_user_id')",
   "(r->>'state' IN ('completed','stopped','failed') OR EXISTS(SELECT 1 FROM public.hubspot_sync_connections c "
   +"WHERE c.id::text=r->>'connection_id' AND c.portal_id=r->>'portal_id' AND c.organization_id::text=r->>'organization_id'"
   +" AND c.team_id::text=r->>'team_id' AND c.isolation_state='active'))"]
 if model=='CommsCustomerImportBatch':
  predicates += ["EXISTS(SELECT 1 FROM public.users u WHERE u.id::text=r->>'owner_subject')",
   "((r->>'source_page_id' IS NULL AND r->>'source_version_id' IS NULL AND r->>'source_attachment_id' IS NULL "
   +"AND r->>'source_attachment_fingerprint' IS NULL) OR EXISTS(SELECT 1 FROM public.knowledge_page_versions v "
   +"WHERE v.id::text=r->>'source_version_id' AND v.page_id::text=r->>'source_page_id' "
   +"AND v.attachment_id::text=r->>'source_attachment_id' AND v.organization_id::text=r->>'organization_id' "
   +"AND v.team_id::text=r->>'team_id' AND v.isolation_state='active'))"]
 valid='valid_'+name+'_references'; enforce='enforce_'+name+'_references'
 sql += [f'CREATE FUNCTION security.{valid}(r jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER '
  +'SET search_path=pg_catalog,security AS $refs$ SELECT '+' AND '.join('('+p+')' for p in predicates)+' $refs$;',
  f'ALTER FUNCTION security.{valid}(jsonb) OWNER TO nessie_reference_guard_owner;',
  f'REVOKE ALL ON FUNCTION security.{valid}(jsonb) FROM PUBLIC;',
  f'''CREATE FUNCTION security.{enforce}() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,security AS $final$
DECLARE r jsonb;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 SELECT {projected(model)} INTO r FROM public.{q(name)} x WHERE x.id=NEW.id;
 IF r IS NULL OR r->>'isolation_state'<>'active' THEN RETURN NEW; END IF;
 IF NOT security.{valid}(r) THEN RAISE EXCEPTION 'Scoped CRM references refused' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $final$;''',
  f'ALTER FUNCTION security.{enforce}() OWNER TO nessie_reference_guard_owner;',
  f'REVOKE ALL ON FUNCTION security.{enforce}() FROM PUBLIC;',
  f'CREATE CONSTRAINT TRIGGER isolation_110_references AFTER INSERT OR UPDATE ON public.{q(name)} '
  +f'DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.{enforce}();']
 functions += [valid,enforce]
 if model=='CommsCustomerImportBatch':
  private=("owner_subject=(SELECT security.verified_scope()->>'principalId') AND security.customer_import_pins_visible("
  +'organization_id,team_id,authority_id,authority_updated_at,provider::text,source_page_id,source_version_id,source_attachment_id,source_attachment_fingerprint)')
 elif model=='CommsCustomerImportRow':
  private='security.customer_import_row_visible(batch_id)'
 else:
  private="(SELECT security.verified_scope()->>'principalKind')='user' AND (SELECT security.verified_scope()->>'authorityKind')='human_session'"
 for operation in ('select','insert','update','delete'):
  predicate=("isolation_state='active' AND organization_id=(SELECT (security.verified_scope()->>'organizationId')::uuid) "
  +"AND team_id=(SELECT (security.verified_scope()->>'teamId')::uuid) AND "+private)
  predicate+=' AND security.scope_row_permitted('+lit(name)+',to_jsonb('+q(name)+'),'+lit(operation)+')'
  clause=f'WITH CHECK({predicate})' if operation=='insert' else f'USING({predicate})'
  if operation=='update': clause+=f' WITH CHECK({predicate})'
  sql += [f'CREATE POLICY exact_team_{operation} ON public.{q(name)} FOR {operation.upper()} TO nessie_runtime {clause};']

# Source-version placement and live sync portal changes recheck only actual final dependents.
for target,child,condition in [
 ('KnowledgePageVersion','CommsCustomerImportBatch','x.source_version_id=OLD.id'),
 ('HubspotSyncConnection','HubspotSyncRun','x.connection_id=OLD.id'),
]:
 name='crm33_recheck_'+table(target)
 sql += [f'''CREATE FUNCTION security.{name}() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,security AS $reverse$
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN
  IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM public.{q(table(child))} x WHERE {condition} AND x.isolation_state='active'
  AND NOT security.valid_{table(child)}_references({projected(child)})) THEN
  RAISE EXCEPTION 'Current CRM source lineage refused' USING ERRCODE='23514';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $reverse$;''',
 f'ALTER FUNCTION security.{name}() OWNER TO nessie_reference_guard_owner;',
 f'REVOKE ALL ON FUNCTION security.{name}() FROM PUBLIC;',
 f'CREATE CONSTRAINT TRIGGER isolation_115_crm_dependents AFTER UPDATE OR DELETE ON public.{q(table(target))} '
 +f'DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION security.{name}();']
 functions.append(name); changed.add(table(target))

# New live indexes are separately classified; the 702-entry historical baseline stays frozen.
for (model,cols,predicate),key in zip(NATURAL_KEYS,KEY_NAMES):
 name=table(model); active="isolation_state='active' AND ("+predicate+')'
 sql += [f'DROP INDEX public.{q(key)};',f'CREATE UNIQUE INDEX {q(key)} ON public.{q(name)}({columns(cols)}) WHERE {active};']
 keys.append({'table':name,'model':model,'index':key[:63],'columns':cols,'predicate':active,
  'contract':'active_exact_team_natural_key' if model=='HubspotSyncConnection' else 'active_immutable_exact_team_parent_key'})

# Replace every original broad cascade with deferred existence NO ACTION. Only active tuple cascades remain.
for model in NAMES:
 name=table(model)
 sql.append(f'''DO $old$ DECLARE item record; definition text; BEGIN
 FOR item IN SELECT c.oid,c.conname FROM pg_constraint c WHERE c.contype='f' AND c.conrelid='public.{name}'::regclass LOOP
  definition := pg_get_constraintdef(item.oid);
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I',{lit(name)},item.conname);
  definition := regexp_replace(definition,' ON (DELETE|UPDATE) (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)','','g');
  definition := regexp_replace(definition,'( NOT VALID| NOT DEFERRABLE| DEFERRABLE| INITIALLY DEFERRED| INITIALLY IMMEDIATE)','','g');
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID',
   {lit(name)},item.conname,definition);
 END LOOP;
END $old$;''')
 sql += [f'ALTER TABLE public.{q(name)} ADD CONSTRAINT {q("iso33_"+name+"_real_team")} '
  +'FOREIGN KEY(team_id,organization_id) REFERENCES public.teams(id,organization_id) ON DELETE NO ACTION ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;']

for target in ['HubspotSyncConnection','HubspotSyncRun','CommsCustomerImportBatch','McpOAuthSecret']:
 name=table(target); cols=['ref' if target=='McpOAuthSecret' else 'id']+OWNER; key='iso33_'+name+'_ref'
 sql += [f'CREATE UNIQUE INDEX {q(key)} ON public.{q(name)}({columns(cols)});']
 keys.append({'table':name,'model':target,'index':key,'columns':cols,'contract':'immutable_exact_owner_state_reference_key'})
 changed.add(name)
for source,local,target,remote,action in SCOPED_EDGES:
 src,dst=table(source),table(target); key='iso33_fk_'+hashlib.sha256((src+local[0]+dst).encode()).hexdigest()[:20]
 sql += [f'ALTER TABLE public.{q(src)} ADD CONSTRAINT {q(key)} FOREIGN KEY({columns(local+OWNER)}) '
  +f'REFERENCES public.{q(dst)}({columns(remote+OWNER)}) ON DELETE {action} ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;']

# Original metadata-parent fields never relocate a receipt into another object, even in the same Team.
stable={'HubspotSyncLink':'connection_id','HubspotSyncRun':'connection_id,portal_id','HubspotSyncItem':'run_id',
        'CommsCustomerImportRow':'batch_id,ordinal,idempotency_key'}
for model,cols in stable.items():
 sql += [f'CREATE TRIGGER isolation_035_stable_parent BEFORE UPDATE ON public.{q(table(model))} FOR EACH ROW '
  +'EXECUTE FUNCTION security.guard_stable_primary_key('+lit(cols)+');']
for model,metadata in {**TARGETS,**{m:META[m]+OWNER for m in NAMES}}.items():
 name=table(model)
 assert set(metadata)<={f['column'] for f in MODELS[model]['fields'].values()}, model
 sql += [f'GRANT SELECT({columns(metadata)}) ON public.{q(name)} TO nessie_reference_guard_owner;',
         f'CREATE POLICY crm33_metadata ON public.{q(name)} FOR SELECT TO nessie_reference_guard_owner USING(true);']
 changed.add(name)

sql += [function_registry(functions),"SELECT security.record_table_contracts('public',ARRAY["+','.join(lit(t) for t in sorted(changed))+']);']
destination=ROOT/'api/prisma/migrations/20260930103300_crm_import_team_isolation/migration.sql'
destination.parent.mkdir(exist_ok=True)
compiled='\n'.join(sql)+'\n'
if destination.exists():
 assert destination.read_text()==compiled, 'Published migration is immutable; add a correction.'
else:
 destination.write_text(compiled)
(ROOT/'packages/db/scripts/crm-unique-index-coverage.json').write_text(json.dumps(keys,indent=2)+'\n')
json_contracts = {
 'HubspotSyncConnection': {'config': 'bounded remote field mapping; no local content pointer'},
 'HubspotSyncLink': {'baseline': 'salted equality fingerprints; remote field keys, no copied CRM values'},
 'HubspotSyncRun': {'config': 'immutable remote field mapping snapshot', 'cursor': 'closed scan group/side and opaque provider cursor'},
 'HubspotSyncItem': {'decision': 'closed action/side selection and remote target ID/stamps',
                    'operation': 'closed delivery journal; opaque provider target, no write payload'},
 'CommsCustomerImportBatch': {'source': 'closed upload/document union; exact normalized page/version/attachment metadata'},
 'CommsCustomerImportRow': {'recordKey': 'closed provider + pinned authority org/team tuple; opaque remote recordId'},
}
record=[]
for model in NAMES:
 actual={f for f,v in MODELS[model]['fields'].items() if v['type']=='Json'}
 assert actual==set(json_contracts[model]), (model,actual)
 record.append({'model':model,'table':table(model),'class':'T','originalOwner':
  'original_human' if model.startswith('CommsCustomerImport') else 'real_team_product_management',
  'metadataColumns':META[model]+OWNER,'references':[
   {'columns':local,'target':target,'targetColumns':remote,'ownerState':'exact_org_team_active','delete':action}
   for source,local,target,remote,action in SCOPED_EDGES if source==model],
  'json':json_contracts[model],
  'providerOpaque': {
   'HubspotSyncConnection':['portalId'], 'HubspotSyncLink':['hubspotId','deepcrmId'],
   'HubspotSyncRun':['portalId'], 'HubspotSyncItem':['sourceId','targetId','candidateIds'],
   'CommsCustomerImportRow':['recordKey.recordId'],
  }.get(model,[]),
  'sources':['packages/schemas/src/hubspot-sync.ts','api/src/services/hubspot-sync/protocol.ts']
   if model.startswith('Hubspot') else ['packages/schemas/src/comms-customer-imports.ts',
     'packages/schemas/src/comms-customers.ts','api/src/services/comms/customer-import/source.ts',
     'api/src/services/comms/customer-provider-resolution.ts'],
 })
(ROOT/'packages/db/scripts/crm-model-isolation-coverage.json').write_text(json.dumps(record,indent=2)+'\n')

print(f'Closed {len(NAMES)} private CRM models, {len(SCOPED_EDGES)} exact references, {len(keys)} unique indexes.')

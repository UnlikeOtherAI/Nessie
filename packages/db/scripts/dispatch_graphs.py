"""Compile equality paths and write columns for exact mechanical continuations."""
from dispatch_selectors import GRAPHS, GRANTS, columns, literal, quote
from mechanical_values import prepare_values_sql

API_KINDS = ['api_approval_expiry', 'api_agent_card_expiry', 'api_push_presence_expiry',
             'api_local_inference_expiry', 'reconcile_protected_grants', 'reconcile_pa_grants']
API_ARRAY = 'ARRAY[' + ','.join(literal(kind) for kind in API_KINDS) + ']::text[]'


def equality_path(grant, root='target.metadata', row='row_metadata'):
    path = grant['equalityPath']
    assert path and path[0][0] == 'root'
    clauses = []
    aliases = {}
    from_clause = ''
    for index, (source, source_column, table, target_column) in enumerate(path):
        assert target_column in columns(table), (table, target_column)
        if source == 'root':
            source_value = f"{root}->>{literal(source_column)}"
        elif source == grant['table']:
            assert source_column in columns(source), (source, source_column)
            source_value = f"{row}->>{literal(source_column)}"
        else:
            assert source in aliases and source_column in columns(source), (source, source_column)
            GRANTS[source].add(source_column)
            source_value = f'{aliases[source]}.{quote(source_column)}::text'
        if table == grant['table']:
            clauses.append(f"({row}->>{literal(target_column)})=({source_value})")
            continue
        alias = 'edge' + str(index)
        GRANTS[table] |= {target_column, 'organization_id', 'team_id', 'isolation_state'}
        from_clause += (' FROM ' if not from_clause else ',') + f'public.{quote(table)} {alias}'
        clauses.append(f'{alias}.{quote(target_column)}::text=({source_value})')
        clauses.append(f"{alias}.isolation_state='active' AND {alias}.organization_id=target.organization_id "
                       f'AND {alias}.team_id=target.team_id')
        aliases[table] = alias
    return ('EXISTS(SELECT 1' + from_clause + ' WHERE ' + ' AND '.join(clauses) + ')'
            if from_clause else '(' + ' AND '.join(clauses) + ')')


def compile_graphs():
    branches = []
    for graph in GRAPHS:
        grants = []
        for grant in graph['grants']:
            path = equality_path(grant)
            grants.append('IF target_table=' + literal(grant['table'])
                          + ' AND operation=ANY(ARRAY[' + ','.join(literal(v) for v in grant['verbs'])
                          + ']::text[]) AND (' + path + ') THEN RETURN true; END IF;')
        branches.append('IF target.kind=' + literal(graph['kind']) + ' AND target.source_variant='
                        + literal(graph['sourceVariant']) + ' THEN\n ' + '\n '.join(grants) + '\nEND IF;')
    sql = ['''CREATE FUNCTION security.mechanical_scope_target() RETURNS security.sweep_target_refs
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $target$
DECLARE scope jsonb := security.verified_scope(); target security.sweep_target_refs;
BEGIN
 IF scope IS NULL OR scope->>'scopeMode'<>'mechanical' OR scope->>'principalKind'<>'service'
  OR scope->>'authorityKind'<>'sweep_claim' THEN RETURN NULL; END IF;
 SELECT r.* INTO target FROM security.sweep_target_refs r WHERE r.id=(scope->>'sweepTargetId')::uuid
  AND r.organization_id=(scope->>'organizationId')::uuid AND r.team_id=(scope->>'teamId')::uuid
  AND r.revision=scope->>'sweepTargetRevision' AND r.kind=scope->>'sweepKind'
  AND r.source_variant=scope->>'sweepSourceVariant';
 RETURN target;
END $target$;''', '''CREATE OR REPLACE FUNCTION security.sweep_row_permitted(
 target_table text,row_metadata jsonb,operation text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $graph$
DECLARE target security.sweep_target_refs := security.mechanical_scope_target();
BEGIN
 IF target.id IS NULL OR row_metadata->>'organization_id'<>target.organization_id::text
  OR row_metadata->>'team_id'<>target.team_id::text THEN RETURN false; END IF;
 IF target.kind=ANY(''' + API_ARRAY + ''') THEN
  IF to_regprocedure('security.api_mechanical_row_permitted(jsonb,text,text,jsonb)') IS NULL THEN RETURN false; END IF;
  IF NOT COALESCE(security.api_mechanical_row_permitted(to_jsonb(target),target_table,operation,row_metadata),false)
   THEN RETURN false; END IF;
 END IF;
 ''' + '\n'.join(branches) + '''
 RETURN false;
END $graph$;''', '''CREATE OR REPLACE FUNCTION security.scope_row_permitted(target_table text,row_metadata jsonb,operation text)
 RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog,security AS $scope$
DECLARE scope jsonb := security.verified_scope();
BEGIN
 IF scope IS NULL THEN RETURN false; END IF;
 IF scope->>'scopeMode'='mechanical' THEN
  -- Mechanical queue children are closed until their distinct topic/sink guard exists.
  IF scope->>'authorityKind'<>'sweep_claim' OR scope->>'principalKind'<>'service' THEN RETURN false; END IF;
  RETURN security.sweep_row_permitted(target_table,row_metadata,operation);
 END IF;
 IF scope->>'authorityKind'='sweep_claim' THEN
  RETURN scope->>'scopeMode'='configured' AND scope->>'principalKind'='user';
 END IF;
 RETURN true;
END $scope$;''']
    changes = []
    for graph in GRAPHS:
        for grant in graph['grants']:
            if 'update' not in grant['verbs']:
                continue
            allowed = grant['writeColumns']
            assert allowed and set(allowed) <= columns(grant['table']), (graph['kind'], grant['table'])
            changes.append('IF target.kind=' + literal(graph['kind']) + ' AND target.source_variant='
                           + literal(graph['sourceVariant']) + ' AND target_table=' + literal(grant['table'])
                           + ' AND (' + equality_path(grant, row='old_row') + ') THEN\n'
                           + " IF old_row-ARRAY[" + ','.join(literal(c) for c in allowed)
                           + "]::text[]=new_row-ARRAY[" + ','.join(literal(c) for c in allowed)
                           + ']::text[] THEN permitted := true; END IF;\nEND IF;')
    sql.append('''CREATE FUNCTION security.mechanical_update_permitted(target_table text,old_row jsonb,new_row jsonb)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $change$
DECLARE target security.sweep_target_refs := security.mechanical_scope_target(); permitted boolean := false;
BEGIN
 IF target.id IS NULL THEN RETURN false; END IF;
 ''' + '\n'.join(changes) + '''
 IF target.kind='execution_lease_renew' AND target_table='execution_leases' THEN
  permitted := permitted AND old_row->>'status'='acknowledged' AND new_row->>'status'='acknowledged'
   AND (new_row->>'expires_at')::timestamptz>statement_timestamp()
   AND (new_row->>'expires_at')::timestamptz<=statement_timestamp()+interval '5 minutes';
 END IF;
 IF target.kind='dead_queue_job_expire' AND target_table='queue_jobs' THEN
  permitted := permitted AND old_row->>'status'='processing' AND (old_row->>'locked_until')::timestamptz<statement_timestamp()
   AND (old_row->>'attempt')::integer>=(old_row->>'max_attempts')::integer AND new_row->>'status'='dead'
   AND new_row->>'locked_until' IS NULL AND new_row->>'error_message'='lock_expired_at_max_attempts';
 END IF;
 IF target.kind=ANY(''' + API_ARRAY + ''') THEN
  IF to_regprocedure('security.api_mechanical_update_permitted(jsonb,text,jsonb,jsonb)') IS NULL THEN RETURN false; END IF;
  permitted := permitted AND COALESCE(security.api_mechanical_update_permitted(
   to_jsonb(target),target_table,old_row,new_row),false);
 END IF;
 RETURN permitted;
END $change$;''')
    sql.append(prepare_values_sql(API_ARRAY))
    sql.append('''CREATE FUNCTION security.guard_mechanical_write() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $write$
DECLARE scope jsonb := security.verified_scope(); target security.sweep_target_refs; prepared jsonb;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') THEN
  IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
 END IF;
 IF TG_TABLE_NAME='queue_jobs' AND TG_OP='UPDATE'
  AND pg_has_role(session_user,'nessie_dispatch_control','MEMBER') THEN
  IF NOT security.dispatch_queue_transition_permitted(to_jsonb(OLD),to_jsonb(NEW)) THEN
   RAISE EXCEPTION 'Fixed dispatch transition refused' USING ERRCODE='42501'; END IF;
  RETURN NEW;
 END IF;
 IF scope IS NULL THEN RAISE EXCEPTION 'Original scope required' USING ERRCODE='42501'; END IF;
 IF scope->>'scopeMode' IS DISTINCT FROM 'mechanical' THEN
  IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
 END IF;
 SELECT r.* INTO target FROM security.sweep_target_refs r WHERE r.id=(scope->>'sweepTargetId')::uuid FOR UPDATE;
 IF target.id IS NULL THEN RAISE EXCEPTION 'Original target required' USING ERRCODE='42501'; END IF;
 IF TG_OP<>'DELETE' THEN
  prepared := security.prepare_mechanical_write_values(TG_TABLE_NAME,to_jsonb(OLD),to_jsonb(NEW),lower(TG_OP));
  IF prepared IS NULL THEN RAISE EXCEPTION 'Mechanical values refused' USING ERRCODE='42501'; END IF;
  NEW := jsonb_populate_record(NEW,prepared);
 END IF;
 IF TG_OP='UPDATE' AND NOT security.mechanical_update_permitted(TG_TABLE_NAME,to_jsonb(OLD),to_jsonb(NEW)) THEN
  RAISE EXCEPTION 'Mechanical write columns refused' USING ERRCODE='42501'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $write$;''')
    sql.append('''CREATE FUNCTION security.record_mechanical_sweep_effect() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $effect$
DECLARE fields jsonb := security.verified_team_frame(); receipt security.sweep_claim_receipts;
 target security.sweep_target_refs; candidate jsonb; expected jsonb; old_row jsonb := to_jsonb(OLD);
 new_row jsonb; part record; parent_part record; terminal boolean := false;
BEGIN
 IF pg_has_role(session_user,'nessie_data_owner','MEMBER') OR fields IS NULL OR fields->>12<>'sweep_claim' THEN
  IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
 END IF;
 SELECT c.* INTO receipt FROM security.sweep_claim_receipts c JOIN security.worker_boot_receipts b ON b.id=c.worker_boot_id
  JOIN security.scope_deployments d ON d.singleton AND d.active AND d.audience=b.deployment_audience AND d.generation=b.generation
  WHERE c.id=(fields->>13)::uuid AND c.fence=fields->>14 AND c.organization_id=(fields->>7)::uuid
   AND c.team_id=(fields->>8)::uuid AND c.principal_kind='service' AND c.principal_id=fields->>10
   AND c.subject_version::text=fields->>11 AND c.settled_at IS NULL AND c.lease_expires_at>statement_timestamp()
   AND c.admission_expires_at>statement_timestamp() AND c.admission_digest=c.nonce_digest
   AND (fields->>18)::bigint<=floor(extract(epoch FROM c.admission_expires_at)*1000)::bigint
   AND b.revoked_at IS NULL AND b.expires_at>statement_timestamp()
   AND security.source_authority_active(c.source_authority_ref,c.source_authority_fence,c.organization_id,c.team_id,
    c.principal_kind,c.principal_id,c.subject_version::text) FOR UPDATE OF c;
 IF receipt.id IS NULL THEN
  IF fields->>9='service' THEN RAISE EXCEPTION 'Original mechanical receipt expired' USING ERRCODE='42501'; END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
 END IF;
 SELECT * INTO target FROM security.sweep_target_refs r WHERE r.id=receipt.target_id
  AND r.revision=receipt.target_revision;
 IF target.id IS NULL THEN RAISE EXCEPTION 'Original target changed' USING ERRCODE='42501'; END IF;
 expected := target.metadata;
 IF TG_OP='UPDATE' THEN new_row := to_jsonb(NEW); END IF;
 IF TG_TABLE_NAME=target.target_table THEN
  IF TG_OP='DELETE' THEN terminal := true;
  ELSE
   FOR part IN SELECT * FROM jsonb_each(target.metadata) LOOP
    IF jsonb_typeof(part.value)<>'object' AND new_row ? part.key THEN
     expected := jsonb_set(expected,ARRAY[part.key],new_row->part.key);
    END IF;
   END LOOP;
  END IF;
 ELSE
  FOR parent_part IN SELECT * FROM jsonb_each(target.metadata) LOOP
   IF parent_part.key=TG_TABLE_NAME AND parent_part.value->>'id'=old_row->>'id' THEN
    IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Parent deletion is not a mechanical root effect' USING ERRCODE='42501'; END IF;
    FOR part IN SELECT * FROM jsonb_each(parent_part.value) LOOP
     IF new_row ? part.key THEN expected := jsonb_set(expected,ARRAY[parent_part.key,part.key],new_row->part.key); END IF;
    END LOOP;
   END IF;
  END LOOP;
 END IF;
 candidate := security.dispatch_candidate_current(target.kind,target.source_variant,target.target_key);
 IF NOT terminal AND (candidate IS NULL OR candidate->'metadata' IS DISTINCT FROM expected
  OR candidate->>'organizationId'<>receipt.organization_id::text OR candidate->>'teamId'<>receipt.team_id::text) THEN
  RAISE EXCEPTION 'Concurrent target change refused' USING ERRCODE='42501'; END IF;
 IF terminal THEN
  UPDATE security.sweep_claim_receipts SET effect_terminal=true,effect_backend_pid=pg_backend_pid(),
   effect_full_xid=pg_current_xact_id()::text WHERE id=receipt.id;
 ELSE
  UPDATE security.sweep_target_refs SET revision=candidate->>'revision',metadata=expected WHERE id=target.id;
  UPDATE security.sweep_claim_receipts SET target_revision=candidate->>'revision',effect_backend_pid=pg_backend_pid(),
   effect_full_xid=pg_current_xact_id()::text WHERE id=receipt.id;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $effect$;''')
    graph_tables = sorted({g['table'] for graph in GRAPHS for g in graph['grants']})
    for table in graph_tables:
        sql.append(f'CREATE TRIGGER isolation_060_mechanical_write BEFORE INSERT OR UPDATE OR DELETE ON public.{quote(table)} '
                   'FOR EACH ROW EXECUTE FUNCTION security.guard_mechanical_write();')
        sql.append(f'CREATE TRIGGER isolation_070_mechanical_effect AFTER UPDATE OR DELETE ON public.{quote(table)} '
                   'FOR EACH ROW EXECUTE FUNCTION security.record_mechanical_sweep_effect();')
    return sql, graph_tables

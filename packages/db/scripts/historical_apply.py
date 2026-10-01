"""Generate fixed offline ownership commands and explicit current validators."""
from schema_catalogue import ROOT


def compile_apply(models, key, q, lit, registry_digest, selected_condition):
    names, statements = [], []
    cases = {action: [] for action in ('read', 'lock', 'stamp', 'validate')}
    for model, spec in models.items():
        if not spec.get('teamColumn'):
            continue
        table = spec['table']
        org, team = q(spec['orgColumn']), q(spec['teamColumn'])
        cases['read'].append('WHEN ' + lit(table) + ' THEN SELECT v INTO result FROM security.offline_snapshot_'
            + table + '(batch,NULL,1,row_key) v;')
        cases['lock'].append('WHEN ' + lit(table) + ' THEN PERFORM 1 FROM public.' + q(table)
            + ' t WHERE ' + key(model) + '=row_key FOR UPDATE; result:=FOUND;')
        # No body, pointer, timestamp, source selector or unproved private owner is changed.
        cases['stamp'].append('WHEN ' + lit(table) + ' THEN UPDATE public.' + q(table) + ' t SET '
            + org + '=CASE WHEN d->>\'disposition\'=\'eligible\' THEN (d->\'owner\'->>\'organizationId\')::uuid ELSE t.' + org + ' END,'
            + team + '=CASE WHEN d->>\'disposition\'=\'eligible\' THEN (d->\'owner\'->>\'teamId\')::uuid ELSE t.' + team + ' END,'
            + "isolation_state=CASE WHEN d->>'disposition'='eligible' THEN 'active' ELSE 'sealed' END"
            + ' WHERE ' + key(model) + '=row_key AND (d->>\'disposition\'=\'quarantine\' OR '
            + '(t.' + org + ' IS NULL OR t.' + org + "::text=d->'owner'->>'organizationId') AND (t."
            + team + ' IS NULL OR t.' + team + "::text=d->'owner'->>'teamId')); result:=FOUND;")
        # Registered current functions include later immutable corrections. Never snapshot an obsolete definition.
        validation = []
        for suffix in ('references', 'parents'):
            name = 'valid_' + table + '_' + suffix
            validation.append("IF to_regprocedure('security." + name + "(jsonb)') IS NOT NULL THEN "
                + "EXECUTE 'SELECT security." + name + "($1)' INTO valid USING r; result:=result AND COALESCE(valid,false); END IF;")
        if model.startswith('Learning'):
            # Callback/source stamps need original source admission, so unproved historic grants never activate.
            validation.append("IF r->>'user_id' IS NULL AND " + lit(model) + " NOT IN ('LearningCohort','LearningEvaluationProof') "
                + "THEN result:=false; END IF;")
        cases['validate'].append('WHEN ' + lit(table) + ' THEN SELECT to_jsonb(t) INTO r FROM public.' + q(table)
            + ' t WHERE ' + key(model) + '=row_key; result:=r IS NOT NULL; ' + ' '.join(validation))
    for action, branches in cases.items():
        name = 'offline_' + action + '_activation_row'
        returns = 'jsonb' if action == 'read' else 'boolean'
        declarations = 'result jsonb;' if action == 'read' else 'result boolean:=false; r jsonb; d jsonb; valid boolean;'
        preamble = ''
        if action == 'stamp':
            preamble = "SELECT staged.decision INTO d FROM security.offline_activation_rows staged WHERE staged.batch_id=batch AND staged.row_key=offline_stamp_activation_row.row_key; " \
                + "IF d IS NULL THEN RAISE EXCEPTION 'Original staged decision required' USING ERRCODE='42501'; END IF; " \
                + "IF NOT EXISTS(SELECT 1 FROM security.offline_activation_permits p WHERE p.batch_id=batch " \
                + "AND p.backend_pid=pg_backend_pid() AND p.transaction_id=txid_current() AND p.row_key=offline_stamp_activation_row.row_key) " \
                + "THEN RAISE EXCEPTION 'Exact original row permit required' USING ERRCODE='42501'; END IF; " \
                + "IF d->>'disposition'='quarantine' AND (security.offline_read_activation_row(batch,row_key))->>'state'<>'active' THEN RETURN true; END IF;"
        statements.append(f'''CREATE FUNCTION security.{name}(batch uuid,row_key text) RETURNS {returns}
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $fixed$
#variable_conflict use_variable
DECLARE {declarations}
BEGIN
 PERFORM security.offline_require_batch(batch);
{(' ' + preamble) if preamble else ''}
 CASE split_part(row_key,':',1)
 {' '.join(branches)}
 ELSE RAISE EXCEPTION 'Unregistered offline target' USING ERRCODE='42501';
 END CASE;
 RETURN result;
END $fixed$;''')
        names.append(name)
    completeness = []
    for model, spec in models.items():
        if not spec.get('teamColumn'):
            continue
        condition = selected_condition(model, 't')
        completeness.append('NOT EXISTS(SELECT 1 FROM public.' + q(spec['table']) + ' t WHERE ' + condition
            + ' AND NOT EXISTS(SELECT 1 FROM security.offline_activation_rows r WHERE r.batch_id=batch '
            + 'AND r.row_key=' + key(model) + '))')
    statements.append('CREATE FUNCTION security.offline_original_snapshot_complete(batch uuid) RETURNS boolean '
        'LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $complete$ '
        'BEGIN PERFORM security.offline_require_batch(batch); RETURN ' + ' AND '.join(completeness) + '; END $complete$;')
    names.append('offline_original_snapshot_complete')
    body = (ROOT / 'packages/db/scripts/lineage/operator-batch.sql').read_text().replace('__REGISTRY_DIGEST__', lit(registry_digest))
    body += '\n' + (ROOT / 'packages/db/scripts/lineage/audit-reader.sql').read_text()
    body += '\n' + (ROOT / 'packages/db/scripts/lineage/application-locks.sql').read_text()
    body += '\n' + (ROOT / 'packages/db/scripts/lineage/private-binding.sql').read_text()
    # Functions are resolved on first call, after the entire closed family has been installed.
    statements.insert(0, body)
    import re
    names += re.findall(r'CREATE FUNCTION security\.(\w+)\(', body)
    signatures = {
            'offline_require_batch': 'uuid', 'offline_begin_activation': 'text,text',
            'offline_bind_team': 'uuid,uuid,uuid,text,text,text,text',
            'offline_stage_activation_row': 'uuid,jsonb,jsonb', 'offline_finish_snapshot': 'uuid,integer',
            'offline_apply_component': 'uuid,text,text',
            'offline_read_v1_audit_page': 'uuid,uuid,timestamp,uuid,integer',
            'offline_v1_audit_walk_digest': 'uuid,uuid',
            'offline_seal_v1_audit_checkpoint': 'uuid,uuid,text,text,bigint',
            'offline_install_historical_audit_anchors': 'uuid,text',
            'offline_begin_reviewed_application': 'uuid,text', 'offline_check_application_commit': '',
            'offline_private_binding_permitted': 'jsonb,jsonb',
            'offline_original_snapshot_complete': 'uuid',
    }
    for name in names:
        signature = signatures.get(name, 'uuid,text')
        statements.append('ALTER FUNCTION security.' + name + '(' + signature + ') OWNER TO nessie_data_owner;')
        statements.append('REVOKE ALL ON FUNCTION security.' + name + '(' + signature + ') FROM PUBLIC;')
    # Preserve the immutable34 ordinary serving guard byte-for-byte apart from this exact offline branch.
    source = (ROOT / 'api/prisma/migrations/20260930103400_private_mcp_original_audiences/migration.sql').read_text()
    guard = re.search(r'CREATE OR REPLACE FUNCTION public.reject_private_agent_binding\(\)[\s\S]*?END \$binding\$;', source)[0]
    guard = guard.replace('BEGIN\n', "BEGIN\n IF TG_OP='UPDATE' AND pg_has_role(current_user,'nessie_data_owner','MEMBER') THEN\n"
        "  IF security.offline_private_binding_permitted(to_jsonb(OLD),to_jsonb(NEW)) THEN RETURN NEW; END IF;\n END IF;\n", 1)
    statements.append(guard)
    statements.append("UPDATE security.protected_catalogue c SET definition_digest=security.function_contract_digest(p.oid), "
        "privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') "
        "FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' "
        "AND p.proname='reject_private_agent_binding' AND c.schema_name=n.nspname AND c.object_name=p.proname "
        "AND c.object_kind='function' AND c.signature=p.proargtypes::text;")
    return statements, names

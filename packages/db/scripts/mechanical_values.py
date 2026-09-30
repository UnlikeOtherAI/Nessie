"""Compile closed literal mechanical values; unknown derivations receive no write permission."""
import json
from dispatch_selectors import ROOT, GRAPHS, columns, literal

CONTRACT = json.loads((ROOT / 'worker/src/sweeps/mechanical-value-contracts.json').read_text())
assert CONTRACT['version'] == 1 and CONTRACT['default'] == 'deny'
CONTRACTS = {(c['kind'], c['sourceVariant']): c for c in CONTRACT['contracts']}
assert len(CONTRACTS) == len(CONTRACT['contracts'])
DEFERRED = set()


def old_row_predicate(kind, variant, table, fields):
    state = fields.get('status', {}).get('const')
    if kind == 'workflow_step_reap' and table == 'workflow_step_runs' and state == 'skipped':
        return "old_row->>'status' IN ('pending','blocked')"
    if kind == 'execution_lease_expire':
        if table == 'execution_leases':
            return "old_row->>'status' IN ('issued','acknowledged') AND (old_row->>'expires_at')::timestamptz<statement_timestamp()"
        return ("old_row->>'status' IN ('pending','provisioning') AND target.metadata->>'status'='expired' AND EXISTS("
                "SELECT 1 FROM security.sweep_claim_receipts c WHERE c.target_id=target.id AND c.settled_at IS NULL "
                "AND c.effect_backend_pid=pg_backend_pid() AND c.effect_full_xid=pg_current_xact_id()::text)")
    if kind == 'cloud_browser_expiry':
        if table == 'cloud_browser_sessions':
            return "old_row->>'status' IN ('allocating','active','unknown')" if state == 'releasing' else "old_row->>'status'='releasing'"
        condition = "old_row->>'status' IN ('pending','active')"
        if variant == 'browser_personal_grant':
            condition += " AND (old_row->>'expires_at')::timestamptz<=statement_timestamp()"
        return condition
    if kind == 'deleted_agent_browser_reconcile':
        return ("(old_row->>'status'='tombstoned' OR (old_row->>'status'='deleting' AND "
                "(old_row->>'updated_at')::timestamptz<statement_timestamp()-interval '10 minutes'))"
                if state == 'deleting' else "old_row->>'status'='deleting'")
    if kind == 'mailbox_lease_reclaim':
        return ("old_row->>'status'='processing' AND old_row->>'delivered_at' IS NULL AND "
                "(old_row->>'claimed_at')::timestamptz<statement_timestamp()-interval '60 seconds'")
    if kind == 'executor_conversation_lease':
        return ("old_row->>'ended_at' IS NULL AND LEAST((old_row->>'idle_expires_at')::timestamptz,"
                "(old_row->>'absolute_expires_at')::timestamptz)<=statement_timestamp()")
    if kind == 'agent_email_retention':
        return ("old_row->>'direction'='inbound'" if 's3_object_key' in fields else
                "old_row->>'direction'='outbound' AND old_row->>'delivery_state'='sending' AND "
                "(old_row->>'occurred_at')::timestamptz<statement_timestamp()-interval '10 minutes'")
    return 'true'


def derived_value(field, value):
    derivation = value['derived']
    if derivation == 'current_database_time':
        return None, 'to_jsonb(statement_timestamp())'
    if derivation == 'old.revision + 1':
        return f"(new_row->>'revision')::bigint=(old_row->>'revision')::bigint+1", None
    if derivation == 'old_value':
        return f"new_row->{literal(field)} IS NOT DISTINCT FROM old_row->{literal(field)}", None
    if derivation == 'now() + interval 5 minutes':
        return None, "to_jsonb(statement_timestamp()+interval '5 minutes')"
    if derivation == "CASE WHEN old.attempts >= 3 THEN 'dead_letter' ELSE 'queued' END":
        return "new_row->>'status'=CASE WHEN (old_row->>'attempts')::integer>=3 THEN 'dead_letter' ELSE 'queued' END", None
    if derivation.startswith('CASE WHEN old.attempts>=3 THEN old.visible_at '):
        assert derivation == ("CASE WHEN old.attempts>=3 THEN old.visible_at WHEN old.attempts=1 THEN now()+interval "
                              "'10 seconds' WHEN old.attempts=2 THEN now()+interval '30 seconds' ELSE now()+interval '60 seconds' END")
        return None, ("CASE WHEN (old_row->>'attempts')::integer>=3 THEN old_row->'visible_at' ELSE "
                      "to_jsonb(statement_timestamp()+make_interval(secs=>CASE (old_row->>'attempts')::integer "
                      "WHEN 1 THEN 10 WHEN 2 THEN 30 ELSE 60 END)) END")
    raise ValueError('Derivation is not a compiled literal value contract')


def prepare_values_sql(api_array):
    branches = []
    for graph in GRAPHS:
        key = (graph['kind'], graph['sourceVariant'])
        assert key in CONTRACTS, key
        contract = CONTRACTS[key]
        for write in contract.get('writes', []):
            if write['verb'] != 'update':
                continue
            table = write['table']
            graph_grants = [g for g in graph['grants'] if g['table'] == table and 'update' in g['verbs']]
            assert graph_grants, (key, table)
            fields = write['values']
            assert set(fields) <= columns(table), (key, table, set(fields) - columns(table))
            assert any(set(fields) <= set(g['writeColumns']) for g in graph_grants), (key, table, set(fields))
            checks = [old_row_predicate(key[0], key[1], table, fields)]
            stamps = []
            try:
                for field, value in fields.items():
                    if 'const' in value:
                        constant = literal(json.dumps(value['const'], separators=(',', ':')))
                        checks.append(f"new_row->{literal(field)} IS NOT DISTINCT FROM {constant}::jsonb")
                    else:
                        check, stamp = derived_value(field, value)
                        if check:
                            checks.append(check)
                        if stamp:
                            stamps.extend([literal(field), stamp])
            except ValueError:
                DEFERRED.add(key)
                continue
            unchanged = 'ARRAY[' + ','.join(literal(f) for f in fields) + ']::text[]'
            checks.append(f'old_row-{unchanged}=new_row-{unchanged}')
            patch = 'new_row' + ('||jsonb_build_object(' + ','.join(stamps) + ')' if stamps else '')
            branches.append('IF target.kind=' + literal(key[0]) + ' AND target.source_variant='
                            + literal(key[1]) + ' AND target_table=' + literal(table)
                            + ' AND operation=\'update\' AND (' + ' AND '.join(checks)
                            + ') THEN RETURN ' + patch + '; END IF;')
    return '''CREATE FUNCTION security.prepare_mechanical_write_values(
 target_table text,old_row jsonb,new_row jsonb,operation text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $values$
DECLARE target security.sweep_target_refs := security.mechanical_scope_target();
BEGIN
 IF target.id IS NULL THEN RETURN NULL; END IF;
 IF target.kind=ANY(''' + api_array + ''') AND operation='update' THEN RETURN new_row; END IF;
 IF target_table='queue_jobs' AND operation='insert'
  AND to_regprocedure('security.workflow_handoff_row_permitted(jsonb)') IS NOT NULL THEN
  IF security.workflow_handoff_row_permitted(new_row) THEN RETURN new_row; END IF;
 END IF;
 ''' + '\n '.join(branches) + '''
 -- INSERT projections and all uncompiled value derivations stay refused.
 RETURN NULL;
EXCEPTION WHEN data_exception THEN RETURN NULL;
END $values$;'''

"""Append fixed original-tick replay expiry without replacing any other source branch."""
from dispatch_selectors import ROOT, OPERATIONS, compile_selectors, quote
from reference_sql import function_registry

templates = ROOT/'packages/db/scripts/templates'
migrations = ROOT/'api/prisma/migrations'
OPERATIONS[:] = [op for op in OPERATIONS if op['kind'] == 'realtime_replay_prune']
assert len(OPERATIONS) == 1 and len(OPERATIONS[0]['sourceVariants']) == 1
selectors, selected = compile_selectors()
current = next(i for i, s in enumerate(selectors) if s.startswith('CREATE FUNCTION security.dispatch_candidate_current'))
rows = '\n'.join(selectors[:current]).replace('BEGIN', '''BEGIN
 IF input_kind<>'realtime_replay_prune' THEN
  RETURN QUERY SELECT * FROM security.dispatch_candidate_rows_before_replay(input_kind,input_variant,target_key,eligible);
  RETURN;
 END IF;''', 1).replace('SET search_path=pg_catalog,security AS', "SET search_path=pg_catalog,security SET timezone='UTC' AS", 1)
sql = [(templates/'replay-expiry-source.sql').read_text(), rows,
 selectors[current].replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION', 1)]
for name in ['dispatch_candidate_rows', 'dispatch_candidate_current']:
    signature = '(text,text,text,boolean)' if name.endswith('_rows') else '(text,text,text)'
    sql.extend([f'ALTER FUNCTION security.{name}{signature} OWNER TO nessie_dispatch_broker_owner;',
                f'REVOKE ALL ON FUNCTION security.{name}{signature} FROM PUBLIC;'])
for table in selected:
    sql.append(f'DROP POLICY IF EXISTS fixed_sweep_metadata ON public.{quote(table)};')
sql.extend(selectors[current+1:])


def original_function(migration, name, delimiter):
    source = (migrations/migration/'migration.sql').read_text()
    start = source.index('CREATE FUNCTION security.'+name+'(')
    end = source.index('\nEND $'+delimiter+'$;', start)+len('\nEND $'+delimiter+'$;')
    return source[start:end]


# These sources are already committed and immutable. This append-only variant
# preserves their exact proof/capture grammar and adds one closed operation.
page = original_function('20260930130300_compiled_exact_sweep_selectors', 'dispatch_claim_sweep_page', 'page')
page = page.replace('dispatch_claim_sweep_page', 'dispatch_claim_replay_expiry_batch')
page = page.replace("ARRAY['workerBootId','workerBootToken','kind','ttlSeconds']",
                    "ARRAY['workerBootId','workerBootToken','receiptId','fence','nonce','tickKind']")
page = page.replace("ttl := (input->>'ttlSeconds')::integer;", '''ttl := 120;
 IF NOT security.control_tick_proof_active(input,'realtime_replay_prune') THEN
  RAISE EXCEPTION 'Original replay tick required' USING ERRCODE='42501'; END IF;''')
page = page.replace("input->>'kind'", "'realtime_replay_prune'")
page = page.replace('statement_timestamp()', 'clock_timestamp()')
marker = '   IF candidate->>\'authorityMode\'=\'mechanical\' THEN'
assert page.count(marker) == 1
page = page.replace(marker, '''   UPDATE security.sweep_claim_receipts SET replay_tick_receipt_id=(input->>'receiptId')::uuid,
    replay_tick_fence=input->>'fence',replay_tick_nonce_digest=encode(public.digest(input->>'nonce','sha256'),'hex')
    WHERE id=receipt.id RETURNING * INTO receipt;
   IF NOT security.control_tick_proof_active(input,'realtime_replay_prune') THEN
    RAISE EXCEPTION 'Original replay tick expired' USING ERRCODE='42501'; END IF;
'''+marker)
page = page.replace(' RETURN result;', ''' IF NOT security.control_tick_proof_active(input,'realtime_replay_prune') THEN
  RAISE EXCEPTION 'Original replay tick expired' USING ERRCODE='42501'; END IF;
 RETURN result;''')
sql.append(page)
sql.extend(['ALTER FUNCTION security.dispatch_claim_replay_expiry_batch(jsonb) OWNER TO nessie_dispatch_broker_owner;',
            'REVOKE ALL ON FUNCTION security.dispatch_claim_replay_expiry_batch(jsonb) FROM PUBLIC;',
            'GRANT EXECUTE ON FUNCTION security.dispatch_claim_replay_expiry_batch(jsonb) TO nessie_dispatch_control;'])
for migration, name, delimiter in [
    ('20260930120100_original_source_authority','mechanical_target_binding','binding'),
    ('20260930120100_original_source_authority','capture_mechanical_source_authority','mechanical'),
    ('20260930130300_compiled_exact_sweep_selectors','mechanical_source_capture_permitted','capture'),
]:
    source = original_function(migration, name, delimiter)
    marker = "control->>'operation'<>'dispatch_claim_sweep_page'"
    assert source.count(marker) == 1
    source = source.replace(marker, "(control->>'operation' NOT IN ('dispatch_claim_sweep_page','dispatch_claim_replay_expiry_batch')"
                            " OR (control->>'operation'='dispatch_claim_replay_expiry_batch'"
                            " AND input->>'kind' IS DISTINCT FROM 'realtime_replay_prune'))")
    if name == 'mechanical_source_capture_permitted':
        source = source.replace(' IF receipt.id IS NULL THEN', ''' IF control->>'operation'='dispatch_claim_replay_expiry_batch'
  AND NOT security.dispatch_replay_tick_live(receipt) THEN RETURN false; END IF;
 IF receipt.id IS NULL THEN''')
    sql.append(source.replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION', 1)
               .replace('statement_timestamp()', 'clock_timestamp()'))
sql.append((templates/'replay-expiry-erasure.sql').read_text())
new = ['dispatch_tick_cadence', 'dispatch_variant_names', 'dispatch_candidate_rows', 'dispatch_claim_sweep_page',
       'dispatch_replay_tick_live', 'dispatch_claim_replay_expiry_batch', 'replay_erasure_row_permitted',
       'dispatch_maintenance_write_permitted', 'dispatch_delete_claimed_expired_event','dispatch_sweep_proof']
sql.append(function_registry(new))
sql.append(function_registry(['dispatch_candidate_current','capture_mechanical_source_authority',
                             'mechanical_target_binding',
                             'mechanical_source_capture_permitted','dispatch_claim_sweep_page_before_replay',
                             'dispatch_maintenance_begin','dispatch_maintenance_receipt','dispatch_maintenance_finish',
                             'dispatch_candidate_rows_before_replay','dispatch_variant_names_before_replay',
                             'dispatch_tick_cadence_before_replay','dispatch_sweep_proof_before_replay',
                             'dispatch_maintenance_write_before_replay'], update=True))
sql.append("SELECT security.record_table_contracts('public',ARRAY['realtime_events','thread_stream_events']);")
sql.append("SELECT security.record_table_contracts('security',ARRAY['sweep_claim_receipts','control_tick_claims']);")
out = migrations/'20260930131400_original_replay_expiry'/'migration.sql'
out.parent.mkdir(exist_ok=True)
compiled = '\n'.join(sql)+'\n'
if out.exists():
    assert out.read_text() == compiled, 'Published migration is immutable; add a correction.'
else:
    out.write_text(compiled)
print('Compiled fixed original-tick replay expiry for two metadata-only lanes.')

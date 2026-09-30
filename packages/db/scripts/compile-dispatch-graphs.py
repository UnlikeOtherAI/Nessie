"""Compile closed mechanical grants and transaction-bound lifecycle effects."""
from dispatch_graphs import compile_graphs
from dispatch_selectors import ROOT, GRANTS, quote, literal, owner_floor

sql, tables = compile_graphs()
for table, fields in sorted(GRANTS.items()):
    sql.append('GRANT SELECT(' + ','.join(quote(c) for c in sorted(fields))
               + f') ON public.{quote(table)} TO nessie_dispatch_broker_owner;')
    sql.append(f'CREATE POLICY fixed_graph_path_metadata ON public.{quote(table)} FOR SELECT '
               f'TO nessie_dispatch_broker_owner USING({owner_floor(quote(table))});')
names = ['mechanical_scope_target', 'mechanical_update_permitted',
         'prepare_mechanical_write_values', 'guard_mechanical_write', 'record_mechanical_sweep_effect']
sql.append('''DO $closure$
DECLARE f record;
BEGIN
 FOR f IN SELECT p.oid::regprocedure signature,p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='security' AND p.proname IN (''' + ','.join(literal(n) for n in [*names, 'sweep_row_permitted']) + ''') LOOP
  EXECUTE format('ALTER FUNCTION %s OWNER TO nessie_dispatch_broker_owner',f.signature);
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',f.signature);
  IF f.proname='sweep_row_permitted' THEN
   EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO nessie_runtime',f.signature);
  END IF;
 END LOOP;
END $closure$;
REVOKE ALL ON FUNCTION security.scope_row_permitted(text,jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.scope_row_permitted(text,jsonb,text) TO nessie_runtime;''')
sql.append('''INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
 SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
 encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex') FROM pg_proc p
 JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security' AND p.proname IN
 (''' + ','.join(literal(n) for n in names) + ''');''')
sql.append('''UPDATE security.protected_catalogue r SET definition_digest=security.function_contract_digest(p.oid),
 privilege_digest=encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security'
 AND p.proname IN ('sweep_row_permitted','scope_row_permitted') AND r.schema_name=n.nspname AND r.object_name=p.proname
 AND r.object_kind='function' AND r.signature=p.proargtypes::text;''')
sql.append("SELECT security.record_table_contracts('public',ARRAY[" + ','.join(literal(t) for t in sorted(set(tables) | set(GRANTS))) + ']);')
out = ROOT / 'api/prisma/migrations/20260930130400_mechanical_target_graphs/migration.sql'
out.parent.mkdir(exist_ok=True)
compiled = '\n'.join(sql) + '\n'
if out.exists():
    assert out.read_text() == compiled, 'Published migration is immutable; add a new migration.'
else:
    out.write_text(compiled)
print(f'Compiled mechanical write/effect guards for {len(tables)} tables and {len(GRANTS)} fixed path metadata tables.')

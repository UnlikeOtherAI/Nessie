"""Compile dedicated configured-source generations from fixed reviewed field sets."""
import json
from schema_catalogue import ROOT, read_models

models = read_models()
contracts = json.loads((ROOT / 'packages/db/scripts/source-generation-contracts.json').read_text())
sql = ['''-- Scheduler/progress bookkeeping never changes configured source authority.
CREATE FUNCTION security.guard_source_generation() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,security AS $generation$
DECLARE incoming jsonb := to_jsonb(NEW); previous jsonb; item text; changed boolean := false;
BEGIN
 IF pg_has_role(current_user,'nessie_data_owner','MEMBER') THEN RETURN NEW; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.source_authority_generation<>1 THEN
   RAISE EXCEPTION 'Source generation is derived' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END IF;
 previous := to_jsonb(OLD);
 IF NEW.source_authority_generation IS DISTINCT FROM OLD.source_authority_generation THEN
  RAISE EXCEPTION 'Source generation is derived' USING ERRCODE='23514';
 END IF;
 FOREACH item IN ARRAY TG_ARGV LOOP
  changed := changed OR incoming->item IS DISTINCT FROM previous->item;
 END LOOP;
 IF changed THEN NEW.source_authority_generation := OLD.source_authority_generation+1; END IF;
 RETURN NEW;
END $generation$;
REVOKE ALL ON FUNCTION security.guard_source_generation() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.guard_source_generation() TO nessie_runtime;
''']
tables = []
for model, columns in contracts.items():
    table = models[model]['table']
    existing = {f['column'] for f in models[model]['fields'].values()}
    assert set(columns) <= existing, model
    assert len(columns) == len(set(columns)), model
    tables.append(table)
    sql.append(f'ALTER TABLE public."{table}" ADD COLUMN source_authority_generation bigint NOT NULL DEFAULT 1;')
    sql.append(f'CREATE TRIGGER isolation_010_source_generation BEFORE INSERT OR UPDATE ON public."{table}" '
               'FOR EACH ROW EXECUTE FUNCTION security.guard_source_generation('
               + ','.join("'" + c + "'" for c in columns) + ');')
sql.append('''INSERT INTO security.protected_catalogue(schema_name,object_name,object_kind,signature,definition_digest,privilege_digest)
 SELECT 'security',p.proname,'function',p.proargtypes::text,security.function_contract_digest(p.oid),
 encode(public.digest(COALESCE(p.proacl::text,'')||':'||p.proowner::text,'sha256'),'hex')
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='security' AND p.proname='guard_source_generation';''')
sql.append("SELECT security.record_table_contracts('public',ARRAY[" + ','.join("'"+t+"'" for t in tables) + ']);')
destination = ROOT / 'api/prisma/migrations/20260930101400_configured_source_generations/migration.sql'
destination.parent.mkdir(exist_ok=True)
compiled = '\n'.join(sql) + '\n'
if destination.exists():
    assert destination.read_text() == compiled, 'Published migration is immutable; add a new migration.'
else:
    destination.write_text(compiled)
print(f'Compiled {len(tables)} source generations with exact reviewed configuration fields.')

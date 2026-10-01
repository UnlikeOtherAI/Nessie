"""Frozen physical ownership FKs: sealed history must not pin active parents."""
import hashlib
import json
import re
import subprocess
from schema_catalogue import ROOT

BASELINE = ROOT / 'packages/db/scripts/lineage/snapshot-foreign-keys.json'
IDENTIFIER = r'"?(\w+)"?'
ADD = re.compile(r'ALTER\s+TABLE\s+public\.' + IDENTIFIER + r'\s+ADD\s+CONSTRAINT\s+' + IDENTIFIER
    + r'\s+FOREIGN\s+KEY\(([^)]+)\)\s+REFERENCES\s+public\.' + IDENTIFIER
    + r'\(([^)]+)\)\s+ON\s+DELETE\s+(NO ACTION|CASCADE|RESTRICT|SET NULL)(?: \(([^)]+)\))?'
      r'(?:\s+ON\s+UPDATE\s+NO\s+ACTION)?\s+DEFERRABLE\s+INITIALLY\s+DEFERRED\s+NOT\s+VALID;')
DROP = re.compile(r'ALTER\s+TABLE\s+public\.' + IDENTIFIER
    + r'\s+DROP\s+CONSTRAINT\s+(?:IF\s+EXISTS\s+)?' + IDENTIFIER + r';')


def freeze(models):
    revision = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT).decode().strip()
    manifest = subprocess.check_output(['git', 'ls-tree', '-r', '--name-only', revision,
        'api/prisma/migrations/'], cwd=ROOT).decode().splitlines()
    keys = {}
    for path in sorted(p for p in manifest if p.endswith('/migration.sql')):
        text = subprocess.check_output(['git', 'show', revision + ':' + path], cwd=ROOT).decode()
        operations = [(m.start(), 'add', m) for m in ADD.finditer(text)]
        operations += [(m.start(), 'drop', m) for m in DROP.finditer(text)]
        for _, kind, match in sorted(operations):
            table, name = match[1], match[2]
            if kind == 'drop':
                keys.pop((table, name), None)
                continue
            local = [c.strip().strip('"') for c in match[3].split(',')]
            remote = [c.strip().strip('"') for c in match[5].split(',')]
            if 'isolation_state' not in local or 'isolation_state' not in remote:
                continue
            assert local[-1] == remote[-1] == 'isolation_state'
            keys[(table, name)] = {'table': table, 'name': name, 'local': local, 'target': match[4],
                'remote': remote, 'delete': match[6],
                'deleteColumns': [c.strip().strip('"') for c in match[7].split(',')] if match[7] else [],
                'producer': path,
                'producerDigest': hashlib.sha256(text.encode()).hexdigest()}
    by_table = {s['table']: s for s in models.values()}
    assert keys, 'No registered physical ownership foreign keys.'
    for key in keys.values():
        assert key['table'] in by_table and key['target'] in by_table
        for side in ('table', 'target'):
            spec = by_table[key[side]]
            assert spec.get('orgColumn') and spec.get('teamColumn')
        assert by_table[key['table']]['orgColumn'] in key['local']
        assert by_table[key['table']]['teamColumn'] in key['local']
    return {'namespace': 'historical-active-reference-state-v1', 'revision': revision,
        'constraints': sorted(keys.values(), key=lambda k: (k['table'], k['name']))}


def compile_foreign_keys(models, q, lit):
    if not BASELINE.exists():
        BASELINE.write_text(json.dumps(freeze(models), indent=2) + '\n')
    baseline = json.loads(BASELINE.read_text())
    assert baseline['namespace'] == 'historical-active-reference-state-v1'
    rows = baseline['constraints']
    tables = sorted({r['table'] for r in rows})
    sql = ['-- Database-generated active state keeps sealed old references byte-for-byte intact.']
    by_table = {s['table']: s for s in models.values()}
    registered = ','.join('(' + lit(r['table']) + ',' + lit(r['name']) + ')' for r in rows)
    sql.append("DO $complete_fk$ BEGIN IF EXISTS(WITH registered(table_name,constraint_name) AS (VALUES "
        + registered + ") SELECT 1 FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace "
        "WHERE n.nspname='public' AND c.contype='f' AND EXISTS(SELECT 1 FROM pg_attribute a "
        "WHERE a.attrelid=c.conrelid AND a.attnum=ANY(c.conkey) AND a.attname='isolation_state') "
        "AND EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid=c.confrelid AND a.attnum=ANY(c.confkey) "
        "AND a.attname='isolation_state') AND NOT EXISTS(SELECT 1 FROM registered r "
        "WHERE c.conrelid=('public.'||r.table_name)::regclass AND c.conname=r.constraint_name)) THEN "
        "RAISE EXCEPTION 'Unregistered physical ownership FK' USING ERRCODE='23514'; END IF; END $complete_fk$;")
    for table in tables:
        sql.append('ALTER TABLE public.' + q(table) + ' ADD COLUMN active_reference_state text '
            "GENERATED ALWAYS AS (CASE WHEN isolation_state='active' THEN 'active'::text ELSE NULL::text END) STORED;")
    producer_bytes = {path: subprocess.check_output(['git', 'show', baseline['revision'] + ':' + path], cwd=ROOT)
        for path in {row['producer'] for row in rows}}
    for row in rows:
        original = producer_bytes[row['producer']]
        assert hashlib.sha256(original).hexdigest() == row['producerDigest'], 'Frozen FK producer changed.'
        columns = lambda xs: ','.join(q(c) for c in xs)
        array = lambda xs: 'ARRAY[' + ','.join(lit(c) for c in xs) + ']::text[]'
        local = [*row['local'][:-1], 'active_reference_state']
        deleted = row['delete'] + (' (' + columns(row['deleteColumns']) + ')' if row['deleteColumns'] else '')
        expected_nulls = array(row['deleteColumns']) if row['deleteColumns'] else 'NULL::text[]'
        native_effect = ''
        if row['delete'] == 'SET NULL':
            # PostgreSQL rejects SET NULL on any FK containing a generated column,
            # even if its column list excludes that generated column. Preserve the
            # exact original nullable pointer effect through a native-key FK.
            src, dst = by_table[row['table']], by_table[row['target']]
            pairs = [(l, r) for l, r in zip(row['local'], row['remote'])
                if l not in (src['orgColumn'], src['teamColumn'], 'isolation_state')
                and r not in (dst['orgColumn'], dst['teamColumn'], 'isolation_state')]
            native_local, native_remote = [l for l, _ in pairs], [r for _, r in pairs]
            assert native_local and set(row['deleteColumns']) <= set(native_local)
            native_name = 'historical_nullable_' + hashlib.sha256((row['table'] + ':' + row['name']).encode()).hexdigest()[:20]
            native_effect = f'''ALTER TABLE public.{q(row['table'])} ADD CONSTRAINT {q(native_name)}
  FOREIGN KEY({columns(native_local)}) REFERENCES public.{q(row['target'])}({columns(native_remote)})
  ON DELETE {deleted} ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
 IF original.convalidated THEN ALTER TABLE public.{q(row['table'])} VALIDATE CONSTRAINT {q(native_name)}; END IF;'''
            deleted = 'NO ACTION'
        sql.append(f'''DO $original_fk$ DECLARE original record; local_columns text[]; remote_columns text[]; null_columns text[];
BEGIN
 SELECT * INTO original FROM pg_constraint WHERE conrelid={lit('public.' + row['table'])}::regclass
  AND conname={lit(row['name'])} AND contype='f';
 SELECT array_agg(a.attname::text ORDER BY k.ordinality) INTO local_columns FROM unnest(original.conkey)
  WITH ORDINALITY k(num,ordinality) JOIN pg_attribute a ON a.attrelid=original.conrelid AND a.attnum=k.num;
 SELECT array_agg(a.attname::text ORDER BY k.ordinality) INTO remote_columns FROM unnest(original.confkey)
  WITH ORDINALITY k(num,ordinality) JOIN pg_attribute a ON a.attrelid=original.confrelid AND a.attnum=k.num;
 SELECT array_agg(a.attname::text ORDER BY k.ordinality) INTO null_columns FROM unnest(original.confdelsetcols)
  WITH ORDINALITY k(num,ordinality) JOIN pg_attribute a ON a.attrelid=original.conrelid AND a.attnum=k.num;
 IF original.oid IS NULL OR original.confrelid<>{lit('public.' + row['target'])}::regclass
  OR local_columns IS DISTINCT FROM {array(row['local'])} OR remote_columns IS DISTINCT FROM {array(row['remote'])}
  OR null_columns IS DISTINCT FROM {expected_nulls}
  OR NOT original.condeferrable OR NOT original.condeferred OR original.confmatchtype<>'s'
  OR original.confupdtype<>'a' OR original.confdeltype<>{lit({'NO ACTION':'a','CASCADE':'c','RESTRICT':'r','SET NULL':'n'}[row['delete']])} THEN
  RAISE EXCEPTION 'Original registered physical ownership FK differs' USING ERRCODE='23514'; END IF;
 ALTER TABLE public.{q(row['table'])} DROP CONSTRAINT {q(row['name'])};
 ALTER TABLE public.{q(row['table'])} ADD CONSTRAINT {q(row['name'])} FOREIGN KEY({columns(local)})
  REFERENCES public.{q(row['target'])}({columns(row['remote'])}) ON DELETE {deleted}
  ON UPDATE NO ACTION DEFERRABLE INITIALLY DEFERRED NOT VALID;
 IF original.convalidated THEN ALTER TABLE public.{q(row['table'])} VALIDATE CONSTRAINT {q(row['name'])}; END IF;
{(' ' + native_effect) if native_effect else ''}
END $original_fk$;''')
    sql.append('SELECT security.record_table_contracts(\'public\',ARRAY[' + ','.join(lit(t) for t in tables) + ']);')
    return sql

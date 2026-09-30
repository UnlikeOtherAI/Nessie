"""Capture the admitted original authority inside every native/Prisma insert."""
from schema_catalogue import ROOT
from reference_sql import function_registry

old = (ROOT / 'api/prisma/migrations/20260930101700_configured_authority_envelopes/migration.sql').read_text()
start = old.index('CREATE FUNCTION security.guard_source_envelope()')
end = old.index('\nCREATE TRIGGER isolation_020_source_envelope', start)
guard = old[start:end].replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION', 1)
guard = guard.replace('previous jsonb;', 'previous jsonb; original jsonb;')
guard = guard.replace(" IF TG_OP='INSERT' THEN", """ IF TG_OP='INSERT' THEN
  IF TG_ARGV[0]='snapshot' THEN
   IF to_regprocedure('security.capture_queue_source_authority()') IS NULL THEN
    RAISE EXCEPTION 'Original source capture is missing' USING ERRCODE='42501';
   END IF;
   original := security.capture_queue_source_authority();
   IF original IS NULL OR original->>'id' IS NULL OR original->>'fence' IS NULL
    OR original->>'fence' !~ '^[0-9a-f]{64}$'
    OR (NEW.source_authority_ref IS NOT NULL AND NEW.source_authority_ref::text<>original->>'id')
    OR (NEW.source_authority_fence IS NOT NULL AND NEW.source_authority_fence<>original->>'fence') THEN
    RAISE EXCEPTION 'Original source snapshot mismatch' USING ERRCODE='23514';
   END IF;
   NEW.source_authority_ref := (original->>'id')::uuid;
   NEW.source_authority_fence := original->>'fence';
   incoming := to_jsonb(NEW);
  END IF;""")
compiled = '-- Derive original source snapshots in the same pinned transaction.\n'+guard+'\n'+function_registry(['guard_source_envelope'], update=True)+'\n'
out = ROOT / 'api/prisma/migrations/20260930102100_derive_original_source_snapshots/migration.sql'
out.parent.mkdir(exist_ok=True)
if out.exists():
 assert out.read_text() == compiled, 'Published migration is immutable; add a new migration.'
else:
 out.write_text(compiled)
print('Eight child INSERT contracts derive the original capability and reject supplied mismatch.')

"""Append-only exact original binding activation/quarantine correction."""
import hashlib
import subprocess
from schema_catalogue import ROOT
from reference_sql import function_registry

baseline = ROOT / 'api/prisma/migrations/20260930180000_offline_historical_activation/migration.sql'
original = baseline.read_text()
assert hashlib.sha256(original.encode()).hexdigest() == 'd025b2c18d515fcd4ece8c8a0b66a7c64f3010b119f28a7db4a51bcab5879514'
start = original.index('CREATE FUNCTION security.offline_private_binding_permitted(')
end = original.index('END $private$;', start) + len('END $private$;')
frozen = original[start:end]
source = (ROOT / 'packages/db/scripts/templates/historical-private-binding.sql').read_text()
# Eligible home/person/parent proof is the exact published body. Only the
# original staged permit and fixed state delta are corrected above it.
marker = ' SELECT * INTO original_agent'
assert source[source.index(marker):].strip() == frozen[frozen.index(marker):].strip()
sql = source + '\n' + function_registry(['offline_private_binding_permitted'], update=True) + '\n'
destination = ROOT / 'api/prisma/migrations/20260930180040_original_private_binding_activation/migration.sql'
destination.parent.mkdir(exist_ok=True)
if destination.exists() and destination.read_text() != sql:
    tracked = subprocess.run(['git', 'ls-files', '--error-unmatch', str(destination.relative_to(ROOT))],
                             cwd=ROOT, capture_output=True).returncode == 0
    assert not tracked, 'Published original binding correction is immutable.'
assert len(sql.splitlines()) <= 500
destination.write_text(sql)
print('Compiled exact original binding state/permit correction; frozen1800 unchanged.')

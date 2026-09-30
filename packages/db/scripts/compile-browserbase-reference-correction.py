"""Correct one source-proven provider handle without rewriting published SQL.

The old manifest is an audit snapshot. Browserbase's project identifier is
passed to Browserbase with its bound API key; it is never a local Project key.
Real connection ownership and session/thread/run/agent references remain exact.
"""
import re
from reference_sql import ROOT, function_registry, target_exists

base = ROOT/'api/prisma/migrations'
source = (base/'20260930102800_stable_subject_reference_projection/migration.sql').read_text()
name = 'valid_cloud_browser_connections_references'
match = re.search(r'CREATE OR REPLACE FUNCTION security\.'+name+r'\(r jsonb\)[\s\S]*?\$references\$;', source)
assert match
previous = '('+target_exists('CloudBrowserConnection', 'Project', ['projectId'])+') AND\n  '
assert match[0].count(previous) == 1
corrected = match[0].replace(previous, '')
assert "r->>'project_id'" not in corrected

reverse_source = (base/'20260930102500_qualified_reverse_metadata/migration.sql').read_text()
reverse_name = 'recheck_projects_current_dependents'
reverse = re.search(r'CREATE OR REPLACE FUNCTION security\.'+reverse_name+r'\(\)[\s\S]*?\$reverse\$;', reverse_source)
assert reverse
lines = reverse[0].splitlines()
provider_edges = [line for line in lines if 'public."cloud_browser_connections" x' in line]
assert len(provider_edges) == 1 and "->>'project_id' IS NOT DISTINCT FROM isolation_lineage.row_anchor->>'id'" in provider_edges[0]
corrected_reverse = '\n'.join(line for line in lines if line != provider_edges[0])

compiled = ('-- Browserbase project handles are opaque provider data, never local Project references.\n'
            + corrected+'\n'+corrected_reverse+'\n'
            + function_registry([name, reverse_name], update=True)+'\n')
destination = base/'20260930103100_browserbase_provider_project_handle/migration.sql'
destination.parent.mkdir(exist_ok=True)
if destination.exists():
    assert destination.read_text() == compiled, 'Published migration is immutable; add a new migration.'
else:
    destination.write_text(compiled)
print('Corrected the provider project handle and retired its false reverse Project dependency.')

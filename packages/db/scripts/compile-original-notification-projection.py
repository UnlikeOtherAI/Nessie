"""Keep notification snapshots on their fixed private native call path."""
import hashlib
from schema_catalogue import ROOT
from reference_sql import function_registry

frozen = ROOT / 'api/prisma/migrations/20260930170046_original_notification_execution/migration.sql'
assert hashlib.sha256(frozen.read_bytes()).hexdigest() == (
    'd09f3cb62e0fef452187072fb37c8fccdc6965e137e3e47f0577a10bc87e7c66'
)
source = frozen.read_text()
owner = 'nessie_mcp_execution_projection_owner'
common_name = 'mcp_original_execution_projection_for_claim'
purpose_name = 'mcp_original_execution_projection_for_purpose'


def original_function(name):
    start = source.index(f'CREATE FUNCTION security.{name}(')
    end = source.index(f'\nALTER FUNCTION security.{name}(', start)
    return source[start:end].rstrip()


common = original_function(common_name)
signature = f'{common_name}(original_claim_id uuid,original_claim_fence text)'
assert common.count(signature) == 1
purpose = common.replace(signature, (
    f'{purpose_name}(original_claim_id uuid,original_claim_fence text,retain_notification_origin boolean)'
), 1)
result_start = purpose.index(' RETURN jsonb_build_object(')
snapshot_start = purpose.index(",\'_origin\',jsonb_build_object(", result_start)
ordinary_result = purpose[result_start:snapshot_start] + ');'
purpose = (purpose[:result_start]
           + ' IF retain_notification_origin IS DISTINCT FROM true THEN\n'
           + ordinary_result + '\n END IF;\n' + purpose[result_start:])

ordinary = f"""CREATE OR REPLACE FUNCTION security.{common_name}(original_claim_id uuid,original_claim_fence text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $execution$
BEGIN
 RETURN security.{purpose_name}(original_claim_id,original_claim_fence,false);
END $execution$;"""

capture_name = 'capture_original_notification_execution_origin'
capture = original_function(capture_name)
original_capture = (f"security.{common_name}((s->>'authorityRef')::uuid,s->>'authorityFence')")
assert capture.count(original_capture) == 1
capture = capture.replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION', 1).replace(
    original_capture, f"security.{purpose_name}((s->>'authorityRef')::uuid,s->>'authorityFence',true)", 1,
)
lock_name = 'lock_original_notification_execution'
lock = original_function(lock_name)
original_lock = (f"security.{common_name}((r.request_control->>'authorityRef')::uuid,\n"
                 "  r.request_control->>'authorityFence')")
assert lock.count(original_lock) == 1
lock = lock.replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION', 1).replace(
    original_lock, (f"security.{purpose_name}((r.request_control->>'authorityRef')::uuid,\n"
                   "  r.request_control->>'authorityFence',true)"), 1,
)

sql = [
    '-- Ordinary MCP calls retain every original source, parent lock and native expiry check.',
    '-- Notification capture and COMMIT recheck additionally retain the unchanged metadata snapshot.',
    '-- The purpose argument belongs to private fixed callers; serving roles receive no EXECUTE.',
    purpose,
    f'ALTER FUNCTION security.{purpose_name}(uuid,text,boolean) OWNER TO {owner};',
    f'REVOKE ALL ON FUNCTION security.{purpose_name}(uuid,text,boolean) FROM PUBLIC;',
    ordinary, capture, lock,
    function_registry([purpose_name]),
    function_registry([common_name, capture_name, lock_name], update=True),
]
out = ROOT / 'api/prisma/migrations/20260930170061_original_notification_projection_purpose/migration.sql'
compiled = '\n\n'.join(sql) + '\n'
assert len(compiled.splitlines()) <= 500
out.parent.mkdir(exist_ok=True)
if out.exists():
    assert out.read_text() == compiled, 'Published migration is immutable; add a correction.'
else:
    out.write_text(compiled)
print('Compiled fixed private notification snapshot purpose; original checks remain unchanged.')

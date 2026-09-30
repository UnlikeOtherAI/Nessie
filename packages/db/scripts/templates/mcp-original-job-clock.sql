-- Current original execution lifetime, defined before every SQL-language audience gate.
CREATE FUNCTION security.mcp_original_job_wall_clock(fields jsonb) RETURNS boolean
LANGUAGE sql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,security AS $clock$
 SELECT fields IS NOT NULL AND fields IS NOT DISTINCT FROM security.verified_team_frame()
  AND fields->>12='job_claim' AND fields->>9='user'
  AND (fields->>18)::bigint>extract(epoch FROM clock_timestamp())*1000
  AND EXISTS(SELECT 1 FROM security.job_claim_receipts c JOIN security.worker_boot_receipts b ON b.id=c.worker_boot_id
   JOIN security.scope_deployments d ON d.singleton AND d.active AND d.audience=b.deployment_audience AND d.generation=b.generation
   WHERE c.id=(fields->>13)::uuid AND c.fence=fields->>14 AND c.organization_id::text=fields->>7
    AND c.team_id::text=fields->>8 AND c.principal_kind='user' AND c.principal_id=fields->>10
    AND c.subject_version::text=fields->>11 AND c.settled_at IS NULL AND b.revoked_at IS NULL
    AND c.lease_expires_at>clock_timestamp() AND c.admission_expires_at>clock_timestamp()
    AND c.admission_digest=c.nonce_digest AND b.expires_at>clock_timestamp())
$clock$;
ALTER FUNCTION security.mcp_original_job_wall_clock(jsonb) OWNER TO nessie_scope_verifier;
REVOKE ALL ON FUNCTION security.mcp_original_job_wall_clock(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION security.mcp_original_job_wall_clock(jsonb) TO nessie_reference_guard_owner;


/** Every controlled-provider authority case runs in a fresh process with its own genuine original source. */
export const DEEPCRM_PROVIDER_CASES = Object.freeze([
  'private_result', 'private_peer', 'sibling_team', 'owner_admin', 'signing_retirement',
  'cross_team_identity', 'borrowed_signer', 'private_namesake', 'open_grant', 'open_instance',
  'result_grant', 'result_agent_policy', 'result_bytes', 'result_instance', 'result_enablement',
  'result_enablement_resume', 'result_descriptor', 'result_deployment_url', 'result_role',
  'result_original_receipt', 'forged_provenance', 'original_session',
] as const)
export type DeepCrmProviderCase = typeof DEEPCRM_PROVIDER_CASES[number]
export const DEEPCRM_PROVIDER_CASE_VARIABLE = 'NESSIE_TEST_DEEPCRM_PROVIDER_CASE'

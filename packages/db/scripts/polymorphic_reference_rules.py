"""Closed discriminator decisions from the approved union manifest."""
from reference_sql import MODELS, PLAN, GRANTS, column, val, owner, target_exists, lit

CODE_ACTORS = [
    'executor-pairing', 'executor-lease-expiry', 'spreadsheet-compaction', 'worker.attachment-thumbnail',
    'mailbox-send-sweep', 'worker.dashboard-refresh', 'spreadsheet-engine-migrate', 'gmail-draft-dispatch',
    'automatic-membership', 'execution-lease-sweep', 'worker.board-source-sync',
]


def compile_union(identifier, union):
    model, field = identifier.split('.')
    if identifier == 'ApprovalRequest.requesterId':
        a, c, requester = (val(model, f) for f in ['agentId', 'agentAccessCredentialId', 'requesterId'])
        return f'(({a} IS NULL)<>({c} IS NULL) AND {requester}=COALESCE({a},{c}))'
    if identifier == 'CommsMessage.sendActionId':
        value = val(model, field)
        GRANTS['comms_streams'].update(['id', 'endpoint_id', 'organization_id', 'team_id', 'isolation_state'])
        GRANTS['comms_endpoints'].update(['id', 'provider', 'mailbox_connection_id', 'organization_id', 'team_id', 'isolation_state'])
        GRANTS['mailbox_send_actions'].add('connection_id')
        email = target_exists(model, 'MailboxSendAction', [field], nullable=False)
        email = email.replace(' WHERE ', ' WHERE t.connection_id=e.mailbox_connection_id AND ', 1)
        return (f"({value} IS NULL OR EXISTS(SELECT 1 FROM public.comms_streams s JOIN public.comms_endpoints e ON e.id=s.endpoint_id "
                f"WHERE s.id::text={val(model,'streamId')} AND s.isolation_state='active' AND e.isolation_state='active' "
                f"AND s.organization_id::text={owner(model,'org')} AND s.team_id::text={owner(model,'team')} "
                f"AND e.organization_id=s.organization_id AND e.team_id=s.team_id AND e.provider='email' AND {email}))")
    assert union['discriminator'] in MODELS[model]['fields'], identifier
    value, kind = val(model, field), val(model, union['discriminator'])
    cases = []
    for discriminator, target in union['branches'].items():
        if target in ('RETIRED_NO_AUTHORITY',):
            expression = 'false'
        elif target.startswith('OWNING_ORG'):
            expression = value+'='+owner(model, 'org')
        elif target == 'TRUSTED_CODE_PRINCIPAL':
            expression = (value+' IN ('+','.join(lit(x) for x in CODE_ACTORS)+') OR ('
                          + "security.verified_scope()->>'principalKind'='service' AND "
                          + value+"=security.verified_scope()->>'principalId')")
        elif target == 'OPAQUE_EXTERNAL_NO_LOCAL_DEREFERENCE':
            expression = f'length({value}) BETWEEN 1 AND 2000'
        elif target == 'OPAQUE_PROVIDER_SEND_RECEIPT':
            expression = f'length({value}) BETWEEN 1 AND 2000'
        else:
            expression = target_exists(model, target, [field], nullable=False, descriptor=target in PLAN['immutableKinds'])
        cases.append('WHEN '+lit(discriminator)+' THEN ('+expression+')')
    result = '(CASE '+kind+' '+' '.join(cases)+' ELSE false END)'
    nullable = MODELS[model]['fields'][field]['nullable']
    if nullable:
        result = f'(({value} IS NULL AND {kind} IS NULL) OR ({value} IS NOT NULL AND {result}))'
    # A retired outcome is never a source for document evidence.
    if model == 'KnowledgeDocumentEvidence':
        version = val(model, 'sourceVersionId')
        result += f" AND (({kind}='document_version' AND {version}={value}) OR ({kind} IN ('message','run') AND {version} IS NULL))"
    return result

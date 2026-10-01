"""Named offline extension of the eight reviewed Learning storage models only."""
import hashlib
import json
import re
from schema_catalogue import ROOT, read_models

NAMES = ['LearningCohort', 'LearningEvidenceStream', 'LearningEvidenceEvent', 'LearningSourceGrant',
         'LearningReview', 'LearningRunMemory', 'LearningAuthorityRequest', 'LearningEvaluationProof']


def freeze_learning():
    source = (ROOT / 'api/prisma/schema.prisma').read_text()
    models = read_models(source)
    catalogue = {m['model']: m for m in json.loads((ROOT / 'packages/db/scripts/isolation-catalogue.json').read_text())}
    correction = ROOT / 'api/prisma/migrations/20260930170030_learning_team_isolation/migration.sql'
    correction_digest = hashlib.sha256(correction.read_bytes()).hexdigest()
    assert correction_digest == '6fb3e7c8e559b05a8beceb6cbdbee940d253ac3e985215f44dcbf639b219de8c'
    edges = {
        'LearningCohort': [('agent_id', 'Agent')],
        'LearningEvidenceStream': [('cohort_id', 'LearningCohort'), ('thread_id', 'Thread'), ('agent_id', 'Agent')],
        'LearningEvidenceEvent': [('stream_id', 'LearningEvidenceStream'), ('run_id', 'Run'), ('task_id', 'Task')],
        'LearningSourceGrant': [('agent_id', 'Agent')],
        'LearningReview': [('stream_id', 'LearningEvidenceStream')],
        'LearningRunMemory': [('run_id', 'Run'), ('agent_id', 'Agent')],
        'LearningEvaluationProof': [('agent_id', 'Agent')],
    }
    entries = []
    for name in NAMES:
        model = models[name]
        columns = {s['column'] for s in model['fields'].values() if s['type'] not in models}
        keys = [s['column'] for s in model['fields'].values() if re.search(r'(?<!@)@id\b', s['attrs'])]
        assert len(keys) == 1
        references = [{'id': name + '.' + local, 'contract': 'reviewed_learning_native_source',
            'columns': [local], 'target': target, 'targetColumns': ['id']} for local, target in edges.get(name, [])]
        for local in ('organization_id', 'user_id', 'team_id'):
            if local in columns:
                references.append({'id': name + '.' + local, 'contract': 'reviewed_learning_identity_reference',
                    'columns': [local], 'target': {'organization_id': 'Organization', 'user_id': 'User',
                    'team_id': 'Team'}[local], 'targetColumns': ['id']})
        if name == 'LearningEvidenceEvent':
            references.append({'id': name + '.source_id', 'contract': 'reviewed_learning_native_union',
                'columns': ['source_id'], 'union': {'discriminator': 'sourceKind',
                'branches': {'message': 'Message', 'tool_call': 'ToolCall', 'run_event': 'TaskEvent'}}})
        jsons = [{'id': name + '.' + field, 'column': s['column'], 'type': 'Json',
            'contract': 'LEARNING_SOURCE_PROVENANCE_UNPROVEN'} for field, s in model['fields'].items() if s['type'] == 'Json']
        preserved = columns - {'isolation_state', 'organization_id', 'team_id'}
        # These source stamps did not exist in the native producers. Binding and actor JSON stay byte-preserved.
        if name in ('LearningEvidenceEvent', 'LearningReview', 'LearningRunMemory', 'LearningSourceGrant', 'LearningEvaluationProof'):
            preserved -= {'user_id'}
        if name in ('LearningRunMemory', 'LearningSourceGrant'):
            preserved -= {'agent_id'}
        if name == 'LearningSourceGrant':
            preserved -= {c for c in columns if c.startswith('original_')}
        entries.append({**catalogue[name], 'keyColumns': keys, 'columns': sorted(columns),
            'fieldColumns': {f: s['column'] for f, s in model['fields'].items() if s['column'] in columns},
            'preservedColumns': sorted(preserved), 'references': references, 'json': jsons})
    blocks = '\n'.join(re.search(r'^model ' + name + r'\s*\{[\s\S]*?^\}', source, re.M)[0] for name in NAMES)
    return {'namespace': 'reviewed-learning-storage-v1', 'prerequisiteRevision': '07073f31b',
        'correctionDigest': correction_digest, 'schemaBlocksDigest': hashlib.sha256(blocks.encode()).hexdigest(),
        'models': entries}

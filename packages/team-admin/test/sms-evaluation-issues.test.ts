import assert from 'node:assert/strict'
import test from 'node:test'
import { smsEvaluationIssues } from '../src/sms-evaluation-issues.js'

test('document name failures stay on the identity requirement, not the saved representative inputs', () => {
  assert.deepEqual(smsEvaluationIssues([
    { object_type: 'business', passed: true, invalid: [] },
    { object_type: 'government_issued_document', requirement_name: 'name_of_auth_rep_info', passed: false,
      failure_reason: 'Add the identity document.', invalid: [
        { object_field: 'first_name', failure_reason: 'The document first name must match the business information.' },
        { object_field: 'last_name', failure_reason: 'The document last name must match the business information.' },
      ] },
    { object_type: 'power_of_attorney', requirement_name: 'auth_of_auth_rep_info', passed: false,
      failure_reason: 'Add proof of authority.', invalid: [] },
  ]), [
    { key: 'name_of_auth_rep_info', message: 'Add the identity document. The document first name must match the'
      + ' business information. The document last name must match the business information.' },
    { key: 'auth_of_auth_rep_info', message: 'Add proof of authority.' },
  ])
})

test('end-user failures still mark their actual fields; document-only attribute feedback is retained once', () => {
  assert.deepEqual(smsEvaluationIssues([
    { object_type: 'business', passed: false, failure_reason: null, invalid: [
      { object_field: 'first_name', failure_reason: 'Enter the representative first name.' },
    ] },
    { object_type: 'passport', requirement_name: 'name_of_auth_rep_info', passed: false, invalid: [
      { object_field: 'first_name', failure_reason: 'Correct the name on the document.' },
      { object_field: 'last_name', failure_reason: 'Correct the name on the document.' },
    ] },
    { object_type: 'passport', requirement_name: 'other_identity', passed: true,
      failure_reason: 'Ignored passed result.' },
  ]), [
    { key: 'first_name', message: 'Enter the representative first name.' },
    { key: 'name_of_auth_rep_info', message: 'Correct the name on the document.' },
  ])
})

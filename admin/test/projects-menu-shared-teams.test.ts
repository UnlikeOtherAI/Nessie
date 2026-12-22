import assert from 'node:assert/strict'
import test from 'node:test'

import * as React from 'react'
import { isValidElement, type ReactElement } from 'react'

import { sharedProjectRow } from '../src/components/shared/shared-project-row'

// Node's tsx loader uses the classic JSX transform for imported TSX modules.
;(globalThis as typeof globalThis & { React: typeof React }).React = React

test('a project shared with other teams wears their pictures after its name; one nobody shares has neither', () => {
  const teams = [{ externalTeamId: 'erp-team', avatarImageUrl: null }]
  const shared = sharedProjectRow(teams, 'Shared with other teams')
  assert.ok(isValidElement(shared.labelSuffix))
  assert.deepEqual((shared.labelSuffix as ReactElement<{ teams: unknown }>).props.teams, teams)
  // A phone's native list draws no pictures there, so the row says it in words.
  assert.deepEqual(shared.accessories, [{ icon: 'team', label: 'Shared with other teams' }])

  assert.deepEqual(sharedProjectRow([], 'Shared with other teams'), {})
  assert.deepEqual(sharedProjectRow(undefined, 'Shared with other teams'), {})
})

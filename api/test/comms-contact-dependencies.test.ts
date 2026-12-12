import test from 'node:test'
import { serviceDependencies } from './support/service-imports.js'

test('contact reads and evidence maintenance remain independent of writes and presentation', () => {
  const independent = serviceDependencies('comms/contacts')
  independent('read.ts', 'assignment.ts', 'suggestion-actions.ts', 'suggestion-rekey.ts')
  independent('assignment-read.ts', 'assignment.ts', 'suggestion-actions.ts', 'suggestion-rekey.ts')
  independent('suggestion-rekey.ts', 'read.ts', 'suggestion-rows.ts')
  independent('suggestion-rows.ts', 'suggestion-actions.ts')
})

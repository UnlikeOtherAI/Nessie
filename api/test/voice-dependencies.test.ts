import test from 'node:test'
import { serviceDependencies } from './support/service-imports.js'

test('voice configuration, session admission and tool declarations stay independent of dispatch', () => {
  const independent = serviceDependencies('voice')
  independent('voice-config.ts', 'voice-session.ts', 'voice-context.ts', 'voice-tools.ts')
  independent('voice-session.ts', 'voice-context.ts', 'voice-tools.ts', 'voice-tool-catalog.ts')
  independent('voice-context.ts', 'voice-tools.ts', 'voice-session.ts')
  independent('voice-tool-catalog.ts', 'voice-tools.ts', 'voice-session.ts', 'voice-context.ts')
  independent('voice-tools.ts', 'voice-session.ts', 'voice-context.ts')
})

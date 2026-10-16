import assert from 'node:assert/strict'
import test from 'node:test'
import type { ProductSurfaceDirectoryEntry } from '@nessie/schemas'
import { collectProductSurfaces } from '../src/facades/integrations/useProductSurfaces'

const product = (overrides: Partial<ProductSurfaceDirectoryEntry> = {}): ProductSurfaceDirectoryEntry => ({
  slug: 'service', name: 'Service', summary: 'Service description', capabilities: ['chat'], accountLink: { status: 'linked' },
  teamEnablement: { enabled: true }, mcpInstallation: { lifecycleState: 'active' },
  surfaces: [{ type: 'chat_assistant', productSlug: 'service', channelKind: 'external_agent', label: 'Ask Service',
    requires: { linked: true, teamEnabled: true, capability: 'chat', connectorActive: true } }], ...overrides,
})

test('compact declaration discovery preserves every existing ANDed requirement', () => {
  assert.equal(collectProductSurfaces([product()]).chatAssistants.length, 1)
  for (const denied of [{ accountLink: null }, { teamEnablement: { enabled: false } }, { capabilities: [] },
    { mcpInstallation: { lifecycleState: 'paused' as const } }]) {
    assert.equal(collectProductSurfaces([product(denied)]).chatAssistants.length, 0)
  }
  const unrestricted = product({ accountLink: null, teamEnablement: null, capabilities: [], mcpInstallation: null,
    surfaces: [{ type: 'documents_section', id: 'docs', label: 'Library', view: 'library', requires: {} }] })
  assert.equal(collectProductSurfaces([unrestricted]).documentsSections.length, 1)
})

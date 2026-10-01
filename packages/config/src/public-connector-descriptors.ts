import { createHash } from 'node:crypto'

import manifest from './public-connector-descriptors.json' with { type: 'json' }

/** Compiled seed data only. Reading this manifest never authorizes publication. */
export const PUBLIC_CONNECTOR_MANIFEST_VERSION = manifest.version
export const PUBLIC_CONNECTOR_MANIFEST_DIGEST = createHash('sha256').update(JSON.stringify(manifest)).digest('hex')
export const DEEPCRM_CATALOG_ID = 'b0c7e6d2-7e2a-4f1a-9c3e-000000000003'

/** A copy for pure inspection; the fixed native DB producer owns the actual row contract. */
export const readPublicConnectorManifest = () => structuredClone(manifest)

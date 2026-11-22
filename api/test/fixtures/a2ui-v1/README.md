# A2UI v1.0 conformance fixtures

These are unmodified files from [a2ui-project/a2ui at 5ff1b05f02d39f969b52a942e78e864ef3ac01fa](https://github.com/a2ui-project/a2ui/tree/5ff1b05f02d39f969b52a942e78e864ef3ac01fa).

| Files | Path in the upstream revision |
| --- | --- |
| `agent_to_renderer.json`, `renderer_to_agent.json`, `common_types.json`, `catalog_definition.json` | `specification/v1_0/json/` |
| `catalog.json` | `catalogs/basic/v1/catalog.json` |
| `LICENSE` | `LICENSE` |

From an installed Nessie workspace, run `node --import tsx --test api/test/chat-catalog-conformance.test.ts`. The test reads both catalog routes with Fastify injection and validates the serialized messages with Ajv. All schema references resolve in memory. The test also checks the component identifier and graph rules from the [protocol](https://github.com/a2ui-project/a2ui/blob/5ff1b05f02d39f969b52a942e78e864ef3ac01fa/specification/v1_0/docs/a2ui_protocol.md#catalog-entity-naming-rules).

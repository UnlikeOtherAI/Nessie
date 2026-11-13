import { installMockLlmTransport } from '@nessie/mock-llm'

// Only child smoke processes receive this variable and explicitly preload this
// module. The production API and worker never import it.
if (process.env.SMOKE_MODEL_BASE_URL) installMockLlmTransport(process.env.SMOKE_MODEL_BASE_URL)

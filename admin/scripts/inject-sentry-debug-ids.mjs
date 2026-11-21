import { createRequire } from 'node:module'

const directory = process.argv[2]
if (!directory) throw new Error('A bundle directory is required')

// Resolve the CLI through the installed Vite integration so it uses the same
// version as the uploader, including in the filtered production image.
const require = createRequire(import.meta.url)
const integration = createRequire(require.resolve('@sentry/vite-plugin'))
const bundler = createRequire(integration.resolve('@sentry/bundler-plugins/vite'))
const { createSentrySDK } = bundler('sentry')

await createSentrySDK().sourcemap.inject({ directory })

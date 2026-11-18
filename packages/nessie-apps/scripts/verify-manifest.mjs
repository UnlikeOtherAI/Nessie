// Loading the built manifest parses every file in apps/ (src/load.ts), so an
// entry that fails its schema fails the build as well as the tests.
const { loadNessieAppManifest } = await import('../dist/load.js')
const manifest = loadNessieAppManifest()
if (manifest.entries.length === 0) throw new Error('The Nessie app manifest is empty.')

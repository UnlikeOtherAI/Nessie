// Starts a later run of the same case: the agent remembers nothing, the documents stay.
// node next-run.mjs <case-dir> <json: {message, addPages?: [{spaceId,title,body}], where?, owner publishes?: bool}>
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { randomUUID } from 'node:crypto'

const [caseDir, raw] = process.argv.slice(2)
const input = JSON.parse(raw)
const path = resolve(caseDir, 'state.json')
const state = JSON.parse(readFileSync(path, 'utf8'))
state.run = { no: state.run.no + 1, sources: [], fresh: [], privateConversation: Boolean(input.privateConversation) }
for (const page of input.addPages ?? []) {
  state.pages.push({ id: `pg${randomUUID().slice(0, 6)}`, kind: 'file', status: 'published', authorType: 'user', authorId: 'u-owner',
    versionId: randomUUID().slice(0, 8), publishedVersionId: randomUUID().slice(0, 8), parentPageId: null, ...page })
}
if (input.addPointer) {
  const map = state.pages.find((p) => p.title === 'Map.md' && p.authorType === 'agent')
  const agents = state.pages.find((p) => p.core && p.title === 'AGENTS.md')
  if (map && !agents.body.includes('read `Map`')) agents.body += `\n\nBefore you look for or file a document, read \`Map\` in your own documents (pageId ${map.id}).`
}
state.message = input.message
if (input.where) state.context.where = input.where
writeFileSync(path, JSON.stringify(state, null, 1))
console.log(`run ${state.run.no} ready in ${caseDir}`)

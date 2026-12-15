import assert from 'node:assert/strict'
import test from 'node:test'

import { renderSkill, renderSkillResource } from '../src/mcp/skills/render.js'
import { connectFullRegistry, fullRegistrySections } from './mcp-full-registry-fixture.js'

test('MCP resources/list exposes skill:// URIs and resources/read returns frontmatter + renderSkill (P9)', async () => {
  const { client, close } = await connectFullRegistry()
  try {
    const sections = fullRegistrySections()
    const listed = await client.listResources()
    const uris = new Set(listed.resources.map((entry) => entry.uri))
    assert.ok(uris.has('skill://projects'))
    assert.ok(uris.has('skill://documents'))
    assert.ok(uris.has('skill://channels-inbox'))
    assert.ok(uris.has('skill://projects.ticket-context'))

    const projects = sections.find((entry) => entry.id === 'projects')!
    const read = await client.readResource({ uri: 'skill://projects' })
    assert.equal(read.contents.length, 1)
    const content = read.contents[0]
    assert.equal(content.uri, 'skill://projects')
    assert.equal(content.mimeType, 'text/markdown')
    assert.ok('text' in content)
    assert.equal(content.text, renderSkillResource(projects.skill, sections))
    assert.ok(content.text.startsWith('---\nname: "projects"\n'))
    assert.ok(content.text.endsWith(renderSkill(projects.skill, sections)))
    assert.match(content.text, /nessie_task_evals_read/)
    assert.match(content.text, /nessie_task_evals_write/)

    // Valid canonical missing skill URI returns MCP ResourceNotFound (-32002).
    await assert.rejects(
      () => client.readResource({ uri: 'skill://does-not-exist' }),
      (error: { code?: number }) => error?.code === -32002,
    )
    // Non-skill scheme and non-canonical skill IDs return InvalidParams (-32602).
    await assert.rejects(
      () => client.readResource({ uri: 'https://example.invalid/not-a-skill' }),
      (error: { code?: number }) => error?.code === -32602,
    )
    await assert.rejects(
      () => client.readResource({ uri: 'skill://../etc/passwd' }),
      (error: { code?: number }) => error?.code === -32602,
    )
    await assert.rejects(
      () => client.readResource({ uri: 'skill://Projects?arm=a1' }),
      (error: { code?: number }) => error?.code === -32602,
    )
  } finally {
    await close()
  }
})

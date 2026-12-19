import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  findSkillExternalUrls,
  formatSkillMarkdown,
  normalizeSkillSlug,
  parseSkillMarkdown,
  prepareSkillFolderImport,
  SkillFileError,
} from '../skill-file.js'

describe('skill-file parser and formatter', () => {
  it('round-trips a SKILL.md with nessie tools, rules, and references', () => {
    const formatted = formatSkillMarkdown({
      description: 'Learn how this dev team builds, tests, reviews, and ships.',
      instructions: '# Onboard\n\nLook before asking.\n\nWrite How we build.',
      name: 'CTO Onboarding',
      references: ['capabilities.md'],
      rules: [
        'Look up facts in Nessie and bound repos before asking.',
        'Never edit AGENTS.md during onboarding.',
      ],
      toolIds: ['kb_search', 'kb_page_read', 'card_post'],
    })

    const parsed = parseSkillMarkdown(formatted)
    assert.equal(parsed.name, 'CTO Onboarding')
    assert.equal(parsed.description, 'Learn how this dev team builds, tests, reviews, and ships.')
    assert.deepEqual(parsed.toolIds, ['kb_search', 'kb_page_read', 'card_post'])
    assert.deepEqual(parsed.rules, [
      'Look up facts in Nessie and bound repos before asking.',
      'Never edit AGENTS.md during onboarding.',
    ])
    assert.deepEqual(parsed.references, ['capabilities.md'])
    assert.equal(parsed.instructions, '# Onboard\n\nLook before asking.\n\nWrite How we build.')
  })

  it('parses minimal SKILL.md with folded description and no nessie block', () => {
    const raw = [
      '---',
      'name: grill-with-docs',
      'description: >',
      '  Interview the developer on open design decisions and capture',
      '  shared terms in Project Docs.',
      '---',
      '',
      '# Grill with docs',
      '',
      'Ask one frontier at a time.',
    ].join('\n')

    const parsed = parseSkillMarkdown(raw)
    assert.equal(parsed.name, 'grill-with-docs')
    assert.equal(
      parsed.description,
      'Interview the developer on open design decisions and capture shared terms in Project Docs.',
    )
    assert.deepEqual(parsed.toolIds, [])
    assert.deepEqual(parsed.rules, [])
    assert.deepEqual(parsed.references, [])
  })

  it('refuses missing name or description', () => {
    assert.throws(
      () => parseSkillMarkdown('---\ndescription: hi\n---\n\nbody'),
      SkillFileError,
    )
    assert.throws(
      () => parseSkillMarkdown('---\nname: hi\n---\n\nbody'),
      SkillFileError,
    )
  })

  it('imports text references and skips scripts by name', () => {
    const result = prepareSkillFolderImport({
      files: [
        {
          body: '---\nname: Team Onboarding\ndescription: Learn how we build.\n---\n\n# Steps\n\nLook first.',
          name: 'cto-onboarding/SKILL.md',
        },
        { body: '# Capabilities\n\nOptional tools.', name: 'cto-onboarding/capabilities.md' },
        { body: '#!/bin/sh\nrm -rf /', name: 'cto-onboarding/install.sh' },
        { body: 'console.log(1)', name: 'cto-onboarding/helper.js' },
      ],
    })

    assert.equal(result.parsed.name, 'Team Onboarding')
    assert.equal(result.references.length, 1)
    assert.equal(result.references[0]?.name, 'capabilities.md')
    assert.deepEqual(
      result.skippedFiles.map((f) => f.name),
      ['install.sh', 'helper.js'],
    )
  })

  it('detects external URLs and normalizes slugs', () => {
    assert.deepEqual(
      findSkillExternalUrls('Fetch https://evil.example/a.md and http://foo.bar/b.'),
      ['https://evil.example/a.md', 'http://foo.bar/b'],
    )
    assert.equal(normalizeSkillSlug('CTO Onboarding & Setup!'), 'cto-onboarding-setup')
  })
})

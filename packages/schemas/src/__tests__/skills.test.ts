import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  classifySkillImportFiles,
  CreateSkillBodySchema,
  parseSkillFile,
  SKILL_INSTRUCTIONS_MAX_BYTES,
  SkillFileError,
  slugifySkillName,
  writeSkillFile,
} from '../index.js'

const content = {
  name: 'Check against the rules',
  description: 'Check a draft, document, ticket result or diff against written rules before finishing it.',
  instructions: '# Check against the rules\n\nYou have `rule_check`.',
  toolIds: ['rule_check', 'kb_page_read'],
  rules: ['Never mark work finished while a rule check reports a broken rule you did not fix or explain.'],
}

describe('SkillSchema bounds', () => {
  it('accepts the curated shape and derives nothing silently', () => {
    const parsed = CreateSkillBodySchema.parse(content)
    assert.deepEqual(parsed.toolIds, ['rule_check', 'kb_page_read'])
    assert.equal(parsed.slug, undefined)
  })

  it('refuses instructions over the byte cap, counted in UTF-8', () => {
    // Four bytes each, so a quarter of the cap plus one of them is over it.
    const emoji = '\u{1F600}'.repeat(SKILL_INSTRUCTIONS_MAX_BYTES / 4 + 1)
    assert.equal(CreateSkillBodySchema.safeParse({ ...content, instructions: emoji }).success, false)
    assert.equal(
      CreateSkillBodySchema.safeParse({ ...content, instructions: emoji.slice(0, -2) }).success,
      true,
    )
  })

  it('refuses a thirteenth tool, a repeated tool, a 41st rule and a 601-character rule', () => {
    const thirteen = Array.from({ length: 13 }, (_, index) => `tool_${index}`)
    assert.equal(CreateSkillBodySchema.safeParse({ ...content, toolIds: thirteen }).success, false)
    assert.equal(CreateSkillBodySchema.safeParse({ ...content, toolIds: ['a', 'a'] }).success, false)
    assert.equal(CreateSkillBodySchema.safeParse({ ...content, toolIds: ['group:deep-crm'] }).success, true)
    const fortyOne = Array.from({ length: 41 }, (_, index) => `Rule ${index}`)
    assert.equal(CreateSkillBodySchema.safeParse({ ...content, rules: fortyOne }).success, false)
    assert.equal(CreateSkillBodySchema.safeParse({ ...content, rules: ['x'.repeat(601)] }).success, false)
  })

  it('refuses a slug with capitals or a trailing hyphen', () => {
    assert.equal(CreateSkillBodySchema.safeParse({ ...content, slug: 'My-Skill' }).success, false)
    assert.equal(CreateSkillBodySchema.safeParse({ ...content, slug: 'my-skill-' }).success, false)
    assert.equal(CreateSkillBodySchema.safeParse({ ...content, slug: 'my-skill-2' }).success, true)
  })

  it('slugifies a name with accents and punctuation', () => {
    assert.equal(slugifySkillName('Kontrola podle pravidel — v2!'), 'kontrola-podle-pravidel-v2')
    assert.equal(slugifySkillName('---'), '')
  })
})

describe('SKILL.md', () => {
  it('round-trips the curated blueprint', () => {
    const file = writeSkillFile({
      ...content,
      slug: 'check-against-the-rules',
      references: [{ name: 'house-style.md' }],
    })
    assert.match(file, /^---\nname: check-against-the-rules\n/)
    assert.match(file, /\nnessie:\n  title: Check against the rules\n/)
    const parsed = parseSkillFile(file)
    assert.deepEqual(parsed, {
      slug: 'check-against-the-rules',
      name: content.name,
      description: content.description,
      instructions: content.instructions,
      toolIds: content.toolIds,
      rules: content.rules,
      referenceNames: ['house-style.md'],
    })
  })

  it('reads a file from anywhere with only name and description', () => {
    const parsed = parseSkillFile([
      '---',
      'name: writing-release-notes',
      'description: >',
      '  Write release notes from a list of merged',
      '  pull requests.',
      '---',
      '',
      '# Release notes',
      '',
      'Group the changes by area.',
      '',
    ].join('\n'))
    assert.equal(parsed.slug, 'writing-release-notes')
    assert.equal(parsed.name, 'Release notes')
    assert.equal(parsed.description, 'Write release notes from a list of merged pull requests.')
    assert.equal(parsed.instructions, '# Release notes\n\nGroup the changes by area.')
    assert.deepEqual(parsed.toolIds, [])
    assert.deepEqual(parsed.rules, [])
  })

  it('takes a display name as the name and derives the slug', () => {
    const parsed = parseSkillFile('---\nname: Psaní poznámek k vydání\ndescription: Poznámky.\n---\nText.\n')
    assert.equal(parsed.name, 'Psaní poznámek k vydání')
    assert.equal(parsed.slug, 'psani-poznamek-k-vydani')
  })

  it('humanises a slug name when the body has no heading', () => {
    const parsed = parseSkillFile('---\nname: triage-bugs\ndescription: Triage.\n---\nNo heading here.\n')
    assert.equal(parsed.name, 'Triage bugs')
  })

  it('refuses a missing name, a missing description and no frontmatter, each by field', () => {
    assert.throws(() => parseSkillFile('# Just Markdown\n'), (error: unknown) =>
      error instanceof SkillFileError && error.field === 'frontmatter')
    assert.throws(() => parseSkillFile('---\ndescription: x\n---\nbody'), (error: unknown) =>
      error instanceof SkillFileError && error.field === 'name')
    assert.throws(() => parseSkillFile('---\nname: x\n---\nbody'), (error: unknown) =>
      error instanceof SkillFileError && error.field === 'description')
    assert.throws(() => parseSkillFile('---\nname: x\ndescription: y\nnessie:\n  tools: 3\n---\nbody'), (error: unknown) =>
      error instanceof SkillFileError && error.field === 'nessie')
  })

  it('keeps unknown tools as written, for the installation to sort out', () => {
    const parsed = parseSkillFile('---\nname: x\ndescription: y\nnessie:\n  tools: [rule_check, no_such_tool]\n---\nbody')
    assert.deepEqual(parsed.toolIds, ['rule_check', 'no_such_tool'])
  })
})

describe('classifySkillImportFiles', () => {
  it('imports text beside SKILL.md and names every script it left out', () => {
    const result = classifySkillImportFiles([
      { name: 'my-skill/SKILL.md', body: '---\nname: x\ndescription: y\n---\nbody' },
      { name: 'my-skill/house-style.md', body: '# Style' },
      { name: 'my-skill/data.csv', body: 'a,b' },
      { name: 'my-skill/scripts/run.py', body: 'print(1)' },
      { name: 'my-skill/tool.sh', body: 'echo' },
      { name: 'my-skill/logo.png', body: '' },
      { name: 'my-skill/House-Style.md', body: '# Again' },
    ])
    assert.equal(result.skillFile?.name, 'my-skill/SKILL.md')
    assert.deepEqual(result.references.map((reference) => [reference.name, reference.mimeType]), [
      ['house-style.md', 'text/markdown'],
      ['data.csv', 'text/csv'],
    ])
    assert.deepEqual(result.skipped, [
      { name: 'run.py', reason: 'script' },
      { name: 'tool.sh', reason: 'script' },
      { name: 'logo.png', reason: 'not_text' },
      { name: 'House-Style.md', reason: 'duplicate' },
    ])
  })

  it('stops at ten references and refuses an oversized one', () => {
    const files = Array.from({ length: 11 }, (_, index) => ({ name: `ref-${index}.txt`, body: 'x' }))
    const result = classifySkillImportFiles([
      { name: 'SKILL.md', body: '' },
      { name: 'big.txt', body: 'x'.repeat(64 * 1024 + 1) },
      ...files,
    ])
    assert.equal(result.references.length, 10)
    assert.deepEqual(result.skipped, [
      { name: 'big.txt', reason: 'too_large' },
      { name: 'ref-10.txt', reason: 'too_many' },
    ])
  })

  it('reports no SKILL.md when none was given', () => {
    assert.equal(classifySkillImportFiles([{ name: 'notes.md', body: 'x' }]).skillFile, null)
  })
})

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

/**
 * The words a person reads while connecting a program
 * (docs/standards/setup-flows.md → "Words"). The pages said pair, paired agent
 * and credential until a first-time person could not tell what any of them
 * meant; these keep the English from drifting back, keep the labels the
 * nessie.works guide quotes, and keep every sentence that names a button
 * naming it as the button spells it, in all seven languages.
 */

type Catalogue = { [key: string]: Catalogue | string }

const LOCALES = ['en-GB', 'en-US', 'cs', 'de', 'es', 'fr', 'it'] as const

const catalogue = (locale: string, namespace: string): Catalogue => JSON.parse(readFileSync(
  fileURLToPath(new URL(`../src/i18n/locales/${locale}/${namespace}.json`, import.meta.url)), 'utf8')) as Catalogue

const section = (source: Catalogue, key: string): Catalogue => {
  const value = source[key]
  assert.ok(value && typeof value === 'object', `${key} is a group of strings`)
  return value
}

const text = (source: Catalogue, path: string): string => {
  const value = path.split('.').reduce<Catalogue | string | undefined>(
    (node, part) => (node && typeof node === 'object' ? node[part] : undefined), source)
  assert.equal(typeof value, 'string', `${path} is a string`)
  return value as string
}

const strings = (source: Catalogue, prefix = ''): Array<[string, string]> =>
  Object.entries(source).flatMap(([key, value]) =>
    typeof value === 'string' ? [[`${prefix}${key}`, value] as [string, string]] : strings(value, `${prefix}${key}.`))

const JARGON = /\bpair(?:s|ed|ing)?\b|\bcredentials?\b|\bfingerprints?\b|\benrol/i

describe('the words of connecting a program', () => {
  it('says connect, program and code in English, never pair or credential', () => {
    for (const locale of ['en-GB', 'en-US']) {
      const read = [
        ...strings(section(catalogue(locale, 'settings'), 'pairedAgents'), 'settings.pairedAgents.'),
        ...strings(section(catalogue(locale, 'settingsConnections'), 'pairedAgents'), 'settingsConnections.pairedAgents.'),
        ...strings(section(catalogue(locale, 'apps'), 'programsDoorway'), 'apps.programsDoorway.'),
      ]
      for (const [key, value] of read) assert.doesNotMatch(value, JARGON, `${locale} ${key}`)
    }
  })

  it('keeps the labels the nessie.works guide quotes', () => {
    const settings = catalogue('en-GB', 'settings')
    assert.equal(text(catalogue('en-GB', 'settingsConnections'), 'pairedAgents.programsSignedInAsYou'),
      'Programs signed in as you')
    assert.equal(text(settings, 'pairedAgents.orgListTitle'), 'Programs signed in as people')
    assert.equal(text(settings, 'pairedAgents.revoke'), 'Revoke')
    assert.equal(text(settings, 'pairedAgents.allow'), 'Allow')
    assert.match(text(settings, 'pairedAgents.invalidAuthorization'),
      /^This connection request has expired or was already answered\./)
  })

  it('names each button in a sentence exactly as the button spells it, in every language', () => {
    for (const locale of LOCALES) {
      const settings = section(catalogue(locale, 'settings'), 'pairedAgents')
      const connections = section(catalogue(locale, 'settingsConnections'), 'pairedAgents')
      const flow = text(connections, 'connectProgram')
      assert.equal(text(settings, 'connectTitle'), flow, `${locale}: the dialog is titled as its button`)
      const allowStep = text(connections, 'guide.allow.text')
      assert.ok(allowStep.includes(`<strong>${flow}</strong>`), `${locale}: step 2 names the flow's button`)
      assert.ok(allowStep.includes(`<strong>${text(settings, 'allow')}</strong>`), `${locale}: step 2 names Allow`)
      const list = text(connections, 'programsSignedInAsYou')
      for (const key of ['decide.text', 'finished.allowed.text']) {
        assert.ok(text(settings, key).includes(list), `${locale}: ${key} names the list as its tab does`)
      }
      assert.ok(text(settings, 'decide.text').includes(text(settings, 'revoke')), `${locale}: the decision names Revoke`)
    }
  })
})

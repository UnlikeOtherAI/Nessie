import assert from 'node:assert/strict'
import test from 'node:test'

import { catalogs } from './support/catalogs.js'
import type { Language } from '../src/i18n/languages.js'
import { INTEGRATIONS } from '../src/components/features/apps/integrations.js'

const languages: Language[] = ['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es']

const resolve = (source: unknown, path: string): unknown =>
  path.split('.').reduce<unknown>((value, key) => (
    value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined
  ), source)

test('every integration route copy key resolves in all supported locales', () => {
  const keys = [
    'waysTitle', 'for.company', 'for.project', 'for.you', 'back', 'eyebrow', 'integration',
    'notFound', 'renamed', 'browseApps', 'accounts', 'noAccounts', 'accountsLabel',
    'openProject', 'openCompanyConnections', 'openAiModels', 'notConfigured', 'connectFailed',
    'connectService', 'connectSlack', 'signInMicrosoft', 'keyConnection', 'enableForTeam',
    'signInGoogle', 'googleDescription', 'googleNotConfigured', 'googleChoicesLabel', 'openingGoogle',
    'continueGoogle', 'googleSignInFailed', 'permissions', 'googlePermissionsBody', 'googleActingTitle',
    'googleActingBody', 'otherEmail', 'otherEmailDescription',
  ]
  const routeCopy = Object.values(INTEGRATIONS).flatMap((integration) => [
    integration.about,
    integration.communityNote,
    `purpose.${integration.purpose}`,
    ['jira', 'linear', 'github', 'trello'].includes(integration.slug)
      ? null : `services.${integration.slug}.name`,
    integration.ways.company.sentence,
    integration.ways.project.sentence,
    integration.ways.you.sentence,
    integration.ways.company.hrefLabel,
    integration.ways.project.hrefLabel,
    integration.ways.you.hrefLabel,
  ]).filter((key): key is string => Boolean(key))
  const capabilityIds = ['gmail.read', 'gmail.compose', 'calendar.read', 'meet.create']

  for (const language of languages) {
    const connectionCatalog = catalogs[language].settingsConnections
    for (const key of [...keys, ...routeCopy.map((value) => `integrations.${value}`)]) {
      const path = key.startsWith('integrations.') ? key : `integrations.${key}`
      const value = resolve(connectionCatalog, path)
      assert.equal(typeof value, 'string', `${language}: missing integrations.${key}`)
      assert.notEqual(value, '', `${language}: empty ${path}`)
    }
    for (const id of capabilityIds) {
      const capabilities = connectionCatalog as Record<string, Record<string, Record<string, string>>>
      const googleCapability = capabilities.googleCapability[id]
      assert.equal(typeof googleCapability?.label, 'string', `${language}: missing ${id} label`)
      assert.equal(typeof googleCapability?.description, 'string', `${language}: missing ${id} description`)
    }
  }
})

test('board integrations point to the translated source picker even when sign-in is unavailable', () => {
  for (const language of languages) {
    const { projects, settingsConnections } = catalogs[language]
    const sources = resolve(projects, 'projectSettings.sectionLabels.sources')
    const connect = resolve(projects, 'sourceSettings.connectTitle')
    assert.ok(typeof sources === 'string' && sources.length > 0)
    assert.ok(typeof connect === 'string' && connect.length > 0)
    for (const key of ['integrations.keyConnection', 'projectTools.description']) {
      const instruction = resolve(settingsConnections, key)
      assert.ok(typeof instruction === 'string' && instruction.includes(sources), `${language}: ${key}`)
    }
    for (const slug of ['github', 'jira', 'linear', 'trello'] as const) {
      const { project } = INTEGRATIONS[slug].ways
      assert.equal(project.href, '/projects')
      const instruction = resolve(settingsConnections, `integrations.${project.sentence}`)
      assert.ok(typeof instruction === 'string' && instruction.includes(sources) && instruction.includes(connect),
        `${language}: ${slug} needs the source picker on the project board`)
    }
  }
})

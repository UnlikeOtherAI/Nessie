import assert from 'node:assert/strict'
import test from 'node:test'
import { nessieSites, removeEarlierPage, type EarlierPage } from './navigation/earlier-page'

const HOSTED = ['https://app.nessie.works', 'https://api.nessie.works']

const memory = () => {
  const kept = new Map<string, string>()
  return {
    kept,
    getItem: async (key: string) => kept.get(key) ?? null,
    setItem: async (key: string, value: string) => { kept.set(key, value) },
  }
}

/** An iPhone, with the cookies it keeps by site. `stuck` ones stay when they are removed. */
const iphone = (sites: string[], stuck: string[] = []) => {
  let kept = sites
  let folders = true
  const page: EarlierPage = {
    removePageFolders: async () => { folders = false },
    pageSites: async () => kept,
    removePageSites: async gone => { kept = kept.filter(site => !gone.includes(site) || stuck.includes(site)) },
  }
  return { page, kept: () => kept, folders: () => folders }
}

test('the hosted product owns its servers and every organisation’s subdomain, and no name that looks like one', () => {
  const isNessie = nessieSites(HOSTED)
  for (const site of [
    'app.nessie.works', 'api.nessie.works', 'nessie.works', '.nessie.works', 'acme.nessie.works', '.acme.nessie.works',
    'design.acme.nessie.works', 'App.Nessie.Works',
  ]) assert.equal(isNessie(site), true, site)
  for (const site of [
    'notnessie.works', 'nessie.works.example.com', 'app-nessie.works', 'nessie.work', 'works', '.works', '', '.',
    'example.com', 'login.example.com', 'app.nessie.works.example.com', 'nessie.example.com',
  ]) assert.equal(isNessie(site), false, site)
})

test('the family app owns the same domain', () => {
  const isNessie = nessieSites(['https://family.nessie.works/app', 'https://api.nessie.works'])
  assert.deepEqual(['family.nessie.works', 'nessie.works', 'notnessie.works'].map(isNessie), [true, true, false])
})

test('a server elsewhere counts alone: not the domain around it, not its neighbours, and not the product', () => {
  const isNessie = nessieSites(['https://nessie.example.com', 'https://api.example.com'])
  for (const site of ['nessie.example.com', '.nessie.example.com', 'api.example.com']) {
    assert.equal(isNessie(site), true, site)
  }
  for (const site of ['example.com', '.example.com', 'mail.example.com', 'a.nessie.example.com', 'app.nessie.works']) {
    assert.equal(isNessie(site), false, site)
  }
  // A domain that only ends in the product's letters is not the product.
  assert.equal(nessieSites(['https://app.notnessie.works'])('acme.nessie.works'), false)
  assert.equal(nessieSites(['http://192.168.1.229:5455'])('192.168.1.229'), true)
})

test('the page’s folders go whole and only Nessie’s cookies, and once', async () => {
  const mark = memory()
  const first = iphone(['nessie.works', 'api.nessie.works', 'notnessie.works', 'example.com'])
  await removeEarlierPage(first.page, mark, nessieSites(HOSTED))
  assert.deepEqual(first.kept(), ['notnessie.works', 'example.com'])
  assert.equal(first.folders(), false)
  // What comes later is nobody's to remove.
  const later = iphone(['nessie.works'])
  await removeEarlierPage(later.page, mark, nessieSites(HOSTED))
  assert.deepEqual(later.kept(), ['nessie.works'])
  assert.equal(later.folders(), true)
})

test('a removal that failed, or left something, is tried again at the next start', async () => {
  const mark = memory()
  const isNessie = nessieSites(HOSTED)
  await assert.rejects(removeEarlierPage(iphone(['nessie.works'], ['nessie.works']).page, mark, isNessie))
  await assert.rejects(removeEarlierPage(
    { removePageFolders: () => Promise.reject(new Error('in use')) }, mark, isNessie))
  assert.equal(mark.kept.size, 0)
  let removed = 0
  const android: EarlierPage = { removePageFolders: async () => { removed++ } }
  await removeEarlierPage(android, mark, isNessie)
  await removeEarlierPage(android, mark, isNessie)
  assert.equal(removed, 1)
})

test('a build without the browser module leaves the work to one that has it', async () => {
  const mark = memory()
  await removeEarlierPage({}, mark, nessieSites(HOSTED))
  assert.equal(mark.kept.size, 0)
})

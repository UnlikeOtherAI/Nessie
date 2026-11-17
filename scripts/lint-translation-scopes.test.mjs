import { strict as assert } from 'node:assert';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { checkTranslations, LOCALES } from './lint-translations.mjs';

// The family interface's namespaces (admin/src/i18n/interface-languages.json):
// required in English and Czech, optional in every other admin language.

const SCOPE = { family: { namespacePrefix: 'family-', languages: ['en-GB', 'cs'] } };
const camel = (namespace) => namespace.replace(/-(\w)/g, (_, letter) => letter.toUpperCase());

async function writeLocale(i18n, locale, namespaces) {
  const directory = join(i18n, 'locales', locale);
  await mkdir(directory, { recursive: true });
  const imports = Object.keys(namespaces).map((namespace) => `import ${camel(namespace)} from './${namespace}.json'\n`);
  const mappings = Object.keys(namespaces).map((namespace) => namespace.includes('-')
    ? `  '${namespace}': ${camel(namespace)},\n` : `  ${namespace},\n`);
  await writeFile(join(directory, 'catalog.ts'), `${imports.join('')}export default {\n${mappings.join('')}}\n`);
  for (const [namespace, values] of Object.entries(namespaces)) {
    await writeFile(join(directory, `${namespace}.json`), JSON.stringify(values));
  }
}

/** Every language has accountMenu; `family` maps a locale to its family namespaces. */
async function fixture(t, { family = {}, scope = SCOPE, source = '' } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'nessie-i18n-scope-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const i18n = join(root, 'admin/src/i18n');
  const sourceRoot = join(root, 'admin/src');
  await mkdir(i18n, { recursive: true });
  await writeFile(join(i18n, 'namespaces.ts'), "export const translationNamespaces = ['accountMenu'] as const\n");
  await writeFile(join(i18n, 'catalogs.ts'), 'const catalogLoaders = {\n'
    + LOCALES.map((locale) => `  '${locale}': () => import('./locales/${locale}/catalog'),\n`).join('') + '}\n');
  if (scope) await writeFile(join(i18n, 'interface-languages.json'), JSON.stringify(scope));
  await writeFile(join(sourceRoot, 'page.tsx'), source);
  for (const locale of LOCALES) {
    await writeLocale(i18n, locale, { accountMenu: { greeting: 'Hello' }, ...family[locale] });
  }
  return { i18n, sourceRoot };
}

const home = (title) => ({ 'family-home': { title } });

test('accepts a family namespace in English and Czech only', async (t) => {
  const paths = await fixture(t, {
    family: { 'en-GB': home('Home'), cs: home('Domů') },
    source: "const { t } = useTranslation('family-home'); t('title');",
  });
  assert.deepEqual(await checkTranslations(paths.i18n, paths.sourceRoot), []);
});

test('requires a family namespace in Czech, including one added later', async (t) => {
  const paths = await fixture(t, {
    family: { 'en-GB': { ...home('Home'), 'family-garden': { title: 'Garden' } }, cs: home('Domů') },
  });
  const errors = await checkTranslations(paths.i18n, paths.sourceRoot);
  assert.ok(errors.some((error) => error === 'cs: missing namespace file(s): family-garden.json'), errors.join('\n'));
  assert.ok(!errors.some((error) => error.startsWith('de:')), errors.join('\n'));
});

test('checks a family namespace a third language chooses to carry', async (t) => {
  const paths = await fixture(t, {
    family: { 'en-GB': { 'family-home': { title: 'Home', body: 'Body' } },
      cs: { 'family-home': { title: 'Domů', body: 'Obsah' } }, de: home('Start') },
  });
  const errors = await checkTranslations(paths.i18n, paths.sourceRoot);
  assert.deepEqual(errors, ['de/family-home.json: missing key body']);
});

test('rejects a family namespace missing from a scoped language registry', async (t) => {
  const paths = await fixture(t, { family: { 'en-GB': home('Home'), cs: home('Domů') } });
  const catalog = join(paths.i18n, 'locales/cs/catalog.ts');
  await writeFile(catalog, (await readFile(catalog, 'utf8')).replace("  'family-home': familyHome,\n", ''));
  const errors = await checkTranslations(paths.i18n, paths.sourceRoot);
  assert.ok(errors.includes('locales/cs/catalog.ts: missing runtime mapping for cs/family-home'), errors.join('\n'));
});

test('without the declaration a family namespace is an ordinary one', async (t) => {
  const paths = await fixture(t, { scope: null, family: { 'en-GB': home('Home'), cs: home('Domů') } });
  const errors = await checkTranslations(paths.i18n, paths.sourceRoot);
  assert.ok(errors.includes('en-GB: catalog is not registered in namespaces.ts: family-home.json'), errors.join('\n'));
  assert.ok(errors.some((error) => error.startsWith('de: missing namespace file(s): family-home.json')), errors.join('\n'));
});

test('refuses a scoped namespace in the start-up list and a malformed declaration', async (t) => {
  const paths = await fixture(t, {
    scope: { family: { namespacePrefix: 'family-', languages: ['cs', 'xx'] } },
    family: { 'en-GB': home('Home'), cs: home('Domů') },
  });
  await writeFile(join(paths.i18n, 'namespaces.ts'),
    "export const translationNamespaces = ['accountMenu', 'family-home'] as const\n");
  const errors = await checkTranslations(paths.i18n, paths.sourceRoot);
  assert.ok(errors.includes('interface-languages.json: family must list en-GB first'), errors.join('\n'));
  assert.ok(errors.includes('interface-languages.json: family names xx, which is not an admin language'), errors.join('\n'));
  assert.ok(errors.some((error) => error.startsWith('namespaces.ts: family-home is scoped')), errors.join('\n'));
});

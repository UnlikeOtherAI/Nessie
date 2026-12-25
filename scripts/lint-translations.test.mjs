import { strict as assert } from 'node:assert';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  checkAppleStringCatalog, checkClientsStringCatalogs, checkNativeCatalogs, checkRustNativeKeys, checkTranslations, checkWebCatalogs, checkWindowsInstallerLocales, LOCALES,
  webLocaleCodes,
} from './lint-translations.mjs';

async function fixture(t, { catalogs = {}, source = "const { t } = useTranslation('accountMenu'); t('greeting', { name });" } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'nessie-i18n-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const i18n = join(root, 'admin/src/i18n');
  const sourceRoot = join(root, 'admin/src');
  await mkdir(i18n, { recursive: true });
  await mkdir(sourceRoot, { recursive: true });
  await writeFile(join(i18n, 'namespaces.ts'), "export const translationNamespaces = ['accountMenu'] as const\n");
  await writeFile(join(i18n, 'catalogs.ts'), 'export const loadCatalog = async (language) => language\n');
  await writeFile(join(sourceRoot, 'page.tsx'), source);
  for (const locale of LOCALES) {
    await mkdir(join(i18n, 'locales', locale), { recursive: true });
    const values = catalogs[locale] ?? catalogs.default ?? { greeting: 'Hello {{name}}' };
    await writeFile(join(i18n, 'locales', locale, 'accountMenu.json'), JSON.stringify(values));
  }
  return { i18n, sourceRoot };
}

test('accepts complete catalogs with matching interpolations and source keys', async (t) => {
  const paths = await fixture(t);
  assert.deepEqual(await checkTranslations(paths.i18n, paths.sourceRoot), []);
});

test('reports missing locale keys and empty values, with optional interpolation review', async (t) => {
  const catalogs = { default: { greeting: 'Hello {{name}}', other: 'Other' }, fr: { greeting: 'Bonjour {{person}}', other: '   ' }, it: { greeting: 'Ciao {{name}}' } };
  const paths = await fixture(t, { catalogs });
  const errors = await checkTranslations(paths.i18n, paths.sourceRoot);
  assert.ok(errors.some((error) => error.includes('fr/accountMenu.json: other has an empty translation')));
  assert.ok(errors.some((error) => error.includes('it/accountMenu.json: missing key other')));
  assert.ok(!errors.some((error) => error.includes('interpolation tokens differ')));
  const advanced = await checkTranslations(paths.i18n, paths.sourceRoot, { advanced: true });
  assert.ok(advanced.some((error) => error.includes('fr/accountMenu.json: greeting interpolation tokens differ')));
});

test('requires the Czech few form for pluralized strings', async (t) => {
  const plural = { greeting: 'Hello {{name}}', items_one: '{{count}} item', items_other: '{{count}} items', items_few: '{{count}} items' };
  const paths = await fixture(t, {
    catalogs: { default: plural, cs: { ...plural, items_one: '{{count}} položka', items_other: '{{count}} položek', items_few: undefined } },
  });
  const errors = await checkTranslations(paths.i18n, paths.sourceRoot, { advanced: true });
  assert.ok(errors.some((error) => error.includes('cs/accountMenu.json: missing Czech few form items_few')));
});

test('accepts i18next plural base calls only when both English forms exist', async (t) => {
  const paths = await fixture(t, {
    catalogs: { default: { items_one: '{{count}} item', items_other: '{{count}} items' } },
    source: "const { t } = useTranslation('accountMenu'); t('items', { count: 2 });",
  });
  assert.deepEqual(await checkTranslations(paths.i18n, paths.sourceRoot), []);
  const english = join(paths.i18n, 'locales/en-GB/accountMenu.json');
  await writeFile(english, JSON.stringify({ items_one: '{{count}} item' }));
  const errors = await checkTranslations(paths.i18n, paths.sourceRoot);
  assert.ok(errors.some((error) => error.includes('missing translation key accountMenu.items')));
});

test('allows a Czech-only few form in the completeness check', async (t) => {
  const base = { greeting: 'Hello {{name}}', items_one: '{{count}} item', items_other: '{{count}} items' };
  const paths = await fixture(t, {
    catalogs: { default: base, cs: { ...base, items_few: '{{count}} položky' } },
  });
  assert.deepEqual(await checkTranslations(paths.i18n, paths.sourceRoot), []);
});

test('accepts locale-specific many forms and validates their interpolation', async (t) => {
  const base = { items_one: '{{count}} item', items_other: '{{count}} items' };
  const catalogs = { default: base };
  for (const locale of ['cs', 'fr', 'it', 'es']) {
    catalogs[locale] = { ...base, items_many: '{{count}} conversations' };
  }
  const paths = await fixture(t, { catalogs, source: '' });
  assert.deepEqual(await checkTranslations(paths.i18n, paths.sourceRoot), []);
  await writeFile(join(paths.i18n, 'locales/fr/accountMenu.json'),
    JSON.stringify({ ...catalogs.fr, items_many: '{{number}} conversations' }));
  const errors = await checkTranslations(paths.i18n, paths.sourceRoot, { advanced: true });
  assert.ok(errors.some(error => error.includes('fr/accountMenu.json: items_many interpolation tokens differ')));
});

test('rejects plural categories absent from the locale and plural keys without an English base', async (t) => {
  const base = { items_one: '{{count}} item', items_other: '{{count}} items' };
  const paths = await fixture(t, { source: '', catalogs: { default: base,
    de: { ...base, items_many: '{{count}} Dinge' }, fr: { ...base, missing_many: '{{count}} choses' } } });
  const errors = await checkTranslations(paths.i18n, paths.sourceRoot);
  assert.ok(errors.some(error => error.includes('de/accountMenu.json: unexpected key items_many')));
  assert.ok(errors.some(error => error.includes('fr/accountMenu.json: unexpected key missing_many')));
});

test('rejects English prose left in non-English catalogs but permits stable examples', async (t) => {
  const paths = await fixture(t, {
    catalogs: {
      default: { greeting: 'No projects available yet.', address: 'https://example.com/mcp' },
      cs: { greeting: 'No projects available yet.', address: 'https://example.com/mcp' },
    },
  });
  const errors = await checkTranslations(paths.i18n, paths.sourceRoot, { advanced: true });
  assert.ok(errors.some((error) => error.includes('cs/accountMenu.json: greeting is still the English sentence')));
  assert.ok(!errors.some((error) => error.includes('address is still the English sentence')));
});

test('reports incomplete catalogs, namespace registration drift, and missing source keys', async (t) => {
  const paths = await fixture(t, { catalogs: { default: { greeting: 'Hello' }, de: {} }, source: "const { t } = useTranslation('accountMenu'); t('missing');" });
  const namespaceFile = join(paths.i18n, 'namespaces.ts');
  await writeFile(namespaceFile, "export const translationNamespaces = ['accountMenu', 'profile'] as const\n");
  const errors = await checkTranslations(paths.i18n, paths.sourceRoot);
  assert.ok(errors.some((error) => error.includes('missing key greeting')));
  assert.ok(errors.some((error) => error.includes('has no string values')));
  assert.ok(errors.some((error) => error.includes('registered namespace has no catalog: profile.json')));
  assert.ok(errors.some((error) => error.includes('missing translation key accountMenu.missing')));
});

test('rejects missing runtime loader, undeclared locale directories, and retired catalog.ts files', async (t) => {
  const paths = await fixture(t);
  await writeFile(join(paths.i18n, 'catalogs.ts'), 'export const helper = true\n');
  await writeFile(join(paths.i18n, 'locales/cs/catalog.ts'), 'export default {}\n');
  await mkdir(join(paths.i18n, 'locales/xx'), { recursive: true });
  const errors = await checkTranslations(paths.i18n, paths.sourceRoot);
  assert.ok(errors.some((error) => error.includes('catalogs.ts: missing exported loadCatalog runtime loader')));
  assert.ok(errors.some((error) => error.includes('locales/cs/catalog.ts: compiled catalog registry is retired')));
  assert.ok(errors.some((error) => error.includes('locales/xx: not a declared admin language')));
});

test('rejects a missing catalogs.ts runtime loader file', async (t) => {
  const paths = await fixture(t);
  await rm(join(paths.i18n, 'catalogs.ts'));
  const errors = await checkTranslations(paths.i18n, paths.sourceRoot);
  assert.ok(errors.some((error) => error.includes('catalogs.ts: runtime catalog loader is missing')));
});

test('checks literal keys translated by a non-React presentation helper', async (t) => {
  const paths = await fixture(t, {
    source: "import i18n from './i18n'; i18n.t('missing', { ns: 'accountMenu' });",
  });
  const errors = await checkTranslations(paths.i18n, paths.sourceRoot);
  assert.ok(errors.some((error) => error.includes('missing translation key accountMenu.missing')));
});

test('rejects malformed JSON and mismatched namespace files', async (t) => {
  const paths = await fixture(t);
  const esFile = join(paths.i18n, 'locales/es/accountMenu.json');
  await writeFile(esFile, '{broken');
  const enPath = join(paths.i18n, 'locales/en-GB/accountMenu.json');
  const en = JSON.parse(await readFile(enPath, 'utf8'));
  delete en.greeting;
  await writeFile(enPath, JSON.stringify(en));
  await writeFile(join(paths.i18n, 'locales/en-GB/extra.json'), '{}');
  await writeFile(join(paths.i18n, 'locales/fr/extra.json'), '{}');
  const errors = await checkTranslations(paths.i18n, paths.sourceRoot);
  assert.ok(errors.some((error) => error.includes('invalid JSON')));
  assert.ok(errors.some((error) => error.includes('catalog is not registered')));
  assert.ok(errors.some((error) => error.includes('missing namespace file')));
});

test('checks native wrapper catalog keys and values, with optional placeholder review', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'nessie-native-i18n-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const locale of LOCALES) {
    await mkdir(join(root, locale), { recursive: true });
    await writeFile(join(root, locale, 'native.json'), JSON.stringify({
      prompt: 'Ready for {version}', action: 'Update',
    }));
  }
  assert.deepEqual(await checkNativeCatalogs(root, 'mobile'), []);
  await writeFile(join(root, 'fr', 'native.json'), JSON.stringify({ prompt: 'Prêt pour {release}', action: ' ' }));
  await writeFile(join(root, 'it', 'native.json'), JSON.stringify({ prompt: 'Pronto per {version}' }));
  const errors = await checkNativeCatalogs(root, 'mobile');
  assert.ok(!errors.some((error) => error.includes('interpolation tokens differ')));
  assert.ok(errors.some((error) => error.includes('fr/native.json: action has an empty translation')));
  assert.ok(errors.some((error) => error.includes('it/native.json: missing key action')));
  const advanced = await checkNativeCatalogs(root, 'mobile', { advanced: true });
  assert.ok(advanced.some((error) => error.includes('fr/native.json: prompt interpolation tokens differ')));
});

test('checks Swift string catalogue coverage, placeholder types and literal source keys', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'nessie-apple-i18n-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, 'NativeChat.xcstrings');
  const key = '%lld replies';
  const unit = (value) => ({ stringUnit: { state: 'translated', value } });
  const localizations = Object.fromEntries(['en', ...LOCALES].map((locale) => [locale, { variations: { plural: {
    one: unit('%lld reply'),
    ...(locale === 'cs' ? { few: unit('%lld odpovědi') } : {}),
    other: unit(key),
  } } }]));
  const save = () => writeFile(file, JSON.stringify({ sourceLanguage: 'en', strings: { [key]: { localizations } } }));
  await save();
  await writeFile(join(root, 'Sample.swift'), 'Text(L("%lld replies"))');
  assert.deepEqual(await checkAppleStringCatalog(file, 'mobile'), []);

  delete localizations.cs.variations.plural.few;
  delete localizations.it;
  localizations.de.variations.plural.other = unit('%@ Antworten');
  await save();
  await writeFile(join(root, 'Sample.swift'), 'Text(L("Missing button"))');
  const errors = await checkAppleStringCatalog(file, 'mobile');
  assert.ok(errors.some((error) => error.includes('cs: %lld replies is missing plural forms')));
  assert.ok(errors.some((error) => error.includes('it: %lld replies is missing a translation')));
  assert.ok(errors.some((error) => error.includes('de: %lld replies format placeholders differ')));
  assert.ok(errors.some((error) => error.includes('Sample.swift uses missing key Missing button')));
});

test('a named key of a Swift catalogue takes its placeholders from its English entry', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'nessie-apple-i18n-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, 'NativeChat.xcstrings');
  const localizations = Object.fromEntries(['en', ...LOCALES].map((locale) => [locale, {
    stringUnit: { state: 'translated', value: 'in #%1$@ via %2$@' },
  }]));
  const save = () => writeFile(file, JSON.stringify({ sourceLanguage: 'en', strings: { 'call.inChannelVia': { localizations } } }));
  await save();
  assert.deepEqual(await checkAppleStringCatalog(file, 'mobile'), []);
  localizations.es.stringUnit.value = 'en #%1$@';
  await save();
  assert.deepEqual(await checkAppleStringCatalog(file, 'mobile'), ['mobile/es: call.inChannelVia format placeholders differ']);
});

test('checks each native Clients catalogue and the table every LC key names', async (t) => {
  const ios = await mkdtemp(join(tmpdir(), 'nessie-clients-i18n-'));
  t.after(() => rm(ios, { recursive: true, force: true }));
  const root = join(ios, 'Clients');
  const unit = (value) => ({ stringUnit: { state: 'translated', value } });
  const entry = (value) => ({ localizations: Object.fromEntries(['en', ...LOCALES].map((locale) => [locale, unit(value)])) });
  const catalogue = (strings) => JSON.stringify({ sourceLanguage: 'en', strings, version: '1.0' });
  await mkdir(join(root, 'Outbox'), { recursive: true });
  await writeFile(join(root, 'ClientsStrings.swift'), 'enum ClientsTable: String {\n  case shared = "ClientsShared"\n  case outbox = "ClientsOutbox"\n}');
  await writeFile(join(root, 'ClientsShared.xcstrings'), catalogue({ 'Try again': entry('Try again') }));
  await writeFile(join(root, 'Outbox', 'ClientsOutbox.xcstrings'), catalogue({}));
  const chat = join(ios, 'NativeChat.xcstrings');
  await writeFile(chat, catalogue({ Cancel: entry('Cancel') }));
  await writeFile(join(root, 'Outbox', 'View.swift'), 'Text(LC(.shared, "Try again")); Text(L("Cancel"))');
  assert.deepEqual(await checkClientsStringCatalogs(root, chat, 'mobile/Clients'), []);

  await writeFile(join(root, 'Outbox', 'View.swift'),
    'Text(LC(.outbox, "Send")); Text(LCF(.inbox, "%lld new", n)); Text(L("Missing"))');
  const errors = await checkClientsStringCatalogs(root, chat, 'mobile/Clients');
  assert.ok(errors.some((error) => error.includes('uses missing key Send in ClientsOutbox')));
  assert.ok(errors.some((error) => error.includes('uses unknown table .inbox')));
  assert.ok(errors.some((error) => error.includes('uses missing key Missing in NativeChat')));
});

test('checks Windows installer locale files and required Czech NSIS strings', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'nessie-installer-i18n-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const wix = join(root, 'wix');
  const nsis = join(root, 'nsis');
  await mkdir(wix, { recursive: true });
  await mkdir(nsis, { recursive: true });
  const cultures = ['en-US', 'cs-CZ', 'de-DE', 'fr-FR', 'it-IT', 'es-ES'];
  const valuesByCulture = {
    'en-US': ['Launch Nessie now', 'A newer version of Nessie is already installed.', 'Add Nessie to PATH', 'Install Nessie now.'],
    'cs-CZ': ['Lancer Nessie immédiatement', 'Une version plus récente de Nessie est déjà installée.', 'Ajouter Nessie au chemin du système', 'Installer Nessie immédiatement.'],
    'de-DE': ['Lancer Nessie immédiatement', 'Une version plus récente de Nessie est déjà installée.', 'Ajouter Nessie au chemin du système', 'Installer Nessie immédiatement.'],
    'fr-FR': ['Lancer Nessie immédiatement', 'Une version plus récente de Nessie est déjà installée.', 'Ajouter Nessie au chemin du système', 'Installer Nessie immédiatement.'],
    'it-IT': ['Lancer Nessie immédiatement', 'Une version plus récente de Nessie est déjà installée.', 'Ajouter Nessie au chemin du système', 'Installer Nessie immédiatement.'],
    'es-ES': ['Lancer Nessie immédiatement', 'Une version plus récente de Nessie est déjà installée.', 'Ajouter Nessie au chemin du système', 'Installer Nessie immédiatement.'],
  };
  for (const culture of cultures) {
    await writeFile(join(wix, `${culture}.wxl`), `<WixLocalization Culture="${culture}">${
      ['LaunchApp', 'DowngradeErrorMessage', 'PathEnvVarFeature', 'InstallAppFeature']
        .map((id, index) => `<String Id="${id}">${valuesByCulture[culture][index]}</String>`).join('')
    }</WixLocalization>`);
  }
  const ids = [
    'addOrReinstall', 'alreadyInstalled', 'alreadyInstalledLong', 'appRunning', 'appRunningOkKill',
    'chooseMaintenanceOption', 'choowHowToInstall', 'createDesktop', 'dontUninstall',
    'dontUninstallDowngrade', 'failedToKillApp', 'installingWebview2', 'newerVersionInstalled',
    'older', 'olderOrUnknownVersionInstalled', 'silentDowngrades', 'unableToUninstall', 'uninstallApp',
    'uninstallBeforeInstalling', 'unknown', 'webview2AbortError', 'webview2DownloadError',
    'webview2DownloadSuccess', 'webview2Downloading', 'webview2InstallError', 'webview2InstallSuccess',
    'deleteAppData',
  ];
  await writeFile(join(nsis, 'Czech.nsh'), ids.map((id) => `LangString ${id} ${'${LANG_CZECH}'} "Přeložený text"`).join('\n'));
  assert.deepEqual(await checkWindowsInstallerLocales(wix, nsis), []);
  await writeFile(join(wix, 'fr-FR.wxl'), '<WixLocalization Culture="fr-FR"><String Id="LaunchApp"> </String></WixLocalization>');
  await writeFile(join(nsis, 'Czech.nsh'), '');
  const errors = await checkWindowsInstallerLocales(wix, nsis);
  assert.ok(errors.some((error) => error.includes('fr-FR.wxl: missing or empty String LaunchApp')));
  assert.ok(errors.some((error) => error.includes('Czech.nsh: missing or empty LangString addOrReinstall')));
});

test('checks literal Rust native localization keys against the desktop catalog', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'nessie-rust-native-i18n-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, 'src');
  const catalog = join(root, 'locales');
  await mkdir(source, { recursive: true });
  await mkdir(join(catalog, 'en-GB'), { recursive: true });
  await writeFile(join(source, 'local_inference.rs'), [
    'i18n::text(&language, "cancel")',
    'native_i18n::format(&language, "confirmModel", &[version])',
    'i18n::text(&language, "missingConfirmation")',
  ].join('\n'));
  await writeFile(join(catalog, 'en-GB/native.json'), JSON.stringify({
    cancel: 'Cancel', confirmModel: 'Confirm {version}',
  }));
  const errors = await checkRustNativeKeys(source, catalog);
  assert.deepEqual(errors, ['local_inference.rs: missing desktop native translation key missingConfirmation']);
});

test('pins generic Windows release assets to en-US and validates every MSI culture', async () => {
  const edge = await readFile(new URL('../.github/workflows/windows-edge.yml', import.meta.url), 'utf8');
  const release = await readFile(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8');
  const desktopCi = await readFile(new URL('../.github/workflows/desktop-ci.yml', import.meta.url), 'utf8');
  assert.match(edge, /stage 'Nessie_\*_en-US\.msi' Nessie-Windows\.msi/);
  assert.match(release, /-name 'Nessie_\*_en-US\.msi'/);
  for (const culture of ['cs-CZ', 'de-DE', 'fr-FR', 'it-IT', 'es-ES']) {
    assert.match(edge, new RegExp(`stage 'Nessie_\\*_${culture}\\.msi' Nessie-Windows-${culture}\\.msi`));
  }
  assert.match(release, /for culture in cs-CZ de-DE fr-FR it-IT es-ES; do/);
  assert.match(release, /Nessie_\*_\$\{culture\}\.msi/);
  assert.match(release, /Nessie-Windows-\$\{culture\}\.msi/);
  assert.match(desktopCi, /\$cultures = @\('en-US', 'cs-CZ', 'de-DE', 'fr-FR', 'it-IT', 'es-ES'\)/);
  assert.match(desktopCi, /foreach \(\$culture in \$cultures\)/);
  assert.match(desktopCi, /wix msi validate \$package\.FullName/);
});

async function webFixture(t, catalogs) {
  const base = await mkdtemp(join(tmpdir(), 'nessie-web-i18n-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = join(base, 'locales');
  for (const [code, files] of Object.entries(catalogs)) {
    await mkdir(join(root, code), { recursive: true });
    for (const [file, value] of Object.entries(files)) await writeFile(join(root, code, file), JSON.stringify(value));
  }
  return root;
}

const webSource = {
  'common.json': { title: 'See the <link>policy</link>, {{name}}', list: ['One reason to read', 'Two'] },
  'routes.json': { sales: 'sales', docs: 'docs' },
};

test('accepts website catalogs with the same shape, placeholders, tags and valid slugs', async (t) => {
  const root = await webFixture(t, {
    'en-gb': webSource,
    ja: {
      'common.json': { title: '{{name}}、<link>ポリシー</link>をご覧ください', list: ['読む理由その一', '二'] },
      'routes.json': { sales: '営業', docs: 'ドキュメント' },
    },
  });
  assert.deepEqual(await checkWebCatalogs(root, ['en-gb', 'ja']), []);
});

test('requires a site\'s catalogs and addresses only in the languages it is published in', async (t) => {
  const sites = { family: { catalogs: ['family'], locales: ['en-gb', 'cs'], routeSegments: ['start'] } };
  const source = {
    ...webSource,
    'family.json': { title: 'Your family' },
    'routes.json': { ...webSource['routes.json'], start: 'start' },
  };
  const german = {
    'common.json': { title: 'Siehe <link>Richtlinie</link>, {{name}}', list: ['Ein Grund zu lesen', 'Zwei'] },
    'routes.json': { sales: 'vertrieb', docs: 'doku' },
  };
  const czech = {
    'common.json': { title: 'Viz <link>zásady</link>, {{name}}', list: ['Jeden důvod ke čtení', 'Dva'] },
    'routes.json': { sales: 'prodej', docs: 'dokumentace' },
  };
  const complete = await webFixture(t, {
    'en-gb': source,
    cs: { ...czech, 'family.json': { title: 'Vaše rodina' }, 'routes.json': { ...czech['routes.json'], start: 'zacit' } },
    de: german,
  });
  assert.deepEqual(await checkWebCatalogs(complete, ['en-gb', 'cs', 'de'], { sites }), []);
  assert.ok((await checkWebCatalogs(complete, ['en-gb', 'cs', 'de'])).includes('web/de/family.json: missing catalog'),
    'without the declaration every language owes the catalog');

  const incomplete = await webFixture(t, { 'en-gb': source, cs: czech, de: german });
  assert.deepEqual(await checkWebCatalogs(incomplete, ['en-gb', 'cs', 'de'], { sites }), [
    'web/cs/family.json: missing catalog',
    'web/cs/routes.json: missing start',
  ]);

  const partial = await webFixture(t, {
    'en-gb': source,
    cs: { ...czech, 'family.json': { title: 'Vaše rodina' }, 'routes.json': { ...czech['routes.json'], start: 'zacit' } },
    de: { ...german, 'family.json': {} },
  });
  assert.deepEqual(await checkWebCatalogs(partial, ['en-gb', 'cs', 'de'], { sites }),
    ['web/de/family.json: missing title'], 'a catalog that is present is held to the source');

  assert.deepEqual(
    await checkWebCatalogs(complete, ['en-gb', 'cs', 'de'], { sites: { family: { catalogs: ['absent'], locales: ['cs', 'xx'] } } }),
    [
      'web/site-languages.json: family must be published in en-gb',
      'web/site-languages.json: family names xx, which is not a declared language',
      'web/site-languages.json: no absent.json catalog in en-gb',
      'web/de/family.json: missing catalog',
      'web/de/routes.json: missing start',
    ],
  );
});

test('rejects website catalogs that drift from British English', async (t) => {
  const root = await webFixture(t, {
    'en-gb': webSource,
    de: {
      'common.json': { title: 'Siehe <a>Richtlinie</a>, {{person}}', list: ['Ein Grund'], extra: 'x' },
      'routes.json': { sales: 'Vertrieb', docs: 'vertrieb' },
    },
    xx: webSource,
  });
  const errors = await checkWebCatalogs(root, ['en-gb', 'de']);
  for (const expected of [
    'web/de/common.json: missing list[1]',
    'web/de/common.json: unexpected extra',
    'web/de/common.json: title placeholders differ from en-gb',
    'web/de/common.json: title markup tags differ from en-gb',
    'web/de/routes.json: sales → "Vertrieb" is not a lowercase slug',
    'web/xx: not a declared language',
  ]) assert.ok(errors.includes(expected), `${expected}\n${errors.join('\n')}`);
});

test('rejects two website pages sharing one address', async (t) => {
  const root = await webFixture(t, {
    'en-gb': webSource,
    cs: { 'common.json': { title: 'Viz <link>zásady</link>, {{name}}', list: ['Jeden důvod', 'Dva'] },
      'routes.json': { sales: 'prodej', docs: 'prodej' } },
  });
  assert.deepEqual(await checkWebCatalogs(root, ['en-gb', 'cs']), [
    'web/cs/routes.json: "prodej" is used by both sales and docs',
  ]);
});

test('flags English left in a website translation only in the advanced audit, never for US English', async (t) => {
  const root = await webFixture(t, { 'en-gb': webSource, 'en-us': webSource, fr: webSource });
  assert.deepEqual(await checkWebCatalogs(root, ['en-gb', 'en-us', 'fr']), []);
  const advanced = await checkWebCatalogs(root, ['en-gb', 'en-us', 'fr'], { advanced: true });
  assert.ok(advanced.includes('web/fr/common.json: list[0] is still the English sentence'));
  assert.ok(!advanced.some((error) => error.startsWith('web/en-us/')));
});

test('requires every website catalog in every language', async (t) => {
  const guide = { 'guide.json': { intro: 'Watch the agent work.' } };
  const root = await webFixture(t, { 'en-gb': { ...webSource, ...guide }, cs: webSource });
  assert.ok((await checkWebCatalogs(root, ['en-gb', 'cs'])).includes('web/cs/guide.json: missing catalog'));
});

test('reads the website language list from its registry', async () => {
  const codes = await webLocaleCodes(new URL('../web/src/i18n/locales.ts', import.meta.url));
  assert.equal(codes[0], 'en-gb');
  assert.ok(codes.includes('ar') && codes.includes('zh') && codes.includes('en-us'));
  assert.equal(new Set(codes).size, codes.length);
});

test('checks concatenated literal prefixes against a real catalog subtree', async (t) => {
  const paths = await fixture(t, { catalogs: { default: { states: { pending: 'Pending', denied: 'Denied' } } },
    source: "const { t } = useTranslation('accountMenu'); t('states.' + state);" });
  assert.deepEqual(await checkTranslations(paths.i18n, paths.sourceRoot), []);
  await writeFile(join(paths.sourceRoot, 'page.tsx'),
    "const { t } = useTranslation('accountMenu'); t('state.' + state);");
  assert.ok((await checkTranslations(paths.i18n, paths.sourceRoot))
    .some((error) => error.includes('missing translation prefix accountMenu.state.')));
});

test('a literal trailing dot and a dynamic prefix without children remain missing', async (t) => {
  const paths = await fixture(t, { catalogs: { default: { states: { pending: 'Pending' } } },
    source: "const { t } = useTranslation('accountMenu'); t('states.'); t('states.pending.' + detail);" });
  const errors = await checkTranslations(paths.i18n, paths.sourceRoot);
  assert.ok(errors.some((error) => error.includes('missing translation key accountMenu.states.')));
  assert.ok(errors.some((error) => error.includes('missing translation prefix accountMenu.states.pending.')));
});

test('dynamic prefix admission never permits missing locale leaves', async (t) => {
  const paths = await fixture(t, { catalogs: { default: { states: { pending: 'Pending' } }, cs: { states: {} } },
    source: "const { t } = useTranslation('accountMenu'); t('states.' + state);" });
  assert.ok((await checkTranslations(paths.i18n, paths.sourceRoot))
    .some((error) => error.includes('cs/accountMenu.json: missing key states.pending')));
});

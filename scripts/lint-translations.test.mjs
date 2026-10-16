import { strict as assert } from 'node:assert';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { checkNativeCatalogs, checkRustNativeKeys, checkTranslations, checkWindowsInstallerLocales, LOCALES } from './lint-translations.mjs';

async function fixture(t, { catalogs = {}, source = "const { t } = useTranslation('accountMenu'); t('greeting', { name });" } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'nessie-i18n-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const i18n = join(root, 'admin/src/i18n');
  const sourceRoot = join(root, 'admin/src');
  await mkdir(i18n, { recursive: true });
  await mkdir(sourceRoot, { recursive: true });
  await writeFile(join(i18n, 'namespaces.ts'), "export const translationNamespaces = ['accountMenu'] as const\n");
  const registry = "import defaultCatalog from './locales/en-GB/catalog'\nexport const catalogLoaders = {\n"
    + "  'en-GB': () => Promise.resolve({ default: defaultCatalog }),\n"
    + LOCALES.filter((locale) => locale !== 'en-GB')
      .map((locale) => `  '${locale}': () => import('./locales/${locale}/catalog'),\n`).join('')
    + '}\n';
  await writeFile(join(i18n, 'catalogs.ts'), registry);
  await writeFile(join(sourceRoot, 'page.tsx'), source);
  for (const locale of LOCALES) {
    await mkdir(join(i18n, 'locales', locale), { recursive: true });
    await writeFile(join(i18n, 'locales', locale, 'catalog.ts'),
      "import accountMenu from './accountMenu.json'\nexport default {\n  accountMenu,\n}\n");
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

test('rejects missing or wrongly wired runtime locale catalogs', async (t) => {
  const paths = await fixture(t);
  const path = join(paths.i18n, 'locales/cs/catalog.ts');
  await writeFile(path, (await readFile(path, 'utf8')).replace('  accountMenu,', '  accountMenu: wrongLocale,'));
  await rm(join(paths.i18n, 'locales/fr/catalog.ts'));
  const errors = await checkTranslations(paths.i18n, paths.sourceRoot);
  assert.ok(errors.some((error) => error.includes('cs/accountMenu maps wrongLocale instead of accountMenu')));
  assert.ok(errors.some((error) => error.includes('locales/fr/catalog.ts: runtime catalog registry is missing')));
});

test('rejects an aggregate that maps one locale to another locale registry', async (t) => {
  const paths = await fixture(t);
  const path = join(paths.i18n, 'catalogs.ts');
  await writeFile(path, (await readFile(path, 'utf8'))
    .replace("'cs': () => import('./locales/cs/catalog')", "'cs': () => import('./locales/en-GB/catalog')"));
  const errors = await checkTranslations(paths.i18n, paths.sourceRoot);
  assert.ok(errors.some((error) => error.includes('cs loader maps en-GB instead of cs')));
});

test('requires every lazy locale loader and rejects duplicate or unsupported mappings', async (t) => {
  const paths = await fixture(t);
  const path = join(paths.i18n, 'catalogs.ts');
  const registry = (await readFile(path, 'utf8'))
    .replace("  'fr': () => import('./locales/fr/catalog'),\n", '')
    .replace("export const catalogLoaders = {", "export const catalogLoaders = {\n"
      + "  'cs': () => import('./locales/cs/catalog'),\n"
      + "  'xx': () => import('./locales/cs/catalog'),");
  await writeFile(path, registry);
  const errors = await checkTranslations(paths.i18n, paths.sourceRoot);
  assert.ok(errors.some((error) => error.includes('missing runtime catalog loader for fr')));
  assert.ok(errors.some((error) => error.includes('duplicate loader for cs')));
  assert.ok(errors.some((error) => error.includes('unexpected locale loader xx')));
});

test('rejects nonliteral loaders and eager value imports while allowing erased type imports', async (t) => {
  const paths = await fixture(t);
  const path = join(paths.i18n, 'catalogs.ts');
  const registry = await readFile(path, 'utf8');
  await writeFile(path, "import type { Catalog } from './locales/en-GB/catalog'\n" + registry);
  assert.deepEqual(await checkTranslations(paths.i18n, paths.sourceRoot), []);
  await writeFile(path, "import eager from './locales/es/catalog'\n"
    + registry.replace("() => import('./locales/cs/catalog')", "() => import(catalogPath)"));
  const errors = await checkTranslations(paths.i18n, paths.sourceRoot);
  assert.ok(errors.some((error) => error.includes('only the embedded en-GB fallback may use a value import')));
  assert.ok(errors.some((error) => error.includes('missing runtime catalog loader for cs')));
});

test('requires the embedded fallback even when a dynamic en-GB loader exists', async (t) => {
  const paths = await fixture(t);
  const path = join(paths.i18n, 'catalogs.ts');
  const registry = (await readFile(path, 'utf8'))
    .replace("import defaultCatalog from './locales/en-GB/catalog'\n", '')
    .replace('() => Promise.resolve({ default: defaultCatalog })', "() => import('./locales/en-GB/catalog')");
  await writeFile(path, registry);
  assert.ok((await checkTranslations(paths.i18n, paths.sourceRoot))
    .some((error) => error.includes('missing embedded en-GB fallback loader')));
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

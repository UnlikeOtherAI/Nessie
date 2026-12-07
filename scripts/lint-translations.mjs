import { readdir, readFile } from 'node:fs/promises';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkDictationCatalogs } from './lint-dictation-translations.mjs';
import {
  namespaceScope, readInterfaceScopes, requiredInLocale, scopedRegistrationErrors,
} from './lint-translation-scopes.mjs';

export const LOCALES = ['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es'];
// Tauri/WiX does not support en-GB as an MSI culture; en-US is the English MSI.
const WINDOWS_INSTALLER_LOCALES = ['en-US', 'cs-CZ', 'de-DE', 'fr-FR', 'it-IT', 'es-ES'];
const WIX_STRING_IDS = ['LaunchApp', 'DowngradeErrorMessage', 'PathEnvVarFeature', 'InstallAppFeature'];
const NSIS_CZECH_STRING_IDS = [
  'addOrReinstall', 'alreadyInstalled', 'alreadyInstalledLong', 'appRunning', 'appRunningOkKill',
  'chooseMaintenanceOption', 'choowHowToInstall', 'createDesktop', 'dontUninstall',
  'dontUninstallDowngrade', 'failedToKillApp', 'installingWebview2', 'newerVersionInstalled',
  'older', 'olderOrUnknownVersionInstalled', 'silentDowngrades', 'unableToUninstall',
  'uninstallApp', 'uninstallBeforeInstalling', 'unknown', 'webview2AbortError',
  'webview2DownloadError', 'webview2DownloadSuccess', 'webview2Downloading',
  'webview2InstallError', 'webview2InstallSuccess', 'deleteAppData',
];
const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx']);

function flatten(value, prefix = '', output = new Map()) {
  if (typeof value === 'string') {
    output.set(prefix, value);
  } else if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(value)) {
      flatten(child, prefix ? `${prefix}.${key}` : key, output);
    }
  }
  return output;
}

function interpolationTokens(value) {
  return [...value.matchAll(/{{\s*-?\s*([^{}]+?)\s*}}/g)]
    .map((match) => match[1].trim())
    .sort();
}

function nativeInterpolationTokens(value) {
  return [...value.matchAll(/(?<!{){([a-zA-Z][a-zA-Z0-9_]*)}(?!})/g)]
    .map((match) => match[1])
    .sort();
}

// A copied English sentence is an unfinished translation even when its key and
// placeholders are present. Technical examples and identifier-only templates
// legitimately remain the same in every language.
function untranslatedSentence(source, translated) {
  if (source !== translated || source.includes('://') || /^[\w.-]+\.[a-z]{2,}$/i.test(source)) {
    return false;
  }
  const prose = source.replace(/{{[^}]+}}|{[a-zA-Z][a-zA-Z0-9_]*}|<[^>]+>/g, '').trim();
  return prose.length >= 12 && [...prose.matchAll(/\b[A-Za-z]{2,}\b/g)].length >= 3;
}

async function jsonFiles(directory) {
  try {
    return (await readdir(directory, { withFileTypes: true }))
      .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
      .map((entry) => entry.name)
      .sort();
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

async function sourceFiles(directory) {
  const files = [];
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return files;
    throw error;
  }
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.')) continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await sourceFiles(path));
    else if (SOURCE_EXTENSIONS.has(extname(entry.name))) files.push(path);
  }
  return files;
}

async function rustSourceFiles(directory) {
  const files = [];
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return files;
    throw error;
  }
  for (const entry of entries) {
    if (entry.name === 'target' || entry.name.startsWith('.')) continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await rustSourceFiles(path));
    else if (entry.isFile() && extname(entry.name) === '.rs') files.push(path);
  }
  return files;
}

function staticTranslationCalls(source) {
  const namespacesByTranslator = new Map();
  const hook = /(?:const|let)\s*\{\s*t(?:\s*:\s*([\w$]+))?\s*\}\s*=\s*useTranslation\(\s*(['"])([^'"]+)\2\s*\)/g;
  for (const match of source.matchAll(hook)) namespacesByTranslator.set(match[1] ?? 't', match[3]);

  const calls = [];
  for (const [translator, namespace] of namespacesByTranslator) {
    const escaped = translator.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const call = new RegExp(`\\b${escaped}\\(\\s*(['"])([^'"]+)\\1`, 'g');
    for (const match of source.matchAll(call)) {
      // Concatenated keys name a catalog subtree, not a literal leaf ending in a dot.
      const suffix = source.slice(match.index + match[0].length);
      calls.push({ namespace, key: match[2], dynamicPrefix: /^\s*\+/.test(suffix) && match[2].endsWith('.') });
    }
  }
  // Presentation helpers also translate outside React. Require a literal
  // namespace there so CI can check the key against the same catalogs.
  const directCall = /\bi18n\.t\(\s*(['"])([^'"]+)\1\s*,\s*\{([^}]*)\}/g;
  for (const match of source.matchAll(directCall)) {
    const namespace = match[3].match(/\bns\s*:\s*(['"])([^'"]+)\1/)?.[2];
    if (namespace) calls.push({ namespace, key: match[2] });
  }
  return calls;
}

async function checkCatalogRegistration(i18nRoot, namespaces, scopedFiles = new Map()) {
  const errors = [];
  let source;
  try {
    source = await readFile(join(i18nRoot, 'catalogs.ts'), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return ['catalogs.ts: runtime catalog registry is missing'];
    throw error;
  }

  // Each language is a lazy chunk: `'<locale>': () => import('./locales/<locale>/catalog')`.
  const loaders = new Map();
  const loaderPattern = /['"]([^'"]+)['"]\s*:\s*\(\)\s*=>\s*import\(\s*['"]\.\/locales\/([^/'"]+)\/catalog['"]\s*\)/g;
  for (const match of source.matchAll(loaderPattern)) {
    const [, locale, target] = match;
    if (loaders.has(locale)) errors.push(`catalogs.ts: duplicate loader for ${locale}`);
    loaders.set(locale, target);
  }

  for (const locale of LOCALES) {
    if (loaders.get(locale) !== locale) {
      errors.push(`catalogs.ts: missing runtime catalog loader for ${locale}`);
      continue;
    }
    const label = `locales/${locale}/catalog.ts`;
    let localSource;
    try { localSource = await readFile(join(i18nRoot, label), 'utf8'); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      errors.push(`${label}: runtime catalog registry is missing`);
      continue;
    }
    const localImports = new Map();
    for (const match of localSource.matchAll(/import\s+(\w+)\s+from\s+['"]\.\/([^/]+)\.json['"]/g)) {
      if (localImports.has(match[2])) errors.push(`${label}: duplicate import for ${match[2]}`);
      localImports.set(match[2], match[1]);
    }
    const block = localSource.match(/export default\s*\{([\s\S]*?)^\}/m)?.[1] ?? '';
    // A scoped namespace's name has a hyphen, so it is mapped as a quoted key.
    const mappings = new Map(
      [...block.matchAll(/^\s{2}(?:(\w+)|'([\w-]+)')(?::\s*(\w+))?,?\s*$/gm)]
        .map((match) => [match[1] ?? match[2], match[3] ?? match[1]]),
    );
    const scoped = scopedFiles.get(locale) ?? [];
    for (const namespace of [...namespaces, ...scoped]) {
      const importName = localImports.get(namespace);
      const expectedImport = importName;
      const actualImport = mappings.get(namespace);
      if (!expectedImport) errors.push(`${label}: missing import for ${locale}/${namespace}.json`);
      if (!actualImport) errors.push(`${label}: missing runtime mapping for ${locale}/${namespace}`);
      else if (expectedImport && actualImport !== expectedImport) {
        errors.push(`${label}: ${locale}/${namespace} maps ${actualImport} instead of ${expectedImport}`);
      }
    }
    for (const namespace of mappings.keys()) {
      if (!namespaces.includes(namespace) && !scoped.includes(namespace)) {
        errors.push(`${label}: unexpected runtime mapping for ${locale}/${namespace}`);
      }
    }
  }
  return errors;
}

/** Validate the locale catalogs and literal keys in UI source. Returns diagnostics. */
export async function checkTranslations(i18nRoot, sourceRoot, { advanced = false } = {}) {
  const errors = [];
  const registryPath = join(i18nRoot, 'namespaces.ts');
  let registeredNamespaces = [];
  try {
    const registry = await readFile(registryPath, 'utf8');
    const declaration = registry.match(/translationNamespaces\s*=\s*\[([\s\S]*?)\]/);
    if (!declaration) errors.push('namespaces.ts: could not read translationNamespaces array');
    else registeredNamespaces = [...declaration[1].matchAll(/['"]([^'"]+)['"]/g)].map((match) => match[1]);
  } catch (error) {
    if (error.code === 'ENOENT') errors.push('namespaces.ts: translation namespace registry is missing');
    else throw error;
  }
  if (new Set(registeredNamespaces).size !== registeredNamespaces.length) {
    errors.push('namespaces.ts: translationNamespaces contains duplicate names');
  }
  const scopes = await readInterfaceScopes(i18nRoot, LOCALES, errors);
  errors.push(...scopedRegistrationErrors(scopes, registeredNamespaces));
  const namespaceOf = (file) => file.slice(0, -'.json'.length);

  const localeFiles = new Map();
  const scopedFiles = new Map();
  for (const locale of LOCALES) {
    const files = await jsonFiles(join(i18nRoot, 'locales', locale));
    localeFiles.set(locale, files);
    scopedFiles.set(locale, files.map(namespaceOf).filter((namespace) => namespaceScope(scopes, namespace)));
    if (!files.length) errors.push(`${locale}: no namespace JSON catalogs found`);
  }
  errors.push(...await checkCatalogRegistration(i18nRoot, registeredNamespaces, scopedFiles));

  const referenceFiles = localeFiles.get('en-GB') ?? [];
  const registeredFiles = registeredNamespaces.map((namespace) => `${namespace}.json`).sort();
  for (const file of registeredFiles) {
    if (!referenceFiles.includes(file)) errors.push(`en-GB: registered namespace has no catalog: ${file}`);
  }
  for (const file of referenceFiles) {
    if (namespaceScope(scopes, namespaceOf(file))) continue;
    if (!registeredFiles.includes(file)) errors.push(`en-GB: catalog is not registered in namespaces.ts: ${file}`);
  }
  for (const locale of LOCALES.slice(1)) {
    const files = localeFiles.get(locale) ?? [];
    // A scoped namespace is required only in its interface's languages.
    const missing = referenceFiles.filter((file) => !files.includes(file)
      && requiredInLocale(scopes, namespaceOf(file), locale));
    const extra = files.filter((file) => !referenceFiles.includes(file));
    if (missing.length) errors.push(`${locale}: missing namespace file(s): ${missing.join(', ')}`);
    if (extra.length) errors.push(`${locale}: unexpected namespace file(s): ${extra.join(', ')}`);
  }

  const catalogs = new Map();
  for (const locale of LOCALES) {
    const localeCatalogs = new Map();
    for (const file of localeFiles.get(locale) ?? []) {
      const namespace = file.slice(0, -'.json'.length);
      let parsed;
      try {
        parsed = JSON.parse(await readFile(join(i18nRoot, 'locales', locale, file), 'utf8'));
      } catch (error) {
        errors.push(`${locale}/${file}: invalid JSON (${error.message})`);
        continue;
      }
      const leaves = flatten(parsed);
      if (!leaves.size) errors.push(`${locale}/${file}: catalog has no string values`);
      for (const [key, value] of leaves) {
        if (!value.trim()) errors.push(`${locale}/${file}: ${key} has an empty translation`);
        if (advanced && locale === 'cs' && key.endsWith('_one') && leaves.has(`${key.slice(0, -4)}_other`)
          && !leaves.has(`${key.slice(0, -4)}_few`)) {
          errors.push(`${locale}/${file}: missing Czech few form ${key.slice(0, -4)}_few`);
        }
      }
      localeCatalogs.set(namespace, leaves);
    }
    catalogs.set(locale, localeCatalogs);
  }

  const sourceCatalogs = catalogs.get('en-GB') ?? new Map();
  for (const [namespace, source] of sourceCatalogs) {
    for (const locale of LOCALES.slice(1)) {
      const target = catalogs.get(locale)?.get(namespace);
      if (!target) continue;
      for (const key of source.keys()) {
        if (!target.has(key)) errors.push(`${locale}/${namespace}.json: missing key ${key}`);
      }
      for (const key of target.keys()) {
        const plural = key.match(/^(.*)_(zero|one|two|few|many|other)$/);
        const localPlural = plural && new Intl.PluralRules(locale).resolvedOptions().pluralCategories.includes(plural[2])
          && source.has(`${plural[1]}_one`) && source.has(`${plural[1]}_other`);
        if (!source.has(key) && !localPlural) errors.push(`${locale}/${namespace}.json: unexpected key ${key}`);
        if (advanced && !source.has(key) && localPlural) {
          const expected = interpolationTokens(source.get(`${plural[1]}_other`));
          const actual = interpolationTokens(target.get(key));
          if (JSON.stringify(expected) !== JSON.stringify(actual)) {
            errors.push(`${locale}/${namespace}.json: ${key} interpolation tokens differ (expected ${expected.join(', ') || 'none'}; found ${actual.join(', ') || 'none'})`);
          }
        }
      }
      if (!advanced) continue;
      for (const [key, sourceValue] of source) {
        if (!target.has(key)) continue;
        if (locale !== 'en-US' && untranslatedSentence(sourceValue, target.get(key))) {
          errors.push(`${locale}/${namespace}.json: ${key} is still the English sentence`);
        }
        const expected = interpolationTokens(sourceValue);
        const actual = interpolationTokens(target.get(key));
        if (JSON.stringify(expected) !== JSON.stringify(actual)) {
          errors.push(`${locale}/${namespace}.json: ${key} interpolation tokens differ (expected ${expected.join(', ') || 'none'}; found ${actual.join(', ') || 'none'})`);
        }
      }
    }
  }

  if (sourceRoot) {
    for (const file of await sourceFiles(sourceRoot)) {
      const source = await readFile(file, 'utf8');
      for (const { namespace, key, dynamicPrefix } of staticTranslationCalls(source)) {
        const namespaceCatalog = sourceCatalogs.get(namespace);
        const relativeFile = relative(sourceRoot, file);
        if (!namespaceCatalog) errors.push(`${relativeFile}: useTranslation references unknown namespace ${namespace}`);
        else if (dynamicPrefix) {
          if (![...namespaceCatalog.keys()].some((leaf) => leaf.startsWith(key))) {
            errors.push(`${relativeFile}: missing translation prefix ${namespace}.${key}`);
          }
        } else if (!namespaceCatalog.has(key)
          && !(namespaceCatalog.has(`${key}_one`) && namespaceCatalog.has(`${key}_other`))) {
          errors.push(`${relativeFile}: missing translation key ${namespace}.${key}`);
        }
      }
    }
  }
  return errors;
}

/** Verify one native wrapper catalog across every supported language. */
export async function checkNativeCatalogs(catalogRoot, label, { advanced = false } = {}) {
  const errors = [];
  const reference = new Map();
  for (const locale of LOCALES) {
    const path = join(catalogRoot, locale, 'native.json');
    let parsed;
    try {
      parsed = JSON.parse(await readFile(path, 'utf8'));
    } catch (error) {
      errors.push(`${label}/${locale}/native.json: ${error.code === 'ENOENT' ? 'missing catalog' : `invalid JSON (${error.message})`}`);
      continue;
    }
    const leaves = flatten(parsed);
    if (!leaves.size) errors.push(`${label}/${locale}/native.json: catalog has no string values`);
    for (const [key, value] of leaves) {
      if (!value.trim()) errors.push(`${label}/${locale}/native.json: ${key} has an empty translation`);
    }
    if (locale === 'en-GB') {
      for (const entry of leaves) reference.set(...entry);
      continue;
    }
    for (const [key, sourceValue] of reference) {
      if (!leaves.has(key)) {
        errors.push(`${label}/${locale}/native.json: missing key ${key}`);
        continue;
      }
      if (advanced) {
        const expected = nativeInterpolationTokens(sourceValue);
        const actual = nativeInterpolationTokens(leaves.get(key));
        if (locale !== 'en-US' && untranslatedSentence(sourceValue, leaves.get(key))) {
          errors.push(`${label}/${locale}/native.json: ${key} is still the English sentence`);
        }
        if (JSON.stringify(expected) !== JSON.stringify(actual)) {
          errors.push(`${label}/${locale}/native.json: ${key} interpolation tokens differ`);
        }
      }
    }
    for (const key of leaves.keys()) {
      if (!reference.has(key)) errors.push(`${label}/${locale}/native.json: unexpected key ${key}`);
    }
  }
  return errors;
}

/** Verify a Swift string catalogue whose keys are looked up with the local L helper. */
export async function checkAppleStringCatalog(file, label, { advanced = false, allowEmpty = false, scanSwift = true } = {}) {
  let catalogue;
  try {
    catalogue = JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    return [`${label}: ${error.code === 'ENOENT' ? 'missing catalog' : `invalid JSON (${error.message})`}`];
  }
  const { sourceLanguage, strings } = catalogue;
  if (sourceLanguage !== 'en' || !strings || (!allowEmpty && !Object.keys(strings).length)) {
    return [`${label}: expected a non-empty English source catalog`];
  }
  const errors = [];
  const placeholders = (value) => [...(value.match(/%%|%(?:\d+\$)?(?:lld|@)/g) ?? [])]
    .filter((token) => token !== '%%')
    .map((token) => token.replace(/^%\d+\$/, '%'))
    .sort();

  for (const [key, entry] of Object.entries(strings)) {
    const source = scanSwift ? key : entry.localizations?.en?.stringUnit?.value ?? key;
    for (const locale of [sourceLanguage, ...LOCALES]) {
      const address = `${label}/${locale}: ${key}`;
      const localization = entry.localizations?.[locale];
      const plural = localization?.variations?.plural;
      const units = plural ? Object.values(plural).map(({ stringUnit }) => stringUnit) : [localization?.stringUnit];
      if (plural && (!plural.one || !plural.other || (locale === 'cs' && !plural.few))) {
        errors.push(`${address} is missing plural forms`);
      }
      for (const unit of units) {
        if (unit?.state !== 'translated' || typeof unit.value !== 'string' || !unit.value.trim()) {
          errors.push(`${address} is missing a translation`);
        } else if (JSON.stringify(placeholders(unit.value)) !== JSON.stringify(placeholders(source))
          || JSON.stringify(interpolationTokens(unit.value)) !== JSON.stringify(interpolationTokens(source))) {
          errors.push(`${address} format placeholders differ`);
        } else if (advanced && !locale.startsWith('en') && untranslatedSentence(source, unit.value)) {
          errors.push(`${address} is still the English sentence`);
        }
      }
    }
  }

  for (const name of scanSwift ? await readdir(dirname(file)) : []) {
    if (!name.endsWith('.swift')) continue;
    const swift = await readFile(join(dirname(file), name), 'utf8');
    for (const [, key] of swift.matchAll(/\bL\(\s*"([^"\\]+)"\s*\)/g)) {
      if (!Object.hasOwn(strings, key)) errors.push(`${label}: ${name} uses missing key ${key}`);
    }
  }
  return errors;
}

async function filesUnder(root, extension) {
  const found = [];
  for (const entry of await readdir(root, { withFileTypes: true }).catch(() => [])) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) found.push(...await filesUnder(path, extension));
    else if (entry.name.endsWith(extension)) found.push(path);
  }
  return found.sort();
}

/**
 * Native Clients keeps one catalogue per section (`ios/Clients/**\/Clients*.xcstrings`,
 * named by `ClientsTable` in `ClientsStrings.swift`). Check each like the chat
 * catalogue, then every `LC(.table, "key")` / `LCF(.table, "key", …)` against its
 * table and every `L("key")` under Clients against the chat catalogue.
 */
export async function checkClientsStringCatalogs(clientsRoot, chatCatalog, label, { advanced = false } = {}) {
  const errors = [];
  let enumSource;
  try {
    enumSource = await readFile(join(clientsRoot, 'ClientsStrings.swift'), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const tables = new Map([...enumSource.matchAll(/^\s*case (\w+) = "(\w+)"/gm)].map((match) => [match[1], match[2]]));
  const catalogs = new Map();
  for (const file of await filesUnder(clientsRoot, '.xcstrings')) {
    const name = file.slice(file.lastIndexOf('/') + 1, -'.xcstrings'.length);
    const where = `${label}/${relative(clientsRoot, file)}`;
    if (![...tables.values()].includes(name)) errors.push(`${where}: not a ClientsTable catalogue`);
    if (catalogs.has(name)) errors.push(`${where}: duplicate catalogue ${name}`);
    errors.push(...await checkAppleStringCatalog(file, where, { advanced, allowEmpty: true, scanSwift: false }));
    try {
      catalogs.set(name, JSON.parse(await readFile(file, 'utf8')).strings ?? {});
    } catch {
      catalogs.set(name, {});
    }
  }
  const ios = dirname(chatCatalog);
  for (const name of await readdir(ios)) {
    if (/^Clients\w+\.xcstrings$/.test(name)) {
      errors.push(...await checkAppleStringCatalog(join(ios, name), name, { advanced, scanSwift: false }));
    }
  }
  for (const [member, name] of tables) {
    if (!catalogs.has(name)) errors.push(`${label}: ClientsTable.${member} has no ${name}.xcstrings`);
  }
  let chat = {};
  try {
    chat = JSON.parse(await readFile(chatCatalog, 'utf8')).strings ?? {};
  } catch {}
  for (const file of await filesUnder(clientsRoot, '.swift')) {
    const swift = await readFile(file, 'utf8');
    const where = `${label}/${relative(clientsRoot, file)}`;
    for (const [, member, key] of swift.matchAll(/\bLCF?\(\s*\.(\w+)\s*,\s*"([^"\\]+)"\s*[,)]/g)) {
      const name = tables.get(member);
      if (!name) errors.push(`${where} uses unknown table .${member}`);
      else if (!Object.hasOwn(catalogs.get(name) ?? {}, key)) errors.push(`${where} uses missing key ${key} in ${name}`);
    }
    for (const [, key] of swift.matchAll(/\bL\(\s*"([^"\\]+)"\s*\)/g)) {
      if (!Object.hasOwn(chat, key)) errors.push(`${where} uses missing key ${key} in NativeChat`);
    }
  }
  return errors;
}

/** Validate all supported Windows installer resources and Czech NSIS custom strings. */
export async function checkWindowsInstallerLocales(wixRoot, nsisRoot, { advanced = false } = {}) {
  const errors = [];
  let reference = null;
  for (const culture of WINDOWS_INSTALLER_LOCALES) {
    const path = join(wixRoot, `${culture}.wxl`);
    let source;
    try {
      source = await readFile(path, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') errors.push(`desktop/wix/${culture}.wxl: missing installer locale`);
      else throw error;
      continue;
    }
    const declaredCulture = source.match(/<WixLocalization\b[^>]*\bCulture="([^"]+)"/)?.[1];
    if (declaredCulture !== culture) errors.push(`desktop/wix/${culture}.wxl: Culture must be ${culture}`);
    const strings = new Map([...source.matchAll(/<String\s+Id="([^"]+)"\s*>([\s\S]*?)<\/String>/g)]
      .map((match) => [match[1], match[2].trim()]));
    if (!reference) reference = strings;
    for (const key of WIX_STRING_IDS) {
      const value = strings.get(key);
      if (!value) errors.push(`desktop/wix/${culture}.wxl: missing or empty String ${key}`);
      else if (advanced && !culture.startsWith('en-') && untranslatedSentence(reference?.get(key) ?? '', value)) {
        errors.push(`desktop/wix/${culture}.wxl: ${key} is still the English sentence`);
      }
    }
    for (const key of strings.keys()) {
      if (!WIX_STRING_IDS.includes(key)) errors.push(`desktop/wix/${culture}.wxl: unexpected String ${key}`);
    }
  }

  const nsisPath = join(nsisRoot, 'Czech.nsh');
  try {
    const source = await readFile(nsisPath, 'utf8');
    const found = new Set([...source.matchAll(/^\s*LangString\s+(\w+)\s+\$\{LANG_CZECH\}\s+"(.+)"\s*$/gm)]
      .filter((match) => match[2].trim()).map((match) => match[1]));
    for (const key of NSIS_CZECH_STRING_IDS) {
      if (!found.has(key)) errors.push(`desktop/nsis/Czech.nsh: missing or empty LangString ${key}`);
    }
    for (const key of found) {
      if (!NSIS_CZECH_STRING_IDS.includes(key)) errors.push(`desktop/nsis/Czech.nsh: unexpected LangString ${key}`);
    }
  } catch (error) {
    if (error.code === 'ENOENT') errors.push('desktop/nsis/Czech.nsh: missing custom language file');
    else throw error;
  }
  return errors;
}

/** Check literal keys passed to the Rust desktop native localization helpers. */
export async function checkRustNativeKeys(sourceRoot, catalogRoot) {
  const errors = [];
  let catalogue;
  try {
    catalogue = flatten(JSON.parse(await readFile(join(catalogRoot, 'en-GB', 'native.json'), 'utf8')));
  } catch (error) {
    if (error.code === 'ENOENT') return ['desktop/en-GB/native.json: missing catalog for Rust native key scan'];
    return [`desktop/en-GB/native.json: invalid JSON (${error.message})`];
  }
  const nativeCall = /\b(?:native_i18n|i18n)::(?:text|format)\(\s*[^,]+,\s*"([^"]+)"/g;
  for (const file of await rustSourceFiles(sourceRoot)) {
    const source = await readFile(file, 'utf8');
    for (const match of source.matchAll(nativeCall)) {
      if (!catalogue.has(match[1])) {
        errors.push(`${relative(sourceRoot, file)}: missing desktop native translation key ${match[1]}`);
      }
    }
  }
  return errors;
}

// The public website (web/) has its own language list and catalog layout:
// web/src/i18n/locales/<code>/<namespace>.json, British English the source.
// Docs: docs/standards/website-localisation.md.

function flattenWithArrays(value, prefix = '', output = new Map()) {
  if (typeof value === 'string') output.set(prefix, value);
  else if (Array.isArray(value)) value.forEach((child, index) => flattenWithArrays(child, `${prefix}[${index}]`, output));
  else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) flattenWithArrays(child, prefix ? `${prefix}.${key}` : key, output);
  } else output.set(prefix, value);
  return output;
}

function richTags(value) {
  return [...value.matchAll(/<\/?([a-zA-Z][\w-]*)\s*\/?>/g)].map((match) => match[0].replace(/\s+/g, '')).sort();
}

/** The website's language codes, as declared in web/src/i18n/locales.ts. */
export async function webLocaleCodes(localesFile) {
  const source = await readFile(localesFile, 'utf8');
  return [...source.matchAll(/(?:ltr\(\s*'|code:\s*')([a-z-]+)'/g)].map((match) => match[1]);
}

const SLUG = /^[\p{Ll}\p{Lo}\p{Lm}\p{Mn}\p{Mc}\p{Nd}]+(?:-[\p{Ll}\p{Lo}\p{Lm}\p{Mn}\p{Mc}\p{Nd}]+)*$/u;

/**
 * A site of the web package that is published in fewer languages than the
 * package has (web/src/i18n/site-languages.json): its catalogs and address
 * segments are required in its own languages and optional in the others.
 */
function webSiteScopes(sites, codes, errors) {
  const catalogs = new Map();
  const segments = new Map();
  for (const [site, scope] of Object.entries(sites ?? {})) {
    const locales = new Set(scope.locales ?? []);
    if (!locales.has('en-gb')) errors.push(`web/site-languages.json: ${site} must be published in en-gb`);
    for (const code of locales) {
      if (!codes.includes(code)) errors.push(`web/site-languages.json: ${site} names ${code}, which is not a declared language`);
    }
    for (const catalog of scope.catalogs ?? []) catalogs.set(`${catalog}.json`, locales);
    for (const segment of scope.routeSegments ?? []) segments.set(segment, locales);
  }
  return { catalogs, segments };
}

/** Validate the website catalogs: same shape, placeholders and markup in every language, valid addresses. */
export async function checkWebCatalogs(localesRoot, codes, { advanced = false, sites } = {}) {
  const errors = [];
  const scopes = webSiteScopes(sites, codes, errors);
  const source = 'en-gb';
  const sourceFiles = await jsonFiles(join(localesRoot, source));
  if (!sourceFiles.length) return [`web/${source}: no catalogs found`];
  const files = sourceFiles;
  const read = async (code, file) => {
    try {
      return JSON.parse(await readFile(join(localesRoot, code, file), 'utf8'));
    } catch (error) {
      errors.push(`web/${code}/${file}: ${error.code === 'ENOENT' ? 'missing catalog' : `invalid JSON (${error.message})`}`);
      return null;
    }
  };
  const reference = new Map();
  for (const file of files) reference.set(file, flattenWithArrays(await read(source, file) ?? {}));
  for (const file of scopes.catalogs.keys()) {
    if (!sourceFiles.includes(file)) errors.push(`web/site-languages.json: no ${file} catalog in ${source}`);
  }

  for (const code of codes) {
    const present = await jsonFiles(join(localesRoot, code));
    for (const file of present) {
      if (!sourceFiles.includes(file)) errors.push(`web/${code}: unexpected catalog ${file}`);
    }
    for (const file of files) {
      // A catalog of a site not published in this language need not exist here.
      const publishedIn = scopes.catalogs.get(file);
      if (publishedIn && !publishedIn.has(code) && !present.includes(file)) continue;
      const parsed = code === source ? {} : await read(code, file);
      if (parsed === null) continue;
      const sourceLeaves = reference.get(file);
      const leaves = code === source ? sourceLeaves : flattenWithArrays(parsed);
      for (const [key, value] of leaves) {
        if (typeof value !== 'string') errors.push(`web/${code}/${file}: ${key || '(root)'} is not a string`);
        else if (!value.trim()) errors.push(`web/${code}/${file}: ${key} is empty`);
      }
      if (code === source) continue;
      for (const key of sourceLeaves.keys()) {
        const segmentIn = file === 'routes.json' ? scopes.segments.get(key) : undefined;
        if (segmentIn && !segmentIn.has(code)) continue;
        if (!leaves.has(key)) errors.push(`web/${code}/${file}: missing ${key}`);
      }
      for (const [key, value] of leaves) {
        const original = sourceLeaves.get(key);
        if (original === undefined) {
          errors.push(`web/${code}/${file}: unexpected ${key}`);
          continue;
        }
        if (typeof value !== 'string' || typeof original !== 'string') continue;
        if (JSON.stringify(interpolationTokens(value)) !== JSON.stringify(interpolationTokens(original))) {
          errors.push(`web/${code}/${file}: ${key} placeholders differ from en-gb`);
        }
        if (JSON.stringify(richTags(value)) !== JSON.stringify(richTags(original))) {
          errors.push(`web/${code}/${file}: ${key} markup tags differ from en-gb`);
        }
        if (advanced && code !== 'en-us' && file !== 'routes.json' && untranslatedSentence(original, value)) {
          errors.push(`web/${code}/${file}: ${key} is still the English sentence`);
        }
      }
    }
    // Every address segment is a lowercase slug in the language's own script, unique within it.
    const routes = files.includes('routes.json') ? await read(code, 'routes.json') : null;
    if (routes) {
      const seen = new Map();
      for (const [segment, slug] of Object.entries(routes)) {
        if (typeof slug !== 'string') continue;
        if (!SLUG.test(slug)) errors.push(`web/${code}/routes.json: ${segment} → "${slug}" is not a lowercase slug`);
        if (seen.has(slug)) errors.push(`web/${code}/routes.json: "${slug}" is used by both ${seen.get(slug)} and ${segment}`);
        seen.set(slug, segment);
        if (code === source && slug !== segment) errors.push(`web/${code}/routes.json: ${segment} must map to itself`);
      }
    }
  }
  for (const entry of await readdir(localesRoot, { withFileTypes: true }).catch(() => [])) {
    if (entry.isDirectory() && !codes.includes(entry.name)) errors.push(`web/${entry.name}: not a declared language`);
  }
  return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const root = process.cwd();
  const advanced = process.argv.includes('--advanced');
  const errors = [
    ...await checkTranslations(join(root, 'admin/src/i18n'), join(root, 'admin/src'), { advanced }),
    ...await checkNativeCatalogs(join(root, 'mobile/src/i18n/locales'), 'mobile', { advanced }),
    ...await checkAppleStringCatalog(
      join(root, 'mobile/modules/nessie-chat/ios/NativeChat.xcstrings'), 'mobile/NativeChat.xcstrings', { advanced },
    ),
    ...await checkClientsStringCatalogs(
      join(root, 'mobile/modules/nessie-chat/ios/Clients'),
      join(root, 'mobile/modules/nessie-chat/ios/NativeChat.xcstrings'), 'mobile/Clients', { advanced },
    ),
    ...await checkNativeCatalogs(join(root, 'desktop/src-tauri/locales'), 'desktop', { advanced }),
    ...await checkDictationCatalogs(root, LOCALES, { untranslated: advanced ? untranslatedSentence : undefined }),
    ...await checkWindowsInstallerLocales(
      join(root, 'desktop/src-tauri/windows/wix/locales'),
      join(root, 'desktop/src-tauri/windows/nsis'),
      { advanced },
    ),
    ...await checkRustNativeKeys(
      join(root, 'desktop/src-tauri/src'),
      join(root, 'desktop/src-tauri/locales'),
    ),
    ...await checkWebCatalogs(
      join(root, 'web/src/i18n/locales'),
      await webLocaleCodes(join(root, 'web/src/i18n/locales.ts')),
      { advanced, sites: JSON.parse(await readFile(join(root, 'web/src/i18n/site-languages.json'), 'utf8')) },
    ),
  ];
  if (errors.length) {
    console.error(`Translation lint failed (${errors.length} issue${errors.length === 1 ? '' : 's'}):`);
    for (const error of errors) console.error(`  - ${error}`);
    process.exitCode = 1;
  } else {
    console.log(`Translation lint passed for ${LOCALES.join(', ')}.`);
  }
}

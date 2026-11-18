import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

// Interface-scoped admin namespaces (admin/src/i18n/interface-languages.json).
// An interface published in fewer languages than the admin, such as the family
// interface in British English and Czech, names a namespace prefix and its
// languages. Every namespace with that prefix is then required in exactly
// those languages and optional in the others, wherever it is added and
// without another change here. The website's equivalent is
// web/src/i18n/site-languages.json. Rules: docs/standards/localization.md.

const DECLARATION = 'interface-languages.json';

/** Read and validate the declaration; a missing file means no scoped namespaces. */
export async function readInterfaceScopes(i18nRoot, locales, errors) {
  let parsed;
  try {
    parsed = JSON.parse(await readFile(join(i18nRoot, DECLARATION), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    errors.push(`${DECLARATION}: invalid JSON (${error.message})`);
    return [];
  }
  const scopes = [];
  for (const [name, scope] of Object.entries(parsed ?? {})) {
    const prefix = scope?.namespacePrefix;
    const languages = Array.isArray(scope?.languages) ? scope.languages : [];
    if (typeof prefix !== 'string' || !/^[a-z][a-z0-9]*-$/.test(prefix)) {
      errors.push(`${DECLARATION}: ${name} needs a namespacePrefix such as "${name}-"`);
      continue;
    }
    // The first language is what a language without the namespace reads, and
    // it is the reference every other language is checked against.
    if (languages[0] !== 'en-GB') errors.push(`${DECLARATION}: ${name} must list en-GB first`);
    for (const language of languages) {
      if (!locales.includes(language)) errors.push(`${DECLARATION}: ${name} names ${language}, which is not an admin language`);
    }
    scopes.push({ name, prefix, languages: new Set(languages) });
  }
  return scopes;
}

export const namespaceScope = (scopes, namespace) =>
  scopes.find((scope) => namespace.startsWith(scope.prefix)) ?? null;

/** Must this namespace exist in this language? Ordinary namespaces always must. */
export const requiredInLocale = (scopes, namespace, locale) => {
  const scope = namespaceScope(scopes, namespace);
  return !scope || scope.languages.has(locale);
};

/**
 * A scoped namespace loads on demand, so it is never in the start-up list
 * (`translationNamespaces`); one there would load for every work session.
 */
export const scopedRegistrationErrors = (scopes, registeredNamespaces) => registeredNamespaces
  .filter((namespace) => namespaceScope(scopes, namespace))
  .map((namespace) => `namespaces.ts: ${namespace} is scoped by ${DECLARATION} and loads on demand; remove it from translationNamespaces`);

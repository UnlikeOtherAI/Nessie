#!/usr/bin/env node

// Fails when the library and its catalogue disagree:
//  - a component is missing on a platform, or is missing from catalogue/components.json;
//  - a catalogue entry names a symbol, a gallery page or an example that is not there;
//  - a component is not shown on the gallery page, or not used in the example, the catalogue says;
//  - the SwiftUI, React Native and Compose galleries do not have the same pages;
//  - an icon the app's bars already use has no entry, or a different glyph, in tokens/icons.json.
// Run with `pnpm lint:mobile-ui` from the repository, or `node scripts/check-catalogue.mjs` here.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const problems = [];
const fail = (message) => problems.push(message);
const read = (file) => readFileSync(join(root, file), 'utf8').replace(/\r\n/g, '\n');
const walk = (dir) =>
  readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name).replace(/\\/g, '/')],
  );
const hasWord = (text, word) => new RegExp(`(?<![A-Za-z0-9_])${word}(?![A-Za-z0-9_])`).test(text);

// ── What each platform declares ────────────────────────────────────────────

const swiftFiles = walk('ios/Sources/NessieUI').filter((file) => file.endsWith('.swift') && !file.includes('.generated.'));
const swiftSource = swiftFiles.map(read).join('\n');
const swiftViews = new Set();
for (const match of swiftSource.matchAll(/^public struct (Nessie\w+)(.*)$/gm)) {
  const conformances = match[2].replace(/^<[^{]*?>(?=\s*:)/, '');
  if (/^\s*:.*\bView\b/.test(conformances)) swiftViews.add(match[1]);
}
const swiftModifiers = new Set([...swiftSource.matchAll(/^ {2}public func (nessie\w+)/gm)].map((match) => match[1]));
const swiftDeclares = (name) =>
  new RegExp(`(struct|enum|func|static var|static let) ${name}(?![A-Za-z0-9_])`).test(swiftSource);

const index = read('src/index.ts');
const rnExports = new Map(); // name → kind
for (const match of index.matchAll(/^export (type )?(\*|\{[^}]*\}) from '(\.[^']+)'/gm)) {
  if (match[1]) continue;
  const file = ['.ts', '.tsx'].map((ext) => `src/${match[3].slice(2)}${ext}`).find((path) => existsSync(join(root, path)));
  if (!file) {
    fail(`src/index.ts exports from ${match[3]}, which is not a file`);
    continue;
  }
  const source = read(file);
  const declared = new Map(
    [...source.matchAll(/^export (?:async )?(function|const) (\w+)/gm)].map((found) => [found[2], found[1]]),
  );
  for (const reexport of source.matchAll(/^export \{([^}]*)\}$/gm)) {
    for (const name of reexport[1].split(',').map((part) => part.trim()).filter(Boolean)) declared.set(name, 'function');
  }
  const names = match[2] === '*' ? [...declared.keys()] : match[2].slice(1, -1).split(',').map((part) => part.trim());
  for (const name of names.filter(Boolean)) {
    if (!declared.has(name)) fail(`src/index.ts exports ${name} from ${file}, which does not declare it`);
    else rnExports.set(name, declared.get(name));
  }
}
const rnComponents = new Set(
  [...rnExports].filter(([name, kind]) => kind === 'function' && /^Nessie[A-Z]/.test(name)).map(([name]) => name),
);

const kotlinSource = walk('android/nessie-ui/src/main/kotlin').filter((file) => file.endsWith('.kt')).map(read).join('\n');
// A public composable: a top-level `fun Nessie…(` with `@Composable` among the annotations above it.
const composeViews = new Set();
for (const match of kotlinSource.matchAll(/^((?:@[\w.]+(?:\([^)\n]*\))?\n)+)fun (?:<[^>]+> )?(Nessie[A-Z]\w*)\(/gm)) {
  if (match[1].includes('@Composable')) composeViews.add(match[2]);
}
const composeModifiers = new Set([...kotlinSource.matchAll(/^fun Modifier\.(nessie\w+)\(/gm)].map((match) => match[1]));
const composeDeclares = (name) =>
  new RegExp(`^(?:[a-z]+ )*(?:fun|class|object|interface) (?:<[^>]+> )?(?:\\w+\\.)?${name}(?![A-Za-z0-9_])`, 'm').test(
    kotlinSource,
  );

// ── The galleries ──────────────────────────────────────────────────────────

/** The source of one top-level declaration, from its first line to the closing brace in column 0. */
function slice(source, startPattern) {
  const start = source.search(startPattern);
  if (start < 0) return null;
  const end = source.indexOf('\n}\n', start);
  return source.slice(start, end < 0 ? undefined : end);
}

const gallerySource = (dir, extension) => walk(dir).filter((file) => extension.test(file)).map(read).join('\n');
const swiftGallery = gallerySource('ios/Sources/NessieUIGallery', /\.swift$/);
const rnGallery = gallerySource('src/gallery', /\.tsx?$/);
const composeGallery = gallerySource('android/nessie-ui-gallery/src/main/kotlin', /\.kt$/);

const swiftPages = new Map();
for (const match of swiftGallery.matchAll(/NessieGalleryPage\(\s*"([^"]+)"([\s\S]*?)\{\s*(\w+)\(\)\s*\}/g)) {
  swiftPages.set(match[1], {
    kind: match[2].includes('kind: .example') ? 'example' : 'components',
    source: slice(swiftGallery, new RegExp(`^struct ${match[3]}: View \\{`, 'm')),
  });
}
const rnPages = new Map();
// Example content has ids of its own. Only the registry declares pages.
for (const match of read('src/gallery/Gallery.tsx').matchAll(/id: '([^']+)',[\s\S]*?kind: '(components|example)',[\s\S]*?render: \([^)]*\) => <(\w+)/g)) {
  rnPages.set(match[1], { kind: match[2], source: slice(rnGallery, new RegExp(`^export function ${match[3]}\\(`, 'm')) });
}
const composePages = new Map();
for (const match of composeGallery.matchAll(/GalleryPage\(\s*"([^"]+)"([\s\S]*?)\{\s*(\w+)\((?:it)?\)\s*\}/g)) {
  composePages.set(match[1], {
    kind: match[2].includes('GalleryPageKind.Example') ? 'example' : 'components',
    source: slice(composeGallery, new RegExp(`^internal fun ${match[3]}\\(`, 'm')),
  });
}

/** One half of the library: the catalogue field that names its symbols, and how to find them. */
const platforms = [
  { key: 'swift', name: 'SwiftUI', library: 'NessieUI', pages: swiftPages, declares: swiftDeclares },
  {
    key: 'reactNative',
    name: 'React Native',
    library: '@nessie/mobile-ui',
    pages: rnPages,
    declares: (name) => rnExports.has(name),
  },
  { key: 'compose', name: 'Compose', library: 'works.nessie.ui', pages: composePages, declares: composeDeclares },
];

for (const platform of platforms) {
  if (platform.pages.size === 0) fail(`The ${platform.name} gallery lists no pages`);
  for (const [id, page] of platform.pages) if (!page.source) fail(`The ${platform.name} gallery page ${id} has no view`);
}
for (const id of new Set(platforms.flatMap((platform) => [...platform.pages.keys()]))) {
  const shown = platforms.filter((platform) => platform.pages.has(id));
  const missing = platforms.filter((platform) => !platform.pages.has(id)).map((platform) => platform.name);
  if (missing.length > 0) fail(`Gallery page ${id} is missing from the ${missing.join(' and ')} gallery`);
  if (new Set(shown.map((platform) => platform.pages.get(id).kind)).size > 1) {
    fail(`Gallery page ${id} is a different kind on different platforms`);
  }
}

// ── The catalogue ──────────────────────────────────────────────────────────

const catalogue = JSON.parse(read('catalogue/components.json'));
const families = new Set(['foundations', 'actions', 'marks', 'inputs', 'lists', 'containers', 'states', 'screens', 'conversation']);
const seen = Object.fromEntries(platforms.map((platform) => [platform.key, new Set()]));
const counts = { proposed: 0, approved: 0 };
/** A `page` or `examples` value is one value for every platform, or an object with one per platform. */
const forPlatform = (value, key) =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value[key] : value;

for (const entry of catalogue.components) {
  const label = [...new Set(platforms.map((platform) => entry[platform.key]))].join(' / ');
  for (const field of [...platforms.map((platform) => platform.key), 'family', 'use', 'status']) {
    if (typeof entry[field] !== 'string' || entry[field] === '') fail(`${label}: "${field}" is missing`);
  }
  if (seen.swift.has(entry.swift)) fail(`${label}: listed twice`);
  for (const platform of platforms) seen[platform.key].add(entry[platform.key]);
  if (!families.has(entry.family)) fail(`${label}: unknown family "${entry.family}"`);
  if (!(entry.status in counts)) fail(`${label}: status is "${entry.status}", not proposed or approved`);
  else counts[entry.status] += 1;
  if (entry.page === null && !entry.note) fail(`${label}: a component with no gallery page needs a note saying why`);

  for (const platform of platforms) {
    const name = entry[platform.key];
    if (typeof name !== 'string' || name === '') continue;
    if (!platform.declares(name)) fail(`${label}: ${platform.library} has no ${name} (${platform.name})`);
    for (const part of entry.parts?.[platform.key] ?? []) {
      if (!platform.declares(part)) fail(`${label}: ${platform.library} has no ${part} (${platform.name})`);
      seen[platform.key].add(part);
    }
    if (entry.page !== null) {
      const pageId = forPlatform(entry.page, platform.key);
      const page = platform.pages.get(pageId);
      if (!page) fail(`${label}: gallery page "${pageId}" does not exist (${platform.name})`);
      else if (page.source && !hasWord(page.source, name)) {
        fail(`${label}: ${name} is not shown on gallery page "${pageId}" (${platform.name})`);
      }
    }
    for (const id of forPlatform(entry.examples, platform.key) ?? []) {
      const page = platform.pages.get(id);
      if (!page || page.kind !== 'example') fail(`${label}: "${id}" is not an example screen (${platform.name})`);
      else if (page.source && !hasWord(page.source, name)) {
        fail(`${label}: example "${id}" does not use ${name} (${platform.name})`);
      }
    }
  }
}

for (const name of [...swiftViews, ...swiftModifiers]) {
  if (!seen.swift.has(name)) fail(`${name} is public in NessieUI and not in catalogue/components.json`);
}
for (const name of rnComponents) {
  if (!seen.reactNative.has(name)) fail(`${name} is exported by @nessie/mobile-ui and not in catalogue/components.json`);
}
for (const name of [...composeViews, ...composeModifiers]) {
  if (!seen.compose.has(name)) fail(`${name} is public in works.nessie.ui and not in catalogue/components.json`);
}

// ── Icons the app's bars already use ───────────────────────────────────────

const icons = JSON.parse(read('tokens/icons.json'));
const shell = [
  ['../screen-bar/src/icons.ts', 'material'],
  ['../../mobile/src/lib/native-stack-symbols.ts', 'sf'],
];
for (const [file, key] of shell) {
  // The library is also used outside this repository, where these files do not exist.
  if (!existsSync(join(root, file))) continue;
  for (const match of read(file).matchAll(/^ {2}(\w+): '([^']+)',?$/gm)) {
    const [, name, glyph] = match;
    if (!icons[name]) fail(`tokens/icons.json has no "${name}", which ${relative(root, join(root, file))} uses`);
    else if (icons[name][key] !== glyph) {
      fail(`tokens/icons.json draws "${name}" as ${icons[name][key]}; ${relative(root, join(root, file))} draws it as ${glyph}`);
    }
  }
}

if (problems.length > 0) {
  console.error(`The mobile design system and its catalogue disagree (${problems.length}):`);
  for (const problem of problems) console.error(`  - ${problem}`);
  console.error('Fix the library, the gallery or catalogue/components.json. See docs/standards/mobile-design-system.md.');
  process.exit(1);
}
console.log(
  `Mobile design system: ${catalogue.components.length} components on ${platforms.length} platforms, ` +
    `${swiftPages.size} gallery pages, ${counts.approved} approved, ${counts.proposed} awaiting approval.`,
);

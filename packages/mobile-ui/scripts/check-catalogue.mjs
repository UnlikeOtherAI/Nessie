#!/usr/bin/env node

// Fails when the library and its catalogue disagree:
//  - a component exists on one platform only, or is missing from catalogue/components.json;
//  - a catalogue entry names a symbol, a gallery page or an example that is not there;
//  - a component is not shown on the gallery page, or not used in the example, the catalogue says;
//  - the two galleries do not have the same pages;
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

// ── The two galleries ──────────────────────────────────────────────────────

/** The source of one top-level declaration, from its first line to the closing brace in column 0. */
function slice(source, startPattern) {
  const start = source.search(startPattern);
  if (start < 0) return null;
  const end = source.indexOf('\n}\n', start);
  return source.slice(start, end < 0 ? undefined : end);
}

const swiftGallery = walk('ios/Sources/NessieUIGallery').filter((file) => file.endsWith('.swift')).map(read).join('\n');
const rnGallery = walk('src/gallery').filter((file) => /\.tsx?$/.test(file)).map(read).join('\n');

const swiftPages = new Map();
for (const match of swiftGallery.matchAll(/NessieGalleryPage\(\s*"([^"]+)"([\s\S]*?)\{\s*(\w+)\(\)\s*\}/g)) {
  swiftPages.set(match[1], {
    kind: match[2].includes('kind: .example') ? 'example' : 'components',
    source: slice(swiftGallery, new RegExp(`^struct ${match[3]}: View \\{`, 'm')),
  });
}
const rnPages = new Map();
for (const match of rnGallery.matchAll(/id: '([^']+)',[\s\S]*?kind: '(components|example)',[\s\S]*?render: \([^)]*\) => <(\w+)/g)) {
  rnPages.set(match[1], { kind: match[2], source: slice(rnGallery, new RegExp(`^export function ${match[3]}\\(`, 'm')) });
}
for (const [platform, pages] of [['SwiftUI', swiftPages], ['React Native', rnPages]]) {
  if (pages.size === 0) fail(`The ${platform} gallery lists no pages`);
  for (const [id, page] of pages) if (!page.source) fail(`The ${platform} gallery page ${id} has no view`);
}
for (const [id, page] of swiftPages) {
  if (!rnPages.has(id)) fail(`Gallery page ${id} is in the SwiftUI gallery only`);
  else if (rnPages.get(id).kind !== page.kind) fail(`Gallery page ${id} is a different kind on each platform`);
}
for (const id of rnPages.keys()) if (!swiftPages.has(id)) fail(`Gallery page ${id} is in the React Native gallery only`);

// ── The catalogue ──────────────────────────────────────────────────────────

const catalogue = JSON.parse(read('catalogue/components.json'));
const families = new Set(['foundations', 'actions', 'marks', 'inputs', 'lists', 'containers', 'states', 'screens', 'conversation']);
const seenSwift = new Set();
const seenReactNative = new Set();
const counts = { proposed: 0, approved: 0 };

for (const entry of catalogue.components) {
  const label = entry.swift === entry.reactNative ? entry.swift : `${entry.swift} / ${entry.reactNative}`;
  for (const field of ['swift', 'reactNative', 'family', 'use', 'status']) {
    if (typeof entry[field] !== 'string' || entry[field] === '') fail(`${label}: "${field}" is missing`);
  }
  if (seenSwift.has(entry.swift)) fail(`${label}: listed twice`);
  seenSwift.add(entry.swift);
  seenReactNative.add(entry.reactNative);
  if (!families.has(entry.family)) fail(`${label}: unknown family "${entry.family}"`);
  if (!(entry.status in counts)) fail(`${label}: status is "${entry.status}", not proposed or approved`);
  else counts[entry.status] += 1;
  if (!swiftDeclares(entry.swift)) fail(`${label}: NessieUI declares no ${entry.swift}`);
  if (!rnExports.has(entry.reactNative)) fail(`${label}: @nessie/mobile-ui exports no ${entry.reactNative}`);

  if (entry.page === null) {
    if (!entry.note) fail(`${label}: a component with no gallery page needs a note saying why`);
  } else {
    const pageOf = (platform) => (typeof entry.page === 'string' ? entry.page : entry.page?.[platform]);
    for (const [platform, pages, name] of [['swift', swiftPages, entry.swift], ['reactNative', rnPages, entry.reactNative]]) {
      const page = pages.get(pageOf(platform));
      if (!page) fail(`${label}: gallery page "${pageOf(platform)}" does not exist (${platform})`);
      else if (page.source && !hasWord(page.source, name)) {
        fail(`${label}: ${name} is not shown on gallery page "${pageOf(platform)}" (${platform})`);
      }
    }
  }
  for (const id of entry.examples ?? []) {
    for (const [platform, pages, name] of [['swift', swiftPages, entry.swift], ['reactNative', rnPages, entry.reactNative]]) {
      const page = pages.get(id);
      if (!page || page.kind !== 'example') fail(`${label}: "${id}" is not an example screen (${platform})`);
      else if (page.source && !hasWord(page.source, name)) fail(`${label}: example "${id}" does not use ${name} (${platform})`);
    }
  }
}

for (const name of [...swiftViews, ...swiftModifiers]) {
  if (!seenSwift.has(name)) fail(`${name} is public in NessieUI and not in catalogue/components.json`);
}
for (const name of rnComponents) {
  if (!seenReactNative.has(name)) fail(`${name} is exported by @nessie/mobile-ui and not in catalogue/components.json`);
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
  `Mobile design system: ${catalogue.components.length} components on both platforms, ${swiftPages.size} gallery pages, ` +
    `${counts.approved} approved, ${counts.proposed} awaiting approval.`,
);

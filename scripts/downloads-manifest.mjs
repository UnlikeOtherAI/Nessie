// The public downloads manifest: what a stranger can download right now.
//
// https://downloads.nessie.works/releases.json is the one list the download
// page reads. A download exists for a person only once it is in here, so the
// page never offers a file that is not published, and a new platform appears
// on it the moment its first build is recorded. Publishing is
// scripts/publish-downloads.mjs; the contract is docs/releasing.md.
//
// Everything in this file is pure: it turns a manifest and a release into the
// next manifest, and says what is wrong with one.

export const MANIFEST_SCHEMA = 1;
export const MANIFEST_KEY = 'releases.json';
export const DEFAULT_BASE_URL = 'https://downloads.nessie.works';
export const DEFAULT_BUCKET = 'nessie-downloads';

/** The newest releases whose notes the manifest keeps, per product. */
export const RELEASE_HISTORY = 10;
/** The most lines of "what changed" one release carries. */
export const MAX_NOTES = 12;
const MAX_NOTE_LENGTH = 300;

export const PRODUCTS = ['desktop', 'computer'];

/**
 * The downloads the page knows how to draw. A file with no slot is still
 * published and listed with its checksum; it just has no button of its own.
 */
export const SLOTS = [
  'mac-arm64', 'mac-x64', 'windows-x64', 'windows-x64-msi',
  'linux-x64-appimage', 'linux-x64-deb', 'linux-x64-rpm',
];

/** Nessie Desktop's release assets, by the stable names both workflows publish. */
export const DESKTOP_ASSETS = {
  'Nessie-macOS-Apple-Silicon.dmg': 'mac-arm64',
  'Nessie-macOS-Intel.dmg': 'mac-x64',
  'Nessie-Windows-Setup.exe': 'windows-x64',
  'Nessie-Windows.msi': 'windows-x64-msi',
  'Nessie-Linux.AppImage': 'linux-x64-appimage',
  'Nessie-Linux.deb': 'linux-x64-deb',
  'Nessie-Windows-cs-CZ.msi': null,
  'Nessie-Windows-de-DE.msi': null,
  'Nessie-Windows-es-ES.msi': null,
  'Nessie-Windows-fr-FR.msi': null,
  'Nessie-Windows-it-IT.msi': null,
};

/**
 * Nessie Computer's assets on its public GitHub release. Each stable release
 * carries one file per platform under a name that never changes; the first
 * pattern a slot has is that name, and a versioned package name stands in for
 * a release made before the stable Linux names existed.
 */
const COMPUTER_ASSETS = [
  [/^Nessie-Computer-macOS-Apple-Silicon\.dmg$/, 'mac-arm64'],
  [/^Nessie-Computer-Windows-x64\.msi$/, 'windows-x64'],
  [/^Nessie-Computer-Linux-x64\.deb$/, 'linux-x64-deb'],
  [/^Nessie-Computer-Linux-x64\.rpm$/, 'linux-x64-rpm'],
  [/^nessie-(?:computer|executor)_[\d.]+_amd64\.deb$/, 'linux-x64-deb'],
  [/^nessie-(?:computer|executor)_[\d.]+_x86_64\.rpm$/, 'linux-x64-rpm'],
];

const CONTENT_TYPES = {
  '.AppImage': 'application/vnd.appimage',
  '.deb': 'application/vnd.debian.binary-package',
  '.dmg': 'application/x-apple-diskimage',
  '.exe': 'application/vnd.microsoft.portable-executable',
  '.msi': 'application/x-msi',
  '.rpm': 'application/x-rpm',
};

export const contentType = (name) =>
  CONTENT_TYPES[Object.keys(CONTENT_TYPES).find((extension) => name.endsWith(extension))] ?? 'application/octet-stream';

export const emptyManifest = () => ({ schema: MANIFEST_SCHEMA, updatedAt: null, products: {} });

/** Where a product's files live in the bucket: one immutable folder per version, and `latest`. */
export const versionKey = (product, version, name) => `${product}/${version}/${name}`;
export const latestKey = (product, name) => `${product}/latest/${name}`;

const isIsoInstant = (value) => typeof value === 'string' && !Number.isNaN(Date.parse(value))
  && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(value);

/** A release's "what changed": plain lines, trimmed, without duplicates, bounded. */
export function cleanNotes(notes) {
  const seen = new Set();
  const lines = [];
  for (const raw of notes ?? []) {
    const line = String(raw).replace(/\s+/g, ' ').trim();
    if (!line || seen.has(line)) continue;
    seen.add(line);
    lines.push(line.length > MAX_NOTE_LENGTH ? `${line.slice(0, MAX_NOTE_LENGTH - 1)}…` : line);
    if (lines.length === MAX_NOTES) break;
  }
  return lines;
}

/**
 * What a GitHub release says changed: its opening paragraph, one line per
 * sentence, as plain text. The rest of a release body is for somebody
 * installing it — download links, checksums, how it was verified — and the
 * download page already shows those.
 */
export function notesFromMarkdown(body) {
  const opening = String(body ?? '').replace(/\r\n?/g, '\n').trim().split(/\n\s*\n/)[0] ?? '';
  // A body that opens with a list, a heading or a table says nothing in prose.
  if (/^\s*(?:[-*#|>]|\d+\.)\s/.test(opening)) return [];
  const plain = opening
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_`]+/g, '')
    .replace(/\s+/g, ' ');
  return cleanNotes(plain.split(/(?<=[.!?])\s+(?=\p{Lu})/u));
}

/** The platform a slot belongs to, for a release's "available for" line. */
export const slotPlatform = (slot) => slot.split('-')[0];

/**
 * Records one release of a product. Each of its files takes over its slot (or
 * its name, for a file without one) unless what is there was published later,
 * so re-running an old release never moves a download backwards. The release
 * joins the product's history, newest first, replacing an entry of the same
 * version.
 */
export function recordRelease(manifest, { product, version, channel, publishedAt, commit = null, notes = [], files }, now) {
  if (!PRODUCTS.includes(product)) throw new Error(`Unknown product "${product}"; expected one of ${PRODUCTS.join(', ')}.`);
  const current = manifest.products[product] ?? { downloads: [], releases: [] };
  const keyOf = (file) => file.slot ?? `file:${file.name}`;
  const downloads = new Map(current.downloads.map((entry) => [keyOf(entry), entry]));
  const skipped = [];
  const taken = [];
  for (const file of files) {
    const held = downloads.get(keyOf(file));
    if (held && Date.parse(held.publishedAt) > Date.parse(publishedAt)) {
      skipped.push({ name: file.name, heldVersion: held.version });
      continue;
    }
    downloads.set(keyOf(file), { slot: file.slot ?? null, version, publishedAt, name: file.name, url: file.url,
      size: file.size, sha256: file.sha256 });
    taken.push(file.name);
  }
  const platforms = [...new Set(files.filter((file) => file.slot).map((file) => slotPlatform(file.slot)))].sort();
  const release = { version, channel, publishedAt, commit, platforms, notes: cleanNotes(notes) };
  const releases = [release, ...current.releases.filter((entry) => entry.version !== version)]
    .sort((left, right) => Date.parse(right.publishedAt) - Date.parse(left.publishedAt))
    .slice(0, RELEASE_HISTORY);
  const ordered = [...downloads.values()].sort((left, right) => {
    const rank = (entry) => (entry.slot ? SLOTS.indexOf(entry.slot) : SLOTS.length);
    return rank(left) - rank(right) || left.name.localeCompare(right.name);
  });
  const next = {
    schema: MANIFEST_SCHEMA,
    updatedAt: now,
    products: { ...manifest.products, [product]: { downloads: ordered, releases } },
  };
  return { manifest: next, skipped, taken };
}

/** Everything wrong with a manifest, as sentences; empty when it is publishable. */
export function manifestProblems(manifest) {
  const problems = [];
  const say = (text) => problems.push(text);
  if (manifest?.schema !== MANIFEST_SCHEMA) say(`schema must be ${MANIFEST_SCHEMA}`);
  if (!isIsoInstant(manifest?.updatedAt)) say('updatedAt must be a UTC instant');
  const products = manifest?.products ?? {};
  for (const [name, product] of Object.entries(products)) {
    if (!PRODUCTS.includes(name)) say(`unknown product ${name}`);
    const slots = new Set();
    for (const entry of product.downloads ?? []) {
      const where = `${name} ${entry.name}`;
      if (entry.slot !== null && !SLOTS.includes(entry.slot)) say(`${where}: unknown slot ${entry.slot}`);
      if (entry.slot && slots.has(entry.slot)) say(`${where}: slot ${entry.slot} is taken twice`);
      if (entry.slot) slots.add(entry.slot);
      if (!/^[\w.-]+$/.test(entry.name ?? '')) say(`${where}: name must be a plain file name`);
      if (!/^https:\/\/[^\s]+$/.test(entry.url ?? '')) say(`${where}: url must be https`);
      if (!Number.isSafeInteger(entry.size) || entry.size <= 0) say(`${where}: size must be a positive byte count`);
      if (!/^[a-f0-9]{64}$/.test(entry.sha256 ?? '')) say(`${where}: sha256 must be 64 lowercase hex characters`);
      if (!entry.version) say(`${where}: version is missing`);
      if (!isIsoInstant(entry.publishedAt)) say(`${where}: publishedAt must be a UTC instant`);
    }
    for (const release of product.releases ?? []) {
      const where = `${name} ${release.version}`;
      if (!release.version) say(`${name}: a release has no version`);
      if (!['stable', 'edge'].includes(release.channel)) say(`${where}: channel must be stable or edge`);
      if (!isIsoInstant(release.publishedAt)) say(`${where}: publishedAt must be a UTC instant`);
      if (!Array.isArray(release.notes) || release.notes.some((note) => typeof note !== 'string' || !note)) {
        say(`${where}: notes must be non-empty lines`);
      }
      if ((release.notes ?? []).length > MAX_NOTES) say(`${where}: more than ${MAX_NOTES} notes`);
    }
    if ((product.releases ?? []).length > RELEASE_HISTORY) say(`${name}: more than ${RELEASE_HISTORY} releases`);
  }
  return problems;
}

/**
 * A published GitHub release of Nessie Computer, as a release of the manifest.
 * Its files stay on GitHub: the repository is public, and each asset's
 * versioned address never changes. Null when the release carries no download
 * the page can draw.
 */
export function computerReleaseFromGitHub(release, checksums = {}) {
  if (release.draft || release.prerelease) return null;
  const version = /(\d+\.\d+\.\d+(?:[-+][\w.]+)?)$/.exec(release.tag_name ?? '')?.[1];
  if (!version) throw new Error(`Release tag ${release.tag_name} names no version.`);
  const files = [];
  for (const [pattern, slot] of COMPUTER_ASSETS) {
    const asset = (release.assets ?? []).find(({ name }) => pattern.test(name));
    if (!asset || files.some((file) => file.slot === slot)) continue;
    const sha256 = /^sha256:([a-f0-9]{64})$/.exec(asset.digest ?? '')?.[1] ?? checksums[asset.name];
    if (!sha256) throw new Error(`${asset.name} has no SHA-256: GitHub reported none and no .sha256 asset sits beside it.`);
    files.push({ slot, name: asset.name, url: asset.browser_download_url, size: asset.size, sha256 });
  }
  if (files.length === 0) return null;
  return {
    product: 'computer',
    version,
    channel: 'stable',
    publishedAt: new Date(release.published_at).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    commit: null,
    notes: notesFromMarkdown(release.body),
    files,
  };
}

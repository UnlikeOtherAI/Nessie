import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  cleanNotes, computerReleaseFromGitHub, contentType, DESKTOP_ASSETS, emptyManifest, latestKey, manifestProblems,
  MAX_NOTES, notesFromMarkdown, recordRelease, RELEASE_HISTORY, SLOTS, versionKey,
} from './downloads-manifest.mjs';

const repositoryDirectory = resolve(fileURLToPath(new URL('..', import.meta.url)));
const read = (path) => fs.readFileSync(resolve(repositoryDirectory, path), 'utf8').replace(/\r\n?/g, '\n');
const sha = (seed) => seed.repeat(64).slice(0, 64);
const file = (name, slot, seed = 'a') => ({
  name, slot, size: 1_000, sha256: sha(seed), url: `https://downloads.nessie.works/desktop/1/${name}`,
});
const windows = (version, publishedAt, extra = {}) => ({
  product: 'desktop', version, channel: 'edge', publishedAt, commit: 'c'.repeat(40), notes: ['Faster start.'],
  files: [file('Nessie-Windows-Setup.exe', 'windows-x64'), file('Nessie-Windows-cs-CZ.msi', null, 'b')],
  ...extra,
});
const now = '2026-11-12T12:00:00Z';

test('a first release fills its slots and opens the history', () => {
  const { manifest, skipped, taken } = recordRelease(emptyManifest(), windows('0.1.10', '2026-11-07T00:00:00Z'), now);
  assert.deepEqual(manifestProblems(manifest), []);
  assert.deepEqual(skipped, []);
  assert.deepEqual(taken, ['Nessie-Windows-Setup.exe', 'Nessie-Windows-cs-CZ.msi']);
  const { downloads, releases } = manifest.products.desktop;
  assert.deepEqual(downloads.map(({ slot, version }) => [slot, version]), [['windows-x64', '0.1.10'], [null, '0.1.10']]);
  assert.deepEqual(releases.map(({ version, platforms }) => [version, platforms]), [['0.1.10', ['windows']]]);
  assert.equal(manifest.updatedAt, now);
});

test('each platform keeps the newest build published for it', () => {
  const first = recordRelease(emptyManifest(), windows('0.1.10', '2026-11-07T00:00:00Z'), now).manifest;
  const mac = recordRelease(first, {
    product: 'desktop', version: '0.2.0', channel: 'stable', publishedAt: '2026-11-10T00:00:00Z',
    files: [file('Nessie-macOS-Apple-Silicon.dmg', 'mac-arm64', 'd')],
  }, now).manifest;
  const versions = Object.fromEntries(mac.products.desktop.downloads.filter(({ slot }) => slot)
    .map(({ slot, version }) => [slot, version]));
  assert.deepEqual(versions, { 'mac-arm64': '0.2.0', 'windows-x64': '0.1.10' });
  assert.deepEqual(mac.products.desktop.releases.map(({ version }) => version), ['0.2.0', '0.1.10']);
  // Mac sorts before Windows, the order the page draws them in.
  assert.deepEqual(mac.products.desktop.downloads.map(({ slot }) => slot), ['mac-arm64', 'windows-x64', null]);
});

test('re-running an older release never moves a download backwards', () => {
  const newer = recordRelease(emptyManifest(), windows('0.1.20', '2026-11-10T00:00:00Z'), now).manifest;
  const { manifest, skipped, taken } = recordRelease(newer, windows('0.1.10', '2026-11-07T00:00:00Z'), now);
  assert.deepEqual(taken, []);
  assert.deepEqual(skipped.map(({ name, heldVersion }) => [name, heldVersion]),
    [['Nessie-Windows-Setup.exe', '0.1.20'], ['Nessie-Windows-cs-CZ.msi', '0.1.20']]);
  assert.equal(manifest.products.desktop.downloads[0].version, '0.1.20');
  assert.deepEqual(manifest.products.desktop.releases.map(({ version }) => version), ['0.1.20', '0.1.10']);
});

test('a lower version number published later still takes its slot', () => {
  // The first stable release follows edge builds whose build number is higher.
  const edge = recordRelease(emptyManifest(), windows('0.1.2179', '2026-11-07T00:00:00Z'), now).manifest;
  const { manifest } = recordRelease(edge, windows('0.1.3', '2026-12-01T00:00:00Z', { channel: 'stable' }), now);
  assert.equal(manifest.products.desktop.downloads[0].version, '0.1.3');
});

test('republishing a version replaces its history entry instead of repeating it', () => {
  const once = recordRelease(emptyManifest(), windows('0.1.10', '2026-11-07T00:00:00Z'), now).manifest;
  const twice = recordRelease(once, windows('0.1.10', '2026-11-07T00:00:00Z', { notes: ['Corrected.'] }), now).manifest;
  assert.deepEqual(twice.products.desktop.releases.map(({ version, notes }) => [version, notes]), [['0.1.10', ['Corrected.']]]);
});

test('the history keeps only the newest releases, and one product never touches another', () => {
  let manifest = recordRelease(emptyManifest(), {
    product: 'computer', version: '1.1.0', channel: 'stable', publishedAt: '2026-11-01T00:00:00Z',
    files: [file('Nessie-Computer-macOS-Apple-Silicon.dmg', 'mac-arm64')],
  }, now).manifest;
  for (let build = 1; build <= RELEASE_HISTORY + 3; build += 1) {
    manifest = recordRelease(manifest, windows(`0.1.${build}`, `2026-11-${String(build).padStart(2, '0')}T00:00:00Z`), now).manifest;
  }
  const { releases } = manifest.products.desktop;
  assert.equal(releases.length, RELEASE_HISTORY);
  assert.equal(releases[0].version, `0.1.${RELEASE_HISTORY + 3}`);
  assert.equal(manifest.products.computer.downloads[0].version, '1.1.0');
  assert.deepEqual(manifestProblems(manifest), []);
});

test('notes are plain bounded lines without repeats', () => {
  const notes = cleanNotes(['  Faster   start. ', 'Faster start.', '', 'x'.repeat(400),
    ...Array.from({ length: 20 }, (_, index) => `Change ${index}`)]);
  assert.equal(notes.length, MAX_NOTES);
  assert.equal(notes[0], 'Faster start.');
  assert.equal(notes[1].length, 300);
  assert.ok(notes[1].endsWith('…'));
});

test('a GitHub release says what changed in its opening paragraph, one line per sentence', () => {
  const body = 'Nessie Computer 1.1.0 includes the **native app** and `nessie-computer` CLI. The older command\nremains available.\r\n\r\n'
    + 'Download links:\n\n- [macOS](https://example.com/a) — signed.\n\n| Package | SHA-256 |\n| --- | --- |';
  assert.deepEqual(notesFromMarkdown(body),
    ['Nessie Computer 1.1.0 includes the native app and nessie-computer CLI.', 'The older command remains available.']);
  // A body that opens with a list or a table says nothing in prose, and an empty one says nothing at all.
  assert.deepEqual(notesFromMarkdown('- [macOS](https://example.com/a)\n- Windows'), []);
  assert.deepEqual(notesFromMarkdown('| Package | SHA-256 |'), []);
  assert.deepEqual(notesFromMarkdown(null), []);
});

test('a manifest that would mislead a visitor is refused, with every reason', () => {
  const { manifest } = recordRelease(emptyManifest(), windows('0.1.10', '2026-11-07T00:00:00Z'), now);
  const download = manifest.products.desktop.downloads[0];
  Object.assign(download, { sha256: 'nope', url: 'http://insecure.example/file', size: 0, slot: 'toaster-x64' });
  manifest.products.desktop.releases[0].channel = 'nightly';
  const problems = manifestProblems(manifest).join('\n');
  for (const expected of ['unknown slot toaster-x64', 'url must be https', 'size must be a positive byte count',
    'sha256 must be 64 lowercase hex characters', 'channel must be stable or edge']) {
    assert.match(problems, new RegExp(expected));
  }
});

test('a published Nessie Computer release maps its stable names to slots', () => {
  const asset = (name, digest) => ({
    name, size: 42, digest, browser_download_url: `https://github.com/UnlikeOtherAI/nessie-computer/releases/download/executor-v1.1.0/${name}`,
  });
  const release = computerReleaseFromGitHub({
    tag_name: 'executor-v1.1.0', draft: false, prerelease: false, published_at: '2026-11-13T09:30:00Z',
    body: 'Adds the native app on Mac and Windows. Upgrades keep their teams.\n\n- [macOS](https://example.com/mac)',
    assets: [
      // GitHub lists a release's assets by name, so a versioned package can come before the stable one.
      asset('nessie-executor_1.1.0_x86_64.rpm', `sha256:${sha('4')}`),
      asset('Nessie-Computer-Linux-x64.rpm', `sha256:${sha('4')}`),
      asset('Nessie-Computer-macOS-Apple-Silicon.dmg', `sha256:${sha('1')}`),
      asset('NessieExecutor_1.1.0_arm64.dmg', `sha256:${sha('1')}`),
      asset('Nessie-Computer-Windows-x64.msi', null),
      asset('Nessie-Computer-Windows-x64.msi.sha256', null),
      asset('nessie-executor_1.1.0_amd64.deb', `sha256:${sha('3')}`),
    ],
  }, { 'Nessie-Computer-Windows-x64.msi': sha('2') });
  assert.equal(release.version, '1.1.0');
  assert.equal(release.publishedAt, '2026-11-13T09:30:00Z');
  // The name that never changes wins; a versioned package stands in where there is none.
  assert.deepEqual(release.files.map(({ slot, name, sha256 }) => [slot, name, sha256[0]]), [
    ['mac-arm64', 'Nessie-Computer-macOS-Apple-Silicon.dmg', '1'],
    ['windows-x64', 'Nessie-Computer-Windows-x64.msi', '2'],
    ['linux-x64-rpm', 'Nessie-Computer-Linux-x64.rpm', '4'],
    ['linux-x64-deb', 'nessie-executor_1.1.0_amd64.deb', '3'],
  ]);
  assert.deepEqual(release.notes, ['Adds the native app on Mac and Windows.', 'Upgrades keep their teams.']);
  assert.deepEqual(manifestProblems(recordRelease(emptyManifest(), release, now).manifest), []);
});

test('a draft, a pre-release or a release with nothing to download records nothing', () => {
  const base = { tag_name: 'executor-v1.1.0', published_at: '2026-11-13T09:30:00Z', assets: [], body: '' };
  assert.equal(computerReleaseFromGitHub({ ...base, draft: true, prerelease: false }), null);
  assert.equal(computerReleaseFromGitHub({ ...base, draft: false, prerelease: true }), null);
  assert.equal(computerReleaseFromGitHub({ ...base, draft: false, prerelease: false }), null);
  assert.throws(() => computerReleaseFromGitHub({ ...base, draft: false, prerelease: false,
    assets: [{ name: 'Nessie-Computer-Windows-x64.msi', size: 1, browser_download_url: 'https://example.com/a' }] }),
  /no SHA-256/);
});

test('a version has its own immutable folder beside the moving latest one', () => {
  assert.equal(versionKey('desktop', '0.1.10', 'Nessie-Windows-Setup.exe'), 'desktop/0.1.10/Nessie-Windows-Setup.exe');
  assert.equal(latestKey('desktop', 'Nessie-Windows-Setup.exe'), 'desktop/latest/Nessie-Windows-Setup.exe');
  assert.equal(contentType('Nessie-Windows.msi'), 'application/x-msi');
  assert.equal(contentType('Nessie-macOS-Intel.dmg'), 'application/x-apple-diskimage');
  assert.equal(contentType('notes.txt'), 'application/octet-stream');
});

// The manifest names assets by the names the two release workflows stage, so a
// renamed asset has to change here as well or it silently stops being mirrored.
test('every desktop asset the manifest knows is one a release workflow publishes', () => {
  const published = `${read('.github/workflows/release.yml')}\n${read('.github/workflows/windows-edge.yml')}`;
  for (const [name, slot] of Object.entries(DESKTOP_ASSETS)) {
    assert.ok(published.includes(name), `${name} is not staged by a release workflow`);
    assert.ok(slot === null || SLOTS.includes(slot), `${name} names an unknown slot`);
  }
});

test('the page and the publisher agree on the slots a download can take', () => {
  const page = read('web/src/pages/download/manifest.ts');
  const declared = /export const DOWNLOAD_SLOTS = \[([^\]]+)\]/.exec(page);
  assert.ok(declared, 'the download page declares the slots it draws');
  assert.deepEqual(declared[1].split(',').map((entry) => entry.trim().replace(/'/g, '')).filter(Boolean), SLOTS);
});

// AWS's own worked example for S3 ("GET Object", Signature Version 4): the
// bucket's key is checked by this signature and nothing else.
test('a request to the bucket\'s S3 address carries the signature S3 expects', async () => {
  const { signS3Request } = await import('./s3-signature.mjs');
  const headers = signS3Request({
    method: 'GET',
    host: 'examplebucket.s3.amazonaws.com',
    path: '/test.txt',
    headers: { Range: 'bytes=0-9' },
    accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
    secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    region: 'us-east-1',
    now: new Date('2013-05-24T00:00:00Z'),
    payloadHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
  });
  assert.equal(headers['x-amz-date'], '20130524T000000Z');
  assert.equal(headers.Range, 'bytes=0-9');
  assert.equal(headers.Authorization, 'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, '
    + 'SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, '
    + 'Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
  // An installer is sent without hashing it first.
  const upload = signS3Request({ method: 'PUT', host: 'a.r2.cloudflarestorage.com', path: '/b/k', accessKeyId: 'id',
    secretAccessKey: 'secret', region: 'auto', now: new Date('2026-11-12T20:00:00Z') });
  assert.equal(upload['x-amz-content-sha256'], 'UNSIGNED-PAYLOAD');
  assert.match(upload.Authorization, /Credential=id\/20261112\/auto\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, /);
});

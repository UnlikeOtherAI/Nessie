#!/usr/bin/env node

// Publishes downloads to the public bucket behind https://downloads.nessie.works
// and records them in its manifest, which is what the download page reads.
//
//   node scripts/publish-downloads.mjs desktop --assets <directory> --version <version>
//       --channel <stable|edge> --commit <sha> --published-at <UTC instant>
//       [--notes-file <json array of lines> | --notes-since <commit>] [--dry-run]
//     Uploads the Nessie Desktop installers found in the directory to an
//     immutable folder for their version, copies them to `latest`, and records
//     the release. With neither notes option the notes are the titles of the
//     release notes merged since the release the manifest already holds.
//
//   node scripts/publish-downloads.mjs computer [--dry-run]
//     Records the newest published release of Nessie Computer. Its files stay
//     on GitHub, where its repository is public.
//
// Credentials come from the environment and are never printed:
// CLOUDFLARE_ACCOUNT_ID, and either the bucket's own key (R2_ACCESS_KEY_ID with
// R2_SECRET_ACCESS_KEY) or an account credential (CLOUDFLARE_API_TOKEN, or
// CLOUDFLARE_EMAIL with CLOUDFLARE_API_KEY). The contract and the runbook are
// docs/releasing.md.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import {
  computerReleaseFromGitHub, contentType, DEFAULT_BASE_URL, DEFAULT_BUCKET, DESKTOP_ASSETS, emptyManifest,
  latestKey, MANIFEST_KEY, manifestProblems, MAX_NOTES, recordRelease, versionKey,
} from './downloads-manifest.mjs';
import { signS3Request } from './s3-signature.mjs';

const repositoryDirectory = resolve(fileURLToPath(new URL('..', import.meta.url)));
const COMPUTER_REPOSITORY = 'UnlikeOtherAI/nessie-computer';
const IMMUTABLE = 'public, max-age=31536000, immutable';
/** An alias and the manifest change with each release, so nothing holds them for long. */
const MOVING = 'public, max-age=300';
const MANIFEST_CACHE = 'public, max-age=60';

const NO_CREDENTIAL = 'Set CLOUDFLARE_ACCOUNT_ID with R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY, or with a Cloudflare credential;'
  + ' or pass --dry-run.';

const log = (line) => process.stderr.write(`${line}\n`);

function git(args, cwd = repositoryDirectory) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 32 * 1024 * 1024 }).trim();
}

/**
 * What changed for people between two commits of main: the titles of the
 * release notes merged in between, newest first, from the merges that touched
 * what the component is built from. The component rules need the executor
 * submodule, so they load only here; recording Nessie Computer needs neither.
 */
export async function notesSince(component, since, head = 'HEAD', cwd = repositoryDirectory) {
  const { changedInputs } = await import('./release-components.mjs');
  const merges = git(['rev-list', '--first-parent', `${since}..${head}`], cwd).split('\n').filter(Boolean);
  const titles = [];
  for (const commit of merges) {
    const added = git(['diff', '--name-only', '--diff-filter=A', `${commit}^1`, commit, '--', 'admin/release-notes'], cwd)
      .split('\n').filter((file) => file.endsWith('.json'));
    if (added.length === 0 || changedInputs(component, `${commit}^1`, commit, cwd).length === 0) continue;
    for (const file of added) {
      const note = JSON.parse(git(['show', `${commit}:${file}`], cwd));
      if (note.audience === 'system') titles.push(note.title);
    }
    if (titles.length >= MAX_NOTES) break;
  }
  return titles;
}

function cloudflareHeaders(env) {
  if (env.CLOUDFLARE_API_TOKEN) return { Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}` };
  if (env.CLOUDFLARE_EMAIL && env.CLOUDFLARE_API_KEY) {
    return { 'X-Auth-Email': env.CLOUDFLARE_EMAIL, 'X-Auth-Key': env.CLOUDFLARE_API_KEY };
  }
  return null;
}

/**
 * How a request reaches the bucket. A key that can reach this bucket and no
 * other speaks to the bucket's S3 address, and that is all the workflow
 * holds. Cloudflare's own API needs a credential over the whole account,
 * which a person publishing by hand may have.
 */
function bucketTransport(env) {
  const account = env.CLOUDFLARE_ACCOUNT_ID;
  if (!account) return null;
  const bucket = env.NESSIE_DOWNLOADS_BUCKET ?? DEFAULT_BUCKET;
  const escaped = (key) => key.split('/').map(encodeURIComponent).join('/');
  if (env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY) {
    const host = `${account}.r2.cloudflarestorage.com`;
    return (method, key, headers = {}, body = undefined) => {
      const path = `/${bucket}/${escaped(key)}`;
      return fetch(`https://${host}${path}`, { method, body, headers: signS3Request({
        method, host, path, headers, region: 'auto', now: new Date(),
        accessKeyId: env.R2_ACCESS_KEY_ID, secretAccessKey: env.R2_SECRET_ACCESS_KEY,
      }) });
    };
  }
  const credential = cloudflareHeaders(env);
  if (!credential) return null;
  const objects = `https://api.cloudflare.com/client/v4/accounts/${account}/r2/buckets/${bucket}/objects`;
  return (method, key, headers = {}, body = undefined) =>
    fetch(`${objects}/${escaped(key)}`, { method, body, headers: { ...credential, ...headers } });
}

/** The bucket, one object at a time, which is all a release needs. */
function bucketClient(env) {
  const send = bucketTransport(env);
  if (!send) return null;
  return {
    async get(key) {
      const response = await send('GET', key);
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`Reading ${key} from the bucket answered ${response.status}.`);
      return Buffer.from(await response.arrayBuffer());
    },
    async put(key, body, { type, cache, download = null }) {
      const response = await send('PUT', key, {
        'Content-Type': type,
        'Cache-Control': cache,
        ...(download ? { 'Content-Disposition': `attachment; filename="${download}"` } : {}),
      }, body);
      if (!response.ok) throw new Error(`Writing ${key} to the bucket answered ${response.status}.`);
    },
  };
}

async function readManifest(client, baseUrl) {
  if (client) {
    const stored = await client.get(MANIFEST_KEY);
    return stored ? JSON.parse(stored.toString('utf8')) : emptyManifest();
  }
  // A dry run without credentials reads what the public sees.
  const response = await fetch(`${baseUrl}/${MANIFEST_KEY}`);
  if (response.status === 404) return emptyManifest();
  if (!response.ok) throw new Error(`${baseUrl}/${MANIFEST_KEY} answered ${response.status}.`);
  return response.json();
}

async function writeManifest(client, manifest) {
  const problems = manifestProblems(manifest);
  if (problems.length > 0) throw new Error(`The manifest is not publishable:\n- ${problems.join('\n- ')}`);
  await client.put(MANIFEST_KEY, `${JSON.stringify(manifest, null, 2)}\n`,
    { type: 'application/json; charset=utf-8', cache: MANIFEST_CACHE });
}

/** A published address must answer with the bytes that were sent, or the release is not out. */
async function requirePublic(url, size) {
  const response = await fetch(url, { method: 'HEAD' });
  const length = Number(response.headers.get('content-length'));
  if (response.status !== 200 || length !== size) {
    throw new Error(`${url} answered ${response.status} with ${length} bytes; expected 200 with ${size}.`);
  }
}

/**
 * Uploads one file to its immutable address, unless it is already there. A
 * version's folder is never rewritten: a different file under a published name
 * is refused, because somebody may already have its checksum.
 */
async function uploadVersioned(client, key, file) {
  const held = await client.get(`${key}.sha256`);
  if (held) {
    if (held.toString('utf8').split(/\s/)[0] !== file.sha256) {
      throw new Error(`${key} is already published with different contents. A published version is never replaced.`);
    }
    log(`  kept      ${key}`);
    return;
  }
  await client.put(key, file.bytes, { type: contentType(file.name), cache: IMMUTABLE, download: file.name });
  await client.put(`${key}.sha256`, `${file.sha256}  ${file.name}\n`, { type: 'text/plain; charset=utf-8', cache: IMMUTABLE });
  log(`  uploaded  ${key}`);
}

function desktopFiles(directory) {
  const files = Object.entries(DESKTOP_ASSETS)
    .filter(([name]) => fs.existsSync(resolve(directory, name)))
    .map(([name, slot]) => {
      const bytes = fs.readFileSync(resolve(directory, name));
      return { name, slot, bytes, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
    });
  if (!files.some((file) => file.slot)) {
    throw new Error(`${directory} holds no Nessie Desktop installer; expected any of ${Object.keys(DESKTOP_ASSETS).join(', ')}.`);
  }
  return files;
}

async function publishDesktop(options, env) {
  const { assets, version, channel, commit } = options;
  const publishedAt = options['published-at'];
  for (const [name, value] of Object.entries({ assets, version, channel, commit, 'published-at': publishedAt })) {
    if (!value) throw new Error(`--${name} is required.`);
  }
  const baseUrl = env.NESSIE_DOWNLOADS_BASE_URL ?? DEFAULT_BASE_URL;
  const client = bucketClient(env);
  if (!client && !options['dry-run']) throw new Error(NO_CREDENTIAL);
  const files = desktopFiles(resolve(assets));
  const before = await readManifest(client, baseUrl);
  const previous = before.products.desktop?.releases?.find((release) => release.commit && release.commit !== commit);
  const since = options['notes-since'] ?? previous?.commit;
  const notes = options['notes-file'] ? JSON.parse(fs.readFileSync(resolve(options['notes-file']), 'utf8'))
    : since ? await notesSince('desktop', since, commit) : [];
  const { manifest, skipped, taken } = recordRelease(before, {
    product: 'desktop', version, channel, publishedAt, commit, notes,
    files: files.map(({ name, slot, size, sha256 }) => ({ name, slot, size, sha256,
      url: `${baseUrl}/${versionKey('desktop', version, name)}` })),
  }, new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'));
  for (const { name, heldVersion } of skipped) log(`  left      ${name}: ${heldVersion} was published later`);
  if (options['dry-run']) return manifest;

  log(`Nessie Desktop ${version} (${channel})`);
  for (const file of files) await uploadVersioned(client, versionKey('desktop', version, file.name), file);
  for (const file of files) await requirePublic(`${baseUrl}/${versionKey('desktop', version, file.name)}`, file.size);
  // `latest` moves only for the files this release took, after their versioned copies answer.
  for (const file of files.filter(({ name }) => taken.includes(name))) {
    const key = latestKey('desktop', file.name);
    await client.put(key, file.bytes, { type: contentType(file.name), cache: MOVING, download: file.name });
    await client.put(`${key}.sha256`, `${file.sha256}  ${file.name}\n`, { type: 'text/plain; charset=utf-8', cache: MOVING });
    log(`  latest    ${key}`);
  }
  // The manifest goes last, so it never names a file that is not there.
  await writeManifest(client, manifest);
  log(`  manifest  ${baseUrl}/${MANIFEST_KEY}`);
  return manifest;
}

async function github(path, env) {
  const response = await fetch(`https://api.github.com${path}`, { headers: {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'nessie-downloads',
    ...(env.GITHUB_TOKEN ? { Authorization: `Bearer ${env.GITHUB_TOKEN}` } : {}),
  } });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${path}.`);
  return response.json();
}

async function publishComputer(options, env) {
  const baseUrl = env.NESSIE_DOWNLOADS_BASE_URL ?? DEFAULT_BASE_URL;
  const client = bucketClient(env);
  if (!client && !options['dry-run']) throw new Error(NO_CREDENTIAL);
  const latest = await github(`/repos/${COMPUTER_REPOSITORY}/releases/latest`, env);
  if (!latest) {
    log('Nessie Computer has no published release yet; nothing to record.');
    return null;
  }
  // An asset GitHub reports no digest for is checked against the .sha256 beside it.
  const checksums = {};
  for (const asset of latest.assets.filter(({ name, digest }) => !digest && !name.endsWith('.sha256'))) {
    const sidecar = latest.assets.find(({ name }) => name === `${asset.name}.sha256`);
    if (!sidecar) continue;
    const text = await (await fetch(sidecar.browser_download_url)).text();
    checksums[asset.name] = /^([a-f0-9]{64})\b/.exec(text.trim())?.[1];
  }
  const release = computerReleaseFromGitHub(latest, checksums);
  if (!release) {
    log(`Nessie Computer ${latest.tag_name} carries no download the page can draw; nothing to record.`);
    return null;
  }
  const before = await readManifest(client, baseUrl);
  const held = before.products.computer?.releases?.[0];
  const sameFiles = (before.products.computer?.downloads ?? []).map(({ sha256 }) => sha256).sort().join()
    === release.files.map(({ sha256 }) => sha256).sort().join();
  if (held?.version === release.version && sameFiles) {
    log(`Nessie Computer ${release.version} is already recorded.`);
    return null;
  }
  const { manifest } = recordRelease(before, release, new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'));
  if (options['dry-run']) return manifest;
  for (const file of release.files) {
    // GitHub redirects a release asset to its storage, which answers a GET; one byte proves it is there.
    const response = await fetch(file.url, { headers: { Range: 'bytes=0-0' } });
    if (!response.ok) throw new Error(`${file.url} answered ${response.status}.`);
  }
  await writeManifest(client, manifest);
  log(`Nessie Computer ${release.version} recorded in ${baseUrl}/${MANIFEST_KEY}`);
  return manifest;
}

async function main(argv, env) {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      assets: { type: 'string' },
      channel: { type: 'string' },
      commit: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      'notes-file': { type: 'string' },
      'notes-since': { type: 'string' },
      'published-at': { type: 'string' },
      version: { type: 'string' },
    },
  });
  const [product] = positionals;
  const manifest = product === 'desktop' ? await publishDesktop(values, env)
    : product === 'computer' ? await publishComputer(values, env)
      : (() => { throw new Error('Usage: publish-downloads.mjs desktop|computer [options]; see the top of the file.'); })();
  if (manifest && values['dry-run']) process.stdout.write(`${JSON.stringify(manifest, null, 2)}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2), process.env).catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  });
}

#!/usr/bin/env node

import { openAsBlob } from 'node:fs'
import { stat } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { parseArgs } from 'node:util'

const help = `Upload local files to Nessie Documents

  node scripts/nessie-doc-upload.mjs upload --space ID [--parent ID] [--zip keep|extract] FILE...
  node scripts/nessie-doc-upload.mjs update --page ID [--base-version ID] [--base-draft-revision N] [--publish] FILE
  node scripts/nessie-doc-upload.mjs update --page ID [--base-version ID] --package-path PATH [--publish] YAML
  node scripts/nessie-doc-upload.mjs extract --page ID --base-version ID
  node scripts/nessie-doc-upload.mjs publish --page ID --base-version ID [--base-draft-revision N]

Set NESSIE_API_URL to your Nessie origin and NESSIE_ACCESS_TOKEN to your
selected-team Nessie bearer token. For filenames starting with a dash, use --.

Upload accepts multiple files. ZIPs stay zipped by default. Use --zip extract
to also unpack each ordinary ZIP into a sibling folder. A .wf.zip imports as
an editable wireframe and can replace the contents of an existing wireframe.
Use --package-path to update or add one content/*.yaml file inside a wireframe.
Use --base-version with update to require the version your local edit started from.
Each completed step prints a JSON record with the IDs needed to continue.
`

const optionTypes = {
  space: { type: 'string' },
  parent: { type: 'string' },
  zip: { type: 'string' },
  page: { type: 'string' },
  'base-version': { type: 'string' },
  'base-draft-revision': { type: 'string' },
  'package-path': { type: 'string' },
  publish: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
}

const commandOptions = new Map([
  ['upload', ['space', 'parent', 'zip']],
  ['update', ['page', 'base-version', 'base-draft-revision', 'package-path', 'publish']],
  ['extract', ['page', 'base-version']],
  ['publish', ['page', 'base-version', 'base-draft-revision']],
])

const mimeByExtension = new Map(Object.entries({
  '.htm': 'text/html', '.html': 'text/html', '.md': 'text/markdown',
  '.markdown': 'text/markdown', '.txt': 'text/plain', '.csv': 'text/csv',
  '.json': 'application/json', '.yaml': 'application/yaml', '.yml': 'application/yaml',
  '.zip': 'application/zip', '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml',
}))

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/iu
const isMarkdown = /\.(?:md|markdown)$/iu
const isWireframe = /\.wf\.zip$/iu
const isZip = /\.zip$/iu
const packagePath = /^content\/.+\.ya?ml$/u
const maxWireframeFileBytes = 4 * 131_072
const maxMarkdownBytes = 5 * 1024 * 1024
const apiRoot = '/api/v1/knowledge'
const pagePath = (id) => `${apiRoot}/pages/${id}`
const emit = (receipt) => console.log(JSON.stringify(receipt))

const requireId = (value, label) => {
  if (typeof value !== 'string' || !uuid.test(value)) throw new Error(`${label} must be a UUID.`)
  return value.toLowerCase()
}

const createRequest = () => {
  const token = process.env.NESSIE_ACCESS_TOKEN?.trim()
  if (!token) throw new Error('Set NESSIE_ACCESS_TOKEN to a selected-team Nessie bearer token.')
  let base
  try {
    base = new URL(process.env.NESSIE_API_URL)
  } catch {
    throw new Error('Set NESSIE_API_URL to your Nessie origin.')
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)
  const trustedProtocol = base.protocol === 'https:' || (base.protocol === 'http:' && loopback)
  if (!trustedProtocol || base.username || base.password || base.pathname !== '/' || base.search || base.hash) {
    throw new Error('NESSIE_API_URL must be an HTTPS origin or a loopback HTTP origin.')
  }

  return async (method, path, body, headers = {}) => {
    const multipart = body instanceof FormData
    let response
    try {
      response = await fetch(new URL(path, base), {
        method, redirect: 'error',
        headers: {
          ...headers, authorization: `Bearer ${token}`,
          ...(body === undefined || multipart ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined || multipart ? body : JSON.stringify(body),
      })
    } catch {
      throw new Error(`${method} ${path} did not return a response. Check Nessie before retrying a write.`)
    }
    const result = await response.json().catch(() => undefined)
    if (!response.ok) {
      const reason = [result?.error?.code, result?.error?.message].filter(Boolean).join(' ')
      throw new Error(`${method} ${path} failed (HTTP ${response.status})${reason ? ` ${reason}` : ''}.`)
    }
    if (!result?.data || typeof result.data !== 'object') {
      throw new Error(`${method} ${path} returned an unexpected response. Check Nessie before retrying a write.`)
    }
    return result.data
  }
}

const openSource = async (path) => {
  if (!(await stat(path)).isFile()) throw new Error(`Choose a regular local file: ${path}`)
  const name = basename(path)
  const type = mimeByExtension.get(extname(name).toLowerCase()) ?? 'application/octet-stream'
  const blob = await openAsBlob(path, { type })
  return { name, blob }
}

const readText = async (source, maxBytes) => {
  if (source.blob.size > maxBytes) throw new Error(`The text file exceeds ${maxBytes} bytes.`)
  const bytes = await source.blob.arrayBuffer()
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    throw new Error('The text file must be valid UTF-8.')
  }
}

const multipart = ({ name, blob }, baseVersion, baseDraftRevision) => {
  const form = new FormData()
  // Fastify reads fields available before the file stream.
  if (baseVersion) form.append('baseVersionId', baseVersion)
  if (baseDraftRevision !== undefined) form.append('baseDraftRevision', String(baseDraftRevision))
  form.append('file', blob, name)
  return form
}

const versionIdOf = (page, pageId) => {
  if (page.id !== pageId) throw new Error('Nessie did not return the requested page.')
  return requireId(page.latestVersion?.id, 'Latest version ID from Nessie')
}

const extract = async (request, pageId, versionId) => {
  const folder = await request('POST', `${pagePath(pageId)}/versions/${versionId}/unarchive`, {})
  emit({ action: 'extracted', pageId, versionId, folderId: requireId(folder.folderId, 'Folder ID from Nessie') })
}

const publish = async (request, pageId, versionId, draftRevision) => {
  const page = await request('POST', `${pagePath(pageId)}/publish`, {
    expectedVersionId: versionId, ...(draftRevision === undefined ? {} : { expectedDraftRevision: draftRevision }),
  })
  if (page.id !== pageId || page.publishedVersionId !== versionId) {
    throw new Error('Nessie did not confirm publication of the requested version.')
  }
  emit({ action: 'published', pageId, versionId })
}

const upload = async (request, paths, { space, parent, zip = 'keep' }) => {
  if (!paths.length) throw new Error('Supply at least one local file.')
  if (zip !== 'keep' && zip !== 'extract') throw new Error('--zip must be keep or extract.')
  const spaceId = requireId(space, '--space')
  const query = parent === undefined ? '' : `?parentPageId=${requireId(parent, '--parent')}`
  // Open every input before making the first write. Blobs stream from disk.
  const sources = await Promise.all(paths.map(openSource))
  for (const source of sources) {
    const wireframe = isWireframe.test(source.name)
    const endpoint = wireframe ? 'packages/import' : 'files'
    const page = await request('POST', `${apiRoot}/spaces/${spaceId}/${endpoint}${query}`, multipart(source))
    const pageId = requireId(page.id, 'Page ID from Nessie')
    const versionId = versionIdOf(page, pageId)
    emit({ action: 'uploaded', file: source.name, pageId, versionId })
    if (zip === 'extract' && !wireframe && isZip.test(source.name)) await extract(request, pageId, versionId)
  }
}

const updateWireframeFile = async (request, path, page, source, target) => {
  if (!packagePath.test(target) || !/\.ya?ml$/iu.test(source.name)) {
    throw new Error('--package-path requires a local YAML file and a path inside content/ ending in .yaml or .yml.')
  }
  if (typeof page.latestVersion.body !== 'string') throw new Error('The current wireframe contents are unavailable.')
  const { files } = JSON.parse(page.latestVersion.body)
  const content = await readText(source, maxWireframeFileBytes)
  const current = Object.hasOwn(files, target) ? files[target] : undefined
  if (current === content) return page
  const create = { type: 'create_file', path: target, content }
  const operations = current === undefined ? [create] : current === ''
    ? [{ type: 'delete_file', path: target }, create]
    : [{ type: 'edit_file', path: target, find: current, replace: content }]
  return request('PATCH', `${path}/package`, { revision: page.revision, operations })
}

const draftRevisionOption = (values) => {
  const revision = values['base-draft-revision']
  if (revision === undefined) return undefined
  if (!values['base-version'] || !/^\d+$/.test(revision) || !Number.isSafeInteger(Number(revision))) {
    throw new Error('--base-draft-revision requires --base-version and a nonnegative integer.')
  }
  return Number(revision)
}

const update = async (request, paths, values) => {
  if (paths.length !== 1) throw new Error('Supply exactly one local file to update a document.')
  const pageId = requireId(values.page, '--page')
  const expected = values['base-version'] === undefined ? undefined : requireId(values['base-version'], '--base-version')
  const expectedDraftRevision = draftRevisionOption(values)
  const target = values['package-path']
  const source = await openSource(paths[0])
  const path = pagePath(pageId)
  const page = await request('GET', target === undefined ? `${path}/head` : path)
  if (page.publishedReadOnly) throw new Error('Your session can view the published version only.')
  const baseVersion = versionIdOf(page, pageId)
  if (!Number.isSafeInteger(page.revision) || page.revision < 0) {
    throw new Error('Nessie did not return a valid page revision.')
  }
  const currentDraftRevision = page.latestVersion?.draftRevision ?? 0
  if (expected && (expected !== baseVersion || (expectedDraftRevision ?? 0) !== currentDraftRevision)) {
    throw new Error(`The page has changed since version ${expected}. Review version ${baseVersion} before updating.`)
  }

  let versionId
  let draftRevision = 0
  if (target !== undefined || isWireframe.test(source.name)) {
    if (page.kind !== 'package') throw new Error('Choose an existing wireframe document for a wireframe update.')
    if (target === undefined) {
      const saved = await request('PUT', `${path}/package?revision=${page.revision}`, multipart(source))
      if (saved.pageId !== pageId) throw new Error('Nessie did not return the requested wireframe.')
      versionId = requireId(saved.versionId, 'Saved wireframe version ID from Nessie')
    } else {
      versionId = versionIdOf(await updateWireframeFile(request, path, page, source, target), pageId)
    }
  } else if (page.kind === 'document' && isMarkdown.test(source.name)) {
    const body = await readText(source, maxMarkdownBytes)
    const saved = await request('PATCH', path, { body, version: true }, { 'if-match': String(page.revision) })
    versionId = versionIdOf(saved, pageId)
    draftRevision = saved.latestVersion?.draftRevision ?? 0
  } else if (page.kind === 'file') {
    const payload = multipart(source, baseVersion, currentDraftRevision)
    const saved = await request('POST', `${path}/file-version`, payload)
    if (saved.pageId !== pageId) throw new Error('Nessie did not return a version for the requested page.')
    versionId = requireId(saved.id, 'Saved version ID from Nessie')
    draftRevision = saved.draftRevision ?? 0
  } else {
    throw new Error('Use Markdown for a native document, a file for a file document, or a .wf.zip or YAML for a wireframe.')
  }

  emit({ action: versionId === baseVersion && draftRevision === currentDraftRevision ? 'unchanged' : 'updated',
    file: source.name, pageId, versionId, draftRevision })
  if (values.publish) await publish(request, pageId, versionId, draftRevision)
}

const main = async () => {
  const { values, positionals: [command, ...paths] } = parseArgs({
    options: optionTypes, allowPositionals: true,
  })
  if (values.help || command === undefined) {
    console.log(help)
    return
  }
  const allowed = commandOptions.get(command)
  if (!allowed) throw new Error(`Unknown command "${command}". See --help.`)
  for (const name of Object.keys(values)) {
    if (!allowed.includes(name)) throw new Error(`--${name} cannot be used with ${command}.`)
  }
  const request = createRequest()
  if (command === 'upload') return upload(request, paths, values)
  if (command === 'update') return update(request, paths, values)
  if (paths.length) throw new Error(`${command} takes a page and version ID.`)
  const pageId = requireId(values.page, '--page')
  const versionId = requireId(values['base-version'], '--base-version')
  return command === 'extract' ? extract(request, pageId, versionId) : publish(request, pageId, versionId, draftRevisionOption(values))
}

await main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})

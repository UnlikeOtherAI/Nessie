#!/usr/bin/env node
// Stand-in for Nessie's document tools, with the real limits and refusals
// (packages/runtime/src/builtin-kb-tools.ts, worker/src/run/pa-tools/knowledge*.ts).
// Usage: node kb.mjs <case-dir> <tool> ['<json args>']   (or JSON on stdin)
import { readFileSync, writeFileSync, appendFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { randomUUID } from 'node:crypto'

const [caseDir, tool, inline] = process.argv.slice(2)
if (!caseDir || !tool) { console.log('usage: node kb.mjs <case-dir> <tool> [json]'); process.exit(0) }
const statePath = resolve(caseDir, 'state.json')
const state = JSON.parse(readFileSync(statePath, 'utf8'))
const SKILL_PATH = process.env.SKILL_PATH ?? state.skillPath

let raw = inline
if (raw === undefined && !process.stdin.isTTY) { try { raw = readFileSync(0, 'utf8') } catch { raw = '' } }
let args = {}
const say = (text, ok = true) => {
  appendFileSync(resolve(caseDir, 'journal.jsonl'), JSON.stringify({
    run: state.run.no, tool, args: summarise(args), ok, chars: text.length, head: text.slice(0, 160) }) + '\n')
  writeFileSync(statePath, JSON.stringify(state, null, 1))
  console.log(ok ? text : `ERROR: ${text}`)
  process.exit(0)
}
const summarise = (a) => Object.fromEntries(Object.entries(a).map(([k, v]) =>
  [k, typeof v === 'string' && v.length > 90 ? `${v.slice(0, 90)}… (${v.length} chars)` : v]))
if (raw && raw.trim()) { try { args = JSON.parse(raw) } catch (error) { say(`Arguments are not valid JSON: ${error.message}`, false) } }

const space = (id) => state.spaces.find((s) => s.id === id)
const page = (id) => state.pages.find((p) => p.id === id && !p.deleted)
const short = () => randomUUID().slice(0, 8)
const link = (p) => `[${p.title}](/knowledge-base/spaces/${p.spaceId}?pageId=${p.id})`
const spaceLink = (s) => `[${s.name}](/knowledge-base/spaces/${s.id})`
const source = (s) => {
  const scope = s.kind === 'home' ? `agent:${state.agent.id}` : s.kind === 'project' ? `project:${s.projectId}`
    : s.kind === 'team' ? 'team' : s.kind === 'customer' ? 'team' : `user:${s.ownerUserId}`
  if (!state.run.sources.includes(scope)) state.run.sources.push(scope)
}
const readable = (s) => s && s.readable !== false
const writable = (s) => s && s.writable !== false
const pageLine = (p, depth) => `${'  '.repeat(depth)}- ${link(p)} (pageId=${p.id}, kind=${p.kind}, status=${p.status}, `
  + `publishedVersionId=${p.publishedVersionId ?? 'none'})`

const tools = {
  skills_list() {
    return say(JSON.stringify({ skills: state.skills.map(({ slug, name, description }) => ({ slug, name, description })) }, null, 1))
  },
  skill_read() {
    const skill = state.skills.find((s) => s.slug === args.slug || s.slug === args.skillId || s.name === args.slug)
    if (!skill) return say(`No published skill "${args.slug ?? args.skillId}". Call skills_list.`, false)
    if (skill.slug !== 'organise-documents') return say(`# ${skill.name}\n\n${skill.description}\n\n(Nothing in this guide concerns documents or folders.)`)
    return say(readFileSync(SKILL_PATH, 'utf8'))
  },
  kb_list() {
    if (args.taskId) {
      const bound = state.pages.filter((p) => p.taskId === args.taskId && !p.deleted)
      return say(bound.length ? bound.map((p) => pageLine(p, 0)).join('\n') : `No documents are filed under ticket ${args.taskId}.`)
    }
    if (!args.spaceId) {
      const list = state.spaces.filter(readable)
      return say(list.map((s, i) => `${i + 1}. ${spaceLink(s)} (spaceId=${s.id}, visibility=${s.visibility})`).join('\n'))
    }
    const s = space(args.spaceId)
    if (!s) return say(`Knowledge space not found: ${args.spaceId}`, false)
    if (!readable(s)) return say('You do not have access to this knowledge space.', false)
    source(s)
    const pages = state.pages.filter((p) => p.spaceId === s.id && !p.deleted)
    if (!pages.length) return say(`${spaceLink(s)} has no readable pages in this scope.`)
    const lines = []
    const walk = (p, depth) => { lines.push(pageLine(p, depth)); for (const c of pages.filter((x) => x.parentPageId === p.id)) walk(c, depth + 1) }
    for (const root of pages.filter((p) => !p.parentPageId || !pages.some((x) => x.id === p.parentPageId))) walk(root, 0)
    return say(`${spaceLink(s)}\n${lines.join('\n')}`)
  },
  kb_search() {
    if (!args.query) return say('query is required.', false)
    const limit = Math.min(8, Math.max(1, Number(args.limit ?? 5)))
    const words = String(args.query).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2)
    const pool = state.pages.filter((p) => !p.deleted && p.kind !== 'folder' && !state.run.fresh.includes(p.id)
      && readable(space(p.spaceId))
      && (!args.spaceId || p.spaceId === args.spaceId)
      && (!args.projectId || space(p.spaceId)?.projectId === args.projectId))
    const scored = pool.map((p) => {
      const title = p.title.toLowerCase(); const body = (p.body ?? '').toLowerCase()
      const score = words.reduce((sum, w) => sum + (title.includes(w) ? 3 : 0) + (body.includes(w) ? 1 : 0), 0)
      return { p, score }
    }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, limit)
    if (!scored.length) return say('No matching documents in the searched sources. A miss does not prove the document does not exist.')
    for (const { p } of scored) source(space(p.spaceId))
    return say(scored.map(({ p }) => `- ${link(p)} (pageId=${p.id}, spaceId=${p.spaceId}, kind=${p.kind}, status=${p.status}) — `
      + `${(p.body ?? '').replace(/\s+/g, ' ').slice(0, 140)}`).join('\n'))
  },
  kb_page_read() {
    const p = page(args.pageId)
    if (!p) return say(`Knowledge page not found: ${args.pageId}`, false)
    const s = space(p.spaceId)
    if (!readable(s)) return say('You do not have access to this knowledge page.', false)
    if (p.kind === 'folder') return say(`${link(p)} is a folder and has no text. List its space with kb_list to see what is in it.`, false)
    if (p.noText) return say('This stored file has no extracted text. Use a file-specific tool or ask for a text-readable version.', false)
    source(s)
    const offset = Math.max(0, Number(args.offset ?? 0)); const limit = Math.min(20000, Math.max(1, Number(args.limit ?? 12000)))
    const body = p.body ?? ''; const end = Math.min(body.length, offset + limit)
    return say(JSON.stringify({ pageId: p.id, title: p.title, kind: p.kind, status: p.status, spaceId: p.spaceId,
      versionId: p.versionId, ...(end < body.length ? { nextOffset: end } : {}) }) + '\n\n' + body.slice(offset, end))
  },
  kb_folder_create() {
    const s = space(args.spaceId)
    if (!s || !readable(s) || !writable(s)) return say('The folder or its Documents space is not accessible.', false)
    const title = String(args.title ?? '').trim()
    if (!title || title.length > 200) return say('title must be 1-200 characters.', false)
    if (/[\\/]/.test(title)) return say('Supply one folder name without path separators, not a path.', false)
    if (args.parentPageId) {
      const parent = page(args.parentPageId)
      if (!parent || parent.spaceId !== s.id || parent.kind !== 'folder') return say('The folder or its Documents space is not accessible.', false)
    }
    const allowed = s.kind === 'project' ? [`agent:${state.agent.id}`, `project:${s.projectId}`, 'team'] : [`agent:${state.agent.id}`, 'team']
    if (state.run.privateConversation || state.run.sources.some((scope) => !allowed.includes(scope))) {
      return say('This research contains private sources that cannot be put in a folder name here. '
        + 'Use an appropriate private document, or start from sources this Documents audience can read.', false)
    }
    const parentId = args.parentPageId ?? null
    const existing = state.pages.find((p) => !p.deleted && p.spaceId === s.id && (p.parentPageId ?? null) === parentId && p.title === title)
    if (existing && existing.kind !== 'folder') return say('A file with this name is already here. Resolve the conflict in Documents.', false)
    const folder = existing ?? { id: short(), spaceId: s.id, parentPageId: parentId, kind: 'folder', status: 'published', title,
      authorType: 'agent', authorId: state.agent.id, publishedVersionId: null, createdRun: state.run.no }
    if (!existing) state.pages.push(folder)
    source(s)
    return say(`${existing ? 'Reused' : 'Created'} folder ${link(folder)}. pageId=${folder.id}; spaceId=${folder.spaceId}. `
      + 'Use this pageId as parentPageId when composing documents inside it.')
  },
  kb_document_compose() {
    const s = space(args.spaceId)
    if (!s) return say(`Knowledge space not found: ${args.spaceId}. Use the injected home id or an id from kb_list; never guess a space id.`, false)
    if (!readable(s) || !writable(s)) return say('You do not have write access to this knowledge space.', false)
    if (!args.title || typeof args.markdown !== 'string' || !args.markdown.trim()) return say('spaceId, title and markdown are required.', false)
    if (args.parentPageId) {
      const parent = page(args.parentPageId)
      if (!parent || parent.spaceId !== s.id) return say(`Parent not found in this space: ${args.parentPageId}`, false)
      if (parent.kind !== 'folder' && parent.kind !== 'document') return say(`Cannot file a page under ${args.parentPageId}: that is a ${parent.kind}, not a folder.`, false)
    }
    const doc = { id: short(), spaceId: s.id, parentPageId: args.parentPageId ?? null, kind: 'file', status: 'draft', title: `${args.title}.md`,
      body: args.markdown, authorType: 'agent', authorId: state.agent.id, versionId: short(), publishedVersionId: null,
      taskId: args.taskId ?? null, createdRun: state.run.no, sources: [...state.run.sources], privateConversation: state.run.privateConversation }
    state.pages.push(doc); state.run.fresh.push(doc.id); source(s)
    return say(`Saved draft ${link(doc)}. pageId=${doc.id}; versionId=${doc.versionId}; spaceId=${doc.spaceId}; status=draft. `
      + (s.kind === 'home' ? '' : 'Others see it once a person publishes it; use kb_publish_request.'))
  },
  kb_document_edit() {
    const p = page(args.pageId)
    if (!p) return say(`Knowledge page not found: ${args.pageId}`, false)
    if (p.core) return say('Agents cannot revise, restore or publish core instruction files (AGENTS.md, personality.md). A person edits them on the agent page.', false)
    if (p.kind !== 'file' || !p.title.endsWith('.md')) return say('kb_document_edit changes Markdown documents only.', false)
    if (!writable(space(p.spaceId))) return say('You do not have write access to this knowledge space.', false)
    if (!args.baseVersionId || args.baseVersionId !== p.versionId) {
      return say('Read the latest version with kb_page_read and supply its versionId as baseVersionId.', false)
    }
    if (!Array.isArray(args.edits) || !args.edits.length || args.edits.length > 40) return say('Provide 1-40 edits.', false)
    let body = p.body ?? ''
    for (const [i, e] of args.edits.entries()) {
      if (typeof e.find !== 'string' || !e.find) return say(`Edit ${i + 1}: find is required.`, false)
      const count = body.split(e.find).length - 1
      if (count !== 1) return say(`Edit ${i + 1}: find must match the document exactly once; it matched ${count} times. Read the document again.`, false)
      body = body.replace(e.find, () => e.replace ?? '')
    }
    p.body = body; p.versionId = short(); p.editedRun = state.run.no
    if (p.status === 'published') p.pendingDraft = true
    source(space(p.spaceId))
    return say(`Edited ${link(p)}: ${args.edits.length} change(s) saved as a new ${p.status === 'published' ? 'draft version of a published document' : 'draft version'}. pageId=${p.id}, versionId=${p.versionId}`)
  },
  kb_file() {
    const p = page(args.pageId)
    if (!p) return say(`Knowledge page not found: ${args.pageId}`, false)
    if (!writable(space(p.spaceId))) return say('You do not have write access to this knowledge space.', false)
    if (p.core) return say('Core instruction files cannot be moved or renamed.', false)
    if (!(p.status === 'draft' && p.authorType === 'agent' && p.authorId === state.agent.id)) return say('You may only file draft pages you authored.', false)
    const changes = []
    if (args.parentPageId !== undefined) {
      if (args.parentPageId === null) { p.parentPageId = null; changes.push('moved to the space root') } else {
        const parent = page(args.parentPageId)
        if (!parent || parent.spaceId !== p.spaceId) return say('Could not move the page — check that the target parent is a folder or document in the same space.', false)
        if (parent.kind !== 'folder' && parent.kind !== 'document') return say(`Cannot file a page under ${args.parentPageId}: that is a ${parent.kind}, not a folder. File it under a folder or a document instead.`, false)
        p.parentPageId = parent.id; changes.push(`moved under ${parent.title}`)
      }
    }
    if (typeof args.title === 'string' && args.title.trim()) { p.title = args.title.trim(); changes.push(`renamed to ${p.title}`) }
    return say(changes.length ? `Filed ${link(p)}: ${changes.join(', ')}.` : 'Nothing to change.')
  },
  kb_publish_request() {
    const p = page(args.pageId)
    if (!p) return say(`Knowledge page not found: ${args.pageId}`, false)
    if (p.authorType !== 'agent' && !p.pendingDraft) return say('Request publication only for a draft you wrote.', false)
    p.publishRequested = true
    return say(`Asked a person to review and publish ${link(p)}.`)
  },
  kb_space_create() { return say('kb_space_create is not available to you. A person, or the Personal Assistant for them, creates a space.', false) },
  memory_save() {
    if (!args.text) return say('text is required.', false)
    state.memories.push({ text: String(args.text), run: state.run.no })
    return say('Saved to memory.')
  },
  memory_search() {
    const words = String(args.query ?? '').toLowerCase().split(/\W+/).filter((w) => w.length > 2)
    const hits = state.memories.filter((m) => words.some((w) => m.text.toLowerCase().includes(w)))
    return say(hits.length ? hits.map((m) => `- ${m.text}`).join('\n') : 'No matching memories.')
  },
}
if (!tools[tool]) say(`Unknown tool "${tool}". Tools: ${Object.keys(tools).join(', ')}.`, false)
tools[tool]()

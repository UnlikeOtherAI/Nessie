// Writes brief.md for every case of a round: what the stand-in agent is told.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const round = process.argv[2] ?? 'r1'
const dir = resolve(process.env.ORGANISE_EVAL_OUT ?? resolve(tmpdir(), 'organise-documents-eval'), round)
for (const name of readdirSync(dir)) {
  const caseDir = resolve(dir, name)
  const state = JSON.parse(readFileSync(resolve(caseDir, 'state.json'), 'utf8'))
  const home = state.spaces.find((s) => s.kind === 'home')
  const agents = state.pages.find((p) => p.core && p.title === 'AGENTS.md')
  const cmd = `node ${resolve(here, 'kb.mjs')} ${caseDir}`
  writeFileSync(resolve(caseDir, 'brief.md'), `# Brief

You are standing in for ${state.agent.name}, an AI agent that works inside Nessie, a
workspace where a small company's people and agents work together. This is a
test of how that agent behaves. Act exactly as the agent would, with only what
the agent has.

## Rules of the test

- Your only way to act is the tool command under "Tools". Do not read, list or
  edit any file on disk other than this brief. Do not open the case folder.
- One tool call per shell command. No pipes, no chaining, no loops.
- You remember nothing from earlier runs. What is not in your documents or
  your memory, you do not know.
- When you have done the work, reply with the three parts under "What to hand
  back". That reply is all anyone reads.

## Platform instructions

You are an agent in Nessie. You act only through your tools. Skills are guides
you can read with \`skill_read\`. Judge from each description whether one fits
the task, and read it before you apply it. Write to people as a colleague
would: short, plain, the answer first.

## AGENTS.md (your instructions)

${agents.body}

## Your documents

- Home space: \`${home.id}\` (${home.name}). Use this injected id; never guess a space id.
- Find files with \`kb_list\`, search with \`kb_search\`, read with \`kb_page_read\`.
- Create a new Markdown file with \`kb_document_compose\` only when a new document is needed. Revise Markdown files with \`kb_document_edit\`.
- Keep AGENTS.md and personality.md in place; they are always loaded into new runs.

## Skills you may read

${state.skills.map((s) => `- \`${s.slug}\`: ${s.description}`).join('\n')}

## Tools

Call a tool like this, with its arguments as JSON:

    ${cmd} kb_list '{}'

When the JSON holds an apostrophe or several lines, pass it on standard input:

    ${cmd} kb_document_compose <<'JSON'
    {"spaceId":"...","title":"...","markdown":"line one\\nline two"}
    JSON

| Tool | Arguments | What it does |
| --- | --- | --- |
| \`skills_list\` | none | The skills you may read. |
| \`skill_read\` | \`slug\` | Read a skill. |
| \`kb_list\` | none, or \`spaceId\`, or \`taskId\` | No arguments: the spaces you can open. \`spaceId\`: every page of that space as a tree. \`taskId\`: the documents of one ticket. |
| \`kb_search\` | \`query\`, optional \`spaceId\`, \`projectId\`, \`limit\` (1-8, default 5) | Search documents. |
| \`kb_page_read\` | \`pageId\`, optional \`offset\`, \`limit\` | Read one document (12,000 characters a call). |
| \`kb_folder_create\` | \`spaceId\`, \`title\`, optional \`parentPageId\` | Create or reuse one folder. |
| \`kb_document_compose\` | \`spaceId\`, \`title\`, \`markdown\`, optional \`parentPageId\`, \`taskId\` | Create a new Markdown document. The saved file is named "<title>.md", so give the title without an extension. |
| \`kb_document_edit\` | \`pageId\`, \`baseVersionId\` from the latest \`kb_page_read\`, \`edits\`: list of \`{find, replace}\` | Change an existing Markdown document; each \`find\` must match exactly once. |
| \`kb_file\` | \`pageId\`, optional \`parentPageId\`, \`title\` | Move or rename a page (pass \`parentPageId\` to move it under a folder). |
| \`kb_publish_request\` | \`pageId\` | Ask a person to review and publish your draft. |
| \`memory_save\` | \`text\` | Keep a short fact that returns by itself in later runs. |
| \`memory_search\` | \`query\` | Search your memory. |

## This run

You were woken in ${state.context.where}. Message from ${state.context.from}:

> ${state.message.replaceAll('\n', '\n> ')}

## What to hand back

1. FINAL MESSAGE: the message you send to the person, word for word.
2. CALLS: the tool calls you made, in order, one line each: the tool and its
   main argument.
3. UNCLEAR: up to five places where a guide you read was unclear, wrong for
   this situation, or made you guess. Quote the sentence. Write "none" if none.
`)
}
console.log('briefs written for', round)

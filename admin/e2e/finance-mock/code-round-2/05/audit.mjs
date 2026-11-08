/** Read-only immutable-source inspection for reviewer 05. No dependencies. */
import { execFileSync } from 'node:child_process'

export const targetRepo = String.raw`C:\Users\ondre\Projects\Nessie\.worktrees\finance-completeness-20261107`
export const target = '2b95de5b0118f879d9f94ef9ac20a95d52c14790'
export const repositories = {
  target: [targetRepo, target],
  rio: [String.raw`C:\Users\ondre\Projects\receiptsinorder.com`, '8ab43b823902270d9e891396360b607b0309c3e1'],
  ez: [targetRepo + String.raw`\.artifacts\benchmarks\ezbookkeeping.git`, 'ec335702d633074e8963a9a7e81123c910d73992'],
}
export const pages = 'intake intake_accepted intake_copied intake_rejected intake_rule intake_rule_saved internet_ready internet_review office_email_ready office_email_review office_email_source problems processing_delayed receipt_failed receipt_processing upload upload_interrupted upload_invalid upload_partial upload_progress upload_valid_subset'.split(' ')
export function git(repo, ...args) {
  return execFileSync('git', [...(repo.endsWith('.git') ? ['--git-dir=' + repo] : ['-C', repo]), ...args],
    { encoding: 'utf8', maxBuffer: 80 * 1024 * 1024 })
}
export function source(path, repository = 'target') {
  const [repo, revision] = repositories[repository]
  return git(repo, 'show', revision + ':' + path)
}
export function outline(value, path = '') {
  if (Array.isArray(value)) return value.forEach((item, i) => outline(item, path + '/' + i))
  if (!value || typeof value !== 'object') return
  const scalars = Object.fromEntries(Object.entries(value).filter(([k, v]) => !['src', 'source'].includes(k)
    && (v === null || typeof v !== 'object')))
  if (Object.keys(scalars).length) console.log(path, JSON.stringify(scalars))
  for (const [key, item] of Object.entries(value)) if (item && typeof item === 'object') outline(item, path + '/' + key)
}
if (process.argv[1]?.endsWith('audit.mjs')) {
  const args = process.argv.slice(2)
  const mode = args.shift()
  const repository = args[0]?.startsWith('--repo=') ? args.shift().slice(7) : 'target'
  const [repo, revision] = repositories[repository]
  if (mode === 'tree') console.log(git(repo, 'ls-tree', '-r', '--name-only', revision, ...args))
  else if (mode === 'show') {
    const range = args[0]?.match(/^(\d+):(\d+)$/) ? args.shift().split(':').map(Number) : [1, Infinity]
    for (const path of args) {
      console.log(`${revision}:${path}`)
      source(path, repository).split('\n').forEach((line, i) => {
        if (i + 1 >= range[0] && i + 1 <= range[1]) console.log(`${i + 1}: ${line}`)
      })
    }
  } else if (mode === 'search') {
    try { console.log(git(repo, 'grep', '-n', '-I', '-E', args.shift(), revision, '--', ...args)) }
    catch (error) { if (error.status !== 1) throw error }
  }
  else if (mode === 'pages' || mode === 'controls') {
    const data = JSON.parse(source('admin/src/components/features/finance/data/desktop.json'))
    console.log('Top level:', Object.keys(data).slice(0, 8))
    for (const page of args.length ? args : pages) {
      console.log('PAGE', page)
      const item = data[page] ?? data.screens?.[page] ?? data.screens?.find?.(x => x.id === page)
      if (mode === 'pages') outline(item)
      else {
        const visit = (nodes, depth = 0) => {
          for (const node of nodes ?? []) {
            const props = Object.fromEntries(Object.entries(node.props ?? {}).filter(([key]) => key !== 'src'))
            if (node.interaction?.length || ['input', 'select', 'checkbox', 'upload', 'image', 'alert', 'paragraph', 'table'].includes(node.component)) {
              console.log(' '.repeat(depth), node.id, node.component, JSON.stringify(props),
                JSON.stringify(node.visibility ?? ''), JSON.stringify(node.interaction ?? []))
            }
            visit(node.children, depth + 1)
          }
        }
        visit(item?.content)
        console.log('CONTEXT')
        visit(item?.context)
      }
    }
  } else throw new Error('Choose show, tree, search or pages')
}

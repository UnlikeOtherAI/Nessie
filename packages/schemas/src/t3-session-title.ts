/**
 * The name T3 Code shows for a session Nessie starts: `<project>: <task>`.
 *
 * The person reads it in a list of sessions, so it carries no id, ticket key or
 * product name. A key or project name an agent wrote at the start of the task
 * is dropped, because the title already says the project.
 */
export function t3SessionTitle(input: {
  project: string
  task: string
  ticketKey: string | null
  review?: boolean
}, maxLength = 200): string {
  const project = input.project.trim()
  let task = input.task.trim()
  for (const lead of ['Nessie', project, input.ticketKey, project]) {
    if (!lead || task.slice(0, lead.length).toLowerCase() !== lead.toLowerCase()) continue
    const rest = task.slice(lead.length)
    // `ERP-4` does not start `ERP-42`, and a task may begin with the project's or the product's name as a word.
    if (rest && !(lead === input.ticketKey ? /^[^\p{L}\p{N}]/u : /^\s*:/u).test(rest)) continue
    task = rest.replace(/^[\s:.·–—-]+/u, '')
  }
  const name = [input.review ? 'Review' : '', task].filter(Boolean).join(' ')
  return (name ? `${project}: ${name}` : project).slice(0, maxLength).trimEnd()
}

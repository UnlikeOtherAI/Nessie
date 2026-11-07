import type { GitHubIssue } from './normalise.js'

export const GITHUB_REPOSITORY_IMPORT_VERSION = 3
export const GITHUB_PROGRESS_LABEL = 'in-progress'
export const GITHUB_PROGRESS_STATE = 'open:in_progress'

const labelName = (label: GitHubIssue['labels'][number]): string =>
  typeof label === 'string' ? label : label.name

export const hasProgressLabel = (issue: Pick<GitHubIssue, 'labels'>): boolean =>
  issue.labels.some(label => labelName(label).toLowerCase() === GITHUB_PROGRESS_LABEL)

/** Closing on GitHub wins over the label, without changing that label upstream. */
export const githubIssueState = (issue: GitHubIssue): {
  id: string; name: string; category: 'todo' | 'in_progress' | 'done'
} => {
  if (issue.state === 'closed') return issue.state_reason === 'not_planned'
    ? { id: 'closed:not_planned', name: 'Closed as not planned', category: 'done' }
    : { id: 'closed:completed', name: 'Closed', category: 'done' }
  return hasProgressLabel(issue)
    ? { id: GITHUB_PROGRESS_STATE, name: 'In Progress', category: 'in_progress' }
    : { id: 'open', name: 'Open', category: 'todo' }
}

export const GITHUB_ISSUE_STATES = [
  { id: 'open', name: 'Open', suggestedCategory: 'todo' as const },
  { id: GITHUB_PROGRESS_STATE, name: 'In Progress', suggestedCategory: 'in_progress' as const },
  { id: 'closed:completed', name: 'Closed', suggestedCategory: 'done' as const },
  { id: 'closed:not_planned', name: 'Closed as not planned', suggestedCategory: 'done' as const },
]

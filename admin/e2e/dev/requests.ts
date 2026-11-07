import type { ExecutorSessionRequest } from '@nessie/schemas'

/**
 * What the watched session asks its owner, one scenario per `requests=`
 * switch. Each is what the executor would report through the session view's
 * `conversation.requests`: pending first, then recently settled.
 */

const at = (minute: number) => `2026-11-05T11:${String(minute).padStart(2, '0')}:00.000Z`

const DIFF = [
  '--- a/admin/src/components/features/boards/BoardColumnMenu.tsx',
  '+++ b/admin/src/components/features/boards/BoardColumnMenu.tsx',
  '@@ -41,7 +41,7 @@ export const BoardColumnMenu = ({ column }: Props) => {',
  '       <MenuItem onSelect={onRename}>',
  '-        {t(\'column.edit\')}',
  '+        {t(\'column.rename\')}',
  '       </MenuItem>',
  '--- a/admin/src/i18n/locales/en-GB/boards.json',
  '+++ b/admin/src/i18n/locales/en-GB/boards.json',
  '@@ -12,1 +12,1 @@',
  '-    "edit": "Edit",',
  '+    "rename": "Rename column",',
].join('\n')

export const COMMAND: ExecutorSessionRequest = {
  answerable: true, command: 'pnpm --filter @nessie/admin exec eslint src/components/features/boards/BoardColumnMenu.tsx',
  cwd: 'admin', decisions: ['accept', 'accept_for_session', 'decline', 'cancel'], id: 'req-command', kind: 'command',
  justification: 'I changed BoardColumnMenu.tsx and want to check it still passes the lint before I finish.',
  openedAt: at(50), status: 'pending', title: 'Run the admin lint',
}

const FILES: ExecutorSessionRequest = {
  answerable: true, decisions: ['accept', 'accept_for_session', 'decline'], diff: DIFF, id: 'req-files',
  files: [
    { change: 'update', path: 'admin/src/components/features/boards/BoardColumnMenu.tsx' },
    { change: 'update', path: 'admin/src/i18n/locales/en-GB/boards.json' },
    { change: 'add', path: 'admin/test/board-column-menu.test.ts' },
  ],
  justification: 'Renaming the menu item needs the label, its translation and a test.', kind: 'file_change',
  openedAt: at(51), status: 'pending', title: 'Edit 3 files',
}

const PERMISSION: ExecutorSessionRequest = {
  answerable: true, decisions: ['accept', 'accept_for_session', 'decline'], id: 'req-permission',
  input: '{\n  "url": "https://react-spectrum.adobe.com/react-aria/Menu.html",\n  "prompt": "How does the menu handle Escape?"\n}',
  justification: 'I want to check how the menu library handles the Escape key.', kind: 'permission',
  openedAt: at(52), status: 'pending', title: 'Use WebFetch', tool: 'WebFetch',
}

const QUESTION: ExecutorSessionRequest = {
  answerable: true, decisions: ['decline'], id: 'req-question', kind: 'question', openedAt: at(53),
  questions: [
    {
      allowCustomAnswer: true, header: 'Wording', id: 'q-label', multiSelect: false,
      options: [
        { description: 'Matches the dialog that opens.', label: 'Rename column' },
        { label: 'Edit name' }, { label: 'Rename' },
      ],
      question: 'What should the menu item say?', secret: false,
    },
    {
      allowCustomAnswer: false, header: 'Scope', id: 'q-places', multiSelect: true,
      options: [{ label: 'Board settings' }, { label: 'Keyboard shortcuts help' }, { label: 'Agent tools' }],
      question: 'Where else should the new wording appear?', secret: false,
    },
    {
      allowCustomAnswer: true, header: 'Access', id: 'q-token', multiSelect: false, options: [],
      question: 'Paste the Linear API key for the label sync.', secret: true,
    },
  ],
  status: 'pending', title: 'Choose how to name the menu item',
}

const SECRET: ExecutorSessionRequest = {
  answerable: true, decisions: ['decline'], destination: '.env.local', envName: 'OPENAI_API_KEY', id: 'req-secret',
  justification: 'The embeddings test calls OpenAI, and no key is set on this computer.', kind: 'secret',
  openedAt: at(54), secretName: 'OpenAI API key', status: 'pending', title: 'Add the OpenAI API key',
}

const SETTLED: ExecutorSessionRequest[] = [
  { answerable: true, id: 'set-elsewhere', kind: 'command', openedAt: at(10), reason: 'answered_elsewhere',
    status: 'answered', title: 'Run pnpm install' },
  { answerable: true, id: 'set-interrupted', kind: 'file_change', openedAt: at(20), reason: 'turn_interrupted',
    status: 'cancelled', title: 'Edit BoardColumnMenu.tsx' },
  { answerable: true, id: 'set-exited', kind: 'permission', openedAt: at(30), reason: 'provider_exited',
    status: 'expired', title: 'Use WebFetch' },
  { answerable: true, id: 'set-restarted', kind: 'question', openedAt: at(40), reason: 'executor_restarted',
    status: 'expired', title: 'Choose a test runner' },
]

export const REQUESTS: Record<string, ExecutorSessionRequest[]> = {
  command: [COMMAND],
  files: [FILES],
  permission: [PERMISSION],
  question: [QUESTION],
  secret: [SECRET],
  // A session found open on the computer: Nessie can see it waits, not answer for its client.
  elsewhere: [{ ...COMMAND, answerable: false, decisions: undefined, title: 'Run pnpm test',
    command: 'pnpm test', justification: undefined }],
  settled: SETTLED,
  mixed: [COMMAND, ...SETTLED],
  // Two at once, as Codex asks: one card each, oldest first.
  two: [COMMAND, PERMISSION],
}

/** The fixture's own computer, settling a request it delivered the answer to, as the executor would. */
export const settle = (request: ExecutorSessionRequest): ExecutorSessionRequest => ({ ...request, status: 'answered' })

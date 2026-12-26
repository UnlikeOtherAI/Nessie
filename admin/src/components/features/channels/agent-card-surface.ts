import { AGENT_CARD_CATALOG_ID, BASIC_CATALOG_ID, type PresentedAgentCardBlock } from '@nessie/schemas'
import type { PillTone } from '../../primitives/Pill'

export type AgentCardFieldValue = string | number | boolean | string[]
type Block<K extends PresentedAgentCardBlock['type']> = Extract<PresentedAgentCardBlock, { type: K }>
type Path = { '@path': string }
type Option = { label: string; value: string }
type Command = 'respond' | 'openComputer' | 'openLink' | 'quickAnswer' | 'openHistory'
type Action = { event: { name: Command; context: { key: string } } }
export type CardButton = {
  key: string
  label: string
  caption?: string
  command: 'respond' | 'openComputer'
  style: 'primary' | 'secondary' | 'danger'
  disabled: boolean
}
export type CardFrame = {
  title: string
  subtitle?: string | null
  message?: string | null
  brand: boolean
  status?: { label: string; tone: PillTone; historyLabel?: string }
  signIn: boolean
  error: boolean
  review: boolean
  buttons: CardButton[]
  receipt?: string
  announceReceipt: boolean
  portrait: boolean
}

type Appearance = {
  tag?: 'dl' | 'dt' | 'dd' | 'li' | 'ul' | 'header' | 'footer' | 'h3' | 'p'
  className?: string
  role?: 'status'
  ariaLabel?: string
  tone?: PillTone
  required?: boolean
  maxLength?: number
  disabled?: boolean
  choice?: {
    labelInTitle: boolean
    descriptions: (string | undefined)[]
    ownAnswer?: Path
    quickAnswer?: Action
  }
  testId?: string
}
export type Picker = {
  component: 'ChoicePicker'; label: string; options: Option[]; value: Path
  variant: 'multipleSelection' | 'mutuallyExclusive'
}
export type FieldNode =
  | Picker
  | { component: 'TextField'; label: string; value: Path; variant: 'longText' | 'number' | 'shortText'; placeholder?: string }
  | { component: 'DateTimeInput'; label: string; value: Path; enableDate: true; enableTime: false }
  | { component: 'CheckBox'; label: string; value: Path }

type Component =
  | FieldNode
  | { component: 'Card'; child: string }
  | { component: 'Column' | 'Row' | 'List'; children: string[] }
  | { component: 'Text'; text: string }
  | { component: 'Button'; child: string; action: Action; variant: 'primary' | 'default' | 'borderless' }
  | { component: 'Markdown'; markdown: string }
  | { component: 'Disclosure'; summary: string; child: string }
  | { component: 'AttachmentImage'; alt: string; attachmentId: string; caption?: string }
  | { component: 'TeamDiagram'; diagram: Block<'diagram'> }
  | { component: 'Portrait'; portrait: Block<'portrait'> }
  | { component: 'SecureCapture'; field: Block<'secret'> }
  | { component: 'ServiceMark' | 'BrowserSignIn' | 'SubmissionError' | 'ComputerReview' }

export type CardNode = Component & {
  id: string
  '@catalogId'?: string
  '@metadata'?: { extensions: { nessie_appearance: Appearance } }
}

type CardState = {
  blocks: PresentedAgentCardBlock[]
  visibleBlocks?: ReadonlySet<PresentedAgentCardBlock>
  values: Record<string, AgentCardFieldValue>
  ownAnswers: Record<string, string>
  providedSecretKeys: string[]
  settled: boolean
  disabled: boolean
  quickChoiceKey: string | null
}

const basicComponents = new Set(['Column', 'Row', 'Card', 'List', 'Text', 'Button', 'TextField', 'ChoicePicker',
  'DateTimeInput', 'CheckBox'])
const action = (name: Command, key: string): Action => ({ event: { name, context: { key } } })

export function choiceAnswerOf(block: Block<'choice'>, values: CardState['values'], ownAnswers: CardState['ownAnswers']) {
  const value = Object.hasOwn(values, block.key) ? values[block.key] : undefined
  return { ownAnswer: Object.hasOwn(ownAnswers, block.key) ? ownAnswers[block.key]! : '',
    values: Array.isArray(value) ? value : typeof value === 'string' && value ? [value] : [] }
}

export function choiceAnswerText(block: Block<'choice'>, answer: ReturnType<typeof choiceAnswerOf>) {
  const labels = answer.values.map(value => block.options.find(option => option.value === value)?.label ?? value)
  const own = answer.ownAnswer.trim()
  return [...labels, ...(own ? [`“${own}”`] : [])].join(', ')
}

export function pickerChoice(node: CardNode & Picker): Block<'choice'> | undefined {
  const choice = node['@metadata']?.extensions.nessie_appearance.choice
  if (!choice) return
  return {
    type: 'choice', key: fieldKey(node), label: node.label,
    mode: node.variant === 'multipleSelection' ? 'multiple' : 'single', allowOwnAnswer: !!choice.ownAnswer,
    options: node.options.map((option, i) => ({ ...option, description: choice.descriptions[i] })),
  }
}

export function fieldKey(node: FieldNode) {
  return node.value['@path'].slice('/fields/'.length)
}

function recordedInput(block: Block<'input'>, value: AgentCardFieldValue | undefined) {
  if (value === undefined || value === '') return '—'
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  return block.options?.find(option => option.value === value)?.label ?? String(value)
}

/** Compile only a viewer's presenter. Host credentials, response mutation and confirmation
 * tokens have no representation in this catalog or its data model. */
export function createAgentCardSurface(surfaceId: string, state: CardState,
  secretWords: { provided: string; notProvided: string }, frame?: CardFrame) {
  const components: CardNode[] = []
  const dataModel: { fields: Record<string, AgentCardFieldValue>; ownAnswers: Record<string, string> } = {
    fields: Object.create(null), ownAnswers: Object.create(null),
  }
  function add(id: string, node: Component, appearance?: Appearance) {
    components.push({ id, ...node, ...(basicComponents.has(node.component) ? { '@catalogId': BASIC_CATALOG_ID } : {}),
      ...(appearance ? { '@metadata': { extensions: { nessie_appearance: appearance } } } : {}) })
    return id
  }
  function text(id: string, value: string, appearance?: Appearance) {
    return add(id, { component: 'Text', text: value }, appearance)
  }
  function group(id: string, component: 'Column' | 'Row' | 'List', children: string[], appearance?: Appearance) {
    return add(id, { component, children }, appearance)
  }
  function recorded(id: string, label: string, value: string, choice = false) {
    const children = choice && label === frame?.title ? [] : [
      text('label_' + id, label, choice ? { className: 'agent-card-choice-answer-label' } : undefined),
    ]
    if (value || !choice) children.push(text('value_' + id, value))
    return group(id, choice ? 'Column' : 'Row', children,
      { className: choice ? 'agent-card-choice-answer' : 'agent-card-value-row' })
  }
  function compile(block: PresentedAgentCardBlock, id: string): string {
    switch (block.type) {
      case 'text': return add(id, { component: 'Markdown', markdown: block.markdown }, { className: 'agent-card-text' })
      case 'fields': return group(id, 'List', block.items.map((item, index) => {
        const row = id + '_' + index
        return group(row, 'Row', [text('label_' + row, item.label, { tag: 'dt' }),
          text('value_' + row, item.value, { tag: 'dd' })], { className: 'contents' })
      }), { tag: 'dl', className: 'agent-card-fields' })
      case 'chips': {
        const children = block.label ? [text('label_' + id, block.label, { className: 'agent-card-chips-label' })] : []
        children.push(group(id + '_items', 'Row', block.items.map((item, i) =>
          text(id + '_' + i, item, { tag: 'li' })), { tag: 'ul' }))
        return group(id, 'Column', children, { className: 'agent-card-chips' })
      }
      case 'details': return add(id, { component: 'Disclosure', summary: block.summary,
        child: group(id + '_body', 'Column', block.blocks.map((child, i) => compile(child, id + '_' + i)),
          { className: 'agent-card-details-body' }) })
      case 'image': return add(id, { component: 'AttachmentImage', attachmentId: block.attachmentId,
        alt: block.alt, caption: block.caption })
      case 'link': {
        if (!isCardLink(block.href)) return text(id, block.label)
        return add(id, { component: 'Button', child: text('label_' + id, block.label),
          action: action('openLink', block.href), variant: 'borderless' })
      }
      case 'diagram': return add(id, { component: 'TeamDiagram', diagram: block })
      case 'portrait': return add(id, { component: 'Portrait', portrait: block })
      case 'secret': {
        if (!state.settled) return add(id, { component: 'SecureCapture', field: {
          type: 'secret', key: block.key, label: block.label, help: block.help,
          destinationLabel: block.destinationLabel, delivery: block.delivery,
        } })
        const provided = state.providedSecretKeys.includes(block.key) ? secretWords.provided : secretWords.notProvided
        return recorded(id, block.label, block.delivery === 'page' ? provided + ' · ' + block.destinationLabel : provided)
      }
      case 'choice':
      case 'input': {
        const value = Object.hasOwn(state.values, block.key) ? state.values[block.key] : undefined
        if (state.settled) {
          if (block.type === 'input') return recorded(id, block.label, recordedInput(block, value))
          const answer = choiceAnswerOf(block, state.values, state.ownAnswers)
          return recorded(id, block.label, choiceAnswerText(block, answer), true)
        }
        const props = { label: block.label, value: { '@path': '/fields/' + block.key } }
        const appearance = { disabled: state.disabled, required: block.type === 'input' && block.required,
          maxLength: block.type === 'input' ? block.maxLength : undefined }
        if (block.type === 'choice' || block.input === 'select') {
          const selected = Array.isArray(value) ? value : typeof value === 'string' && value ? [value] : []
          dataModel.fields[block.key] = selected
          const choice = block.type === 'choice' ? {
            labelInTitle: block.label === frame?.title,
            descriptions: block.options.map(option => option.description),
            ownAnswer: block.allowOwnAnswer !== false ? { '@path': '/ownAnswers/' + block.key } : undefined,
            quickAnswer: state.quickChoiceKey === block.key ? action('quickAnswer', block.key) : undefined,
          } : undefined
          if (choice?.ownAnswer) dataModel.ownAnswers[block.key] =
            Object.hasOwn(state.ownAnswers, block.key) ? state.ownAnswers[block.key]! : ''
          return add(id, { ...props, component: 'ChoicePicker', options: (block.options ?? []).map(({ label, value }) =>
            ({ label, value })), variant: block.type === 'choice' && block.mode === 'multiple'
              ? 'multipleSelection' : 'mutuallyExclusive' }, { ...appearance, choice })
        }
        if (block.input === 'checkbox') {
          dataModel.fields[block.key] = value === true
          return add(id, { ...props, component: 'CheckBox' }, appearance)
        }
        dataModel.fields[block.key] = String(value ?? '')
        if (block.input === 'date') return add(id, { ...props, component: 'DateTimeInput',
          enableDate: true, enableTime: false }, appearance)
        return add(id, { ...props, component: 'TextField', placeholder: block.placeholder,
          variant: block.input === 'textarea' ? 'longText' : block.input === 'number' ? 'number' : 'shortText' }, appearance)
      }
    }
  }
  const body = group(frame ? 'blocks' : 'root', 'Column',
    state.blocks.flatMap((block, i) => state.visibleBlocks && !state.visibleBlocks.has(block)
      ? [] : [compile(block, 'key' in block ? 'field_' + block.key : 'block_' + i)]),
    { className: 'agent-card-blocks' })
  if (frame) {
    const content: string[] = []
    if (frame.message) content.push(add('cover', { component: 'Markdown', markdown: frame.message }, { className: 'agent-card-prose' }))
    const header = frame.brand ? [add('brand', { component: 'ServiceMark' })] : []
    const title = [text('title', frame.title, { tag: 'h3', className: 'agent-card-title' })]
    if (frame.status) {
      const status = text('status', frame.status.label, { tone: frame.status.tone })
      title.push(frame.status.historyLabel ? add('history', {
        component: 'Button', child: status, action: action('openHistory', 'status'), variant: 'borderless',
      }, { ariaLabel: frame.status.label + '. ' + frame.status.historyLabel, className: 'rounded-full' }) : status)
    }
    const heading = [group('title_row', 'Row', title, { className: 'agent-card-title-row' })]
    if (frame.subtitle) heading.push(text('subtitle', frame.subtitle, { tag: 'p', className: 'agent-card-subtitle' }))
    header.push(group('heading', 'Column', heading, { className: 'min-w-0 flex-1' }))
    content.push(group('header', 'Row', header, { tag: 'header', className: 'agent-card-header' }),
      group('body', 'Column', [body], { className: 'agent-card-body' }))
    if (frame.signIn) content.push(add('login', { component: 'BrowserSignIn' }))
    if (frame.error) content.push(add('error', { component: 'SubmissionError' }))
    const footer = frame.buttons.map(button => {
      const id = button.command + '_' + button.key
      const btnNode = add(id, { component: 'Button', child: text('label_' + id, button.label), action: action(button.command, button.key),
        variant: button.style === 'primary' ? 'primary' : 'default' }, { disabled: button.disabled,
        className: actionClass(button.style, frame.portrait), testId: button.command === 'openComputer'
          ? 'agent-card-open-computer' : 'agent-card-action-' + button.key })
      if (!button.caption) return btnNode
      return group('wrap_' + id, 'Column', [
        btnNode,
        text('caption_' + id, button.caption, { className: 'text-[11px] text-[color:var(--tx3)]' }),
      ], { className: 'gap-0.5' })
    })
    if (frame.receipt) footer.push(text('receipt', frame.receipt, { className: 'text-xs text-[color:var(--tx2)]',
      role: frame.announceReceipt ? 'status' : undefined }))
    content.push(group('footer', 'Row', footer, { tag: 'footer', className: 'agent-card-footer' }))
    if (frame.review) content.push(add('review', { component: 'ComputerReview' }))
    add('root', { component: 'Card', child: group('content', 'Column', content) })
  }
  return {
    surface: { version: '1.0' as const, createSurface: { surfaceId, catalogId: AGENT_CARD_CATALOG_ID,
      sendDataModel: false as const, components, dataModel } },
    nodes: new Map(components.map(node => [node.id, node])),
  }
}
export type AgentCardGraph = ReturnType<typeof createAgentCardSurface>

function isCardLink(href: string) {
  if (/[\\\u0000-\u001f\u007f]/u.test(href)) return false
  if (href.startsWith('/')) return !href.startsWith('//')
  return URL.canParse(href) && href.startsWith('https://') && new URL(href).protocol === 'https:'
}

function actionClass(style: CardButton['style'], portrait: boolean) {
  return [
    'inline-flex h-8 items-center justify-center rounded-md px-3 text-xs font-semibold',
    'disabled:cursor-not-allowed disabled:opacity-50',
    style === 'primary' ? 'bg-[var(--accent)] text-[var(--on-accent)]'
      : style === 'danger' ? 'bg-[var(--danger)] text-[var(--on-accent)]'
        : 'border border-[color:var(--sep)] bg-[var(--overlay-weak)] text-[color:var(--tx2)]',
    portrait ? 'min-h-11' : '',
  ].join(' ')
}

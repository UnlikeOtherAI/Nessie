import {
  applyNewsletterDesignerOperation, findNewsletterBlock, locateNewsletterBlock, newNewsletterBlock,
  NEWSLETTER_BLOCK_TYPES, NewsletterEmailDocumentSchema, newsletterBlocks, newsletterHtmlToMarkup,
  newsletterMarkupToHtml, type NewsletterBlock, type NewsletterBlockPlaceholders,
  type NewsletterDesignerPlace, type NewsletterEmailDocument,
} from '@nessie/schemas'
import { validateSiteAgentCapabilityInput, type SiteAgentCapabilityDefinition } from '@nessie/site-agent-browser'

const object = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object', additionalProperties: false, properties, required,
})
const ref = { type: 'string', minLength: 1, maxLength: 80 }
const text = (maxLength: number) => ({ type: 'string', maxLength })
const color = { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' }
const align = { enum: ['left', 'center', 'right'] }
const size = { enum: ['sm', 'md', 'lg'] }
const location = {
  target: ref, placement: { enum: ['before', 'after', 'inside', 'first'] }, side: { enum: ['left', 'middle', 'right'] },
}
const changes = object({ align, size, height: size, text: text(300), level: { enum: ['h1', 'h2'] },
  label: text(120), url: text(2000), alt: text(300), link: text(2000), width: { enum: ['full', 'half'] },
  layout: { enum: ['equal', 'wideLeft', 'wideRight', 'thirds'] }, background: color, markup: text(12_000),
})
const schemas = {
  inspect: object({}),
  select: object({ observation: ref, block: ref }, ['observation', 'block']),
  edit: object({ observation: ref, block: ref, changes: { ...changes, minProperties: 1 } },
    ['observation', 'block', 'changes']),
  order: object({ observation: ref, block: ref, ...location }, ['observation', 'block', 'placement']),
  insert: object({ observation: ref, type: { enum: [...NEWSLETTER_BLOCK_TYPES] }, ...location },
    ['observation', 'type', 'placement']),
  remove: object({ observation: ref, block: ref }, ['observation', 'block']),
  style: object({ observation: ref, changes: { ...object({ accentColor: color, backgroundColor: color,
    textColor: color, fontFamily: text(120) }), minProperties: 1 } }, ['observation', 'changes']),
}
const held = new Set(['id', 'blocks', 'left', 'middle', 'right', 'pictureId'])
// Only values represented by the preview are read. Link targets, picture alt
// drafts and other fields absent from the preview remain in their UI owner.
const previewFields: Record<NewsletterBlock['type'], readonly string[]> = {
  Logo: ['align', 'size'], Heading: ['align', 'level', 'text'], Text: [], Picture: ['align', 'width'],
  Button: ['align', 'label'], Columns: ['layout'], Section: ['background'], Divider: [], Spacer: ['height'],
}
class Refusal extends Error { constructor(readonly code: string) { super(code) } }
const refuse = (code: string): never => { throw new Refusal(code) }

export type NewsletterVisibleBlock = { id: string; geometry: string }
export type NewsletterAgentOwner = {
  available: () => boolean
  canEdit: () => boolean
  editing: () => boolean
  read: () => NewsletterEmailDocument
  visible: () => NewsletterVisibleBlock[]
  selected: () => string | null
  select: (id: string | null) => boolean | Promise<boolean>
  permitted: (action: 'edit' | 'drag' | 'delete' | 'insert', block?: NewsletterBlock) => boolean
  apply: (document: NewsletterEmailDocument) => void | Promise<void>
  placeholders: NewsletterBlockPlaceholders
  saveState: () => string
}
type Observation = { id: string; version: string; blocks: Map<string, string> }

/** Only explicitly published preview blocks become references; document data never becomes an index. */
export const createNewsletterSiteAgentCapabilities = (owner: NewsletterAgentOwner): SiteAgentCapabilityDefinition[] => {
  let observed: Observation | null = null
  const version = () => JSON.stringify([owner.read(), owner.selected(), owner.visible(), owner.saveState()])
  const ready = (write = false) => {
    if (!owner.available()) refuse('newsletter_unavailable')
    if (owner.editing()) refuse('newsletter_edit_in_progress')
    if (write && !owner.canEdit()) refuse('newsletter_read_only')
  }
  const lease = (input: Record<string, unknown>) => {
    if (!observed || input.observation !== observed.id || observed.version !== version()) {
      refuse('newsletter_observation_expired')
    }
    return observed!
  }
  const blockOf = (input: Record<string, unknown>, key = 'block') => {
    const id = lease(input).blocks.get(String(input[key]))
    const block = id ? findNewsletterBlock(owner.read(), id) : null
    if (!block || !owner.visible().some((entry) => entry.id === id)) refuse('newsletter_block_not_observed')
    return block!
  }
  const complete = (block: NewsletterBlock) => {
    const visible = new Set(owner.visible().map((entry) => entry.id))
    const document = { ...owner.read(), content: [block] }
    if (newsletterBlocks(document).some((entry) => !visible.has(entry.props.id))) {
      refuse('newsletter_children_not_visible')
    }
  }
  const selected = (block: NewsletterBlock) => {
    if (owner.selected() !== block.props.id) refuse('newsletter_select_block_first')
  }
  const permitted = (action: 'edit' | 'drag' | 'delete' | 'insert', block?: NewsletterBlock) => {
    if (!owner.permitted(action, block)) refuse('newsletter_operation_not_permitted')
  }
  const place = (input: Record<string, unknown>): NewsletterDesignerPlace => {
    if (input.placement === 'first') {
      if (input.target || input.side || owner.read().content.length) refuse('newsletter_visible_target_required')
      return { at: 'end' }
    }
    const target = blockOf(input, 'target')
    if (input.placement !== 'inside') {
      if (input.side) refuse('newsletter_invalid_destination')
      return input.placement === 'before' ? { before: target.props.id } : { after: target.props.id }
    }
    complete(target)
    if (target.type !== 'Section' && target.type !== 'Columns') refuse('newsletter_invalid_destination')
    if (target.type === 'Section' && input.side) refuse('newsletter_invalid_destination')
    return { into: { block: target.props.id,
      ...(input.side ? { side: input.side as 'left' | 'middle' | 'right' } : {}) } }
  }
  const apply = async (operation: Parameters<typeof applyNewsletterDesignerOperation>[1]) => {
    const result = applyNewsletterDesignerOperation({ document: owner.read(), subject: '', previewText: '' }, operation)
    if (!result.ok || !NewsletterEmailDocumentSchema.safeParse(result.state.document).success) {
      refuse('newsletter_invalid_change')
    }
    observed = null
    await owner.apply(result.ok ? result.state.document : owner.read())
    return { status: 'applied_locally', persisted: false }
  }
  const definition = (name: keyof typeof schemas, description: string, write: boolean,
    execute: (input: Record<string, unknown>) => unknown): SiteAgentCapabilityDefinition => ({
    name: `newsletter_${name}`, description, inputSchema: schemas[name],
    annotations: { readOnlyHint: !write, untrustedContentHint: true, consequentialHint: write },
    execute: async (input, { signal }) => {
      try {
        if (signal.aborted) refuse('newsletter_cancelled')
        if (!validateSiteAgentCapabilityInput(schemas[name], input)) refuse('newsletter_invalid_arguments')
        ready(write)
        if (name !== 'inspect') lease(input)
        return await execute(input)
      } catch (error) {
        if (error instanceof Refusal) return { status: 'refused', reason: error.code }
        throw error
      }
    },
  })
  return [
    definition('inspect', 'Inspect only visible email preview blocks and their editable settings. References expire '
      + 'when the email, selection or visible preview changes. Picture choice uses the existing picker.', false, () => {
      const document = owner.read()
      const blocks = new Map<string, string>()
      let budget = 10_000
      const inventory = owner.visible().slice(0, 40).flatMap(({ id }) => {
        const block = findNewsletterBlock(document, id)
        if (!block) return []
        const props = Object.fromEntries(Object.entries(block.props)
          .filter(([key]) => previewFields[block.type].includes(key)))
        if (block.type === 'Text') props.markup = newsletterHtmlToMarkup(block.props.html)
        const bounded = Object.fromEntries(Object.entries(props).map(([key, value]) => [key,
          typeof value === 'string' ? value.slice(0, 1200) : value]))
        const cost = new TextEncoder().encode(JSON.stringify(bounded)).length
        if (cost > budget) return []
        budget -= cost
        const ref = crypto.randomUUID()
        blocks.set(ref, id)
        return [{ ref, type: block.type, selected: owner.selected() === id, props: bounded,
          editableFields: Object.keys(block.props).filter((key) => !held.has(key))
            .map((key) => key === 'html' ? 'markup' : key),
          truncated: JSON.stringify(props) !== JSON.stringify(bounded) }]
      })
      const withLocations = inventory.map((entry) => {
        const at = locateNewsletterBlock(document, blocks.get(entry.ref)!)!
        const parent = at.slot.container === 'root' ? null
          : [...blocks].find(([, id]) => 'id' in at.slot && id === at.slot.id)?.[0] ?? null
        return { ...entry, location: { index: at.index, container: at.slot.container, parent,
          ...(at.slot.container === 'column' ? { side: at.slot.side } : {}) } }
      })
      observed = { id: crypto.randomUUID(), version: version(), blocks }
      return { observation: observed.id, blocks: withLocations, canEdit: owner.canEdit(), saveState: owner.saveState(),
        style: document.root.props, empty: document.content.length === 0,
        truncated: owner.visible().length > inventory.length }
    }),
    definition('select', 'Select an observed visible email block through the builder.', false, async (input) => {
      const block = blockOf(input)
      if (!await owner.select(block.props.id)) refuse('newsletter_block_unavailable')
      observed = null
      return { status: 'selected' }
    }),
    definition('edit', 'Edit the selected visible block. Use markup for rich text; raw HTML, picture IDs and held '
      + 'children are unavailable. The normal autosave owns persistence.', true, (input) => {
      const block = blockOf(input)
      selected(block)
      permitted('edit', block)
      const changes = input.changes as Record<string, unknown>
      const allowed = new Set(Object.keys(block.props).filter((key) => !held.has(key) && key !== 'html'))
      if (block.type === 'Text') allowed.add('markup')
      if (Object.keys(changes).some((key) => !allowed.has(key))) refuse('newsletter_invalid_change')
      if (block.type === 'Columns' && changes.layout !== undefined) complete(block)
      const { markup, ...props } = changes
      if (typeof markup === 'string') props.html = newsletterMarkupToHtml(markup)
      return apply({ op: 'update', id: block.props.id, props })
    }),
    definition('order', 'Move the selected visible block before, after or inside an observed visible block. '
      + 'All carried children must be visible.', true, (input) => {
      const block = blockOf(input)
      selected(block)
      permitted('drag', block)
      complete(block)
      const destination = place(input)
      const targetId = 'into' in destination ? destination.into.block
        : 'before' in destination ? destination.before : 'after' in destination ? destination.after : null
      if (targetId && newsletterBlocks({ ...owner.read(), content: [block] })
        .some((entry) => entry.props.id === targetId)) refuse('newsletter_invalid_destination')
      return apply({ op: 'move', id: block.props.id, place: destination })
    }),
    definition('insert', 'Insert a new block beside or inside an observed visible block. Use first only for an '
      + 'empty email. The builder assigns its ID and default text.', true, (input) => {
      permitted('insert')
      const destination = place(input)
      const block = newNewsletterBlock(input.type as NewsletterBlock['type'], owner.placeholders)
      permitted('insert', block)
      return apply({ op: 'insert', block, place: destination })
    }),
    definition('remove', 'Remove the selected visible block only when all its children are visible.', true, (input) => {
      const block = blockOf(input)
      selected(block)
      permitted('delete', block)
      complete(block)
      return apply({ op: 'remove', id: block.props.id })
    }),
    definition('style', 'Edit the open email style through the builder. Fonts must belong to its font catalogue; '
      + 'the normal autosave owns persistence.', true, (input) => {
      permitted('edit')
      return apply({ op: 'style', style: input.changes as Partial<NewsletterEmailDocument['root']['props']> })
    }),
  ]
}

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  NEWSLETTER_BLOCK_TYPES, emptyNewsletterDocument, findNewsletterBlock, newNewsletterBlock, newsletterBlocks,
  type NewsletterBlock,
} from '@nessie/schemas'
import {
  createNewsletterSiteAgentCapabilities, type NewsletterAgentOwner,
} from '../src/components/features/comms/newsletter/builder/newsletter-site-agent'

const placeholders = { heading: 'Visible heading', button: 'Open details', text: 'Visible text', answer: 'Answer',
  caption: 'Caption', label: 'Label', month: 'May', name: 'Name', question: 'Question?', role: 'Role' }
type Inventory = { observation: string; blocks: Array<{ ref: string; type: string; props: Record<string, unknown> }> }
const setup = () => {
  const heading = newNewsletterBlock('Heading', placeholders)
  const text = newNewsletterBlock('Text', placeholders)
  const hidden = newNewsletterBlock('Heading', { ...placeholders, heading: 'OFFSCREEN_PRIVATE_SENTINEL' })
  const document = { ...emptyNewsletterDocument(), content: [heading, text, hidden] }
  const state = { document, selected: null as string | null, visible: [heading.props.id, text.props.id],
    geometry: 'visible', canEdit: true, available: true, editing: false, permission: true, applied: 0, save: 'saved',
    duplicated: [] as string[] }
  const owner: NewsletterAgentOwner = {
    available: () => state.available, canEdit: () => state.canEdit, editing: () => state.editing,
    read: () => state.document,
    visible: () => state.visible.map((id) => ({ id, geometry: state.geometry })),
    selected: () => state.selected, select: (id) => { state.selected = id; return true },
    permitted: () => state.permission,
    apply: (next) => { state.document = next; state.applied += 1 }, placeholders, saveState: () => state.save,
    duplicate: (id) => { state.duplicated.push(id); return true },
  }
  const definitions = createNewsletterSiteAgentCapabilities(owner)
  const invoke = async (name: string, input: Record<string, unknown> = {}, signal = new AbortController().signal) =>
    await definitions.find((definition) => definition.name === `newsletter_${name}`)!
      .execute(input, { signal }) as Record<string, unknown>
  const observe = async () => await invoke('inspect') as unknown as Inventory
  const select = async (type = 'Heading') => {
    const inventory = await observe()
    const block = inventory.blocks.find((entry) => entry.type === type)!
    assert.equal((await invoke('select', { observation: inventory.observation, block: block.ref })).status, 'selected')
    return observe()
  }
  return { state, owner, definitions, invoke, observe, select, heading, text, hidden }
}

test('newsletter metadata is generic and inspection excludes unrendered IDs, held children and pictures', async () => {
  const fixture = setup()
  const result = await fixture.observe()
  assert.equal(result.blocks.length, 2)
  assert.equal(result.blocks[0]!.props.text, 'Visible heading')
  for (const value of ['OFFSCREEN_PRIVATE_SENTINEL', fixture.hidden.props.id, fixture.heading.props.id]) {
    assert.equal(JSON.stringify(result).includes(value), false)
    assert.equal(JSON.stringify(fixture.definitions).includes(value), false)
  }
  assert.equal(JSON.stringify(fixture.definitions).includes('Visible heading'), false)
  assert.notEqual(result.blocks[0]!.ref, fixture.heading.props.id)
  const button = newNewsletterBlock('Button', placeholders)
  if (button.type === 'Button') button.props.url = 'https://example.invalid/PRIVATE_LINK_DRAFT'
  fixture.state.document.content.push(button)
  fixture.state.visible.push(button.props.id)
  assert.equal(JSON.stringify(await fixture.observe()).includes('PRIVATE_LINK_DRAFT'), false)
})

test('newsletter edits require visible selection and apply safe multilingual rich text through the owner', async () => {
  const fixture = setup()
  let inventory = await fixture.observe()
  const args = { observation: inventory.observation, block: inventory.blocks[0]!.ref, changes: { text: 'Čau, opravený!' } }
  assert.equal((await fixture.invoke('edit', args)).reason, 'newsletter_select_block_first')
  inventory = await fixture.select()
  assert.deepEqual(await fixture.invoke('edit', { ...args, observation: inventory.observation,
    block: inventory.blocks[0]!.ref }), { status: 'applied_locally', persisted: false })
  const heading = findNewsletterBlock(fixture.state.document, fixture.heading.props.id)
  assert.equal(heading?.type === 'Heading' ? heading.props.text : null, 'Čau, opravený!')
  inventory = await fixture.select('Text')
  const block = inventory.blocks.find((entry) => entry.type === 'Text')!
  await fixture.invoke('edit', { observation: inventory.observation, block: block.ref,
    changes: { markup: '**Salut** <img src=x onerror=alert(1)> [unsafe](javascript:alert)' } })
  const text = findNewsletterBlock(fixture.state.document, fixture.text.props.id)
  assert.equal(text?.type, 'Text')
  if (text?.type === 'Text') {
    assert.ok(text.props.html.includes('<strong>Salut</strong>'))
    assert.equal(text.props.html.includes('<img'), false)
    assert.equal(text.props.html.includes('href="javascript:'), false)
  }
  assert.equal(fixture.state.applied, 2)
})

test('newsletter schemas reject arbitrary data, cross-type fields, raw HTML and unseen references before mutation', async () => {
  const fixture = setup()
  const inventory = await fixture.select()
  const base = { observation: inventory.observation, block: inventory.blocks[0]!.ref }
  for (const changes of [{ html: '<script>bad</script>' }, { id: 'different' }, { blocks: [] },
    { pictureId: '78000000-0000-4000-8000-000000000023' }, { markup: 'Wrong field' }, { level: 'h4' }, { label: 'A Button setting' },
    { text: 'x'.repeat(301) }, { __proto__: { text: 'Injected' } }]) {
    assert.equal((await fixture.invoke('edit', { ...base, changes })).status, 'refused')
  }
  assert.equal((await fixture.invoke('edit', { ...base, block: fixture.hidden.props.id,
    changes: { text: 'No' } })).reason, 'newsletter_block_not_observed')
  assert.equal((await fixture.invoke('inspect', { extra: true })).reason, 'newsletter_invalid_arguments')
  assert.equal(fixture.state.applied, 0)
})

test('newsletter observations expire on visible geometry, selection, document and save-state changes', async () => {
  for (const change of ['geometry', 'selected', 'document', 'save'] as const) {
    const fixture = setup()
    const inventory = await fixture.select()
    if (change === 'geometry') fixture.state.geometry = 'scrolled'
    if (change === 'selected') fixture.state.selected = fixture.text.props.id
    if (change === 'document') fixture.state.document = { ...fixture.state.document, content: [fixture.heading] }
    if (change === 'save') fixture.state.save = 'pending'
    assert.equal((await fixture.invoke('edit', { observation: inventory.observation, block: inventory.blocks[0]!.ref,
      changes: { text: 'No' } })).reason, 'newsletter_observation_expired')
    assert.equal(fixture.state.applied, 0)
  }
})

test('newsletter disposal, readonly, active drafts, permissions and cancellation fence held callbacks', async () => {
  for (const flag of ['available', 'canEdit', 'editing', 'permission', 'cancelled']) {
    const fixture = setup()
    const inventory = await fixture.select()
    if (flag === 'available') fixture.state.available = false
    if (flag === 'canEdit') fixture.state.canEdit = false
    if (flag === 'editing') fixture.state.editing = true
    if (flag === 'permission') fixture.state.permission = false
    const controller = new AbortController()
    if (flag === 'cancelled') controller.abort()
    assert.equal((await fixture.invoke('edit', { observation: inventory.observation, block: inventory.blocks[0]!.ref,
      changes: { text: 'No' } }, controller.signal)).status, 'refused')
    assert.equal(fixture.state.applied, 0)
  }
})

test('newsletter ordering, insertion, removal and style use the shared document operations and one-use observations', async () => {
  const fixture = setup()
  let inventory = await fixture.select()
  let heading = inventory.blocks.find((entry) => entry.type === 'Heading')!
  const text = inventory.blocks.find((entry) => entry.type === 'Text')!
  assert.equal((await fixture.invoke('order', { observation: inventory.observation, block: heading.ref,
    target: text.ref, placement: 'after' })).status, 'applied_locally')
  assert.equal(fixture.state.document.content[1]!.props.id, fixture.heading.props.id)
  assert.equal((await fixture.invoke('remove', { observation: inventory.observation, block: heading.ref })).reason,
    'newsletter_observation_expired')
  inventory = await fixture.observe()
  heading = inventory.blocks.find((entry) => entry.type === 'Heading')!
  await fixture.invoke('insert', { observation: inventory.observation, type: 'Divider', target: heading.ref,
    placement: 'before' })
  assert.equal(fixture.state.document.content[1]!.type, 'Divider')
  inventory = await fixture.observe()
  heading = inventory.blocks.find((entry) => entry.type === 'Heading')!
  assert.equal((await fixture.invoke('remove', { observation: inventory.observation, block: heading.ref })).status,
    'applied_locally')
  inventory = await fixture.observe()
  assert.equal((await fixture.invoke('style', { observation: inventory.observation,
    changes: { accentColor: '#123456' } })).status, 'applied_locally')
  assert.equal(fixture.state.document.root.props.accentColor, '#123456')
  inventory = await fixture.observe()
  assert.equal((await fixture.invoke('style', { observation: inventory.observation,
    changes: { fontFamily: 'Not a registered font' } })).reason, 'newsletter_invalid_change')
})

test('newsletter containers move and go with the children the outline names, never into their own descendants',
  async () => {
    const fixture = setup()
    const section = newNewsletterBlock('Section', placeholders)
    assert.equal(section.type, 'Section')
    if (section.type !== 'Section') return
    section.props.blocks = [fixture.heading as Extract<NewsletterBlock, { type: 'Heading' }>]
    fixture.state.document.content = [section, fixture.text]
    fixture.state.visible = [section.props.id, fixture.text.props.id]
    fixture.state.selected = section.props.id
    let inventory = await fixture.observe()
    // The held heading is outlined, by its kind and place, but its words are not read.
    assert.equal(JSON.stringify(inventory).includes('Visible heading'), false)
    const outlined = (inventory as unknown as { outline: Array<{ ref: string; type: string; parent: string | null }> })
      .outline
    const block = inventory.blocks.find((entry) => entry.type === 'Section')!
    const child = outlined.find((entry) => entry.type === 'Heading')!
    assert.equal(child.parent, block.ref)
    assert.equal((await fixture.invoke('order', { observation: inventory.observation, block: block.ref,
      target: child.ref, placement: 'before' })).reason, 'newsletter_invalid_destination')
    assert.equal(fixture.state.applied, 0)
    inventory = await fixture.observe()
    assert.equal((await fixture.invoke('remove', { observation: inventory.observation,
      block: inventory.blocks.find((entry) => entry.type === 'Section')!.ref })).status, 'applied_locally')
    assert.equal(findNewsletterBlock(fixture.state.document, fixture.heading.props.id), null)
  })

test('an outlined block out of view is selected to be read, then edited', async () => {
  const fixture = setup()
  type Outlined = Inventory & { outline: Array<{ ref: string; type: string; read?: boolean }> }
  let inventory = await fixture.observe() as Outlined
  assert.equal(inventory.outline.length, 3)
  const unseen = inventory.outline.find((entry) => !entry.read)!
  assert.equal(unseen.type, 'Heading')
  assert.equal(JSON.stringify(inventory).includes('OFFSCREEN_PRIVATE_SENTINEL'), false)
  assert.equal((await fixture.invoke('edit', { observation: inventory.observation, block: unseen.ref,
    changes: { text: 'No' } })).reason, 'newsletter_select_to_read_first')
  assert.equal((await fixture.invoke('select', { observation: inventory.observation, block: unseen.ref })).status,
    'selected')
  assert.equal(fixture.state.selected, fixture.hidden.props.id)
  // The builder scrolled it into the preview.
  fixture.state.visible = [fixture.hidden.props.id]
  inventory = await fixture.observe() as typeof inventory
  const shown = inventory.blocks.find((entry) => entry.type === 'Heading')!
  assert.equal(shown.props.text, 'OFFSCREEN_PRIVATE_SENTINEL')
  assert.equal((await fixture.invoke('edit', { observation: inventory.observation, block: shown.ref,
    changes: { text: 'Found' } })).status, 'applied_locally')
})

test('duplicate is the selected block\'s Duplicate button, for a read block only', async () => {
  const fixture = setup()
  let inventory = await fixture.observe()
  const heading = inventory.blocks.find((entry) => entry.type === 'Heading')!
  assert.equal((await fixture.invoke('duplicate', { observation: inventory.observation, block: heading.ref })).reason,
    'newsletter_select_block_first')
  inventory = await fixture.select()
  fixture.state.permission = false
  assert.equal((await fixture.invoke('duplicate', { observation: inventory.observation,
    block: inventory.blocks[0]!.ref })).reason, 'newsletter_operation_not_permitted')
  fixture.state.permission = true
  assert.deepEqual(await fixture.invoke('duplicate', { observation: inventory.observation,
    block: inventory.blocks[0]!.ref }), { status: 'applied_locally', persisted: false })
  assert.deepEqual(fixture.state.duplicated, [fixture.heading.props.id])
})

test('a Text edit keeps its alignment, sets it when asked, and markup carries underline and struck words both ways',
  async () => {
    const fixture = setup()
    if (fixture.text.type !== 'Text') return
    fixture.text.props.html = '<p style="text-align: center">Centred words</p>'
    let inventory = await fixture.select('Text')
    let text = inventory.blocks.find((entry) => entry.type === 'Text')!
    assert.equal(text.props.align, 'center')
    assert.ok((text as unknown as { editableFields: string[] }).editableFields.includes('align'))
    assert.equal((await fixture.invoke('edit', { observation: inventory.observation, block: text.ref,
      changes: { markup: 'New __under__ and ~~gone~~ words' } })).status, 'applied_locally')
    const html = () => {
      const found = findNewsletterBlock(fixture.state.document, fixture.text.props.id)
      return found?.type === 'Text' ? found.props.html : ''
    }
    assert.ok(html().includes('text-align: center'), html())
    assert.ok(html().includes('<u>under</u>') && html().includes('<s>gone</s>'), html())
    inventory = await fixture.observe()
    text = inventory.blocks.find((entry) => entry.type === 'Text')!
    assert.equal(text.props.markup, 'New __under__ and ~~gone~~ words')
    assert.equal((await fixture.invoke('edit', { observation: inventory.observation, block: text.ref,
      changes: { align: 'right' } })).status, 'applied_locally')
    assert.ok(html().includes('text-align: right') && html().includes('<u>under</u>'), html())
  })

test('the style\'s heading font, email colour and button corners go back to their defaults with null', async () => {
  const fixture = setup()
  fixture.state.document.root.props = { ...fixture.state.document.root.props, buttonShape: 'pill', cardColor: '#fafafa',
    headingFontFamily: fixture.state.document.root.props.fontFamily }
  const inventory = await fixture.observe()
  assert.equal((await fixture.invoke('style', { observation: inventory.observation,
    changes: { buttonShape: null, cardColor: null, headingFontFamily: null } })).status, 'applied_locally')
  const style = fixture.state.document.root.props
  assert.equal('buttonShape' in style || 'cardColor' in style || 'headingFontFamily' in style, false)
})

test('newsletter inspection bounds content and reports truncation without altering the document', async () => {
  const fixture = setup()
  fixture.text.type === 'Text' && (fixture.text.props.html = `<p>${'Private visible text '.repeat(800)}</p>`)
  const inventory = await fixture.observe()
  const text = inventory.blocks.find((entry) => entry.type === 'Text')!
  assert.equal(String(text.props.markup).length, 1200)
  assert.equal((text as unknown as { truncated: boolean }).truncated, true)
  assert.ok(new TextEncoder().encode(JSON.stringify(inventory)).length < 15_000)
  assert.equal(fixture.state.applied, 0)
})

test('an empty newsletter can start through the owner, while nested placement and component permissions stay enforced',
  async () => {
    const fixture = setup()
    fixture.state.document = emptyNewsletterDocument()
    fixture.state.visible = []
    let inventory = await fixture.observe()
    assert.equal((await fixture.invoke('insert', { observation: inventory.observation, type: 'Heading',
      placement: 'first' })).status, 'applied_locally')
    assert.equal(fixture.state.document.content[0]!.type, 'Heading')
    inventory = await fixture.observe()
    assert.equal((await fixture.invoke('insert', { observation: inventory.observation, type: 'Heading',
      placement: 'first' })).reason, 'newsletter_visible_target_required')
    const columns = newNewsletterBlock('Columns', placeholders)
    fixture.state.document.content = [columns]
    fixture.state.visible = [columns.props.id]
    inventory = await fixture.observe()
    const args = { observation: inventory.observation, placement: 'inside', target: inventory.blocks[0]!.ref, side: 'left' }
    for (const type of ['Columns', 'Section']) {
      assert.equal((await fixture.invoke('insert', { ...args, type })).reason, 'newsletter_invalid_change')
    }
    fixture.owner.permitted = (_action, block) => block?.type !== 'Heading'
    assert.equal((await fixture.invoke('insert', { ...args, type: 'Heading' })).reason,
      'newsletter_operation_not_permitted')
    assert.equal(fixture.state.applied, 1)
  })

test('every kind can be inserted, a Card and a fourth column take blocks, and lists are edited by their words',
  async () => {
    const fixture = setup()
    for (const type of NEWSLETTER_BLOCK_TYPES) {
      const inventory = await fixture.observe()
      const last = inventory.blocks.at(-1)!
      const result = await fixture.invoke('insert', { observation: inventory.observation, type, target: last.ref,
        placement: 'after' })
      assert.equal(result.status, 'applied_locally', `${type}: ${JSON.stringify(result)}`)
      fixture.state.visible = newsletterBlocks(fixture.state.document).map((entry) => entry.props.id)
    }
    assert.equal(fixture.state.document.content.length, 3 + NEWSLETTER_BLOCK_TYPES.length)
    // One block in view at a time, so the inventory's size budget never decides what this test can see.
    const only = (type: string) => {
      const found = fixture.state.document.content.find((entry) => entry.type === type)!
      fixture.state.visible = newsletterBlocks({ ...fixture.state.document, content: [found] })
        .map((entry) => entry.props.id)
      return found
    }
    only('Card')
    let inventory = await fixture.observe()
    const card = inventory.blocks.find((entry) => entry.type === 'Card')!
    assert.equal((await fixture.invoke('insert', { observation: inventory.observation, type: 'Stat', target: card.ref,
      placement: 'inside' })).status, 'applied_locally')
    only('Card')
    inventory = await fixture.observe()
    assert.equal((await fixture.invoke('insert', { observation: inventory.observation, type: 'Columns',
      target: inventory.blocks.find((entry) => entry.type === 'Card')!.ref, placement: 'inside' })).reason,
    'newsletter_invalid_change')
    const columns = only('Columns')
    fixture.state.selected = columns.props.id
    inventory = await fixture.observe()
    let block = inventory.blocks.find((entry) => entry.type === 'Columns')!
    assert.equal((await fixture.invoke('edit', { observation: inventory.observation, block: block.ref,
      changes: { layout: 'quarters', phone: 'pair', valign: 'middle' } })).status, 'applied_locally')
    inventory = await fixture.observe()
    block = inventory.blocks.find((entry) => entry.type === 'Columns')!
    assert.equal((await fixture.invoke('insert', { observation: inventory.observation, type: 'Badge', target: block.ref,
      placement: 'inside', side: 'middleRight' })).status, 'applied_locally')
    const placed = findNewsletterBlock(fixture.state.document, columns.props.id)
    assert.equal(placed?.type === 'Columns' ? placed.props.middleRight[0]?.type : null, 'Badge')
    const steps = only('Steps')
    fixture.state.selected = steps.props.id
    inventory = await fixture.observe()
    block = inventory.blocks.find((entry) => entry.type === 'Steps')!
    assert.ok((block as unknown as { editableFields: string[] }).editableFields.includes('items'))
    assert.equal((await fixture.invoke('edit', { observation: inventory.observation, block: block.ref,
      changes: { items: [{ title: 'Erst', text: 'Dann' }], marker: 'check' } })).status, 'applied_locally')
    const edited = findNewsletterBlock(fixture.state.document, steps.props.id)
    assert.deepEqual(edited?.type === 'Steps' ? edited.props.items : null, [{ title: 'Erst', text: 'Dann' }])
    inventory = await fixture.observe()
    block = inventory.blocks.find((entry) => entry.type === 'Steps')!
    assert.equal((await fixture.invoke('edit', { observation: inventory.observation, block: block.ref,
      changes: { stars: 3 } })).reason, 'newsletter_invalid_change')
  })

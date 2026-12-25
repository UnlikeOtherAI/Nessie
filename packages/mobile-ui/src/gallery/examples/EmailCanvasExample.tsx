import { useState } from 'react'
import { View } from 'react-native'
import { NessieEmailCanvas, NessieEmailThumbnail } from '../../screens/NessieEmailCanvas'
import type { NessieEmailBlock, NessieEmailNode } from '../../screens/emailCanvas'
import { space } from '../../theme/tokens.generated'
import { emailSample } from '../emailSample'
import { noop } from '../furniture'

const labels = {
  add: 'Add block', addAbove: 'Add above', addBelow: 'Add below', empty: 'Nothing in it yet',
  name: (type: string) => type,
}

const saying = (words: string) => (node: NessieEmailNode): NessieEmailNode => {
  if (node.kind === 'text') return { ...node, paragraphs: [{ before: 0, indent: 0, runs: [{ text: words }] }] }
  return node.kind === 'button' ? { ...node, label: words } : node
}

/** An email being written: tap a block, type over the heading, or add after it. */
export function EmailCanvasExample() {
  const [page, setPage] = useState(emailSample)
  const [selection, onSelect] = useState<string | null>('title')
  const change = (id: string, next: (block: NessieEmailBlock) => NessieEmailBlock[]) =>
    setPage((old) => ({ ...old, blocks: old.blocks.flatMap((block) => (block.id === id ? next(block) : [block])) }))
  return (
    <NessieEmailCanvas page={page} width="phone" editor={{
      selection, labels, onSelect, onAdd: noop,
      onType: (id, _field, words) => change(id, (block) => [{ ...block, nodes: block.nodes.map(saying(words)) }]),
      actions: (id) => [{ label: 'Remove', onPress: () => change(id, () => []) }],
    }} />
  )
}

/** Designs in a chooser, one of them still being read. */
export function EmailThumbnailExample() {
  return (
    <View style={{ flexDirection: 'row', gap: space.s12 }}>
      <NessieEmailThumbnail page={emailSample} width={150} height={188} label="The spring list" />
      <NessieEmailThumbnail page={null} width={150} height={188} label="Still being read" />
    </View>
  )
}

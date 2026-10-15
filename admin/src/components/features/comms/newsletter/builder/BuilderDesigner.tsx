import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useGetPuck, type Data } from '@puckeditor/core'
import { NewsletterEmailDocumentSchema, type NewsletterEmailDocument } from '@nessie/schemas'

import { NewsletterDesignerChat } from '../email-builder/NewsletterDesignerChat'
import { useNewsletterPictures } from './pictures'

export type BuilderMeta = { previewText: string; subject: string }

/**
 * The newsletter designer, given the canvas: what it reads is the email as it
 * is in Puck now, and what it changes goes in through Puck's own `setData`,
 * so each of its edits is one step of the builder's undo and is saved like
 * any other change.
 */
export const BuilderDesigner = ({ campaignName, meta, onClose, onMeta }: {
  campaignName: string
  meta: BuilderMeta
  onClose: () => void
  /** The subject or preview text the designer rewrote; the builder stores it on the campaign. */
  onMeta: (patch: Partial<BuilderMeta>) => void
}) => {
  const getPuck = useGetPuck()
  const { pictures } = useNewsletterPictures()
  // The designer tells "the canvas has changed" by identity, so the same Puck data answers the same email.
  const read = useRef<{ email: NewsletterEmailDocument; from: Data } | null>(null)
  const getDocument = useCallback((): NewsletterEmailDocument => {
    const from = getPuck().appState.data
    if (read.current?.from !== from) read.current = { email: NewsletterEmailDocumentSchema.parse(from), from }
    return read.current.email
  }, [getPuck])
  const applyDocument = useCallback((next: NewsletterEmailDocument) => {
    // The stored document is Puck's data by contract; Puck's own type for it is the looser of the two.
    getPuck().dispatch({ data: next as Data, type: 'setData' })
  }, [getPuck])
  const latestMeta = useRef(meta)
  useEffect(() => { latestMeta.current = meta }, [meta])
  const getMeta = useCallback(() => latestMeta.current, [])
  const placeable = useMemo(() => pictures.map(({ id, name }) => ({ id, name })), [pictures])
  return (
    <NewsletterDesignerChat
      applyDocument={applyDocument}
      applyMeta={onMeta}
      campaignName={campaignName}
      getDocument={getDocument}
      getMeta={getMeta}
      onClose={onClose}
      pictures={placeable}
    />
  )
}

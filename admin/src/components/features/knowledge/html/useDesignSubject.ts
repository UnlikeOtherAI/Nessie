import { useCallback, useMemo, useRef, useState } from 'react'
import { DESIGN_PICTURES_MAX, type DesignTarget } from '@nessie/schemas'
import { useUploadFileNode } from '../../../../facades/knowledge/file-hooks'
import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import { freePictureName, pictureForWeb } from '../../../../lib/design-picture'

export type DesignPicture = { id: number; name: string; state: 'failed' | 'ready' | 'saving' }

/**
 * What the next message to the designer is about, beside its words: the
 * element the person pointed at, and pictures they added. A picture is saved
 * in the page's own folder, which is where the page can show it from.
 */
export const useDesignSubject = (page: KnowledgePageRecord, pages: KnowledgePageRecord[]) => {
  const [chosen, setChosen] = useState<{ target: DesignTarget; widen: (() => void) | null } | null>(null)
  const [pictures, setPictures] = useState<DesignPicture[]>([])
  const upload = useUploadFileNode(page.spaceId, page.parentPageId)
  const nextId = useRef(0)
  const named = useRef(new Set<string>())

  const { mutateAsync } = upload
  const addPictures = useCallback((files: File[]) => {
    const taken = new Set([...named.current, ...pages.filter((item) => item.parentPageId === page.parentPageId)
      .map((item) => item.title)])
    for (const original of files.filter((file) => file.type.startsWith('image/')).slice(0, DESIGN_PICTURES_MAX)) {
      nextId.current += 1
      const id = nextId.current
      const settle = (change: Partial<DesignPicture>) => setPictures((now) =>
        now.map((picture) => (picture.id === id ? { ...picture, ...change } : picture)))
      setPictures((now) => [...now, { id, name: original.name, state: 'saving' as const }].slice(-DESIGN_PICTURES_MAX))
      void (async () => {
        const file = await pictureForWeb(original)
        const name = freePictureName(file.name, taken)
        taken.add(name)
        named.current.add(name)
        settle({ name })
        await mutateAsync({ file: new File([file], name, { type: file.type }) })
        settle({ state: 'ready' })
      })().catch(() => settle({ state: 'failed' }))
    }
  }, [mutateAsync, page.parentPageId, pages])
  const removePicture = useCallback((id: number) => {
    setPictures((now) => now.filter((picture) => picture.id !== id))
  }, [])
  const setTarget = useCallback((target: DesignTarget, widen: (() => void) | null) => {
    setChosen({ target, widen })
  }, [])
  const clearTarget = useCallback(() => setChosen(null), [])
  const clear = useCallback(() => {
    setChosen(null)
    setPictures((now) => now.filter((picture) => picture.state === 'saving'))
  }, [])

  return useMemo(() => {
    const target = chosen?.target ?? null
    const ready = pictures.filter((picture) => picture.state === 'ready').map((picture) => picture.name)
    return {
      addPictures, clear, clearTarget, pictures, removePicture, setTarget, target,
      /** Takes in the part of the page around the chosen one, where there is one. */
      widen: chosen?.widen ?? null,
      /** What goes with the message, for the designer to read. */
      context: { ...(target ? { target } : {}), ...(ready.length ? { pictures: ready } : {}) },
    }
  }, [addPictures, chosen, clear, clearTarget, pictures, removePicture, setTarget])
}

export type DesignSubject = ReturnType<typeof useDesignSubject>

import { COMMS_CUSTOMER_IMPORT_LIMITS, type CommsImportSources } from '@nessie/schemas'
import { useCallback, useState } from 'react'

import type { ImportSourceInput } from '../../../../facades/comms-customer-imports/useAddContactsImport'
import {
  useHubSpotImportLists, useImportSourceSignIn, useMailchimpAudiences,
} from '../../../../facades/comms-import-sources/hooks'
import { offeredSources, type ImportSource } from './add-contacts-model'

/** A spreadsheet version saved in Documents, chosen instead of an upload. */
export type SavedSpreadsheet = { pageId: string; title: string; versionId: string }

/** What Continue reads: what to call it while it is read, and the source to stage. */
export type ImportRequest = {
  build: () => Promise<ImportSourceInput>
  /** A file's name, or the saved spreadsheet's title; absent for an app. */
  name?: string
  reading: 'file' | 'hubspot' | 'linkedin' | 'mailchimp'
}

const readFile = (file: File): Promise<string> => new Promise((resolve, reject) => {
  const reader = new FileReader()
  reader.onerror = () => reject(new Error('import.errors.source'))
  reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
  reader.readAsDataURL(file)
})

/** An upload as the importer takes it, refused here where its size already says it cannot be read. */
const upload = async (file: File): Promise<ImportSourceInput> => {
  if (file.size > COMMS_CUSTOMER_IMPORT_LIMITS.bytes) throw new Error('import.errors.limits')
  if (file.size === 0) throw new Error('import.errors.empty')
  return { contentBase64: await readFile(file), filename: file.name, kind: 'upload' }
}

/**
 * What the Import tab holds: the source chosen and what that source has been
 * given so far — a file, a saved spreadsheet, a sign-in and the audience or
 * list picked from it. `request` is what Continue would read, or null while
 * the source still needs something.
 */
export const useImportChoice = ({ canConnectHubSpot, enabled, scope, sources }: {
  canConnectHubSpot: boolean
  /** The Import tab is on screen. */
  enabled: boolean
  scope: string
  sources: CommsImportSources | null
}) => {
  const offered = offeredSources(sources, canConnectHubSpot)
  const [chosen, setSource] = useState<ImportSource>('file')
  const source = offered.includes(chosen) ? chosen : 'file'
  const [file, setFile] = useState<File | null>(null)
  const [saved, setSaved] = useState<SavedSpreadsheet | null>(null)
  const [fromDocuments, setFromDocuments] = useState(false)
  const [audience, setAudience] = useState('')
  const [hubspotList, setHubspotList] = useState('')
  const mailchimp = useImportSourceSignIn('mailchimp', scope)
  const linkedin = useImportSourceSignIn('linkedin', scope)
  const audiences = useMailchimpAudiences(scope, enabled && source === 'mailchimp' ? mailchimp.sessionId : null)
  const hubspot = sources?.hubspot ?? null
  const hubspotLists = useHubSpotImportLists(scope, enabled && source === 'hubspot' && hubspot?.state === 'ready')

  const resetMailchimp = mailchimp.reset
  const resetLinkedin = linkedin.reset
  /** A sign-in was spent or refused by the service: the person connects again. */
  const resetSignIns = useCallback(() => {
    resetMailchimp()
    resetLinkedin()
    setAudience('')
  }, [resetLinkedin, resetMailchimp])

  const fileRequest = (): ImportRequest | null => {
    if (source === 'file' && fromDocuments) {
      return saved ? {
        build: async () => ({ kind: 'document', pageId: saved.pageId, versionId: saved.versionId }),
        name: saved.title, reading: 'file',
      } : null
    }
    return file ? { build: () => upload(file), name: file.name, reading: 'file' } : null
  }
  const request = ((): ImportRequest | null => {
    if (source === 'file') return fileRequest()
    if (source === 'linkedin') {
      // A file the person chose is what they mean, connected or not.
      const chosenFile = fileRequest()
      if (chosenFile) return chosenFile
      const { sessionId } = linkedin
      return sessionId ? { build: async () => ({ kind: 'linkedin', sessionId }), reading: 'linkedin' } : null
    }
    if (source === 'mailchimp') {
      const { sessionId } = mailchimp
      return sessionId && audience ? {
        build: async () => ({ audienceId: audience, kind: 'mailchimp', sessionId }), reading: 'mailchimp',
      } : null
    }
    return hubspot?.state === 'ready' ? {
      build: async () => ({ kind: 'hubspot', listId: hubspotList || null }), reading: 'hubspot',
    } : null
  })()

  return {
    audience,
    audiences,
    file,
    fromDocuments,
    hubspot,
    hubspotList,
    hubspotLists,
    linkedin,
    linkedinAvailable: sources?.linkedin.available ?? false,
    mailchimp,
    offered,
    request,
    resetSignIns,
    saved,
    setAudience,
    setFile,
    setFromDocuments: (next: boolean) => { setFromDocuments(next); setSaved(null); setFile(null) },
    setHubspotList,
    setSaved,
    setSource: (next: ImportSource) => { setSource(next); setFile(null); setSaved(null); setFromDocuments(false) },
    source,
  }
}

export type ImportChoiceState = ReturnType<typeof useImportChoice>

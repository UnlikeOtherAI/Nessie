import { useCallback, useMemo } from 'react'

import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import type { Agreement, DeepTestAccess, IdentityCheck, SecurityProject } from '../../../../lib/deep-test-model'
import {
  ORGANISATION, projects as exampleProjects, runningReview, SIGNER, startedReview, USERS, VIEWER,
  VIEWER_VERIFIED_AT, waitingProjects,
} from '../example/example-data'
import type { NewSecurityProject } from '../NewSecurityProjectDialog'
import { previewPeople } from './preview-people'
import { updateDeepTestPreview, useDeepTestPreviewState, type DeepTestPreviewState } from './preview-store'

/** The states a reader can jump the preview to, in the order a person meets them. */
export const DEEP_TEST_SCENES = ['first', 'refused', 'verified', 'asked', 'colleague', 'ready', 'working'] as const
export type DeepTestScene = (typeof DEEP_TEST_SCENES)[number]

const ASKED_AT = '2026-12-17T16:10:00.000Z'
/** How long the example identity check takes to answer. */
const CHECK_TAKES = 2500

const sceneState = (scene: DeepTestScene, viewerName: string): DeepTestPreviewState => {
  const none: IdentityCheck = { state: 'none' }
  const verified: IdentityCheck = { at: VIEWER_VERIFIED_AT, name: viewerName, state: 'verified' }
  const unsigned: Agreement = { state: 'unsigned' }
  const signed: Agreement = { ...SIGNER, state: 'signed' }
  if (scene === 'refused') return { agreement: unsigned, identity: { reason: 'unreadable', state: 'refused' }, projects: [] }
  if (scene === 'verified') return { agreement: unsigned, identity: verified, projects: [] }
  if (scene === 'asked') {
    return { agreement: { askedAt: ASKED_AT, askedName: SIGNER.by, state: 'asked' }, identity: verified, projects: [] }
  }
  if (scene === 'colleague') return { agreement: signed, identity: none, projects: exampleProjects }
  if (scene === 'ready') return { agreement: signed, identity: verified, projects: [] }
  if (scene === 'working') return { agreement: signed, identity: verified, projects: exampleProjects }
  return { agreement: unsigned, identity: none, projects: [] }
}

/** The scene a state belongs to, so the picker always names where the preview stands. */
const sceneOf = ({ agreement, identity, projects }: DeepTestPreviewState): DeepTestScene => {
  const verified = identity.state === 'verified'
  if (agreement.state === 'signed') return verified ? (projects.length > 0 ? 'working' : 'ready') : 'colleague'
  if (identity.state === 'refused') return 'refused'
  if (verified) return agreement.state === 'asked' ? 'asked' : 'verified'
  return 'first'
}

/**
 * The DeepTest screens' data while nothing behind them is built: the reader's
 * own name, the example organisation, and what the reader did in this tab.
 * Each action changes only this tab's preview. When the API exists, the routed
 * pages read it instead and this hook goes.
 */
export const useDeepTestPreview = () => {
  const state = useDeepTestPreviewState()
  const { me } = useAuthSession()
  const viewerName = me?.user.displayName || VIEWER.displayName || ''

  const access = useMemo<DeepTestAccess>(() => ({
    agreement: state.agreement,
    identity: state.identity,
    organisation: ORGANISATION,
    viewerName,
    // A colleague arriving after the agreement is signed was added to a project by somebody;
    // a first-time reader was not.
    waiting: state.agreement.state === 'signed' && state.identity.state !== 'verified'
      ? state.projects.slice(0, 1).map((project) => ({ ...waitingProjects[0]!, id: project.id, name: project.name }))
      : [],
  }), [state, viewerName])
  const projects = useMemo<SecurityProject[]>(() => [...state.projects], [state.projects])

  const showScene = useCallback((scene: DeepTestScene) => {
    updateDeepTestPreview(() => sceneState(scene, viewerName))
  }, [viewerName])

  // Stripe's answer arrives a moment after the person comes back from it.
  const verify = useCallback(() => {
    updateDeepTestPreview((current) => ({ ...current, identity: { state: 'checking' } }))
    window.setTimeout(() => {
      updateDeepTestPreview((current) => current.identity.state === 'checking'
        ? { ...current, identity: { at: new Date().toISOString(), name: viewerName, state: 'verified' } } : current)
    }, CHECK_TAKES)
  }, [viewerName])

  const sign = useCallback(({ role }: { role: string }) => {
    updateDeepTestPreview((current) => ({
      ...current, agreement: { at: new Date().toISOString(), by: viewerName, role, state: 'signed' },
    }))
  }, [viewerName])

  const ask = useCallback((userId: string) => {
    const asked = USERS.find((user) => user.id === userId)
    updateDeepTestPreview((current) => ({
      ...current, agreement: { askedAt: new Date().toISOString(), askedName: asked?.displayName ?? '', state: 'asked' },
    }))
  }, [])

  /** A new project's first review is already under way when its page opens, with what it has confirmed so far. */
  const createProject = useCallback((created: NewSecurityProject): string => {
    const id = `preview-${Date.now().toString(36)}`
    updateDeepTestPreview((current) => ({
      ...current,
      invitedUserIdsByProject: { ...current.invitedUserIdsByProject, [id]: created.userIds },
      projects: [...current.projects, {
        id, name: created.name, open: { critical: 0, high: 1, low: 0, medium: 1 },
        repository: { branch: created.branch, host: created.host, label: created.repository },
        review: { ...runningReview, branch: created.branch, id: `review-${id}`, startedAt: new Date().toISOString() },
      }],
    }))
    return id
  }, [])

  const startReview = useCallback((projectId: string) => {
    updateDeepTestPreview((current) => ({
      ...current,
      projects: current.projects.map((project) => project.id === projectId
        ? { ...project, review: startedReview(project, new Date().toISOString()) } : project),
    }))
  }, [])

  return {
    access, ask, createProject, projects, scene: sceneOf(state), showScene, sign, startReview, verify,
    /** Who is in the tab's security projects, the reader under their own name. */
    people: useMemo(() => previewPeople(state, viewerName), [state, viewerName]),
    /** The example colleagues the reader can ask or add; the reader is not among them. */
    colleagues: useMemo(() => USERS.filter((user) => user.id !== VIEWER.id), []),
  }
}

import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useParams } from 'react-router-dom'

import { AskToSignDialog } from '../components/features/deep-test/AskToSignDialog'
import { DeepTestAgreementPage } from '../components/features/deep-test/DeepTestAgreementPage'
import { DeepTestHome } from '../components/features/deep-test/DeepTestHome'
import { hasDeepTestAccess } from '../components/features/deep-test/deep-test-model'
import {
  DEEP_TEST_AGREEMENT_PATH,
  DEEP_TEST_EXAMPLE_PATH,
  DEEP_TEST_PATH,
  deepTestExampleFindingPath,
  securityProjectPath,
} from '../components/features/deep-test/deep-test-paths'
import { DeepTestWelcome } from '../components/features/deep-test/DeepTestWelcome'
import {
  paymentsCoverage,
  paymentsFindings,
  paymentsReviews,
  projects as exampleProjects,
} from '../components/features/deep-test/example/example-data'
import { FindingPage } from '../components/features/deep-test/FindingPage'
import { NewSecurityProjectDialog } from '../components/features/deep-test/NewSecurityProjectDialog'
import { SecurityReviewPage } from '../components/features/deep-test/SecurityReviewPage'
import { Button } from '../components/primitives/Button'
import { Notice } from '../components/primitives/Notice'
import { PageBody } from '../components/shared/PageBody'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import {
  useAskDeepTestSigner,
  useCreateSecurityProject,
  useDeepTestAccess,
  useDeepTestProjects,
  useRefreshDeepTestKyc,
  useSignDeepTestAgreement,
  useStartDeepTestKyc,
} from '../facades/deeptest/hooks'
import { useUsers } from '../facades/users/hooks'
import { usePhoneNavigation } from '../navigation/PhoneNavigationContext'
import { RedirectRoute } from '../navigation/RedirectRoute'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { useAuthSession } from '../providers/AuthSessionProvider'
import { useToasts } from '../providers/ToastProvider'

const useBackTo = (parent: string): (() => void) => {
  const navigation = usePhoneNavigation()
  const openRoute = useOpenRoute()
  return () => {
    if (navigation) navigation.performBack()
    else void openRoute(parent, { replace: true })
  }
}

const EMPTY_CONNECTED = { github: null, gitlab: null } as const

/**
 * Dev › DeepTest backed by live UnlikeOtherAI Authenticator KYC/contracts and
 * the DeepTest2 investigation subservice.
 */
export const DevDeepTestPage = () => {
  const { t } = useTranslation('deepTest')
  const { t: common } = useTranslation('common')
  const openRoute = useOpenRoute()
  const { search } = useLocation()
  const { me } = useAuthSession()
  const { pushToast } = useToasts()

  const accessQuery = useDeepTestAccess(true)
  const accessData = accessQuery.data
  const accessGranted = Boolean(accessData && hasDeepTestAccess(accessData.access))
  const projectsQuery = useDeepTestProjects(accessGranted)
  const usersQuery = useUsers(Boolean(accessData))

  const startKyc = useStartDeepTestKyc()
  const refreshKyc = useRefreshDeepTestKyc()
  const askSigner = useAskDeepTestSigner()
  const createProject = useCreateSecurityProject()

  const [creating, setCreating] = useState(false)
  const [asking, setAsking] = useState(false)
  const refreshedReturnRef = useRef(false)

  useEffect(() => {
    const params = new URLSearchParams(search)
    if (params.get('kyc') === 'return' && !refreshedReturnRef.current) {
      refreshedReturnRef.current = true
      refreshKyc.mutate(undefined, {
        onSettled: () => {
          void openRoute(DEEP_TEST_PATH, { replace: true })
        },
      })
    }
  }, [openRoute, refreshKyc, search])

  const colleagues = useMemo(
    () => (usersQuery.data ?? []).filter((user) => user.id !== me?.user.id),
    [me?.user.id, usersQuery.data],
  )

  if (accessQuery.isPending) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <ScreenHeader title={t('title')} />
        <PageBody>
          <p className="text-sm text-[color:var(--tx2)]">{common('loading')}</p>
        </PageBody>
      </div>
    )
  }

  if (accessQuery.isError || !accessData) {
    const message =
      accessQuery.error instanceof Error ? accessQuery.error.message : common('forms.actionFailed')
    return (
      <div className="flex h-full min-h-0 flex-col">
        <ScreenHeader title={t('title')} />
        <PageBody>
          <div className="grid max-w-2xl gap-4">
            <Notice role="alert" tone="danger">{message}</Notice>
            <div>
              <Button onClick={() => void accessQuery.refetch()}>{common('retry')}</Button>
            </div>
          </div>
        </PageBody>
      </div>
    )
  }

  const openAgreement = () => {
    void openRoute(DEEP_TEST_AGREEMENT_PATH)
  }
  const openProject = (projectId: string) => {
    void openRoute(securityProjectPath(projectId))
  }

  const handleVerify = () => {
    const returnUrl = `${window.location.origin}${DEEP_TEST_PATH}?kyc=return`
    startKyc.mutate(
      { returnUrl },
      {
        onSuccess: (session) => {
          if (session.status === 'verified') {
            void accessQuery.refetch()
            return
          }
          window.location.assign(session.url)
        },
        onError: (err) => {
          pushToast({
            body: err instanceof Error ? err.message : common('forms.actionFailed'),
            title: t('title'),
          })
        },
      },
    )
  }

  return (
    <>
      {accessGranted ? (
        <DeepTestHome
          access={accessData.access}
          document={accessData.document}
          onNewProject={() => setCreating(true)}
          onOpenAgreement={openAgreement}
          onOpenProject={openProject}
          people={projectsQuery.data?.people ?? []}
          projects={projectsQuery.data?.projects ?? []}
        />
      ) : (
        <DeepTestWelcome
          access={accessData.access}
          exampleHref={DEEP_TEST_EXAMPLE_PATH}
          onAskToSign={() => setAsking(true)}
          onNewProject={() => setCreating(true)}
          onOpenAgreement={openAgreement}
          onVerify={handleVerify}
        />
      )}
      <AskToSignDialog
        onAsk={async (userId) => {
          try {
            await askSigner.mutateAsync({ userId })
            return true
          } catch {
            return false
          }
        }}
        onClose={() => setAsking(false)}
        open={asking}
        organisation={accessData.access.organisation}
        users={colleagues}
      />
      {creating ? (
        <NewSecurityProjectDialog
          connected={EMPTY_CONNECTED}
          initialHost="git"
          onClose={() => setCreating(false)}
          onConnectAccount={() => {
            setCreating(false)
            void openRoute('/admin/apps')
          }}
          onCreate={async (created) => {
            try {
              const res = await createProject.mutateAsync(created)
              return { ok: true as const, projectId: res.projectId }
            } catch {
              return { ok: false as const }
            }
          }}
          onOpenProject={(projectId) => {
            setCreating(false)
            openProject(projectId)
          }}
          open
          organisation={accessData.access.organisation}
          users={colleagues}
        />
      ) : null}
    </>
  )
}

/** The organisation's agreement, read from and signed against UnlikeOtherAI Authenticator. */
export const DevDeepTestAgreementPage = () => {
  const { t } = useTranslation('deepTest')
  const { t: common } = useTranslation('common')
  const accessQuery = useDeepTestAccess(true)
  const signAgreement = useSignDeepTestAgreement()
  const back = useBackTo(DEEP_TEST_PATH)

  if (accessQuery.isPending) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <ScreenHeader backLabel={t('title')} onBack={back} title={t('agreement.title')} />
        <PageBody>
          <p className="text-sm text-[color:var(--tx2)]">{common('loading')}</p>
        </PageBody>
      </div>
    )
  }

  if (accessQuery.isError || !accessQuery.data) {
    const message =
      accessQuery.error instanceof Error ? accessQuery.error.message : common('forms.actionFailed')
    return (
      <div className="flex h-full min-h-0 flex-col">
        <ScreenHeader backLabel={t('title')} onBack={back} title={t('agreement.title')} />
        <PageBody>
          <Notice role="alert" tone="danger">{message}</Notice>
        </PageBody>
      </div>
    )
  }

  const { access, document } = accessQuery.data
  return (
    <DeepTestAgreementPage
      access={access}
      document={document}
      onBack={back}
      onSign={async ({ role }) => {
        try {
          await signAgreement.mutateAsync({ role, version: document.version })
          back()
          return true
        } catch {
          return false
        }
      }}
      onVerifyFirst={back}
    />
  )
}

const EXAMPLE_PROJECT = exampleProjects[0]!
const nothing = (): void => undefined

/** The example report: a finished review of sample software, for first-time visitors on the Welcome page. */
export const DevDeepTestExamplePage = () => {
  const { t } = useTranslation('deepTest')
  const openRoute = useOpenRoute()
  const back = useBackTo(DEEP_TEST_PATH)
  return (
    <SecurityReviewPage
      backLabel={t('title')}
      coverage={paymentsCoverage}
      example
      findings={paymentsFindings}
      memberCount={4}
      onBack={back}
      onFixAccess={nothing}
      onOpenFinding={(findingId) => {
        void openRoute(deepTestExampleFindingPath(findingId))
      }}
      onOpenMembers={nothing}
      onStartReview={nothing}
      project={EXAMPLE_PROJECT}
      reviews={paymentsReviews}
    />
  )
}

/** One finding of the example report. */
export const DevDeepTestExampleFindingPage = () => {
  const { findingId } = useParams()
  const back = useBackTo(DEEP_TEST_EXAMPLE_PATH)
  const finding = paymentsFindings.find((item) => item.id === findingId)
  if (!finding) return <RedirectRoute to={DEEP_TEST_EXAMPLE_PATH} />
  return (
    <FindingPage
      commit={EXAMPLE_PROJECT.review?.commit ?? ''}
      example
      finding={finding}
      onBack={back}
      onOpenTicket={nothing}
      projectName={EXAMPLE_PROJECT.name}
    />
  )
}

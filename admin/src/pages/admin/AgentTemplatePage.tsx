import { ApiClientError } from '@nessie/client-core'
import { AgentPackageImportReportSchema, agentPackageLead } from '@nessie/schemas/agent-packages'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation, useParams } from 'react-router-dom'

import { useStoreDates } from '../../components/features/agent-store/agent-store-dates'
import { TemplateChangesTab, TemplateCheckTab } from '../../components/features/agent-templates/TemplateCheckTab'
import { TemplateProblems, UploadPackageDialog } from '../../components/features/agent-templates/TemplateDialogs'
import { TemplateListingTab } from '../../components/features/agent-templates/TemplateListingTab'
import { TemplateNotesTab } from '../../components/features/agent-templates/TemplateNotesTab'
import { TemplateTeamTab } from '../../components/features/agent-templates/TemplateTeamTab'
import { TemplatesHelp } from '../../components/features/agent-templates/TemplatesHelp'
import {
  AGENT_TEMPLATES_PATH,
  agentTemplateChanges,
  agentTemplatePublishBlock,
  agentTemplateState,
} from '../../components/features/agent-templates/agent-template-view'
import { Notice } from '../../components/primitives/Notice'
import { Pill } from '../../components/primitives/Pill'
import { Skeleton } from '../../components/primitives/Skeleton'
import { TabBar } from '../../components/primitives/TabBar'
import { ConfirmDialog } from '../../components/shared/ConfirmDialog'
import { HelpRailLayout, useHelpRail } from '../../components/shared/HelpRail'
import { PageBody } from '../../components/shared/PageBody'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { useIsSuperAdmin } from '../../components/shared/SuperAdminGate'
import {
  useAgentTemplate,
  useCheckAgentTemplate,
  useDiscardAgentTemplate,
  useDownloadAgentTemplate,
  usePublishAgentTemplate,
  useWithdrawAgentTemplate,
} from '../../facades/agent-templates/hooks'
import { formErrorMessage } from '../../facades/forms/form-errors'
import { usePhoneNavigation } from '../../navigation/PhoneNavigationContext'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useTabParam } from '../../navigation/useTabParam'
import { useToasts } from '../../providers/ToastProvider'

const TABS = ['team', 'listing', 'after', 'check', 'changes'] as const

/** What the upload that led here did besides replacing the working copy, said once. */
const useImportReport = () => {
  const location = useLocation()
  const state: unknown = location.state
  const parsed = AgentPackageImportReportSchema.safeParse(
    typeof state === 'object' && state !== null ? (state as { importReport?: unknown }).importReport : undefined,
  )
  return parsed.success ? parsed.data : null
}

/**
 * `/admin/advanced/agent-templates/:key` — one template: its team, its store
 * text, its safety check and what would change for teams
 * (docs/standards/agent-templates.md). It is also the review of an upload:
 * an uploaded package lands here as the working copy, and nothing a team is
 * offered changes until Publish is pressed on content whose check is clean.
 */
export const AgentTemplatePage = () => {
  const { t } = useTranslation('agentStore')
  const dates = useStoreDates()
  const navigate = useOpenRoute()
  const phoneNavigation = usePhoneNavigation()
  const { pushToast } = useToasts()
  const isSuperAdmin = useIsSuperAdmin()
  const help = useHelpRail('agent-templates')
  const { key = '' } = useParams<{ key?: string }>()
  const template = useAgentTemplate(key, isSuperAdmin)
  const [tab, selectTab] = useTabParam('tab', TABS, 'team')
  const [confirm, setConfirm] = useState<'discard' | 'publish' | 'withdraw' | null>(null)
  const [uploading, setUploading] = useState(false)
  const importReport = useImportReport()
  const check = useCheckAgentTemplate(key)
  const publish = usePublishAgentTemplate(key)
  const withdraw = useWithdrawAgentTemplate(key)
  const discard = useDiscardAgentTemplate(key)
  const download = useDownloadAgentTemplate()

  const back = () => {
    if (phoneNavigation) {
      phoneNavigation.performBack()
      return
    }
    void navigate(AGENT_TEMPLATES_PATH)
  }
  const detail = template.data
  const name = detail ? agentPackageLead(detail.draft).name : t('templates.title')
  const block = detail ? agentTemplatePublishBlock(detail) : 'nothing_to_publish'
  const stored = Boolean(detail && detail.revision > 0)

  const header = (
    <ScreenHeader
      actions={detail ? [
        ...(block === 'nothing_to_publish' ? [] : [{
          disabled: block !== null || publish.isPending, id: 'template-publish',
          label: publish.isPending ? t('templates.publishing') : t('templates.publish'),
          onSelect: () => setConfirm('publish'), primary: true, priority: 1,
        }]),
        {
          id: 'template-more', items: [
            { id: 'download', label: t('templates.download'), onSelect: () => download.mutate(key) },
            { id: 'upload', label: t('templates.uploadVersion'), onSelect: () => setUploading(true) },
            ...(detail.live === 'published' ? [{
              id: 'withdraw', label: t(detail.hasBuiltIn ? 'templates.backToShipped' : 'templates.stopOffering'),
              onSelect: () => setConfirm('withdraw'),
            }] : []),
            ...(stored && detail.live !== 'published' ? [{
              id: 'discard', label: t('templates.discard'), onSelect: () => setConfirm('discard'),
            }] : []),
          ],
          kind: 'menu' as const, label: t('templates.more'), priority: 2,
        },
      ] : undefined}
      onBack={back}
      title={name}
    />
  )
  const shell = (body: ReactNode) => (
    <HelpRailLayout onClose={() => help.setOpen(false)} onOpen={() => help.setOpen(true)} open={help.open}
      rail={<TemplatesHelp onClose={() => help.setOpen(false)} />} wide={help.wide}>
      {header}
      <PageBody>{body}</PageBody>
    </HelpRailLayout>
  )
  const message = (text: string, testId: string) => shell(
    <p className="py-10 text-center text-sm text-[color:var(--tx3)]" data-testid={testId}>{text}</p>,
  )

  if (!isSuperAdmin) return message(t('templates.notSuperUser'), 'templates-not-superuser')
  if (!detail) {
    if (template.isPending) return shell(<Skeleton variant="detail" />)
    const missing = template.error instanceof ApiClientError && template.error.status === 404
    return message(t(missing ? 'templates.notFound' : 'templates.loadError'), 'template-missing')
  }

  const state = agentTemplateState(detail)
  const changes = agentTemplateChanges(detail.livePackage, detail.draft)
  const teamsGet = detail.live === 'published'
    ? t('templates.teamsGet.published', {
      date: detail.publishedAt ? dates.date(detail.publishedAt) : '', number: detail.publishedNumber,
    })
    : detail.live === 'shipped' ? t('templates.teamsGet.shipped')
      // Nobody is offered it yet: say where publishing will put it.
      : detail.draft.placement === 'sub_agent' ? t('templates.teamsGet.noneSubAgent')
        : detail.draft.interface === 'family' ? t('templates.teamsGet.noneStoreFamily')
          : t('templates.teamsGet.noneStoreWork')
  const mutationError = publish.error ?? check.error ?? withdraw.error ?? discard.error ?? download.error

  return shell(
    <div className="grid gap-5" data-testid="agent-template-page">
      <div className="grid gap-2">
        <div className="flex flex-wrap items-center gap-2 text-sm text-[color:var(--tx2)]">
          <Pill tone={state === 'changes' ? 'warning' : state === 'not_offered' ? 'muted' : 'success'}
            uppercase={false}>{t(`templates.state.${state}`)}</Pill>
          <span data-testid="template-teams-get">{teamsGet}</span>
        </div>
        <p className="text-sm text-[color:var(--tx2)]">{detail.draft.summary}</p>
      </div>

      {/* What stands between this working copy and teams, with the next step where the person is. */}
      {block === 'not_checked' || block === 'check_could_not_finish' ? (
        <Notice data-testid="template-next-step" tone="info">
          <span className="flex flex-wrap items-center justify-between gap-3">
            <span>{t(`templates.block.${block}`)}</span>
            <button className="admin-button admin-button-primary admin-button-compact" data-testid="template-run-check"
              disabled={check.isPending} onClick={() => check.mutate(detail.revision)} type="button">
              {t(block === 'not_checked' ? 'templates.check.run' : 'templates.check.again')}
            </button>
          </span>
        </Notice>
      ) : block === 'checking' ? (
        <Notice data-testid="template-next-step" tone="info">{t('templates.block.checking')}</Notice>
      ) : block === null ? (
        <Notice data-testid="template-next-step" tone="success">{t('templates.block.ready')}</Notice>
      ) : block !== 'nothing_to_publish' ? (
        <Notice data-testid="template-next-step" role="alert" tone="danger">
          <span className="flex flex-wrap items-center justify-between gap-3">
            <span>{t(`templates.block.${block}`)}</span>
            {/* Already there: the tab below is what it found. */}
            {tab === 'check' ? null : (
              <button className="admin-button admin-button-secondary admin-button-compact"
                onClick={() => selectTab('check')} type="button">{t('templates.check.see')}</button>
            )}
          </span>
        </Notice>
      ) : null}
      {importReport && (importReport.skills.length > 0 || importReport.portraits.length > 0) ? (
        <Notice data-testid="template-import-report" tone="info">
          <ul className="grid gap-1">
            {importReport.skills.map((skill) => (
              <li key={skill.slug}>
                {t(`templates.imported.skill.${skill.state}`, { name: skill.name })}{' '}
                {skill.state === 'added' ? (
                  <Link className="text-[color:var(--lnk)] hover:underline"
                    to={`/admin/advanced/skills/${encodeURIComponent(skill.skillId)}`}>
                    {t('templates.check.openSkill')}
                  </Link>
                ) : null}
              </li>
            ))}
            {importReport.portraits.length > 0 ? (
              <li>
                {t('templates.imported.picturesFor', {
                  names: importReport.portraits.map((picture) =>
                    detail.draft.agents.find((agent) => agent.id === picture.agentId)?.name ?? picture.agentId)
                    .join(', '),
                })}
              </li>
            ) : null}
          </ul>
        </Notice>
      ) : null}
      {mutationError ? (
        <TemplateProblems error={mutationError}
          message={formErrorMessage(mutationError, t('templates.actionFailed'))} />
      ) : null}

      <TabBar
        ariaLabel={t('templates.tabs.label')}
        items={[
          { label: t('templates.tabs.team'), value: 'team' },
          { label: t('templates.tabs.listing'), value: 'listing' },
          { label: t('templates.tabs.after'), value: 'after' },
          { label: t('templates.tabs.check'), value: 'check' },
          // A count of changes means something only against what teams already get.
          { ...(detail.livePackage && detail.hasUnpublishedChanges && changes.length > 0
            ? { count: changes.length } : {}),
            label: t('templates.tabs.changes'), value: 'changes' },
        ]}
        onChange={selectTab}
        value={tab}
      />
      {tab === 'team' ? <TemplateTeamTab pkg={detail.draft} /> : null}
      {tab === 'listing' ? <TemplateListingTab detail={detail} /> : null}
      {/* Keyed by the revision, so a saved or uploaded working copy is what the form holds. */}
      {tab === 'after' ? <TemplateNotesTab detail={detail} key={detail.revision} /> : null}
      {tab === 'check' ? (
        <TemplateCheckTab checking={check.isPending} detail={detail} onCheck={() => check.mutate(detail.revision)} />
      ) : null}
      {tab === 'changes' ? <TemplateChangesTab changes={changes} detail={detail} /> : null}

      <ConfirmDialog
        body={t('templates.confirm.publish', { name })}
        confirmLabel={t('templates.publish')}
        onCancel={() => setConfirm(null)}
        onConfirm={() => publish.mutate(detail.revision, {
          onSettled: () => setConfirm(null),
          onSuccess: () => pushToast({ body: t('templates.published', { name }), title: name }),
        })}
        open={confirm === 'publish'}
        pending={publish.isPending}
        title={t('templates.confirm.publishTitle')}
      />
      <ConfirmDialog
        body={t(detail.hasBuiltIn ? 'templates.confirm.backToShipped' : 'templates.confirm.stopOffering', { name })}
        confirmLabel={t(detail.hasBuiltIn ? 'templates.backToShipped' : 'templates.stopOffering')}
        destructive
        onCancel={() => setConfirm(null)}
        onConfirm={() => withdraw.mutate(undefined, { onSettled: () => setConfirm(null) })}
        open={confirm === 'withdraw'}
        pending={withdraw.isPending}
        title={t(detail.hasBuiltIn ? 'templates.backToShipped' : 'templates.stopOffering')}
      />
      <ConfirmDialog
        body={t(detail.hasBuiltIn ? 'templates.confirm.discardBuiltIn' : 'templates.confirm.discard', { name })}
        confirmLabel={t('templates.discard')}
        destructive
        onCancel={() => setConfirm(null)}
        onConfirm={() => discard.mutate(undefined, {
          onSettled: () => setConfirm(null),
          // A built-in is still there, as it ships; a template that existed only here is gone.
          onSuccess: (result) => { if (!result.remains) void navigate(AGENT_TEMPLATES_PATH, { replace: true }) },
        })}
        open={confirm === 'discard'}
        pending={discard.isPending}
        title={t('templates.discard')}
      />
      {uploading ? <UploadPackageDialog onClose={() => setUploading(false)} replacing={name} /> : null}
    </div>,
  )
}

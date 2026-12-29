import type { Dispatch, RefObject, SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  AgentRecord,
  AgentTriggerRecord,
  ChannelRecord,
  WorkflowInstallationRecord,
  WorkflowTemplateRecord,
} from '../../../lib/api-client'
import {
  AGENT_ONLY_TRIGGER_TYPES,
  fieldLabelClass,
  type TriggerFormState,
  type TriggerTargetKind,
} from './trigger-config'
import { formatTriggerChannel, getWorkflowInstallationLabel } from './trigger-presentation'
import { holdsAgentOnlyTriggerTypes } from './trigger-holders'
import { TriggerTypePicker } from './TriggerTypePicker'
import { formTriggerVisibility, triggerVisibilityIsChosen } from './trigger-visibility'
import { TriggerVisibilityField } from './TriggerVisibilityField'
import { agentSelectionLabel } from '../../shared/AgentVisibilityPill'
import { FormField } from '../../shared/FormField'
import { Input, Select } from '../../shared/FormControls'

/**
 * Identity portion of the trigger editor, ordered by decision weight:
 * name → what kind of trigger → what it targets. Optional metadata
 * (description) and the enabled state live outside this block, after the
 * type-specific configuration.
 *
 * A field the editor's context already answers is not shown: the target kind
 * where only one kind exists, and the agent or workflow when the editor was
 * opened from that agent or workflow (`targetLocked`). Only the channel an
 * agent's trigger posts to stays, since an agent can be in several.
 *
 * Last comes whose the trigger is, private or team-wide, where the person
 * chooses it (`trigger-visibility.ts`): it is asked after the agent and the
 * channel because both decide whether there is a choice at all.
 */

type TriggerMetaFieldsProps = {
  /**
   * The channels this type may target: every bound one, or for a ticket or
   * document trigger the public project ones.
   */
  agentChannels: ChannelRecord[]
  /** Why the channel list is narrower than the agent's rooms, and a server refusal of it. */
  channelHint?: string
  channelError?: string
  nameError?: string
  channelEmptyLabel?: string
  /** An internal event that opens its threads in a channel of its own: there is no channel to choose. */
  hideChannel?: boolean
  hideName?: boolean
  agents: AgentRecord[]
  currentTriggerLabel: string
  form: TriggerFormState
  mode: 'create' | 'edit'
  selectedAgent?: AgentRecord
  selectedWorkflowInstallation?: WorkflowInstallationRecord
  setForm: Dispatch<SetStateAction<TriggerFormState>>
  /** A create with both kinds of target on offer and neither fixed. */
  showTargetKind: boolean
  /** Opened from the agent or workflow it wakes: that target is neither chosen nor restated. */
  targetLocked?: boolean
  /** Opened on one type by a doorway: the type is not the person's to change. */
  typeLocked?: boolean
  templatesById: Map<string, WorkflowTemplateRecord>
  trigger?: AgentTriggerRecord
  nameInputRef: RefObject<HTMLInputElement | null>
  workflowInstallations: WorkflowInstallationRecord[]
}

/** Why the channel list is what it is, and the server's refusal of the choice, under the select. */
export const TriggerMetaFields = ({
  agentChannels,
  channelEmptyLabel,
  channelError,
  channelHint,
  nameError,
  hideChannel = false,
  hideName = false,
  agents,
  currentTriggerLabel,
  form,
  mode,
  nameInputRef,
  selectedAgent,
  selectedWorkflowInstallation,
  setForm,
  showTargetKind,
  targetLocked = false,
  typeLocked = false,
  templatesById,
  trigger,
  workflowInstallations,
}: TriggerMetaFieldsProps) => {
  const { t } = useTranslation('triggers')
  const { t: workflowText } = useTranslation('workflows')
  const emptyChannel = channelEmptyLabel ?? t('meta.bindAgentChannel')
  const creating = mode === 'create'
  const missingChannel = !creating && !agentChannels.some(channel => channel.id === form.targetChannelId)
  const displayedVisibility = creating ? formTriggerVisibility(form) : form.visibility ?? trigger?.visibility ?? 'team'
  // An edit keeps the target it was saved with; only its channel may move.
  const agentTarget = creating ? form.targetKind === 'agent' : Boolean(trigger?.agentId)
  // The agent-only types are offered only to an agent that may hold them.
  const offerAgentOnlyTypes = agentTarget && holdsAgentOnlyTriggerTypes(selectedAgent)
  const chooseAgent = creating && agentTarget && !targetLocked
  const chooseWorkflow = creating && !agentTarget && !targetLocked
  const showSavedTarget = !creating && !targetLocked
  return (
  <div className="grid gap-4 md:grid-cols-2">
    {!hideName ? <FormField className="md:col-span-2" error={nameError} id="trigger-name"
      label={t('meta.triggerName')} required>
      <Input
        ref={nameInputRef}
        autoComplete="off"
        onChange={(nextEvent) =>
          setForm((current) => ({ ...current, name: nextEvent.target.value }))
        }
        placeholder={t('meta.nameExample')}
        value={form.name}
      />
    </FormField> : null}

    {creating && !typeLocked ? (
      <div className="grid gap-1.5 md:col-span-2">
        <div className={fieldLabelClass}>{t('picker.triggerType')}</div>
        <TriggerTypePicker
          agentTarget={offerAgentOnlyTypes}
          onChange={(nextType) =>
            setForm((current) => ({ ...current, triggerType: nextType }))
          }
          value={form.triggerType}
        />
      </div>
    ) : (
      <div className="grid content-start gap-1.5">
        <div className={fieldLabelClass}>{t('picker.triggerType')}</div>
        <div className="admin-input cursor-default opacity-70">
          {currentTriggerLabel}
        </div>
      </div>
    )}

    {showTargetKind ? (
      <div className="grid content-start gap-1.5">
        <label className={fieldLabelClass} htmlFor="trigger-target-kind">
          {t('meta.targetKind')}
        </label>
        <select
          className="admin-input"
          id="trigger-target-kind"
          onChange={(nextEvent) =>
            setForm((current) => {
              const targetKind = nextEvent.target.value as TriggerTargetKind
              // A ticket or document trigger wakes an agent; a workflow cannot hold one.
              const triggerType = targetKind === 'workflow' && AGENT_ONLY_TRIGGER_TYPES.includes(current.triggerType)
                ? 'manual'
                : current.triggerType
              return { ...current, targetKind, triggerType }
            })
          }
          value={form.targetKind}
        >
          <option value="workflow">{t('meta.workflow')}</option>
          <option value="agent">{t('meta.agent')}</option>
        </select>
      </div>
    ) : null}

    {showSavedTarget ? (
      <div className="grid content-start gap-1.5">
        <div className={fieldLabelClass}>{t('facts.target')}</div>
        <div className="admin-input cursor-default opacity-70">
          {trigger?.agentId
            ? selectedAgent?.name ?? t('meta.agentId', { id: trigger.agentId.slice(0, 8) })
            : selectedWorkflowInstallation
              ? getWorkflowInstallationLabel(
                  selectedWorkflowInstallation,
                  templatesById,
                )
              : trigger?.workflowInstallationId
                ? t('meta.workflowId', { id: trigger.workflowInstallationId.slice(0, 8) })
                : t('meta.unknown')}
        </div>
      </div>
    ) : null}

    {chooseAgent ? (
      <div className="grid content-start gap-1.5">
        <label className={fieldLabelClass} htmlFor="trigger-agent">
          {t('meta.agent')}
        </label>
        <select
          className="admin-input"
          id="trigger-agent"
          onChange={(nextEvent) =>
            setForm((current) => ({
              ...current,
              agentId: nextEvent.target.value,
            }))
          }
          value={form.agentId}
        >
          {agents.length === 0 ? <option value="">{t('meta.noAgents')}</option> : null}
          {agents.map((agent) => (
            <option key={agent.id} value={agent.id}>
              {agentSelectionLabel(agent.name, agent.visibility)}
            </option>
          ))}
        </select>
      </div>
    ) : null}

    {agentTarget && !hideChannel ? (
      <FormField className="content-start" error={channelError} help={channelHint}
        id="trigger-channel" label={t('meta.channel')} required>
        <Select
          onChange={(nextEvent) =>
            setForm((current) => ({
              ...current,
              targetChannelId: nextEvent.target.value,
              channelEdit: (current.channelEdit ?? 0) + 1,
            }))
          }
          value={missingChannel ? '' : form.targetChannelId}
        >
          {missingChannel ? (
            <option disabled value="">{workflowText('unavailableChannel')}</option>
          ) : agentChannels.length === 0 ? (
            <option value="">{emptyChannel}</option>
          ) : null}
          {agentChannels.map((channel) => (
            <option key={channel.id} value={channel.id}>
              {formatTriggerChannel(channel)}
            </option>
          ))}
        </Select>
      </FormField>
    ) : null}

    {chooseWorkflow ? (
      <div className="grid gap-1.5 md:col-span-2">
        <label className={fieldLabelClass} htmlFor="trigger-workflow-installation">
          {t('meta.workflow')}
        </label>
        <select
          className="admin-input"
          id="trigger-workflow-installation"
          onChange={(nextEvent) =>
            setForm((current) => ({
              ...current,
              workflowInstallationId: nextEvent.target.value,
            }))
          }
          value={form.workflowInstallationId}
        >
          {workflowInstallations.length === 0 ? (
            <option value="">{t('meta.noWorkflows')}</option>
          ) : null}
          {workflowInstallations.map((installation) => (
            <option key={installation.id} value={installation.id}>
              {getWorkflowInstallationLabel(installation, templatesById)}
            </option>
          ))}
        </select>
      </div>
    ) : null}

    {triggerVisibilityIsChosen(form, selectedAgent, trigger) ? (
      <TriggerVisibilityField
        manual={form.triggerType === 'manual'}
        onChange={(visibility) => {
          if (visibility !== displayedVisibility) setForm((current) => ({ ...current, visibility }))
        }}
        value={displayedVisibility}
      />
    ) : null}
  </div>
  )
}

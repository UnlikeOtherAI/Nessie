import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  SETTING_KEYS,
  useWriteScopedSetting,
  type ResolvedSetting,
  type SettingScope,
} from '../../../facades/settings/hooks'
import { useAutosave } from '../../../hooks/useAutosave'
import { Icon } from '../../primitives/icons'
import { Input } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { SaveStatus } from '../../shared/SaveStatus'
import { ScopedSettingGate, ScopedSettingLock } from '../settings/ScopedSettingGate'
import { browserHomepageFieldState, decideBrowserHomepageSave } from './browser-homepage-state'

/** One level's whole row: a write replaces it, so every write carries both halves. */
type HomepageRow = { locked: boolean; value: string | null }

type BrowserHomepageFieldProps = {
  /** Whose home page this is, where a panel holds more than one level's. */
  label?: string
  scope: SettingScope
  /** The `browser.homepage` row from the panel's one settings query. */
  setting: ResolvedSetting | undefined
  /** Required at team scope: which team's cascade this level sits in. */
  teamId?: string | null
}

/**
 * Where an agent's browser lands, at whichever level of the cascade the panel
 * is showing.
 *
 * The field is a level of `browser.homepage`, not a property of the connected
 * account: an organisation that pins a start page has done so for the teams and
 * people below it whether or not they browse through the company's Browserbase
 * key. So the lock, the greying and the sentence naming the deciding level are
 * `ScopedSettingGate`'s, exactly as they are for the connection above it —
 * a second read-only treatment beside that one is the drift the gate exists to
 * stop.
 */
export const BrowserHomepageField = ({
  label,
  scope,
  setting,
  teamId = null,
}: BrowserHomepageFieldProps) => {
  const { t } = useTranslation('browserCloud')
  const write = useWriteScopedSetting()
  const state = browserHomepageFieldState(setting, scope)
  const [draft, setDraft] = useState(state.ownValue)
  const [invalid, setInvalid] = useState<string | null>(null)

  // The stored address arrives after the first paint, and again after every
  // write invalidates the query — including a write made at another level,
  // which can change what this one inherits. Seeding the box only from the
  // initial state would leave it showing an address the server no longer holds.
  useEffect(() => {
    setDraft(state.ownValue)
  }, [state.ownValue])

  /**
   * What this level holds, as the next write should send it. The address
   * write carries the lock this level holds, and the lock carries the address
   * the *server* has rather than whatever is in the box — so pressing the lock
   * can never commit an address nobody finished typing — and a lock pressed
   * while an address is still being sent keeps that address.
   */
  const held = useRef<HomepageRow>({ locked: state.lockedHere, value: state.ownValue || null })
  useEffect(() => {
    held.current = { locked: state.lockedHere, value: state.ownValue || null }
  }, [state.lockedHere, state.ownValue])
  const autosave = useAutosave<HomepageRow>(
    (row) => write.mutateAsync({
      key: SETTING_KEYS.browserHomepage, locked: row.locked, scope, teamId, value: row.value,
    }),
    () => {
      // Refused: the box and the next write go back to what the server holds.
      held.current = { locked: state.lockedHere, value: state.ownValue || null }
      setDraft(state.ownValue)
    },
  )
  const commit = (change: Partial<HomepageRow>) => {
    held.current = { ...held.current, ...change }
    autosave.save(held.current)
  }

  /** Leaving the box, or Enter, saves what is in it — once it is an address the browser may be sent to. */
  const save = () => {
    const decision = decideBrowserHomepageSave(draft)
    if (decision.kind === 'refused') {
      setInvalid(decision.message)
      return
    }
    setInvalid(null)
    const value = decision.kind === 'clear' ? null : decision.value
    if ((value ?? '') === state.ownValue) return
    if (value) setDraft(value)
    commit({ value })
  }

  const clear = () => {
    setInvalid(null)
    setDraft('')
    commit({ value: null })
  }

  return (
    <div className="mt-4 border-t border-[color:var(--sep)] pt-3">
      <ScopedSettingGate setting={setting}>
        <div className="grid gap-2">
          <FormField
            error={invalid ?? undefined}
            help={t('homepage.help')}
            label={label ?? t('homepage.label')}
          >
            <div className="relative">
              <Input
                autoComplete="off"
                className={state.overriddenHere ? 'pr-9' : undefined}
                // Deliberately not `type="url"`: the browser's own bubble would
                // pre-empt the schema's message, which is the one the server
                // would give and the one that says what is actually wrong with
                // the address.
                disabled={!state.canEdit}
                inputMode="url"
                onBlur={save}
                onChange={(event) => {
                  setDraft(event.target.value)
                  setInvalid(null)
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') save()
                }}
                placeholder={state.inheritedHomepage}
                spellCheck={false}
                type="text"
                value={draft}
              />
              {state.overriddenHere && state.canEdit ? (
                // The way back to the level above: this level's own address goes.
                <button
                  aria-label={t('homepage.clear')}
                  className="absolute inset-y-0 right-0 flex w-9 items-center justify-center text-[color:var(--tx3)] hover:text-[color:var(--tx)]"
                  onClick={clear}
                  onMouseDown={(event) => event.preventDefault()}
                  title={t('homepage.clear')}
                  type="button"
                >
                  <Icon name="x" size="sm" />
                </button>
              ) : null}
            </div>
          </FormField>
          <SaveStatus error={autosave.state === 'failed' ? t('homepage.saveFailed') : null}
            onRetry={autosave.retry} state={autosave.state} />
        </div>
      </ScopedSettingGate>

      {state.canEdit && scope !== 'user' ? (
        <div className="mt-3">
          <ScopedSettingLock
            locked={state.lockedHere}
            onChange={(locked) => commit({ locked })}
            scope={scope}
          />
        </div>
      ) : null}
    </div>
  )
}

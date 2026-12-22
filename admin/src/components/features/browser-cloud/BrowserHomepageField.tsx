import { useBrowserHomepage, type BrowserHomepageFieldProps } from './useBrowserHomepage'
import { Icon } from '../../primitives/icons'
import { Input } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { SaveStatus } from '../../shared/SaveStatus'
import { ScopedSettingGate, ScopedSettingLock } from '../settings/ScopedSettingGate'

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
  const { t, state, draft, setDraft, invalid, setInvalid, autosave, commit, save, clear } =
    useBrowserHomepage({ scope, setting, teamId })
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
                onBlur={() => save()}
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

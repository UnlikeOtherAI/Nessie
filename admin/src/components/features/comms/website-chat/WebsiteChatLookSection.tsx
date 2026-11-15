import { useTranslation } from 'react-i18next'
import {
  WebsiteChatDeviceSchema,
  WebsiteChatLanguageSchema,
  WebsiteChatPositionSchema,
  WebsiteChatShapeSchema,
  WebsiteChatSizeSchema,
  WebsiteChatThemeSchema,
  type WebsiteChatAppearance,
} from '@nessie/schemas'

import { Switch } from '../../../primitives/Switch'
import { Checkbox } from '../../../primitives/Checkbox'
import { TabBar } from '../../../primitives/TabBar'
import { Card } from '../../../shared/Card'
import { ColourField } from '../../../shared/ColourField'
import { Disclosure } from '../../../shared/Disclosure'
import { Select } from '../../../shared/FormControls'
import { SettingsRow } from '../../../shared/SettingsRows'
import { SetupStep } from '../../../shared/SetupStep'
import { TextSetting } from './TextSetting'
import { WebsiteChatMarkPicker } from './WebsiteChatMarkPicker'
import type { WebsiteChatEditor } from './useWebsiteChatEditor'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'

const nonEmpty = (value: string): boolean => value.trim().length > 0

/**
 * Step 1 — what the bubble and the panel look like. Every row is one choice
 * the preview beside it answers at once; the rare ones fold away.
 */
export const WebsiteChatLookSection = ({ editor }: { editor: WebsiteChatEditor }) => {
  const { t } = useTranslation('websiteChat')
  const openRoute = useOpenRoute()
  const look = editor.draft.appearance
  const set = (partial: Partial<WebsiteChatAppearance>, timing: 'now' | 'rest' = 'now') =>
    editor.change('appearance', partial, timing)
  const strip = <T extends string>(values: readonly T[], prefix: string) =>
    values.map((value) => ({ label: t(`${prefix}.${value}`), value }))
  return (
    <SetupStep number={1} testId="website-chat-look" title={t('look.title')}>
      <Card as="div" className="settings-group-rows" variant="section">
        <SettingsRow description={t('look.devicesHelp')} layout="stacked" title={t('look.devices')}>
          <div className="grid w-full gap-1">
            <div aria-label={t('look.devices')} className="flex flex-wrap gap-x-6" role="group">
              {WebsiteChatDeviceSchema.options.map((device) => (
                <Checkbox
                  checked={look.devices.includes(device)}
                  key={device}
                  label={t(`look.device.${device}`)}
                  onChange={(checked) => set({
                    devices: WebsiteChatDeviceSchema.options.filter((value) =>
                      value === device ? checked : look.devices.includes(value)),
                  })}
                  target="touch"
                />
              ))}
            </div>
            {look.devices.length === 0 ? (
              <p className="text-sm text-[color:var(--tx2)]" role="status">{t('look.devicesHidden')}</p>
            ) : null}
          </div>
        </SettingsRow>
        <SettingsRow description={t('look.colourHelp')} layout="stacked" title={t('look.colour')}>
          <ColourField label={t('look.colour')} onChange={(accent) => set({ accent })} value={look.accent} />
        </SettingsRow>
        <SettingsRow layout="stacked" title={t('look.mark')}>
          <WebsiteChatMarkPicker accent={look.accent} onChange={(icon) => set({ icon })} value={look.icon} />
        </SettingsRow>
        <SettingsRow title={t('look.corner')}>
          <TabBar
            ariaLabel={t('look.corner')}
            items={strip(WebsiteChatPositionSchema.options, 'look.corners')}
            onChange={(position) => set({ position })}
            role="radiogroup"
            size="sm"
            value={look.position}
          />
        </SettingsRow>
        <SettingsRow title={t('look.shape')}>
          <TabBar
            ariaLabel={t('look.shape')}
            items={strip(WebsiteChatShapeSchema.options, 'look.shapes')}
            onChange={(shape) => set({ shape })}
            role="radiogroup"
            size="sm"
            value={look.shape}
          />
        </SettingsRow>
        {look.shape === 'pill' ? (
          <SettingsRow title={t('look.label')}>
            <TextSetting
              label={t('look.label')}
              maxLength={40}
              onCommit={(label) => set({ label: label.trim() }, 'rest')}
              onFlush={editor.flush}
              rule={t('look.required')}
              validate={nonEmpty}
              value={look.label}
            />
          </SettingsRow>
        ) : null}
        <SettingsRow title={t('look.size')}>
          <TabBar
            ariaLabel={t('look.size')}
            items={strip(WebsiteChatSizeSchema.options, 'look.sizes')}
            onChange={(size) => set({ size })}
            role="radiogroup"
            size="sm"
            value={look.size}
          />
        </SettingsRow>
        <SettingsRow description={t('look.panelTitleHelp')} title={t('look.panelTitle')}>
          <TextSetting
            label={t('look.panelTitle')}
            maxLength={60}
            onCommit={(title) => set({ title: title.trim() }, 'rest')}
            onFlush={editor.flush}
            rule={t('look.required')}
            validate={nonEmpty}
            value={look.title}
          />
        </SettingsRow>
        <SettingsRow description={t('look.welcomeHelp')} layout="stacked" title={t('look.welcome')}>
          <TextSetting
            label={t('look.welcome')}
            maxLength={300}
            multiline
            onCommit={(welcome) => set({ welcome: welcome.trim() }, 'rest')}
            onFlush={editor.flush}
            rule=""
            validate={() => true}
            value={look.welcome}
          />
          <button
            className="mt-2 inline-block text-sm text-[color:var(--accent)] underline underline-offset-2"
            onClick={() => void openRoute('/comms/translation-settings')}
            type="button"
          >
            {t('look.translationSettings')}
          </button>
        </SettingsRow>
      </Card>
      <Disclosure data-testid="website-chat-look-more" label={t('look.more')}>
        <div className="settings-group-rows">
          <SettingsRow title={t('look.theme')}>
            <Select
              aria-label={t('look.theme')}
              onChange={(event) => set({ theme: WebsiteChatThemeSchema.parse(event.target.value) })}
              size="compact"
              value={look.theme}
            >
              {WebsiteChatThemeSchema.options.map((theme) => (
                <option key={theme} value={theme}>{t(`look.themes.${theme}`)}</option>
              ))}
            </Select>
          </SettingsRow>
          <SettingsRow description={t('look.languageHelp')} title={t('look.language')}>
            <Select
              aria-label={t('look.language')}
              onChange={(event) => set({ language: WebsiteChatLanguageSchema.parse(event.target.value) })}
              size="compact"
              value={look.language}
            >
              {WebsiteChatLanguageSchema.options.map((language) => (
                <option key={language} value={language}>
                  {language === 'auto' ? t('look.languageAuto') : t(`look.languages.${language}`)}
                </option>
              ))}
            </Select>
          </SettingsRow>
          <SettingsRow title={t('look.offset')}>
            <div className="flex items-center gap-2">
              <div className="w-24">
                <TextSetting
                  inputMode="numeric"
                  label={t('look.offset')}
                  onCommit={(value) => set({ offset: Number(value) }, 'rest')}
                  onFlush={editor.flush}
                  rule={t('look.offsetRule')}
                  type="number"
                  validate={(value) => /^\d+$/.test(value.trim()) && Number(value) >= 8 && Number(value) <= 64}
                  value={String(look.offset)}
                />
              </div>
              <span className="text-sm text-[color:var(--tx3)]">{t('look.offsetUnit')}</span>
            </div>
          </SettingsRow>
          <SettingsRow title={t('look.poweredBy')}>
            <Switch checked={look.poweredBy} label={t('look.poweredBy')} onChange={(poweredBy) => set({ poweredBy })} />
          </SettingsRow>
        </div>
      </Disclosure>
    </SetupStep>
  )
}

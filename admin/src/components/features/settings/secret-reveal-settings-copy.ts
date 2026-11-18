import type { TFunction } from 'i18next'
import { SECRET_REVEAL_HIDE_AFTER_SECONDS } from '@nessie/schemas'

import type { SecretRevealCopy } from '../secrets/secret-reveal-copy'

/** The shared Show and Copy, in the work interface's words (`settings` → `secrets.reveal.*`). */
export const settingsRevealCopy = (t: TFunction, name: string): SecretRevealCopy => ({
  copied: t('secrets.reveal.copied'), copy: t('secrets.reveal.copy'), copyFailed: t('secrets.reveal.copyFailed'),
  copyLabel: t('secrets.reveal.copyLabel', { name }), denied: t('secrets.reveal.denied'),
  failed: t('secrets.reveal.failed'), hiddenValue: t('secrets.reveal.hiddenValue'), hide: t('secrets.reveal.hide'),
  hideLabel: t('secrets.reveal.hideLabel', { name }),
  hidesItself: t('secrets.reveal.hidesItself', { seconds: SECRET_REVEAL_HIDE_AFTER_SECONDS }),
  rateLimited: t('secrets.reveal.rateLimited'), show: t('secrets.reveal.show'),
  showLabel: t('secrets.reveal.showLabel', { name }),
  verify: {
    cancel: t('common.cancel'), confirm: t('secrets.reveal.verify.confirm'), failed: t('secrets.reveal.verify.failed'),
    intro: t('secrets.reveal.verify.intro'), password: t('secrets.reveal.verify.password'),
    title: t('secrets.reveal.verify.title'), unavailable: t('secrets.reveal.verify.unavailable'),
    wrongCode: t('secrets.reveal.verify.wrongCode'), wrongPassword: t('secrets.reveal.verify.wrongPassword'),
    code: {
      authenticator: t('secrets.reveal.verify.authenticator'), code: t('secrets.reveal.verify.code'),
      describe: t('secrets.reveal.verify.codeDescribe'), resend: t('secrets.reveal.verify.resend'),
      sent: t('secrets.reveal.verify.codeSent'),
    },
  },
})

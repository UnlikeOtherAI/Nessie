import { useTranslation } from 'react-i18next'
import logo from '../../../../vendor/builderella/icon.svg'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { Button } from '../../primitives/Button'
import { Icon } from '../../primitives/icons'
import { GuideLink } from '../../shared/GuideLink'
import { PageBody } from '../../shared/PageBody'

function BuildFlow() {
  const { t } = useTranslation('dev')
  return <div className="rounded-2xl bg-[var(--panel-soft)] px-2 py-6 text-center">
    <div aria-hidden="true" className="relative grid h-20 grid-cols-3 items-center justify-items-center">
      <svg className="absolute inset-0 h-full w-full text-[color:var(--border-strong)]" viewBox="0 0 600 80"
        preserveAspectRatio="none" fill="none" stroke="currentColor" strokeWidth="1.5">
        <path d="M100 40H500 M350 40H375 Q400 40 400 26 Q400 12 425 12H500 M350 40H375 Q400 40 400 54 Q400 68 425 68H500" />
      </svg>
      <div className="relative grid size-12 place-items-center rounded-xl border border-[var(--sep)] bg-[var(--panel)]">
        <Icon name="terminal" size="lg" />
      </div>
      <img className="relative size-14" src={logo} alt="" />
      <div className="relative grid gap-1">
        {['computer', 'server', 'computer'].map((name, i) =>
          <div key={i} className="flex h-6 items-center gap-2 rounded-md border border-[var(--sep)] bg-[var(--panel)] px-2">
            <Icon name={name === 'server' ? 'server' : 'computer'} size="sm" />
            <Icon name="check" size="sm" className="text-[color:var(--executing)]" />
          </div>)}
      </div>
    </div>
    <div className="mt-3 grid grid-cols-3 items-start text-sm font-medium">
      <span>{t('builderella.jobs')}</span>
      <span>{t('builderella.title')}</span>
      <span>{t('builderella.workers')}</span>
    </div>
  </div>
}

export function BuilderellaIntro() {
  const { t } = useTranslation('dev')
  const open = useOpenRoute()
  return <PageBody>
    <article data-testid="builderella-intro" className="mx-auto grid w-full max-w-xl gap-5 py-3 sm:py-10">
      <div>
        <h2 className="text-2xl font-semibold tracking-tight">{t('builderella.headline')}</h2>
        <p className="mt-2 leading-relaxed text-[color:var(--tx2)]">{t('builderella.why')}</p>
      </div>
      <BuildFlow />
      <p className="leading-relaxed text-[color:var(--tx2)]">{t('builderella.how')}</p>
      <div className="border-t border-[var(--sep)] pt-5">
        <h3 className="font-semibold">{t('builderella.connect')}</h3>
        <p className="mt-1 leading-relaxed text-[color:var(--tx2)]">{t('builderella.setup')}</p>
        <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2">
          <Button variant="primary" onClick={() => open('/dev/machines')}>{t('machines.title')}</Button>
          <GuideLink href="https://github.com/UnlikeOtherAI/builderella" testId="builderella-repo">
            {t('builderella.repo')}
          </GuideLink>
          <GuideLink href="https://nessie.works/docs/dev#builderella" testId="builderella-guide" />
        </div>
      </div>
    </article>
  </PageBody>
}

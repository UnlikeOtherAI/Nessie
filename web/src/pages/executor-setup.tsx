import type { ReactNode } from 'react'

import { useCopy } from '../i18n/catalog'
import { useLocale } from '../i18n/locale-context'
import { LocalLink } from '../i18n/paths'
import { Rich } from '../i18n/rich'
import { DownloadCard } from './docs-card'
import { GuideSection } from './guide-section'

const repository = 'https://github.com/UnlikeOtherAI/nessie-computer'
const releases = `${repository}/releases`
const tags: Record<string, (children: ReactNode) => ReactNode> = {
  development: (children) => <LocalLink to="/docs/development">{children}</LocalLink>,
  localModels: (children) => <LocalLink to="/docs/local-models">{children}</LocalLink>,
  computers: (children) => <LocalLink to="/docs/executors#find-your-computers">{children}</LocalLink>,
}
const Command = ({ children }: { children: string }) => <pre><code>{children}</code></pre>

export const ExecutorSetupPage = () => {
  const copy = useCopy('executorSetup')
  const { code } = useLocale()
  const guide = `${repository}/blob/main/docs/wiki/${code}/Install-Nessie-Computer.md`
  return (
    <>
      <p>{copy.intro}</p>
      <DownloadCard />
      <p><a href={releases}>{copy.downloads}</a> · <a href={guide}>{copy.guide}</a></p>

      <h2 id="macos">{copy.macos.heading}</h2>
      <p>{copy.macos.body}</p>
      <p><a href={`${releases}/latest/download/Nessie-Computer-macOS-Apple-Silicon.dmg`}>{copy.downloads} (.dmg)</a></p>
      <p><a href={`${repository}/blob/main/CONTRIBUTING.md#intel-mac-command-line`}>{copy.macos.intelCli} (Intel, macOS 12+)</a></p>

      <h2 id="windows">{copy.windows.heading}</h2>
      <p>{copy.windows.body}</p>
      <p><a href={`${releases}/latest/download/Nessie-Computer-Windows-x64.msi`}>{copy.downloads} (.msi)</a></p>

      <h2 id="debian-ubuntu">{copy.debianHeading}</h2>
      <p>{copy.linux}</p>
      <p><a href={`${releases}/latest/download/Nessie-Computer-Linux-x64.deb`}>Nessie-Computer-Linux-x64.deb</a></p>
      <Command>sudo apt install ./Nessie-Computer-Linux-x64.deb</Command>

      <h2 id="fedora-rocky-alma">{copy.fedoraHeading}</h2>
      <p>{copy.linuxServices}</p>
      <p><a href={`${releases}/latest/download/Nessie-Computer-Linux-x64.rpm`}>Nessie-Computer-Linux-x64.rpm</a></p>
      <Command>sudo dnf install ./Nessie-Computer-Linux-x64.rpm</Command>

      <h2 id="command-line"><code>nessie-computer</code></h2>
      <p>{copy.cli}</p>
      <Command>{`nessie-computer --version
nessie-computer --help`}</Command>

      <h2 id="connect-a-team">{copy.pair.heading}</h2>
      <p><Rich text={copy.pair.intro} /></p>
      <ol>{copy.pair.steps.map((step) => <li key={step}><Rich text={step} /></li>)}</ol>
      <Command>nessie-computer add</Command>
      <p><Rich text={copy.pair.desktop} /></p>
      <p><Rich text={copy.pair.permissions} /></p>
      <Command>{`nessie-computer teams
nessie-computer access show
nessie-computer help access`}</Command>
      <p><Rich tags={tags} text={copy.pair.next} /></p>
      <GuideSection copy={copy.share} id="share-when-you-connect" tags={tags} />
      <GuideSection copy={copy.reconnect} id="connection-recovery" tags={tags} />

      <h2 id="startup-status-updates">{copy.startupHeading}</h2>
      <p><Rich text={copy.startup} /></p>
      <Command>{`nessie-computer status
nessie-computer pause
nessie-computer resume
nessie-computer help settings`}</Command>
      <p><a href={guide}>{copy.guide}</a></p>
    </>
  )
}

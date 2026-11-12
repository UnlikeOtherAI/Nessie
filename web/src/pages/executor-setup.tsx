// The executor installation page. The commands and paths are code and stay
// here; the prose is the `executorSetup` catalog.
import type { ReactNode } from 'react'

import { useCopy } from '../i18n/catalog'
import { LocalLink } from '../i18n/paths'
import { Rich } from '../i18n/rich'

/** A command or path that is spelled the same in every language, placed in a sentence by tag. */
const literal = (text: string) => () => <code>{text}</code>

const tags: Record<string, (children: ReactNode) => ReactNode> = {
  development: (children) => <LocalLink to="/docs/development">{children}</LocalLink>,
  daemonCommand: literal('nessie-executor daemon --executor <executor-id>'),
  executors: (children) => <LocalLink to="/docs/executors">{children}</LocalLink>,
  linuxLog: literal('journalctl --user -u nessie-executor@<executor-id>'),
  localModels: (children) => <LocalLink to="/docs/local-models">{children}</LocalLink>,
  macLog: literal('~/Library/Logs/NessieExecutor/<executor-id>.log'),
  stateDir: literal('~/.local/state/nessie-executor/'),
  wingetUpgrade: literal('winget upgrade --exact --id UnlikeOtherAI.NessieExecutor'),
}

const Prose = ({ text }: { text: string }) => (
  <p><Rich tags={tags} text={text} /></p>
)

const Command = ({ children }: { children: string }) => (
  <pre><code>{children}</code></pre>
)

export const ExecutorSetupPage = () => {
  const copy = useCopy('executorSetup')
  return (
    <>
      <Prose text={copy.intro} />

      <h2 id="macos">{copy.macos.heading}</h2>
      <Prose text={copy.macos.cli} />
      <Command>brew install unlikeotherai/tap/nessie-executor</Command>
      <Prose text={copy.macos.apps} />
      <Command>{`brew install --cask unlikeotherai/tap/nessie
brew install --cask unlikeotherai/tap/nessie-executor-app`}</Command>
      <Prose text={copy.macos.choose} />

      <h2 id="debian-ubuntu">{copy.debian.heading}</h2>
      <Prose text={copy.debian.intro} />
      <Command>{`sudo apt-get update
sudo apt-get install -y curl ca-certificates
sudo install -d -m 0755 /etc/apt/keyrings
curl -fsSL https://packages.nessie.works/nessie-executor.asc | sudo tee /etc/apt/keyrings/nessie-executor.asc >/dev/null
echo "deb [arch=amd64 signed-by=/etc/apt/keyrings/nessie-executor.asc] https://packages.nessie.works/apt stable main" | sudo tee /etc/apt/sources.list.d/nessie-executor.list >/dev/null
sudo apt-get update
sudo apt-get install nessie-executor`}</Command>

      <h2 id="fedora-rocky-alma">{copy.fedora.heading}</h2>
      <Prose text={copy.fedora.intro} />
      <Command>{`sudo curl -fsSL https://packages.nessie.works/nessie-executor.repo -o /etc/yum.repos.d/nessie-executor.repo
sudo dnf install nessie-executor`}</Command>
      <Prose text={copy.fedora.services} />

      <h2 id="windows">{copy.windows.heading}</h2>
      <Prose text={copy.windows.intro} />
      <Command>winget install --exact --id UnlikeOtherAI.NessieExecutor</Command>
      <Prose text={copy.windows.open} />

      <h2 id="connect-a-team">{copy.pair.heading}</h2>
      <Prose text={copy.pair.intro} />
      <Command>nessie-executor login --api nessie --workspace "/path/to/work"</Command>
      <Prose text={copy.pair.ownServer} />
      <ol>
        {copy.pair.steps.map((step) => (
          <li key={step}><Rich tags={tags} text={step} /></li>
        ))}
      </ol>
      <Prose text={copy.pair.next} />
      <Prose text={copy.pair.another} />
      <Command>{`nessie-executor teams
nessie-executor permissions --executor <executor-id>
nessie-executor permissions --executor <executor-id> --allow-all --deny "git push *"
nessie-executor permissions --executor <executor-id> --allow "git *,pnpm *"`}</Command>
      <Prose text={copy.pair.permissions} />
      <Prose text={copy.pair.terminal} />

      <h2 id="imessage">{copy.imessage.heading}</h2>
      <Prose text={copy.imessage.intro} />
      <Prose text={copy.imessage.turnOn} />
      <Prose text={copy.imessage.receive} />
      <Prose text={copy.imessage.send} />
      <Prose text={copy.imessage.safeguards} />

      <h2 id="startup-status-updates">{copy.startup.heading}</h2>
      <Prose text={copy.startup.autostart} />
      <Command>{`nessie-executor status
nessie-executor enable <executor-id>
nessie-executor disable <executor-id>`}</Command>
      <Prose text={copy.startup.foreground} />
      <Prose text={copy.startup.logs} />
      <Prose text={copy.startup.upgrade} />
      <Command>{`brew upgrade nessie-executor
sudo apt-get update && sudo apt-get install --only-upgrade nessie-executor
sudo dnf upgrade nessie-executor`}</Command>
      <Prose text={copy.startup.windowsUpgrade} />
      <Prose text={copy.startup.remove} />
      <Prose text={copy.startup.details} />
    </>
  )
}

import { useEffect, useState } from 'react'
import { desktopPlatform, isDesktopApp } from '../../../../lib/desktop'
import { executorCompanionStatus } from '../../../../lib/executor-companion'
import { readPlatformHint } from '../../../../lib/platform'
import type { ComputerOs, ComputersShell } from './computers-home-model'

/**
 * Which desktop the browser says it is on, to put "This computer" on its
 * download. A phone or tablet is none of them: the install happens on the
 * computer itself.
 */
const visitorOs = (): ComputerOs | undefined => {
  const hint = readPlatformHint()
  if (/iphone|ipad|ipod|android/i.test(hint)) return undefined
  if (/mac/i.test(hint)) return 'macos'
  if (/win/i.test(hint)) return 'windows'
  if (/linux|x11/i.test(hint)) return 'linux'
  return undefined
}

const webShell = (): ComputersShell => {
  const os = desktopPlatform() ?? visitorOs()
  return { kind: 'web', ...(os ? { visitorOs: os } : {}) }
}

/**
 * Where the Computers page is read from. Nessie Desktop on Windows or Linux
 * can connect the computer it runs on itself, so it reads as `desktop`; on a
 * Mac the menu bar app owns its connections, so Desktop there reads like a
 * browser on a Mac. The answer comes from the shell, never from a user agent.
 */
export const useComputersShell = (): ComputersShell => {
  const [shell, setShell] = useState<ComputersShell>(webShell)
  useEffect(() => {
    if (!isDesktopApp()) return
    let active = true
    void executorCompanionStatus().then((companion) => {
      if (active && companion.platform !== 'macos' && ['available', 'workspace_only'].includes(companion.availability)) {
        setShell({ kind: 'desktop', os: companion.platform })
      }
    }).catch(() => undefined)
    return () => { active = false }
  }, [])
  return shell
}

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { createBrowserProductUsage, readUsagePlatform, usageStorageKey } from '../lib/product-usage-browser'
import { attachProductUsage, USAGE_ENDPOINTS, type ProductUsage } from '../lib/product-usage'
import { NATIVE_SHELL_INFO_EVENT } from '../lib/native-shell'
import { matchSurface } from '../navigation/surfaces'
import { useAuthSession } from './AuthSessionProvider'
import { isFamilySurfaceSection } from '../navigation/family-sections'

const ProductUsageContext = createContext<ProductUsage | null>(null)
export const useProductUsage = () => useContext(ProductUsageContext)

/** Owns optional counts for the current signed-in context; identity never enters the counter. */
export const ProductUsageProvider = ({ children }: { children: ReactNode }) => {
  const { me } = useAuthSession()
  const { pathname } = useLocation()
  const [platform, setPlatform] = useState(readUsagePlatform)
  const [usage, setUsage] = useState<ProductUsage | null>(null)
  const endpoint = import.meta.env.VITE_PRODUCT_ANALYTICS_ENDPOINT ?? USAGE_ENDPOINTS[0]
  const userId = me?.user.id
  const organizationId = me?.context.organizationId
  const teamId = me?.context.teamId
  const section = matchSurface(pathname)?.surface.section ?? null
  // Finance and Tables are not product-usage areas: the collector's schema names a fixed set.
  // Family sections are not usage areas yet; adding one changes the usage contract.
  const area = section === 'finance' || section === 'tables' || isFamilySurfaceSection(section) ? null : section

  useEffect(() => {
    const readPlatform = () => setPlatform(readUsagePlatform())
    window.addEventListener(NATIVE_SHELL_INFO_EVENT, readPlatform)
    readPlatform()
    return () => window.removeEventListener(NATIVE_SHELL_INFO_EVENT, readPlatform)
  }, [])

  useEffect(() => {
    if (!userId || !platform) return
    const owner = createBrowserProductUsage(endpoint, platform)
    setUsage(owner)
    attachProductUsage(owner)
    owner.restore()
    const visibility = () => {
      owner.pause(document.hidden)
      if (document.hidden) void owner.flush()
    }
    visibility()
    const input = (event: Event) => { if (event.isTrusted) owner.input() }
    const leave = () => { owner.pause(true); void owner.flush() }
    const storage = (event: StorageEvent) => {
      if (event.storageArea === localStorage && (event.key === null || event.key === usageStorageKey(endpoint))) {
        owner.storageChanged()
      }
    }
    const timer = window.setInterval(() => { void owner.flush() }, 15_000)
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('pagehide', leave)
    window.addEventListener('blur', leave)
    window.addEventListener('focus', visibility)
    window.addEventListener('pageshow', visibility)
    window.addEventListener('storage', storage)
    window.addEventListener('pointerdown', input, { passive: true })
    window.addEventListener('keydown', input)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('pagehide', leave)
      window.removeEventListener('blur', leave)
      window.removeEventListener('focus', visibility)
      window.removeEventListener('pageshow', visibility)
      window.removeEventListener('storage', storage)
      window.removeEventListener('pointerdown', input)
      window.removeEventListener('keydown', input)
      attachProductUsage(null)
      owner.dispose()
      setUsage(null)
    }
  }, [endpoint, platform, userId, organizationId, teamId])

  useEffect(() => { usage?.openArea(area) }, [usage, area])
  return <ProductUsageContext.Provider value={usage}>{children}</ProductUsageContext.Provider>
}

import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'

/** Shared render gate; pages also gate their queries and the API checks live membership. */

type OrganizationAdminGateProps = {
  children?: ReactNode
}

export const OrganizationAdminGate = ({ children }: OrganizationAdminGateProps) => {
  const { t } = useTranslation('common')
  const isOrganizationAdmin = useIsOrganizationAdmin()

  if (!isOrganizationAdmin) {
    return (
      <section className="flex h-full items-center justify-center text-[color:var(--tx3)]">
        {t('adminAccessRequired')}
      </section>
    )
  }

  return <>{children}</>
}

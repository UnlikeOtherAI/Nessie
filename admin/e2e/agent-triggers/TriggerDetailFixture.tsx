import { TriggerDetail } from '../../src/components/features/triggers/TriggerDetail'
import { TriggerDeliveryTable } from '../../src/components/features/triggers/TriggerDeliveryTable'
import { useTriggerDeliveries } from '../../src/facades/triggers/hooks'
import { PaginationFooter } from '../../src/components/shared/PaginationFooter'
import { PageBody, PageFooter } from '../../src/components/shared/PageBody'
import type { ComponentProps } from 'react'

export const TriggerDetailFixture = (props: ComponentProps<typeof TriggerDetail>) => {
  const history = useTriggerDeliveries(props.trigger.id)
  return <div className="flex h-dvh min-h-0 flex-col"><PageBody>
    <TriggerDetail {...props} /><TriggerDeliveryTable history={history} />
  </PageBody><PageFooter><PaginationFooter {...history} /></PageFooter></div>
}

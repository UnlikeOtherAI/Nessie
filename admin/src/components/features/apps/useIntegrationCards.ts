import type { IntegrationSlug } from '@nessie/schemas'
import { INTEGRATION_GROUPS } from './integrations-shelf'
import { appText } from '../../../i18n/apps'
import { useSlackPostingEnabled } from '../../../facades/connections/hooks'

const integrationGroupText = (group: string): string => appText(`integrations.groups.${group}`)
const integrationName = (slug: IntegrationSlug): string => appText(`integrations.items.${slug}.name`)
const integrationDescription = (slug: IntegrationSlug): string => appText(`integrations.items.${slug}.description`)

export function useIntegrationCards(query: string) {
  const slackPosting = useSlackPostingEnabled()
  const term = query.trim().toLocaleLowerCase()
  return INTEGRATION_GROUPS.flatMap(group => group.items.map(({ slug }) => ({
    slug, name: integrationName(slug), category: integrationGroupText(group.id),
    description: slug === 'slack' && !slackPosting
      ? appText('integrations.items.slack.descriptionPostingOff') : integrationDescription(slug),
  }))).filter(item => [item.name, item.slug, item.category, item.description]
    .some(text => text.toLocaleLowerCase().includes(term)))
}

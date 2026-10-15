import { useQueryClient } from '@tanstack/react-query'
import { AnnouncementConfirmationControl } from '../../src/components/features/channels/AnnouncementConfirmationControl'

const MESSAGE = '84000000-0000-4000-8000-000000000001'

export const AnnouncementConfirmationPeople = () => {
  const client = useQueryClient()
  return <article className="mx-auto max-w-2xl" aria-label="Team announcement">
    <h1>Team announcement</h1>
    <p>Please acknowledge the updated handover.</p>
    <button onClick={() => void client.invalidateQueries({
      queryKey: ['announcement-confirmation', MESSAGE, 'status'],
    })}>Refresh confirmation names</button>
    <AnnouncementConfirmationControl messageId={MESSAGE} isAuthor={false} canViewStatus />
  </article>
}

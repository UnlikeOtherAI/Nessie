import { TaskSetForm } from '../components/features/task-sets/TaskSetForm'
import { useNewBatch } from '../components/features/task-sets/useNewBatch'
import { PageBody } from '../components/shared/PageBody'
import { ScreenHeader } from '../components/shared/ScreenHeader'

export const TaskSetCreatePage = () => {
  const { title, form } = useNewBatch()
  return (
    <section className="flex h-full min-h-0 flex-col">
      <ScreenHeader title={title} />
      <PageBody>
        <TaskSetForm key={form.identity} {...form} />
      </PageBody>
    </section>
  )
}

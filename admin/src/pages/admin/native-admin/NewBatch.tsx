import type { AdminPublisher } from '../../../lib/native-admin-presentation'
import { useNewBatch } from '../../../components/features/task-sets/useNewBatch'
import { BatchForm } from './BatchForm'

export default function NewBatch({ publish }: AdminPublisher) {
  const { title, form } = useNewBatch()
  return <BatchForm key={form.identity} publish={publish} title={title} items={[]} form={form} />
}

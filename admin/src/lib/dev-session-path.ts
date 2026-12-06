export const devTaskPath = (computerId: string, taskId: string): string =>
  `/dev/${encodeURIComponent(computerId)}/${encodeURIComponent(taskId)}`

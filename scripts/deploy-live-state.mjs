export function parseLiveDeployment(record) {
  const match = /^v1 ([0-9a-f]{40}) ([0-9a-f]{40})\n?$/.exec(record)
  if (!match) throw new Error('Live deployment state is missing, pending or invalid; automatic promotion is blocked')
  return { sha: match[1], sourceSha: match[2] }
}

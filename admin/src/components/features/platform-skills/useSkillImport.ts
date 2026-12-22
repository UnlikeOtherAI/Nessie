import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { CatalogSourceSchema } from '@nessie/schemas'
import { useQueryClient } from '@tanstack/react-query'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { platformSkillKeys } from '../../../facades/platform-skills/keys'

const Preview = z.object({ commit: z.string(), appsCount: z.number(), skills: z.array(z.object({ slug: z.string(),
  name: z.string(), description: z.string(), category: z.string(), origin: z.enum(['nessie', 'community']),
    source: CatalogSourceSchema })) })
type Candidate = z.infer<typeof Preview>['skills'][number]
export function useSkillImport(onClose: () => void) {
  const { t } = useTranslation('platformSkills'), api = useApiClient(), queries = useQueryClient()
  const [commit, setCommit] = useState(''), [pending, setPending] = useState(false), [error, setError] = useState('')
  const [preview, setPreview] = useState<z.infer<typeof Preview> | null>(null)
  const [selected, setSelected] = useState<string[]>([]), [opened, setOpened] = useState<Candidate | null>(null)
  const update = (value: string) => {
    setCommit(value)
    setPreview(null)
    setOpened(null)
  }
  const view = async () => {
    setPending(true); setError('')
    try {
      const result = await api.post<z.infer<typeof Preview>>('/api/v1/agents/platform-skills/import/preview', { commit },
        undefined, Preview)
      setPreview(result); setSelected(result.skills.map(skill => skill.slug))
    } catch { setError(t('importError')) } finally { setPending(false) }
  }
  const save = async () => {
    if (!preview) return
    setPending(true); setError('')
    try {
      await api.post('/api/v1/agents/platform-skills/import', { commit: preview.commit, slugs: selected })
      await queries.invalidateQueries({ queryKey: platformSkillKeys.all }); onClose()
    } catch { setError(t('importError')) } finally { setPending(false) }
  }
  return { t, commit, update, preview, pending, error, selected, setSelected, opened, setOpened, view, save }
}

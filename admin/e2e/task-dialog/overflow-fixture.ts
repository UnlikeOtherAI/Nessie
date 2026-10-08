import type { TaskAttachmentRecord } from '@nessie/schemas'
import type { TaskRecord } from '../../src/facades/tasks/hooks'

/** Live-width regression: long Czech text, an unbroken identifier and a table. */
export const applyOverflowFixture = (
  task: TaskRecord, attachments: TaskAttachmentRecord[], enabled: boolean, unsafeIssue: string | null,
): void => {
  if (!enabled) return
  task.title = 'Exporty statistik: vratné položky (vouchery/zálohy) nesedí mezi reporty '
    + 'a kontrolním přehledem objednávek'
  task.detail = 'Klient nedokáže srovnat zářijové tržby z našich exportů s vlastním dashboardem.\n\n'
    + 'Identifikátor: ' + 'ExportStatistikVratnePolozky'.repeat(12)
    + '\n\n| Report | Tržby | Zálohy | Vouchery | Kontrola |\n| --- | --- | --- | --- | --- |\n'
    + '| Zářijový kontrolní přehled objednávek | 123456789 | 123456789 | 123456789 | Kontrola exportu |'
  task.purpose = 'Porovnat tržby a zálohy mezi exporty a kontrolním přehledem.'
  if (task.externalLink && unsafeIssue) task.externalLink.externalUrl = unsafeIssue
  const link = attachments.find((entry) => entry.external?.status === 'link')
  if (link?.external) attachments.push({
    ...link,
    id: '90000000-0000-4000-8000-000000000019' as TaskAttachmentRecord['id'],
    filename: 'Statistics export fix',
    external: { ...link.external, externalUrl: 'https://github.com/acme/product/pull/42',
      title: 'Statistics export fix — pull request' },
  })
}

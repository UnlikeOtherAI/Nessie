import type { ToolCallEntry } from '@nessie/schemas';
import { useTranslation } from 'react-i18next';
import { useAuthSession } from '../../../providers/AuthSessionProvider';
import { toolCallOutcomeTone } from '../../shared/agent-presentation';
import { useAttachmentViewer } from '../../shared/AttachmentViewer';
import { Card } from '../../shared/Card';
import { EmptyState } from '../../shared/EmptyState';
import { ToolScreenshots } from '../../shared/ToolScreenshots';
import { Pill } from '../../primitives/Pill';
import { SectionLabel } from '../../primitives/SectionLabel';

type ToolExecutionLogProps = {
  entries: ToolCallEntry[];
};

const compactPreview = (value: string, maxLength = 160): string => {
  const normalized = value.replace(/\s+/g, ' ').trim();
  return normalized.length <= maxLength
    ? normalized
    : `${normalized.slice(0, maxLength - 1)}…`;
};

export const ToolExecutionLog = ({ entries }: ToolExecutionLogProps) => {
  const { t } = useTranslation('agents');
  const { token } = useAuthSession();
  // A call's screenshots open full size in the shared viewer.
  const { attachmentViewer, openAttachment } = useAttachmentViewer(token);

  return (
    <section className="grid gap-3">
      <SectionLabel>{t('tools.executionLog')}</SectionLabel>
      {entries.length === 0 ? (
        <EmptyState>{t('tools.noCalls')}</EmptyState>
      ) : (
        entries.map((entry, index) => (
          // An API from before the screenshots sends no id.
          <Card key={entry.id ?? `${entry.runId}:${entry.startedAt}:${index}`}>
            <div className="flex items-center justify-between gap-3">
              <div className="font-mono text-sm text-[var(--thinking)]">{entry.toolName}</div>
              <Pill tone={toolCallOutcomeTone(entry.success)}>
                {entry.success === undefined ? t('tools.running') : entry.success ? t('tools.success') : t('tools.failed')}
              </Pill>
            </div>
            {entry.durationMs !== undefined && entry.durationMs > 0 ? (
              <div className="mt-2 text-xs uppercase tracking-[0.16em] text-[color:var(--tx3)]">
                {`${entry.durationMs} ms`}
              </div>
            ) : null}
            <div className="mt-3 text-sm leading-6 text-[color:var(--tx2)]">
              {compactPreview(entry.outputPreview ?? entry.inputSummary)}
            </div>
            <ToolScreenshots
              attachments={entry.attachments}
              className="mt-3"
              onOpen={openAttachment}
              token={token}
            />
          </Card>
        ))
      )}
      {attachmentViewer}
    </section>
  );
};

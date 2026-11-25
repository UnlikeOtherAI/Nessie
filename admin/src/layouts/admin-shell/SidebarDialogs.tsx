import { readNativeShellInfo } from '../../lib/native-shell';
import { NativeIphoneChat } from './NativeIphoneChat';
import { Suspense, useEffect } from 'react';
import { CreateChannelDialog } from '../../components/shared/CreateChannelDialog';
import { CreateProjectDialog } from '../../components/shared/CreateProjectDialog';
import { lazyDoorway, preloadWhenIdle } from '../../hooks/lazy-doorway';
import type { ChannelRecord } from '../../lib/api-client';
import type { CreateChannelTarget } from './types';

// The ticket dialog is the largest thing Create opens. Its code stays out of
// the first download (docs/standards/admin/first-load.md) and is mounted only
// while open; a ticket begun and dismissed is kept by the draft store.
const CreateTicketDialog = lazyDoorway(() =>
  import('../../components/features/projects/kanban/CreateTicketDialog').then((module) => module.CreateTicketDialog));

type SidebarDialogsProps = {
  createChannelTarget: CreateChannelTarget | null;
  createProjectOpen: boolean;
  createTicketOpen: boolean;
  onCloseCreateChannel: () => void;
  onCloseCreateProject: () => void;
  onCloseCreateTicket: () => void;
  onCreatedChannel: (channel: ChannelRecord) => void;
};

export const SidebarDialogs = ({
  createChannelTarget,
  createProjectOpen,
  createTicketOpen,
  onCloseCreateChannel,
  onCloseCreateProject,
  onCloseCreateTicket,
  onCreatedChannel,
}: SidebarDialogsProps) => {
  // Ticket is opened from the Create menu and from the phones' native sheet,
  // which cannot say a press is coming. So the dialog is fetched once the
  // shell is up, and either press finds it loaded.
  useEffect(() => { preloadWhenIdle(CreateTicketDialog); }, []);

  const native = readNativeShellInfo()?.menuColumns === 1;
  const nativeChannel = native && createChannelTarget?.scope === 'standalone';
  return (
    <>
      {nativeChannel ? <NativeIphoneChat path="/compose/channel" close={onCloseCreateChannel} /> : <CreateChannelDialog
        onClose={onCloseCreateChannel}
        onCreated={onCreatedChannel}
        open={createChannelTarget !== null}
        projectName={createChannelTarget?.projectName}
        projectId={createChannelTarget?.projectId}
        scope={createChannelTarget?.scope}
        teamId={createChannelTarget?.teamId}
      />}
      {native && createProjectOpen ? <NativeIphoneChat path="/compose/project" close={onCloseCreateProject} />
        : <CreateProjectDialog onClose={onCloseCreateProject} open={createProjectOpen} />}
      {createTicketOpen ? (
        <Suspense fallback={null}>
          <CreateTicketDialog onClose={onCloseCreateTicket} open />
        </Suspense>
      ) : null}
    </>
  );
};

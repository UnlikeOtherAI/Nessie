import { readNativeShellInfo } from '../../lib/native-shell';
import { NativePhoneChat } from './NativePhoneChat';
import { Suspense, useEffect } from 'react';
import { lazyDoorway, preloadWhenIdle } from '../../hooks/lazy-doorway';
import type { ChannelRecord } from '../../lib/api-client';
import type { CreateChannelTarget } from './types';

const CreateChannelDialog = lazyDoorway(() =>
  import('../../components/shared/CreateChannelDialog').then((module) => module.CreateChannelDialog));

const CreateProjectDialog = lazyDoorway(() =>
  import('../../components/shared/CreateProjectDialog').then((module) => module.CreateProjectDialog));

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
  useEffect(() => {
    preloadWhenIdle(CreateChannelDialog, CreateProjectDialog);
    preloadWhenIdle(CreateTicketDialog);
  }, []);

  const native = readNativeShellInfo()?.menuColumns === 1;
  const nativeChannel = native && createChannelTarget !== null;
  const channelComposePath = createChannelTarget?.projectId
    ? `/compose/channel?projectId=${encodeURIComponent(createChannelTarget.projectId)}`
    : '/compose/channel';
  return (
    <>
      {nativeChannel ? <NativePhoneChat path={channelComposePath} close={onCloseCreateChannel} />
        : createChannelTarget !== null ? (
          <Suspense fallback={null}>
            <CreateChannelDialog
              onClose={onCloseCreateChannel}
              onCreated={onCreatedChannel}
              open
              projectName={createChannelTarget.projectName}
              projectId={createChannelTarget.projectId}
              scope={createChannelTarget.scope}
              teamId={createChannelTarget.teamId}
            />
          </Suspense>
        ) : null}
      {native && createProjectOpen ? <NativePhoneChat path="/compose/project" close={onCloseCreateProject} />
        : createProjectOpen ? (
          <Suspense fallback={null}>
            <CreateProjectDialog onClose={onCloseCreateProject} open />
          </Suspense>
        ) : null}
      {native && createTicketOpen ? (
        <NativePhoneChat path="/compose/ticket" close={onCloseCreateTicket} />
      ) : (
        <>
          {createTicketOpen ? (
            <Suspense fallback={null}>
              <CreateTicketDialog onClose={onCloseCreateTicket} open />
            </Suspense>
          ) : null}
        </>
      )}
    </>
  );
};

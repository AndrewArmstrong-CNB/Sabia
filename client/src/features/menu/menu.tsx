import { useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router';

import { EditMetadataDialog } from '@/features/library/components/edit-metadata-dialog';
import { ViewLyricsDialog } from '@/features/lyrics/components/view-lyrics';
import { ClearCacheDialog } from '@/features/menu/components/clear-cache';
import { InfoDialog } from '@/features/menu/components/info';
import { Sidebar } from '@/features/menu/components/sidebar/sidebar';
import { useDialog, type DialogMode } from '@/features/menu/hooks/use-dialog';
import { useMenuNav } from '@/features/menu/hooks/use-menu-nav';
import { QueuePlaybackListener } from '@/features/playback-queue/components/queue-playback-listener';
import { PlaylistsDialog } from '@/features/playlists/playlists-dialog';
import { CreateProfileDialog } from '@/features/profiles/components/create';
import { LeaderboardsDialog } from '@/features/profiles/components/leaderboards';
import { SelectProfileDialog } from '@/features/profiles/components/select';
import { watchScreenWindow } from '@/features/screen/screen-mode';
import { FlaggedSongsDialog } from '@/features/song-flags/flagged-songs-dialog';
import { DeleteSongDialog, FlagSongDialog } from '@/features/song-flags/song-flag-dialogs';
import { SongRequestsDialog } from '@/features/song-requests/song-requests-dialog';
import { JellyfinConnectDialog } from '@/features/sources/components/jellyfin-connect';
import { NavidromeConnectDialog } from '@/features/sources/components/navidrome-connect';
import { PlexConnectDialog } from '@/features/sources/components/plex-connect';
import { FolderSourceConfirmDialog } from '@/features/sources/components/source-change-warning';
import { useActiveTv } from '@/features/tv-sessions/use-tv-sessions';
import { SidebarInset } from '@/shared/components/ui/sidebar';

const SourceDialogs = ({ mode }: { mode: DialogMode }) => (
  <>
    {mode === 'folder-source-confirm' && <FolderSourceConfirmDialog />}
    {mode === 'jellyfin-connect' && <JellyfinConnectDialog />}
    {mode === 'navidrome-connect' && <NavidromeConnectDialog />}
    {mode === 'plex-connect' && <PlexConnectDialog />}
  </>
);

// Nothing sits behind the library, so a back input at the root has nowhere to go.
const ignoreBack = () => undefined;

export const MenuLayout = () => {
  const { mode } = useDialog();
  const location = useLocation();
  const activeTv = useActiveTv();
  const [screenOpen, setScreenOpen] = useState(false);
  useEffect(() => watchScreenWindow(setScreenOpen), []);

  const isContentPage = location.pathname !== '/';
  const overlayOpen = isContentPage || mode !== null;

  useMenuNav({ overlayOpen, onBack: ignoreBack });

  return (
    <Sidebar>
      <CreateProfileDialog />
      <SelectProfileDialog />
      <InfoDialog />
      <SongRequestsDialog />
      <LeaderboardsDialog />
      <EditMetadataDialog />
      <ViewLyricsDialog />
      <FlagSongDialog />
      <FlaggedSongsDialog />
      <PlaylistsDialog />
      <DeleteSongDialog />
      <ClearCacheDialog />
      <SourceDialogs mode={mode} />
      {/* While a TV is selected this browser only controls it, so it must not also start the queue. */}
      {activeTv === null && !screenOpen && <QueuePlaybackListener />}
      <SidebarInset>
        <Outlet />
      </SidebarInset>
    </Sidebar>
  );
};

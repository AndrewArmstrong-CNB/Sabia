import { ImageIcon, PackageIcon, ScrollTextIcon } from 'lucide-react';

import { t } from '@/i18n';
import type { Song } from '@/types/Song';

import type { ActionItemProps } from './action-item';

type BuildActionGroupsParams = {
  song: Song;
  onEditMetadata: () => void;
  onExport: () => void;
  onViewLyrics: () => void;
  refreshMetadata: (fileHash: string) => Promise<boolean | undefined>;
  run: (
    message: string,
    action: () => void | boolean | undefined | Promise<void | boolean | undefined>,
    onFalse?: string,
  ) => () => Promise<void>;
};

export function buildActionGroups({
  song,
  onEditMetadata,
  onExport,
  onViewLyrics,
  refreshMetadata,
  run,
}: BuildActionGroupsParams): ActionItemProps[][] {
  const groups: ActionItemProps[][] = [];
  const isNge = song.path.toLowerCase().endsWith('.nge');

  if (isNge) {
    groups.push([
      {
        icon: ScrollTextIcon,
        title: 'library.songDetails.songActions.viewLyrics',
        description: 'library.songDetails.songActions.showTheLyricsForThisDescription',
        onClick: onViewLyrics,
      },
    ]);
  }

  if (!isNge && !song.usdx) {
    groups.push([
      {
        icon: ImageIcon,
        title: 'library.songDetails.songActions.refreshMetadata',
        description: 'library.songDetails.songActions.reloadTitleArtistAlbumDurationDescription',
        onClick: run(
          t('library.songActions.metadataRefreshed', { title: song.title }),
          () => refreshMetadata(song.file_hash),
          t('library.songActions.nothingToRefresh', { title: song.title }),
        ),
      },
    ]);
  }

  groups.push([
    {
      icon: ImageIcon,
      title: 'library.songDetails.songActions.editMetadata',
      description: 'library.songDetails.songActions.editMetadataDescription',
      onClick: onEditMetadata,
    },
  ]);

  if (!isNge) {
    groups.push([
      {
        icon: PackageIcon,
        title: 'library.songDetails.songActions.exportNge',
        description: 'library.songDetails.songActions.createASingleFileBundleDescription',
        onClick: onExport,
      },
    ]);
  }

  return groups;
}

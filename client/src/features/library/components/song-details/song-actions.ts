import { FlagIcon, ImageIcon, PackageIcon, ScrollTextIcon, Trash2Icon } from 'lucide-react';

import { t } from '@/i18n';
import type { Song } from '@/types/Song';

import { isBundlePath } from '../../utils/bundle-path';
import type { ActionItemProps } from './action-item';

type BuildActionGroupsParams = {
  song: Song;
  onEditMetadata: () => void;
  onExport: () => void;
  onViewLyrics: () => void;
  onFlag: () => void;
  /** Only given to administrators. */
  onDelete?: () => void;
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
  onFlag,
  onDelete,
  refreshMetadata,
  run,
}: BuildActionGroupsParams): ActionItemProps[][] {
  const groups: ActionItemProps[][] = [];
  const isNge = isBundlePath(song.path);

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

  groups.push([
    {
      icon: FlagIcon,
      title: 'songFlags.action.report',
      description: 'songFlags.action.reportDescription',
      onClick: onFlag,
    },
  ]);

  if (onDelete !== undefined) {
    groups.push([
      {
        icon: Trash2Icon,
        title: 'songFlags.action.delete',
        description: 'songFlags.action.deleteDescription',
        onClick: onDelete,
        destructive: true,
      },
    ]);
  }

  return groups;
}

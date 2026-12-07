import { TrophyIcon } from 'lucide-react';
import { Fragment } from 'react';
import { toast } from 'sonner';

import { exportSongNge } from '@/bridge/playback';
import { useRefreshMetadata } from '@/features/library/hooks/use-refresh-metadata';
import { useDialog } from '@/features/menu/hooks/use-dialog';
import { useSongFlags } from '@/features/song-flags/use-song-flags';
import { useProfiles } from '@/features/profiles/queries/use-profiles';
import { t } from '@/i18n';
import { Separator } from '@/shared/components/ui/separator';
import type { Song } from '@/types/Song';

import { ActionItem } from './action-item';
import { buildActionGroups } from './song-actions';

type ActionsSectionProps = {
  song: Song;
};

const run =
  (
    message: string,
    action: () => void | boolean | undefined | Promise<void | boolean | undefined>,
    onFalse?: string,
  ) =>
  async (): Promise<void> => {
    const result = await action();
    toast.info(
      result === false && typeof onFalse === 'string' && onFalse !== '' ? onFalse : message,
    );
  };

export const ActionsSection = ({ song }: ActionsSectionProps) => {
  const { setMode } = useDialog();
  const { refreshMetadata } = useRefreshMetadata();
  const { data: profiles } = useProfiles();
  const { data: flags } = useSongFlags();
  const isAdmin = flags?.admin === true;
  const hasScores = profiles?.scores.some((score) => score.song_hash === song.file_hash) ?? false;

  const onExport = async (): Promise<void> => {
    try {
      await exportSongNge(song.file_hash);
      toast.success(t('library.songActions.exported', { title: song.title }));
    } catch (error) {
      toast.error(
        t('library.songActions.exportFailed', {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  };

  const groups = buildActionGroups({
    song,
    refreshMetadata,
    onEditMetadata: () => setMode({ mode: 'edit-metadata', song }),
    onExport: () => {
      void onExport();
    },
    onViewLyrics: () => setMode({ mode: 'view-lyrics', song }),
    onFlag: () => setMode({ mode: 'flag-song', song }),
    ...(isAdmin ? { onDelete: () => setMode({ mode: 'delete-song', song }) } : {}),
    run,
  });

  if (hasScores) {
    groups.unshift([
      {
        icon: TrophyIcon,
        title: 'library.songDetails.actionsSection.leaderboard',
        description: 'library.songDetails.actionsSection.viewTheBestScoreFromEachProfile',
        onClick: () => setMode({ mode: 'song-leaderboard', song }),
      },
    ]);
  }

  return (
    <section className="px-2 py-4" aria-labelledby="song-actions-heading">
      <h3
        id="library.songDetails.actionsSection.songActionsHeading"
        className="mb-2 px-2 text-xs font-semibold"
      >
        {t('common.actions.label')}
      </h3>
      <div className="flex flex-col gap-1">
        {groups.map((group, groupIndex) => (
          <Fragment key={group.map((item) => item.title).join('|')}>
            {groupIndex > 0 ? <Separator className="my-1" /> : null}
            {group.map((item) => (
              <ActionItem key={item.title} {...item} />
            ))}
          </Fragment>
        ))}
      </div>
    </section>
  );
};

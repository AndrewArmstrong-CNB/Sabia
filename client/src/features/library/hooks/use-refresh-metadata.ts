import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import { refreshMetadata, songsByFilter, songsByHashes } from '@/bridge/analysis';
import { useLibraryFilter } from '@/features/menu/hooks/use-library-filter';
import { useSearch } from '@/features/menu/hooks/use-search';
import { t, tp } from '@/i18n';
import { MENU, SONGS, SONGS_META } from '@/shared/query-keys';
import type { LibraryMenuFilters } from '@/types/LibraryMenuFilters';

export const useRefreshMetadata = () => {
  const queryClient = useQueryClient();
  const { artist, album, genre, language, playlist, folder, query } = useLibraryFilter();
  const { search } = useSearch();

  const currentFilters = (): LibraryMenuFilters => ({
    artist,
    album,
    genre,
    language,
    playlist,
    folder,
    query,
    status: null,
    transcript_source: null,
    search: search || null,
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: MENU });
    void queryClient.invalidateQueries({ queryKey: SONGS });
    void queryClient.invalidateQueries({ queryKey: SONGS_META });
  };

  const run = async (target: ReturnType<typeof songsByHashes>) => {
    try {
      return await refreshMetadata(target);
    } catch (error: unknown) {
      toast.error(
        t('library.useAnalysis.errorWhileRunningAnAnalysisAction', {
          value1: error instanceof Error ? error.message : t('common.errors.unknown'),
        }),
      );
      return undefined;
    } finally {
      invalidate();
    }
  };

  return {
    refreshMetadata: async (fileHash: string) => {
      const count = await run(songsByHashes([fileHash]));
      return count === undefined ? undefined : count > 0;
    },
    refreshMetadataAll: async () => {
      const count = await run(songsByFilter(currentFilters()));
      if (count === undefined) {
        return;
      }
      const action = t('library.analysis.actions.metadataRefreshed');
      toast[count > 0 ? 'success' : 'info'](
        count > 0
          ? tp('library.analysis.completed', count, { action })
          : t('library.analysis.noneEligible', { action }),
      );
    },
  };
};

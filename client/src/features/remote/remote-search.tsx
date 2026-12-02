import { SearchIcon, XIcon } from 'lucide-react';
import { useState } from 'react';

import { useRemoteSongs } from '@/features/remote/hooks/use-remote-songs';
import { RemoteSongList } from '@/features/remote/remote-song-row';
import { t } from '@/i18n';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';

const PAGE_SIZE = 25;
const MIN_SEARCH_LENGTH = 2;

/** Search + add. Owns its term so typing never re-renders the rest of the page. */
export function RemoteSearch() {
  const [term, setTerm] = useState('');
  const search = term.trim();
  const enabled = search.length >= MIN_SEARCH_LENGTH;
  const { data, isFetching } = useRemoteSongs({ search }, PAGE_SIZE, enabled);
  const results = data?.processed ?? [];

  return (
    <div className="flex flex-col gap-3">
      <div className="relative">
        <SearchIcon className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={term}
          onChange={(event) => setTerm(event.target.value)}
          placeholder={t('remote.queue.searchPlaceholder')}
          aria-label={t('remote.queue.searchPlaceholder')}
          className="h-11 rounded-full pr-11 pl-10 text-base"
          type="search"
          autoComplete="off"
        />
        {term === '' ? null : (
          <Button
            variant="ghost"
            size="icon-lg"
            className="absolute top-1/2 right-0 -translate-y-1/2"
            aria-label={t('remote.queue.clearSearch')}
            title={t('remote.queue.clearSearch')}
            onClick={() => setTerm('')}
          >
            <XIcon />
          </Button>
        )}
      </div>

      {enabled && results.length > 0 ? <RemoteSongList songs={results} /> : null}

      {enabled && results.length === 0 ? (
        <p className="px-1 py-2 text-sm text-muted-foreground">
          {isFetching ? t('common.loading') : t('remote.queue.noResults')}
        </p>
      ) : null}
    </div>
  );
}

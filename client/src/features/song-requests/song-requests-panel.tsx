import { CheckIcon, MonitorIcon, PauseIcon, PlayIcon, SearchIcon, XIcon } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import type { CatalogueResult, RequestStatus, SongRequest } from '@/bridge/song-requests';
import { usePreview } from '@/features/song-requests/use-preview';
import {
  useCatalogueSearch,
  useCreateRequest,
  useDecideRequest,
  useNodeTokens,
  useSongRequests,
  useStudioNodes,
  useWishLists,
} from '@/features/song-requests/use-song-requests';
import { t, type TranslationKey } from '@/i18n';
import { Badge } from '@/shared/components/ui/badge';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';

const STATUS_LABEL: Record<RequestStatus, TranslationKey> = {
  pending: 'requests.status.pending',
  approved: 'requests.status.approved',
  claimed: 'requests.status.claimed',
  processing: 'requests.status.processing',
  done: 'requests.status.done',
  failed: 'requests.status.failed',
  rejected: 'requests.status.rejected',
};

const REFERENCE_HOSTS = new Set([
  'music.youtube.com',
  'www.youtube.com',
  'youtube.com',
  'youtu.be',
  'open.spotify.com',
]);

const isReferenceLink = (value: string): boolean => {
  try {
    const url = new URL(value);

    return url.protocol === 'https:' && REFERENCE_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
};

const details = (song: { album: string; year: number | null; genre: string | null }): string =>
  [song.album, song.year === null ? '' : String(song.year), song.genre ?? '']
    .filter((part) => part !== '')
    .join(' · ');

const LYRICS_LABELS = {
  word: 'requests.lyrics.word',
  line: 'requests.lyrics.line',
  plain: 'requests.lyrics.plain',
  none: 'requests.lyrics.none',
} as const satisfies Record<NonNullable<CatalogueResult['lyrics']>, TranslationKey>;

function LyricsAvailability({ lyrics }: { lyrics: CatalogueResult['lyrics'] }) {
  return lyrics === null || lyrics === undefined ? null : (
    <span className="block truncate text-xs text-muted-foreground">{t(LYRICS_LABELS[lyrics])}</span>
  );
}

function Cover({ url }: { url: string | null }) {
  return url === null ? (
    <div className="size-12 shrink-0 rounded bg-muted" aria-hidden />
  ) : (
    <img src={url} alt="" className="size-12 shrink-0 rounded object-cover" loading="lazy" />
  );
}

function RequestForm({ song, onDone }: { song: CatalogueResult; onDone: () => void }) {
  const [link, setLink] = useState('');
  const create = useCreateRequest();
  const linkInvalid = link.trim() !== '' && !isReferenceLink(link.trim());

  const send = () => {
    const referenceUrl = link.trim() === '' ? null : link.trim();
    create.mutate({ ...song, referenceUrl }, { onSuccess: onDone });
  };

  return (
    <div className="flex flex-col gap-3 rounded-md border p-3">
      <div className="flex items-center gap-3">
        <Cover url={song.coverUrl} />
        <div className="min-w-0">
          <p className="truncate font-medium">{song.title}</p>
          <p className="truncate text-sm text-muted-foreground">
            {song.artist} · {details(song)}
          </p>
          <LyricsAvailability lyrics={song.lyrics} />
        </div>
      </div>
      <Input
        value={link}
        onChange={(event) => setLink(event.target.value)}
        placeholder={t('requests.linkPlaceholder')}
        aria-label={t('requests.linkPlaceholder')}
        aria-invalid={linkInvalid}
        inputMode="url"
        autoComplete="off"
      />
      {linkInvalid ? <p className="text-xs text-destructive">{t('requests.linkInvalid')}</p> : null}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onDone}>
          {t('common.actions.cancel')}
        </Button>
        <Button disabled={create.isLoading || linkInvalid} onClick={send}>
          {t('requests.send')}
        </Button>
      </div>
    </div>
  );
}

function PreviewButton({
  song,
  playing,
  onToggle,
}: {
  song: CatalogueResult;
  playing: string | null;
  onToggle: (url: string) => void;
}) {
  const url = song.previewUrl;
  if (url === undefined || url === null) {
    return <span className="size-8 shrink-0" aria-hidden />;
  }
  const active = playing === url;

  return (
    <Button
      size="icon-sm"
      variant={active ? 'default' : 'outline'}
      className="shrink-0 rounded-full"
      aria-pressed={active}
      aria-label={t(active ? 'requests.preview.stop' : 'requests.preview.play', {
        value1: song.title,
      })}
      onClick={() => onToggle(url)}
    >
      {active ? <PauseIcon /> : <PlayIcon />}
    </Button>
  );
}

function CatalogueSearch() {
  const [term, setTerm] = useState('');
  const [chosen, setChosen] = useState<CatalogueResult | null>(null);
  const { data = [], isFetching } = useCatalogueSearch(term);
  const preview = usePreview();
  const searching = term.trim().length >= 2;

  return (
    <section className="flex flex-col gap-3" aria-label={t('requests.search')}>
      <div className="relative">
        <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={term}
          onChange={(event) => {
            setTerm(event.target.value);
            setChosen(null);
            preview.stop();
          }}
          placeholder={t('requests.search')}
          aria-label={t('requests.search')}
          className="h-11 rounded-full pl-10 text-base"
          type="search"
          autoComplete="off"
        />
      </div>
      {chosen === null ? null : <RequestForm song={chosen} onDone={() => setChosen(null)} />}
      {chosen === null && searching ? (
        <ul className="flex flex-col gap-1">
          {data.map((song) => (
            <li
              key={`${song.artist}|${song.title}|${song.album}`}
              className="flex items-center gap-1"
            >
              <PreviewButton song={song} playing={preview.playing} onToggle={preview.toggle} />
              <button
                type="button"
                onClick={() => {
                  preview.stop();
                  setChosen(song);
                }}
                className="flex min-w-0 flex-1 items-center gap-3 rounded-md px-2 py-1.5 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none"
              >
                <Cover url={song.coverUrl} />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{song.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {song.artist} · {details(song)}
                  </span>
                  <LyricsAvailability lyrics={song.lyrics} />
                </span>
              </button>
            </li>
          ))}
          {data.length === 0 ? (
            <li className="px-1 py-2 text-sm text-muted-foreground">
              {isFetching ? t('common.loading') : t('requests.noResults')}
            </li>
          ) : null}
        </ul>
      ) : null}
    </section>
  );
}

function RequestRow({ request, admin }: { request: SongRequest; admin: boolean }) {
  const decide = useDecideRequest();
  const act = (action: 'approve' | 'reject' | 'retry' | 'cancel') =>
    decide.mutate({ id: request.id, action });
  const waiting = request.status === 'pending';
  const mayCancel = !['claimed', 'processing'].includes(request.status);

  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
      <Cover url={request.coverUrl} />
      <div className="min-w-0 flex-1 basis-40">
        <p className="truncate text-sm font-medium">
          {request.title} · {request.artist}
        </p>
        <p className="truncate text-xs text-muted-foreground">
          {t('requests.by', { value1: request.requestedBy })}
          {request.nodeName === null ? '' : ` · ${request.nodeName}`}
          {request.message === null ? '' : ` · ${request.message}`}
        </p>
      </div>
      <Badge variant={request.status === 'failed' ? 'destructive' : 'secondary'}>
        {t(STATUS_LABEL[request.status])}
      </Badge>
      {admin && waiting ? (
        <>
          <Button size="icon-sm" aria-label={t('requests.approve')} onClick={() => act('approve')}>
            <CheckIcon />
          </Button>
          <Button
            size="icon-sm"
            variant="outline"
            aria-label={t('requests.reject')}
            onClick={() => act('reject')}
          >
            <XIcon />
          </Button>
        </>
      ) : null}
      {admin && request.status === 'failed' ? (
        <Button size="sm" variant="outline" onClick={() => act('retry')}>
          {t('requests.retry')}
        </Button>
      ) : null}
      {!waiting && mayCancel ? (
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={t('requests.remove')}
          onClick={() => act('cancel')}
        >
          <XIcon />
        </Button>
      ) : null}
    </li>
  );
}

function RequestList() {
  const { data } = useSongRequests();

  if (data === undefined || data.requests.length === 0) {
    return <p className="px-1 py-2 text-sm text-muted-foreground">{t('requests.empty')}</p>;
  }

  return (
    <ul className="divide-y">
      {data.requests.map((request) => (
        <RequestRow key={request.id} request={request} admin={data.admin} />
      ))}
    </ul>
  );
}

function NodeManager() {
  const { data: nodes = [] } = useStudioNodes(true);
  const { create, revoke } = useNodeTokens();
  const [name, setName] = useState('');
  const [token, setToken] = useState<string | null>(null);

  const mint = () =>
    create.mutate(name.trim(), {
      onSuccess: (value) => {
        setToken(value);
        setName('');
      },
    });

  return (
    <section className="flex flex-col gap-2" aria-label={t('requests.nodes.title')}>
      <h3 className="text-xs font-semibold text-muted-foreground uppercase">
        {t('requests.nodes.title')}
      </h3>
      {nodes.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('requests.nodes.none')}</p>
      ) : null}
      <ul className="flex flex-col gap-1">
        {nodes.map((node) => (
          <li key={node.id} className="flex items-center gap-2 text-sm">
            <MonitorIcon className="size-4 shrink-0" />
            <span className="min-w-0 flex-1 truncate">{node.name}</span>
            <Badge variant={node.online ? 'default' : 'secondary'}>
              {node.online ? t('requests.nodes.online') : t('requests.nodes.offline')}
            </Badge>
            <Button size="sm" variant="ghost" onClick={() => revoke.mutate(node.id)}>
              {t('requests.nodes.revoke')}
            </Button>
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        <Input
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder={t('requests.nodes.namePlaceholder')}
          aria-label={t('requests.nodes.namePlaceholder')}
          maxLength={60}
          className="min-w-0"
        />
        <Button disabled={name.trim() === '' || create.isLoading} onClick={mint}>
          {t('requests.nodes.create')}
        </Button>
      </div>
      {token === null ? null : (
        <div className="rounded-md border p-2 text-xs">
          <p className="text-muted-foreground">{t('requests.nodes.tokenOnce')}</p>
          <p className="mt-1 text-muted-foreground">{t('requests.nodes.serverUrl')}</p>
          <code className="block break-all select-all">{window.location.origin}</code>
          <p className="mt-1 text-muted-foreground">{t('requests.nodes.token')}</p>
          <code className="block break-all select-all">{token}</code>
        </div>
      )}
    </section>
  );
}

const copyInviteLink = async (invite: string) => {
  await navigator.clipboard.writeText(`${window.location.origin}/pedir?c=${invite}`);
  toast.success(t('requests.invites.copied'));
};

function InviteManager() {
  const { lists, create, edit, remove } = useWishLists(true);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');

  const make = () =>
    create.mutate(
      { name: name.trim(), code },
      {
        onSuccess: () => {
          setName('');
          setCode('');
        },
      },
    );

  return (
    <section className="flex flex-col gap-2" aria-label={t('requests.invites.title')}>
      <h3 className="text-xs font-semibold text-muted-foreground uppercase">
        {t('requests.invites.title')}
      </h3>
      <p className="text-xs text-muted-foreground">{t('requests.invites.hint')}</p>
      {(lists.data ?? []).length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('requests.invites.none')}</p>
      ) : null}
      <ul className="flex flex-col gap-2">
        {(lists.data ?? []).map((list) => (
          <li key={list.id} className="flex flex-col gap-1 rounded-md border p-2 text-sm">
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate font-medium">{list.name}</span>
              <code className="max-w-1/2 shrink-0 truncate rounded bg-muted px-2 py-0.5 tracking-widest select-all">
                {list.code}
              </code>
            </div>
            <p className="text-xs text-muted-foreground">
              {t('requests.invites.info', { value1: list.profiles, value2: list.requests })}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex flex-1 items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={list.autoApprove}
                  onChange={(event) =>
                    edit.mutate({ id: list.id, change: { autoApprove: event.target.checked } })
                  }
                />
                {t('requests.invites.auto')}
              </label>
              <Button size="sm" variant="outline" onClick={() => void copyInviteLink(list.code)}>
                {t('requests.invites.copyLink')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => remove.mutate(list.id)}>
                {t('requests.invites.delete')}
              </Button>
            </div>
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        <Input
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder={t('requests.invites.namePlaceholder')}
          aria-label={t('requests.invites.namePlaceholder')}
          maxLength={40}
          className="min-w-0"
        />
        <Input
          value={code}
          onChange={(event) => setCode(event.target.value)}
          placeholder={t('requests.invites.codePlaceholder')}
          aria-label={t('requests.invites.codePlaceholder')}
          maxLength={32}
          autoComplete="off"
          className="min-w-0 uppercase"
        />
      </div>
      <div className="flex justify-end">
        <Button disabled={name.trim() === '' || create.isLoading} onClick={make}>
          {t('requests.invites.create')}
        </Button>
      </div>
    </section>
  );
}

/** Search the catalogue, ask for a song, follow the requests, and (for admins) manage Studio nodes. */
export function SongRequestsPanel() {
  const { data } = useSongRequests();

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <CatalogueSearch />
      <section className="flex flex-col gap-1" aria-label={t('requests.list')}>
        <h3 className="text-xs font-semibold text-muted-foreground uppercase">
          {t('requests.list')}
        </h3>
        <RequestList />
      </section>
      {data?.admin === true ? <InviteManager /> : null}
      {data?.admin === true ? <NodeManager /> : null}
    </div>
  );
}

import { PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { createPlaylist, deletePlaylist, updatePlaylist } from '@/bridge/playlists';
import { useDialog } from '@/features/menu/hooks/use-dialog';
import { t } from '@/i18n';
import { Button } from '@/shared/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import { Input } from '@/shared/components/ui/input';

import { usePlaylists, useRefreshPlaylists } from './use-playlists';

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const PlaylistRow = ({ id, name, count }: { id: string; name: string; count: number }) => {
  const refresh = useRefreshPlaylists();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  const [confirming, setConfirming] = useState(false);

  const rename = async () => {
    setEditing(false);
    if (draft.trim() === '' || draft.trim() === name) {
      return;
    }
    try {
      await updatePlaylist(id, { name: draft.trim() });
      refresh();
    } catch (error) {
      toast.error(t('playlists.saveFailed', { error: errorText(error) }));
    }
  };

  const remove = async () => {
    try {
      await deletePlaylist(id);
      refresh();
      toast.success(t('playlists.deleted', { name }));
    } catch (error) {
      toast.error(t('playlists.deleteFailed', { error: errorText(error) }));
    }
  };

  return (
    <li className="flex items-center gap-2 rounded-md border p-2">
      <div className="min-w-0 flex-1">
        {editing ? (
          <Input
            autoFocus
            value={draft}
            maxLength={80}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => void rename()}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                void rename();
              }
              if (event.key === 'Escape') {
                setDraft(name);
                setEditing(false);
              }
            }}
          />
        ) : (
          <>
            <p className="truncate text-sm font-medium">{name}</p>
            <p className="text-xs text-muted-foreground">{t('playlists.songCount', { count })}</p>
          </>
        )}
      </div>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={t('playlists.rename')}
        title={t('playlists.rename')}
        onClick={() => {
          setDraft(name);
          setEditing(true);
        }}
      >
        <PencilIcon />
      </Button>
      {confirming ? (
        <Button variant="destructive" size="sm" onClick={() => void remove()}>
          {t('playlists.confirmDelete')}
        </Button>
      ) : (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t('playlists.delete')}
          title={t('playlists.delete')}
          onClick={() => setConfirming(true)}
        >
          <Trash2Icon />
        </Button>
      )}
    </li>
  );
};

export const PlaylistsDialog = () => {
  const { mode, close } = useDialog();
  const { data } = usePlaylists();
  const refresh = useRefreshPlaylists();
  const [name, setName] = useState('');

  if (mode !== 'playlists') {
    return null;
  }

  const create = async () => {
    const clean = name.trim();
    if (clean === '') {
      return;
    }
    try {
      await createPlaylist(clean);
      setName('');
      refresh();
    } catch (error) {
      toast.error(t('playlists.saveFailed', { error: errorText(error) }));
    }
  };

  const playlists = data?.playlists ?? [];

  return (
    <Dialog open onOpenChange={close}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('playlists.title')}</DialogTitle>
          <DialogDescription>{t('playlists.description')}</DialogDescription>
        </DialogHeader>
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void create();
          }}
        >
          <Input
            value={name}
            maxLength={80}
            placeholder={t('playlists.newPlaceholder')}
            aria-label={t('playlists.newPlaceholder')}
            onChange={(event) => setName(event.target.value)}
          />
          <Button type="submit" disabled={name.trim() === ''}>
            <PlusIcon />
            {t('playlists.create')}
          </Button>
        </form>
        {playlists.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('playlists.none')}</p>
        ) : (
          <ul className="flex max-h-80 flex-col gap-2 overflow-y-auto">
            {playlists.map((playlist) => (
              <PlaylistRow
                key={playlist.id}
                id={playlist.id}
                name={playlist.name}
                count={playlist.fileHashes.length}
              />
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
};

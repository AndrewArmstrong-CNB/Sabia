import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';

import { updateSongMetadata } from '@/bridge/songs';
import { coverFileToJpegBase64 } from '@/features/library/lib/cover-image';
import type { DialogMode } from '@/features/menu/hooks/use-dialog';
import { useDialog } from '@/features/menu/hooks/use-dialog';
import { t } from '@/i18n';
import { Button } from '@/shared/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import { Field, FieldGroup } from '@/shared/components/ui/field';
import { Input } from '@/shared/components/ui/input';
import { Label } from '@/shared/components/ui/label';
import { MENU, SONGS, SONGS_META } from '@/shared/query-keys';
import type { CoverEdit } from '@/types/CoverEdit';
import type { LanguageEdit } from '@/types/LanguageEdit';
import type { Song } from '@/types/Song';

import { AUTO_LANGUAGE, LanguageSelect } from './language-select';
import { AlbumArt } from './song/album-art';
import { isDisplayableLanguage } from './song/language-badge';

type PendingCover = { edit: CoverEdit; label: string | null };

const KEEP_COVER: PendingCover = { edit: { kind: 'keep' }, label: null };

const languageEdit = (initial: string, chosen: string): LanguageEdit => {
  if (chosen === initial) {
    return { kind: 'keep' };
  }
  return chosen === AUTO_LANGUAGE ? { kind: 'auto' } : { kind: 'set', code: chosen };
};

function isEditMetadataDialogMode(mode: DialogMode): mode is { mode: 'edit-metadata'; song: Song } {
  return mode !== null && typeof mode === 'object' && mode.mode === 'edit-metadata';
}

type EditMetadataFormProps = {
  song: Song;
  onClose: () => void;
};

const yearText = (year: number | null): string => (year === null ? '' : String(year));

const yearValue = (text: string): number | null => (text === '' ? null : Number(text));

const EditMetadataForm = ({ song, onClose }: EditMetadataFormProps) => {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState(song.title);
  const [artist, setArtist] = useState(song.artist);
  const [album, setAlbum] = useState(song.album);
  const [genre, setGenre] = useState(song.genre ?? '');
  const [year, setYear] = useState(yearText(song.year));
  const initialLanguage = isDisplayableLanguage(song.language) ? song.language : AUTO_LANGUAGE;
  const [language, setLanguage] = useState(initialLanguage);
  const [cover, setCover] = useState<PendingCover>(KEEP_COVER);
  const [saving, setSaving] = useState(false);

  const chooseCover = async (file: File | undefined) => {
    if (file === undefined) {
      return;
    }
    try {
      const jpegBase64 = await coverFileToJpegBase64(file);
      setCover({ edit: { kind: 'set', jpeg_base64: jpegBase64 }, label: file.name });
    } catch {
      toast.error(t('library.editMetadata.coverUnreadable'));
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      const updated = await updateSongMetadata(song.file_hash, {
        title,
        artist,
        album,
        genre: genre === '' ? null : genre,
        year: yearValue(year),
        language: languageEdit(initialLanguage, language),
        cover: cover.edit,
      });
      void queryClient.invalidateQueries({ queryKey: MENU });
      void queryClient.invalidateQueries({ queryKey: SONGS });
      void queryClient.invalidateQueries({ queryKey: SONGS_META });
      toast.success(t('library.editMetadata.saved', { title: updated.title }));
      onClose();
    } catch (error) {
      toast.error(
        t('library.editMetadata.saveFailed', {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      setSaving(false);
    }
  };

  const coverRemoved = cover.edit.kind === 'remove';

  return (
    <form
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <DialogHeader>
        <DialogTitle>{t('library.editMetadata.title')}</DialogTitle>
      </DialogHeader>
      <FieldGroup>
        <Field>
          <Label htmlFor="edit-metadata-title">{t('library.editMetadata.songTitle')}</Label>
          <Input
            id="edit-metadata-title"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={500}
            required
          />
        </Field>
        <Field>
          <Label htmlFor="edit-metadata-artist">{t('library.editMetadata.artist')}</Label>
          <Input
            id="edit-metadata-artist"
            value={artist}
            onChange={(event) => setArtist(event.target.value)}
            maxLength={500}
          />
        </Field>
        <Field>
          <Label htmlFor="edit-metadata-album">{t('library.editMetadata.album')}</Label>
          <Input
            id="edit-metadata-album"
            value={album}
            onChange={(event) => setAlbum(event.target.value)}
            maxLength={500}
          />
        </Field>
        <Field>
          <Label htmlFor="edit-metadata-genre">{t('library.editMetadata.genre')}</Label>
          <Input
            id="edit-metadata-genre"
            value={genre}
            onChange={(event) => setGenre(event.target.value)}
            maxLength={500}
          />
        </Field>
        <Field>
          <Label htmlFor="edit-metadata-year">{t('library.editMetadata.year')}</Label>
          <Input
            id="edit-metadata-year"
            type="number"
            inputMode="numeric"
            min={1900}
            max={2100}
            value={year}
            onChange={(event) => setYear(event.target.value)}
          />
        </Field>
        <Field>
          <Label htmlFor="edit-metadata-language">{t('library.editMetadata.language')}</Label>
          <LanguageSelect
            id="edit-metadata-language"
            value={language}
            onChange={setLanguage}
            currentCode={isDisplayableLanguage(song.language) ? song.language : null}
          />
        </Field>
        <Field>
          <Label htmlFor="edit-metadata-cover">{t('library.editMetadata.cover')}</Label>
          <div className="flex items-center gap-3">
            <AlbumArt
              song={coverRemoved ? { ...song, album_art_path: null } : song}
              className="size-16 rounded-lg"
              fallbackIconClassName="size-6"
              lazy={false}
            />
            <div className="flex min-w-0 flex-col items-start gap-1">
              <Input
                id="edit-metadata-cover"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(event) => {
                  void chooseCover(event.target.files?.[0]);
                  event.target.value = '';
                }}
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={
                  coverRemoved || (song.album_art_path === null && cover.edit.kind !== 'set')
                }
                onClick={() => setCover({ edit: { kind: 'remove' }, label: null })}
              >
                {t('library.editMetadata.removeCover')}
              </Button>
              {cover.label === null ? null : (
                <p className="max-w-full truncate text-xs text-muted-foreground">
                  {t('library.editMetadata.newCover', { name: cover.label })}
                </p>
              )}
              {coverRemoved ? (
                <p className="text-xs text-muted-foreground">
                  {t('library.editMetadata.coverRemoved')}
                </p>
              ) : null}
            </div>
          </div>
        </Field>
      </FieldGroup>
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" onClick={onClose}>
            {t('common.actions.cancel')}
          </Button>
        </DialogClose>
        <Button type="submit" disabled={saving || title.trim() === ''}>
          {t('library.editMetadata.save')}
        </Button>
      </DialogFooter>
    </form>
  );
};

export const EditMetadataDialog = () => {
  const { mode, close } = useDialog();

  if (!isEditMetadataDialogMode(mode)) {
    return null;
  }

  return (
    <Dialog open onOpenChange={close}>
      <DialogContent className="sm:max-w-sm">
        <EditMetadataForm key={mode.song.file_hash} song={mode.song} onClose={close} />
      </DialogContent>
    </Dialog>
  );
};

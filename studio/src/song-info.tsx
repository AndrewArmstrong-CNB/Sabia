import { useEffect, useState } from 'react';

import { call, fetchMedia } from './api';
import { MetadataLookup, type Suggestion } from './metadata-lookup';
import { songSchema, type Song } from './types';

type Cover =
  | { kind: 'keep' }
  | { kind: 'remove' }
  | { kind: 'set'; base64: string; preview: string };

const COVER_EDGE = 1000;

/** A picked image as the small JPEG the server stores for covers. */
async function toJpeg(file: File): Promise<{ base64: string; preview: string }> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, COVER_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.85));
  if (blob === null) {
    throw new Error('Não foi possível ler a imagem.');
  }
  const preview = URL.createObjectURL(blob);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const binary = Array.from(bytes, (byte) => String.fromCharCode(byte)).join('');
  return { base64: btoa(binary), preview };
}

/** The song's current cover as a displayable address, or null when it has none. */
function useCurrentCover(path: string | null): string | null {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    let made: string | null = null;
    const load = async () => {
      if (path === null) {
        return;
      }
      try {
        made = URL.createObjectURL(new Blob([await fetchMedia(path)]));
        if (live) {
          setUrl(made);
        }
      } catch {
        // A missing cover file simply shows the empty box.
      }
    };
    void load();
    return () => {
      live = false;
      if (made !== null) {
        URL.revokeObjectURL(made);
      }
    };
  }, [path]);

  return path === null ? null : url;
}

function CoverBox({
  current,
  cover,
  onPick,
  onRemove,
}: {
  current: string | null;
  cover: Cover;
  onPick: (file: File) => void;
  onRemove: () => void;
}) {
  let shown = current;
  if (cover.kind === 'set') {
    shown = cover.preview;
  } else if (cover.kind === 'remove') {
    shown = null;
  }

  return (
    <div className="cover-wrap">
      <label className="cover" aria-label="Escolher capa">
        {shown === null ? <span className="plus">+</span> : <img src={shown} alt="" />}
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file !== undefined) {
              onPick(file);
            }
          }}
        />
      </label>
      {shown === null ? null : (
        <button type="button" className="ghost" onClick={onRemove}>
          Remover capa
        </button>
      )}
    </div>
  );
}

type Fields = { title: string; artist: string; album: string; genre: string };

const FIELDS: { key: keyof Fields; label: string }[] = [
  { key: 'title', label: 'Nome' },
  { key: 'artist', label: 'Artista' },
  { key: 'album', label: 'Álbum' },
  { key: 'genre', label: 'Gênero' },
];

export function SongInfo({ song, onSaved }: { song: Song; onSaved: (song: Song) => void }) {
  const initial: Fields = {
    title: song.title,
    artist: song.artist,
    album: song.album,
    genre: song.genre ?? '',
  };
  const [fields, setFields] = useState(initial);
  const [cover, setCover] = useState<Cover>({ kind: 'keep' });
  const [error, setError] = useState('');
  const current = useCurrentCover(song.album_art_path);
  const changed = cover.kind !== 'keep' || FIELDS.some(({ key }) => fields[key] !== initial[key]);

  const pick = async (file: File) => {
    try {
      const jpeg = await toJpeg(file);
      setCover({ kind: 'set', ...jpeg });
    } catch (failure) {
      setError(String(failure));
    }
  };

  const useSuggestion = (suggestion: Suggestion) => {
    setFields((before) => ({
      ...before,
      album: suggestion.album === '' ? before.album : suggestion.album,
      genre: suggestion.genre ?? before.genre,
    }));
    if (suggestion.cover !== null) {
      setCover({
        kind: 'set',
        base64: suggestion.cover.base64,
        preview: `data:image/jpeg;base64,${suggestion.cover.base64}`,
      });
    }
  };

  const save = async () => {
    setError('');
    const edit = {
      title: fields.title,
      artist: fields.artist,
      album: fields.album,
      genre: fields.genre.trim() === '' ? null : fields.genre,
      cover:
        cover.kind === 'set' ? { kind: 'set', jpeg_base64: cover.base64 } : { kind: cover.kind },
    };
    try {
      onSaved(await call('update_song_metadata', songSchema, { fileHash: song.file_hash, edit }));
    } catch (failure) {
      setError(String(failure));
    }
  };

  return (
    <aside className="info">
      <CoverBox
        current={current}
        cover={cover}
        onPick={(file) => void pick(file)}
        onRemove={() => setCover({ kind: 'remove' })}
      />
      {FIELDS.map(({ key, label }) => (
        <label key={key}>
          {label}
          <input
            value={fields[key]}
            onChange={(event) => setFields({ ...fields, [key]: event.target.value })}
          />
        </label>
      ))}
      <MetadataLookup fileHash={song.file_hash} onApply={useSuggestion} />
      {error === '' ? null : <p className="error">{error}</p>}
      <button type="button" className="primary" disabled={!changed} onClick={() => void save()}>
        Salvar informações
      </button>
    </aside>
  );
}

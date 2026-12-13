import { useEffect, useState } from 'react';
import { z } from 'zod';

import { call } from './api';
import { applyDetails } from './auto-lookup';
import { usePreview } from './preview';
import { downloadWithSpotdl, installSpotdl, spotdlInstalled, waitForFile } from './spotdl';
import type { Song } from './types';

const resultSchema = z.object({
  title: z.string(),
  artist: z.string(),
  album: z.string(),
  genre: z.string().nullable(),
  year: z.number().nullable(),
  durationSecs: z.number().nullable(),
  coverUrl: z.string().nullable(),
  previewUrl: z.string().nullable().optional(),
  lyrics: z.enum(['word', 'line', 'plain', 'none']).nullable().optional(),
});

type Result = z.infer<typeof resultSchema>;

const keyOf = (result: Result): string => `${result.artist}|${result.title}|${result.album}`;

function PreviewButton({
  result,
  playing,
  onToggle,
}: {
  result: Result;
  playing: string | null;
  onToggle: (url: string) => void;
}) {
  const url = result.previewUrl;
  if (url === undefined || url === null) {
    return <span className="play" aria-hidden="true" />;
  }
  const active = playing === url;

  return (
    <button
      type="button"
      className={active ? 'play active' : 'play'}
      aria-pressed={active}
      aria-label={`${active ? 'Parar' : 'Ouvir'} a prévia de ${result.title}`}
      title={active ? 'Parar a prévia' : 'Ouvir a prévia'}
      onClick={() => onToggle(url)}
    >
      {active ? '❚❚' : '▶'}
    </button>
  );
}

function PreviewNotice({ failed }: { failed: boolean }) {
  return failed ? <p className="error">Não foi possível tocar a prévia.</p> : null;
}

const LYRICS_LABELS = {
  word: 'Letra palavra por palavra',
  line: 'Letra linha por linha',
  plain: 'Letra sem sincronia',
  none: 'Sem letra no LRCLIB',
} as const satisfies Record<NonNullable<Result['lyrics']>, string>;

const minutes = (seconds: number | null): string =>
  seconds === null
    ? ''
    : `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;

/** Looks songs up in the catalogue and downloads the one picked with SpotDL, filling in its details. */
export function FindPanel({ onDownloaded }: { onDownloaded: (song: Song) => void }) {
  const [term, setTerm] = useState('');
  const [results, setResults] = useState<Result[] | null>(null);
  const [installed, setInstalled] = useState<boolean | null>(null);
  const [searching, setSearching] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const preview = usePreview();

  useEffect(() => {
    let live = true;
    void spotdlInstalled().then((value) => {
      if (live) {
        setInstalled(value);
      }
      return value;
    });
    return () => {
      live = false;
    };
  }, []);

  const search = async () => {
    if (term.trim() === '') {
      return;
    }
    setSearching(true);
    setError('');
    try {
      setResults(await call('search_catalogue', z.array(resultSchema), { term: term.trim() }));
    } catch (failure) {
      setError(String(failure));
    } finally {
      setSearching(false);
    }
  };

  const install = async () => {
    setInstalling(true);
    setError('');
    try {
      await installSpotdl();
      setInstalled(true);
    } catch (failure) {
      setError(String(failure));
    } finally {
      setInstalling(false);
    }
  };

  const download = async (result: Result) => {
    setBusy(keyOf(result));
    setError('');
    try {
      setNote('Baixando com o SpotDL…');
      const path = await downloadWithSpotdl(`${result.artist} - ${result.title}`);
      setNote('Adicionando à biblioteca…');
      const song = await waitForFile(path);
      const saved = await applyDetails(song, result);
      setNote(`“${result.title}” foi baixada e está na lista, sem processar.`);
      onDownloaded(saved);
    } catch (failure) {
      setNote('');
      setError(String(failure));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="find">
      {installed === false ? (
        <div className="notice">
          <p className="muted">
            Para baixar músicas o Studio usa o SpotDL, que precisa ser instalado junto com os
            componentes de IA.
          </p>
          <button
            type="button"
            className="primary"
            disabled={installing}
            onClick={() => void install()}
          >
            {installing ? 'Instalando…' : 'Instalar o SpotDL'}
          </button>
        </div>
      ) : null}
      <form
        className="row"
        onSubmit={(event) => {
          event.preventDefault();
          void search();
        }}
      >
        <input
          type="search"
          placeholder="Nome da música ou artista"
          value={term}
          onChange={(event) => setTerm(event.target.value)}
        />
        <button type="submit" disabled={searching || term.trim() === ''}>
          {searching ? 'Buscando…' : 'Buscar'}
        </button>
      </form>
      {error === '' ? null : <p className="error">{error}</p>}
      {note === '' ? null : <p className="muted">{note}</p>}
      <PreviewNotice failed={preview.failed} />
      {results?.length === 0 ? <p className="muted">Nada encontrado.</p> : null}
      <ul className="found">
        {results?.map((result) => (
          <li key={keyOf(result)}>
            <PreviewButton result={result} playing={preview.playing} onToggle={preview.toggle} />
            {result.coverUrl === null ? (
              <span className="art" />
            ) : (
              <img className="art" src={result.coverUrl} alt="" />
            )}
            <span className="text">
              <span className="title">{result.title}</span>
              <span className="artist">
                {[
                  result.artist,
                  result.album,
                  result.year?.toString(),
                  minutes(result.durationSecs),
                  result.lyrics === null || result.lyrics === undefined
                    ? ''
                    : LYRICS_LABELS[result.lyrics],
                ]
                  .filter((part) => part !== undefined && part !== '')
                  .join(' · ')}
              </span>
            </span>
            <button
              type="button"
              disabled={installed !== true || busy !== null}
              onClick={() => void download(result)}
            >
              {busy === keyOf(result) ? 'Baixando…' : 'Baixar'}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

import { useEffect, useState } from 'react';
import { z } from 'zod';

import { call, confirmAction, loadSong } from './api';
import { ttmlToLrc } from './ttml';
import type { Song } from './types';

const candidateSchema = z.object({
  track_name: z.string(),
  artist_name: z.string(),
  album_name: z.string(),
  duration_secs: z.number(),
  synced_lyrics: z.string().nullable(),
  has_word_sync: z.boolean().default(false),
  enhanced_lyrics: z.string().nullable().default(null),
  lyricsfile_lyrics: z.string().nullable().default(null),
});

type Candidate = z.infer<typeof candidateSchema>;
type Tab = 'online' | 'file' | 'text';

const TABS: { id: Tab; label: string }[] = [
  { id: 'online', label: 'Online (LRCLIB)' },
  { id: 'file', label: 'Arquivo .lrc / .ttml' },
  { id: 'text', label: 'Colar texto' },
];

type Timed = { text: string; rank: number; label: string; tone: string };

/** The timed version a result offers, best first: Lyricsfile by word, Lyricsfile by line, then LRC. */
function timedOf(candidate: Candidate): Timed | null {
  if (candidate.enhanced_lyrics !== null) {
    return {
      text: candidate.enhanced_lyrics,
      rank: 0,
      label: 'Lyricsfile · palavra a palavra',
      tone: 'word-sync',
    };
  }
  if (candidate.lyricsfile_lyrics !== null) {
    return {
      text: candidate.lyricsfile_lyrics,
      rank: 1,
      label: 'Lyricsfile · por linha',
      tone: 'line-sync',
    };
  }
  if (candidate.synced_lyrics !== null) {
    return { text: candidate.synced_lyrics, rank: 2, label: 'LRC · por linha', tone: 'lrc' };
  }
  return null;
}

function OnlineTab({ fileHash, onPick }: { fileHash: string; onPick: (lrc: string) => void }) {
  const [found, setFound] = useState<Candidate[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    const search = async () => {
      try {
        const result = await call('search_lrclib_lyrics', z.array(candidateSchema), { fileHash });
        if (live) {
          setFound(result);
        }
      } catch (failure) {
        if (live) {
          setError(`Não foi possível buscar: ${String(failure)}`);
        }
      }
    };
    void search();
    return () => {
      live = false;
    };
  }, [fileHash]);

  if (error !== '') {
    return <p className="error">{error}</p>;
  }
  if (found === null) {
    return <p className="muted">Buscando…</p>;
  }
  if (found.length === 0) {
    return <p className="muted">Nenhuma letra encontrada para esta música.</p>;
  }
  const ordered = found.toSorted((a, b) => (timedOf(a)?.rank ?? 3) - (timedOf(b)?.rank ?? 3));
  return (
    <ul className="candidates">
      {ordered.map((candidate) => {
        const timed = timedOf(candidate);
        return (
          <li
            key={`${candidate.track_name}|${candidate.artist_name}|${candidate.album_name}|${candidate.duration_secs}|${candidate.synced_lyrics?.length ?? 0}`}
          >
            <button
              type="button"
              disabled={timed === null}
              onClick={() => timed !== null && onPick(timed.text)}
            >
              <strong>{candidate.track_name}</strong>
              <span className="muted">
                {candidate.artist_name} · {candidate.album_name} ·{' '}
                {Math.round(candidate.duration_secs)}s
              </span>
              {timed === null ? <em>sem tempos</em> : <em className={timed.tone}>{timed.label}</em>}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function FileTab({ onLoaded }: { onLoaded: (lrc: string) => void }) {
  const [error, setError] = useState('');
  const load = async (file: File) => {
    const text = await file.text();
    try {
      onLoaded(text.trimStart().startsWith('<') ? ttmlToLrc(text) : text);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  };
  return (
    <>
      <label className="file-drop">
        Escolher arquivo .lrc ou .ttml
        <input
          type="file"
          accept=".lrc,.txt,.ttml,.xml,text/plain,application/xml"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file !== undefined) {
              void load(file);
            }
          }}
        />
      </label>
      {error === '' ? null : <p className="error">{error}</p>}
    </>
  );
}

/** The text times its words (Enhanced LRC), not only its lines. */
const hasWordTimes = (lrc: string): boolean => /<\d+:\d/.test(lrc);

async function importLyrics(song: Song, lrcText: string, refine: boolean, separateStems: boolean) {
  const args = { fileHash: song.file_hash, lrcText };
  if (refine) {
    await call('align_lrc_lyrics', z.null(), args);
  } else if (!song.is_analyzed) {
    await call('provide_lrc', z.null(), { ...args, separateStems });
  } else {
    await call('apply_timed_lyrics', z.null(), args);
  }
}

export function LyricsImport({
  song,
  onClose,
  onImported,
}: {
  song: Song;
  onClose: () => void;
  onImported: (song: Song) => void;
}) {
  const [tab, setTab] = useState<Tab>('online');
  const [text, setText] = useState('');
  const [refineChoice, setRefineChoice] = useState<boolean | null>(null);
  const [separateStems, setSeparateStems] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Lyrics timed only by line are completed by the AI unless the user says otherwise.
  const refine = refineChoice ?? !hasWordTimes(text);

  const review = (lrc: string) => {
    setText(lrc);
    setTab('text');
  };

  const apply = async () => {
    if (song.is_analyzed && !(await confirmAction('A letra atual será substituída. Continuar?'))) {
      return;
    }
    setBusy(true);
    setError('');
    try {
      await importLyrics(song, text, refine, separateStems);
      const updated = await loadSong(song.file_hash);
      if (updated !== undefined) {
        onImported(updated);
      }
      onClose();
    } catch (failure) {
      setError(String(failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal">
      <dialog open className="sheet" aria-label="Importar letra">
        <header>
          <h3>Importar letra</h3>
          <button type="button" className="ghost" onClick={onClose}>
            Fechar
          </button>
        </header>

        <nav className="tabs">
          {TABS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              aria-pressed={tab === id}
              className={tab === id ? 'active' : ''}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </nav>

        <div className="body">
          {tab === 'online' ? <OnlineTab fileHash={song.file_hash} onPick={review} /> : null}
          {tab === 'file' ? <FileTab onLoaded={review} /> : null}
          {tab === 'text' ? (
            <textarea
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder={
                '[00:12.34] Primeira linha\n[00:15.80] <00:15.80> Palavra <00:16.20> a <00:16.50> palavra'
              }
              spellCheck={false}
            />
          ) : null}
        </div>

        <footer className="options">
          <label className="inline">
            <input
              type="checkbox"
              checked={refine}
              onChange={(event) => setRefineChoice(event.target.checked)}
            />
            Refinar palavra a palavra com IA
          </label>
          {song.is_analyzed || refine ? null : (
            <label className="inline">
              <input
                type="checkbox"
                checked={separateStems}
                onChange={(event) => setSeparateStems(event.target.checked)}
              />
              Separar a voz com IA
            </label>
          )}
          {error === '' ? null : <span className="error">{error}</span>}
          <button
            type="button"
            className="primary"
            disabled={busy || text.trim() === ''}
            onClick={() => void apply()}
          >
            {busy ? 'Importando…' : 'Importar'}
          </button>
        </footer>
      </dialog>
    </div>
  );
}

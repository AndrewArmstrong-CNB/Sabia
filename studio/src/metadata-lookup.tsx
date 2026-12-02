import { useState } from 'react';
import { z } from 'zod';

import { call } from './api';

const candidateSchema = z.object({
  title: z.string(),
  artist: z.string(),
  album: z.string(),
  genre: z.string().nullable(),
  year: z.number().nullable(),
  durationDiffSecs: z.number().nullable(),
  coverUrl: z.string().nullable(),
  confident: z.boolean(),
});

export type Candidate = z.infer<typeof candidateSchema>;

/** What a suggestion offers to fill in; the song's own name and artist are never replaced. */
export type Suggestion = { album: string; genre: string | null; cover: { base64: string } | null };

const details = (candidate: Candidate): string =>
  [candidate.album, candidate.genre, candidate.year?.toString()]
    .filter((part) => part !== null && part !== undefined && part !== '')
    .join(' · ');

/** Looks the song up in the online catalogue and offers each match to fill the form. Nothing is saved from here. */
export function MetadataLookup({
  fileHash,
  onApply,
}: {
  fileHash: string;
  onApply: (suggestion: Suggestion) => void;
}) {
  const [matches, setMatches] = useState<Candidate[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const apply = async (candidate: Candidate, withCover: boolean) => {
    setError('');
    try {
      const base64 =
        withCover && candidate.coverUrl !== null
          ? await call('fetch_cover', z.string(), { url: candidate.coverUrl })
          : null;
      onApply({
        album: candidate.album,
        genre: candidate.genre,
        cover: base64 === null ? null : { base64 },
      });
    } catch (failure) {
      setError(String(failure));
    }
  };

  const search = async () => {
    setBusy(true);
    setError('');
    try {
      const found = await call('lookup_metadata', z.array(candidateSchema), { fileHash });
      setMatches(found);
      const best = found[0];
      // A match with the same title, artist and length is applied right away; the rest wait for a click.
      if (best?.confident === true) {
        await apply(best, true);
      }
    } catch (failure) {
      setError(String(failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="lookup">
      <button type="button" disabled={busy} onClick={() => void search()}>
        {busy ? 'Buscando…' : 'Buscar dados online'}
      </button>
      {error === '' ? null : <p className="error">{error}</p>}
      {matches?.length === 0 ? (
        <p className="muted hint">Nada encontrado para esta música.</p>
      ) : null}
      <ul className="matches">
        {matches?.map((candidate) => (
          <li key={`${candidate.title}|${candidate.artist}|${candidate.album}|${candidate.year}`}>
            <strong>
              {candidate.title} — {candidate.artist}
            </strong>
            <span className="muted">{details(candidate)}</span>
            <span className="row">
              <button type="button" onClick={() => void apply(candidate, false)}>
                Usar
              </button>
              {candidate.coverUrl === null ? null : (
                <button type="button" onClick={() => void apply(candidate, true)}>
                  Usar com capa
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

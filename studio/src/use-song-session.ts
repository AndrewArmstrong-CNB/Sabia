import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';

import { call, fetchMedia } from './api';
import { Engine, peaksOf } from './engine';
import { audioPathsSchema, parseTranscript, type Song, type Transcript } from './types';

export type Loaded = { engine: Engine; peaks: Float32Array };

const empty: Transcript = { segments: [] };

type Source = Pick<Song, 'file_hash' | 'is_analyzed' | 'path'>;

async function loadAudio(song: Source): Promise<Loaded> {
  const engine = new Engine();
  try {
    if (song.is_analyzed) {
      const paths = await call('get_audio_paths', audioPathsSchema, { fileHash: song.file_hash });
      await engine.addTrack('instrumental', await fetchMedia(paths.instrumental));
      if (paths.vocals !== null) {
        await engine.addTrack('vocals', await fetchMedia(paths.vocals));
      }
    } else {
      await engine.addTrack('instrumental', await fetchMedia(song.path));
    }
    return { engine, peaks: peaksOf(engine) };
  } catch (failure) {
    // One engine left open keeps the shared sound output from ever restarting.
    engine.dispose();
    throw failure;
  }
}

async function loadTranscript(song: Source): Promise<Transcript> {
  if (!song.is_analyzed) {
    return empty;
  }
  try {
    const raw = await call('load_transcript', z.unknown(), { fileHash: song.file_hash });
    return parseTranscript(raw);
  } catch {
    return empty;
  }
}

/** Opens a song: its audio on a shared clock and its lyrics, torn down when the song changes. */
export function useSongSession(song: Song) {
  // Only these identify the audio; editing a title or cover must not reload it.
  const { file_hash, is_analyzed, path } = song;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [transcript, setTranscript] = useState<Transcript>(empty);
  const [status, setStatus] = useState('Carregando…');
  const engineRef = useRef<Engine | null>(null);

  useEffect(() => {
    let cancelled = false;
    const open = async () => {
      try {
        const source = { file_hash, is_analyzed, path };
        const [audio, lyrics] = await Promise.all([loadAudio(source), loadTranscript(source)]);
        if (cancelled) {
          audio.engine.dispose();
          return;
        }
        engineRef.current = audio.engine;
        setLoaded(audio);
        setTranscript(lyrics);
        setStatus(lyrics.segments.length === 0 ? 'Sem letra sincronizada.' : '');
      } catch (failure) {
        setStatus(`Não foi possível abrir: ${String(failure)}`);
      }
    };
    void open();
    return () => {
      cancelled = true;
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, [file_hash, is_analyzed, path]);

  return { loaded, transcript, setTranscript, status, setStatus };
}

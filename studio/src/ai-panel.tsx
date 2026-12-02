import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';

import { call, confirmAction, loadSong } from './api';
import { SetupLog } from './setup-log';
import type { Song } from './types';

const queueSchema = z.object({
  entries: z.record(
    z.string(),
    z.union([
      z.literal('Queued'),
      z.object({ Analyzing: z.number() }),
      z.object({ Failed: z.string() }),
    ]),
  ),
});

type Job =
  | { kind: 'idle' }
  | { kind: 'queued' }
  | { kind: 'running'; percent: number }
  | { kind: 'failed'; message: string };

const jobOf = (entry: z.infer<typeof queueSchema>['entries'][string] | undefined): Job => {
  if (entry === undefined) {
    return { kind: 'idle' };
  }
  if (entry === 'Queued') {
    return { kind: 'queued' };
  }
  if ('Analyzing' in entry) {
    return { kind: 'running', percent: entry.Analyzing };
  }
  return { kind: 'failed', message: entry.Failed };
};

const target = (hash: string) => ({ target: { kind: 'hashes', hashes: [hash] } });

const POLL_MS = 2000;

/** Polls the server's analysis queue for one song and says when its job ends. */
function useJob(hash: string, onFinished: () => void): Job {
  const [job, setJob] = useState<Job>({ kind: 'idle' });
  const was = useRef<Job['kind']>('idle');
  const finished = useRef(onFinished);

  useEffect(() => {
    finished.current = onFinished;
  });

  useEffect(() => {
    let live = true;
    const poll = async () => {
      try {
        const queue = await call('load_analysis_queue', queueSchema);
        const next = jobOf(queue.entries[hash]);
        if (!live) {
          return;
        }
        const busy = was.current === 'queued' || was.current === 'running';
        if (busy && next.kind === 'idle') {
          finished.current();
        }
        was.current = next.kind;
        setJob(next);
      } catch {
        // The server may be busy or restarting; the next poll tries again.
      }
    };
    const timer = setInterval(() => void poll(), POLL_MS);
    void poll();
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [hash]);

  return job;
}

function useReady() {
  const [ready, setReady] = useState<boolean | null>(null);

  const check = async () => {
    try {
      setReady(await call('is_ready', z.boolean()));
    } catch {
      // Keep the last known state; the next check tries again.
    }
  };

  useEffect(() => {
    let live = true;
    const poll = async () => {
      try {
        const value = await call('is_ready', z.boolean());
        if (live) {
          setReady(value);
        }
      } catch {
        // Keep the last known state; the next poll tries again.
      }
    };
    const timer = setInterval(() => void poll(), 30000);
    void poll();
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);

  return { ready, check };
}

const ACCELERATORS: Record<string, string> = {
  cuda: 'GPU NVIDIA (CUDA)',
  mps: 'GPU Apple (Metal)',
  cpu: 'processador (sem GPU)',
};

/** Which processor the AI will use, so a missing GPU is noticed before a long run. */
export function Accelerator() {
  const [device, setDevice] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const load = async () => {
      try {
        const value = await call('load_accelerator', z.string());
        if (live) {
          setDevice(value);
        }
      } catch {
        // The label is informational; leave it out if the engine cannot say.
      }
    };
    void load();
    return () => {
      live = false;
    };
  }, []);

  return device === null ? null : (
    <span className="muted" title="Processador usado pela IA">
      {ACCELERATORS[device] ?? device}
    </span>
  );
}

type Action = {
  command: string;
  label: string;
  hint: string;
  /** Whether the result replaces lyrics that already exist. */
  replacesLyrics: boolean;
  primary?: boolean;
};

const outcomeSchema = z.object({
  lrcFound: z.boolean(),
  source: z.string(),
  title: z.string().nullable(),
  album: z.string().nullable(),
  durationDiffSecs: z.number().nullable(),
});

const SOURCES: Record<string, string> = {
  'lyricsfile-words': 'Lyricsfile com tempo por palavra',
  'lyricsfile-lines': 'Lyricsfile com tempo por linha',
  lrc: 'LRC com tempo por linha',
  plain: 'Letra sem tempos',
};

const describe = (outcome: z.infer<typeof outcomeSchema>): string => {
  if (!outcome.lrcFound) {
    return 'Nada no LRCLIB para esta música: a IA vai trabalhar só com o áudio.';
  }
  const kind = SOURCES[outcome.source] ?? 'Letra';
  const gap =
    outcome.durationDiffSecs === null
      ? ''
      : `, diferença de ${outcome.durationDiffSecs.toFixed(1)} s`;
  return `LRCLIB: ${kind} — ${outcome.title ?? ''} (${outcome.album ?? ''}${gap}). Separando o áudio e alinhando com IA…`;
};

const processAction = (song: Song): Action => ({
  command: 'process_song',
  label: 'Processar',
  hint: 'Separa o áudio, busca a letra no LRCLIB (Lyricsfile primeiro, depois LRC e texto) com duração compatível e usa a IA para alinhar cada palavra e verificar tudo.',
  replacesLyrics: song.is_analyzed,
  primary: true,
});

const SEPARATE: Action = {
  command: 'separate_stems',
  label: 'Separar áudio',
  hint: 'Separa a voz do instrumental, sem mexer na letra.',
  replacesLyrics: false,
};

const LYRICS: Action[] = [
  {
    command: 'realign',
    label: 'Realinhar letra',
    hint: 'Mantém o texto e recalcula os tempos.',
    replacesLyrics: true,
  },
  {
    command: 'reanalyze_transcript',
    label: 'Transcrever de novo',
    hint: 'Refaz a transcrição e o alinhamento.',
    replacesLyrics: true,
  },
  {
    command: 'reanalyze_force_transcribe',
    label: 'Forçar transcrição',
    hint: 'Ignora letras existentes e transcreve do áudio.',
    replacesLyrics: true,
  },
  {
    command: 'reanalyze_full',
    label: 'Refazer tudo',
    hint: 'Separa os vocais e refaz a letra do zero.',
    replacesLyrics: true,
  },
];

const actionsFor = (song: Song): Action[] => {
  if (!song.is_analyzed) {
    return [processAction(song), SEPARATE];
  }
  // A song made from lyrics alone still has its original mix and can gain separated stems.
  return song.no_stems
    ? [processAction(song), SEPARATE, ...LYRICS]
    : [processAction(song), ...LYRICS];
};

export function AiPanel({
  song,
  dirty,
  onChanged,
}: {
  song: Song;
  dirty: boolean;
  onChanged: (song: Song) => void;
}) {
  const [message, setMessage] = useState('');
  const [info, setInfo] = useState('');
  const { ready, check } = useReady();
  const [installing, setInstalling] = useState(false);

  const refresh = async () => {
    const updated = await loadSong(song.file_hash);
    if (updated !== undefined) {
      onChanged(updated);
    }
  };

  const job = useJob(song.file_hash, () => void refresh());
  const busy = job.kind === 'queued' || job.kind === 'running';

  const run = async (action: Action) => {
    const warning = dirty
      ? 'Há edições não salvas e o resultado da IA vai substituir a letra atual. Continuar?'
      : `${action.label}? A letra atual será substituída pelo resultado da IA.`;
    if (action.replacesLyrics && !(await confirmAction(warning))) {
      return;
    }
    setMessage('');
    setInfo('');
    try {
      if (action.command === 'process_song') {
        setInfo(describe(await call('process_song', outcomeSchema, { fileHash: song.file_hash })));
      } else {
        await call(action.command, z.number(), target(song.file_hash));
      }
    } catch (failure) {
      setMessage(String(failure));
    }
  };

  if (ready === false) {
    return (
      <div className="ai">
        <strong>IA</strong>
        <span className="muted">Os componentes de IA ainda não estão instalados.</span>
        <button type="button" className="primary" onClick={() => setInstalling(true)}>
          Instalar componentes
        </button>
        {installing ? (
          <SetupLog
            onClose={() => {
              setInstalling(false);
              void check();
            }}
          />
        ) : null}
      </div>
    );
  }

  return (
    <div className="ai">
      <strong>IA</strong>
      <Accelerator />
      {actionsFor(song).map((action) => (
        <button
          key={action.command}
          type="button"
          className={action.primary === true ? 'primary' : ''}
          title={action.hint}
          disabled={busy}
          onClick={() => void run(action)}
        >
          {action.label}
        </button>
      ))}
      {job.kind === 'queued' ? <span className="muted">Na fila…</span> : null}
      {job.kind === 'running' ? (
        <span className="progress">
          <span style={{ width: `${job.percent}%` }} />
          <em>{job.percent}%</em>
        </span>
      ) : null}
      {job.kind === 'failed' ? <span className="error">Falhou: {job.message}</span> : null}
      {info === '' ? null : <span className="muted">{info}</span>}
      {message === '' ? null : <span className="error">{message}</span>}
    </div>
  );
}

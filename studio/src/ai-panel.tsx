import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';

import { call, loadSong } from './api';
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
function Accelerator() {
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

const configSchema = z.record(z.string(), z.unknown());

/** A setting kept in the engine's config: lines start exactly where the LRC says, not where the aligner heard the voice. */
function LockStarts() {
  const [locked, setLocked] = useState(false);

  useEffect(() => {
    let live = true;
    const load = async () => {
      try {
        const config = await call('load_config', configSchema);
        if (live) {
          setLocked(config.lock_line_starts === true);
        }
      } catch {
        // Without the config the box simply starts unchecked.
      }
    };
    void load();
    return () => {
      live = false;
    };
  }, []);

  const change = async (next: boolean) => {
    setLocked(next);
    try {
      const config = await call('load_config', configSchema);
      await call('save_config', z.unknown(), { config: { ...config, lock_line_starts: next } });
    } catch {
      setLocked(!next);
    }
  };

  return (
    <label
      className="inline"
      title="Cada linha começa exatamente no tempo do LRC; as demais palavras seguem o alinhamento da IA."
    >
      <input
        type="checkbox"
        checked={locked}
        onChange={(event) => void change(event.target.checked)}
      />
      Travar início das linhas no LRC
    </label>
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
  enhanced: z.boolean(),
  title: z.string().nullable(),
  album: z.string().nullable(),
  durationDiffSecs: z.number().nullable(),
});

const describe = (outcome: z.infer<typeof outcomeSchema>): string => {
  if (!outcome.lrcFound) {
    return 'Nenhum LRC compatível online: a IA vai trabalhar só com o áudio.';
  }
  const kind = outcome.enhanced ? 'LRC Enhanced' : 'LRC com tempo por linha';
  const diff = outcome.durationDiffSecs?.toFixed(1) ?? '?';
  return `${kind} encontrado: ${outcome.title ?? ''} (${outcome.album ?? ''}, diferença de ${diff} s). Separando o áudio e alinhando com IA…`;
};

const processAction = (song: Song): Action => ({
  command: 'process_song',
  label: 'Processar',
  hint: 'Separa o áudio, busca um LRC online de duração compatível (Enhanced primeiro) e usa a IA para alinhar cada palavra e verificar tudo.',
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
    return [
      processAction(song),
      SEPARATE,
      {
        command: 'enqueue',
        label: 'Separar e transcrever (sem LRC)',
        hint: 'Separa a voz e transcreve a letra do áudio com IA, sem buscar LRC.',
        replacesLyrics: false,
      },
    ];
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
    if (action.replacesLyrics && !window.confirm(warning)) {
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
        <LockStarts />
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
      <LockStarts />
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

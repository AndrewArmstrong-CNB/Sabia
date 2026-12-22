import { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';

import { Accelerator } from './ai-panel';
import {
  appVersion,
  call,
  checkForUpdate,
  confirmAction,
  dataFolder,
  loadConfig,
  openReleasePage,
  pickFolder,
  saveConfigPatch,
} from './api';
import {
  getSavedOutput,
  allowListingOutputs,
  listOutputs,
  outputSelectionSupported,
  saveOutput,
  watchDevices,
  type AudioOutput,
} from './audio-output';
import { ServerPanel } from './server-panel';
import { SetupLog } from './setup-log';
import { isNewer, type Update } from './update';
import type { Node } from './use-node';

type Config = Record<string, unknown>;

const text = (value: unknown, fallback: string): string =>
  typeof value === 'string' ? value : fallback;
const whole = (value: unknown, fallback: number): number =>
  typeof value === 'number' ? value : fallback;

type Choice = { value: string; label: string };

const MODELS: Choice[] = [
  { value: 'large-v3', label: 'large-v3 — melhor qualidade, mais lento' },
  { value: 'large-v3-turbo', label: 'large-v3-turbo — qualidade parecida, bem mais rápido' },
  { value: 'medium', label: 'medium — equilibrado' },
  { value: 'small', label: 'small — rápido' },
  { value: 'base', label: 'base — muito rápido' },
  { value: 'tiny', label: 'tiny — o mais rápido, o menos preciso' },
];

/** How wide the transcription search is: wider is more accurate and slower. */
const EFFORTS: { beam: number; label: string }[] = [
  { beam: 1, label: 'Rápido' },
  { beam: 5, label: 'Equilibrado' },
  { beam: 8, label: 'Máximo' },
];

const SEPARATORS: Choice[] = [
  {
    value: 'karaoke',
    label: 'Mel-Band RoFormer Karaoke — só a voz principal; os backings ficam no instrumental',
  },
  {
    value: 'roformer',
    label: 'BS-RoFormer — todas as vozes, com mais detalhe (os backings saem junto da voz)',
  },
  { value: 'demucs', label: 'Demucs — mais suave e constante' },
];

const ENGINES: Choice[] = [
  { value: 'whisper', label: 'Whisper — funciona em qualquer idioma' },
  { value: 'parakeet', label: 'Parakeet v3 — bem mais rápido (experimental)' },
];

const ALIGNERS: Choice[] = [
  { value: 'qwen', label: 'Qwen3 — recomendado; outros idiomas usam o wav2vec2' },
  { value: 'whisperx', label: 'WhisperX (wav2vec2) — o alinhador anterior' },
  { value: 'ctc', label: 'CTC — experimental' },
  {
    value: 'sofa',
    label:
      'SOFA — voz cantada em inglês e japonês com a letra sincronizada (experimental; modelos só para uso não comercial)',
  },
];

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="setting">
      <span className="name">{label}</span>
      {children}
      {hint === undefined ? null : <span className="muted hint">{hint}</span>}
    </label>
  );
}

function Choices({
  label,
  hint,
  value,
  options,
  onChange,
}: {
  label: string;
  hint?: string;
  value: string;
  options: Choice[];
  onChange: (value: string) => void;
}) {
  return (
    <Field label={label} hint={hint}>
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </Field>
  );
}

function AudioOutputSetting() {
  const [outputs, setOutputs] = useState<AudioOutput[]>([]);
  const [selected, setSelected] = useState(getSavedOutput);
  const [error, setError] = useState('');
  const supported = outputSelectionSupported();

  const load = useCallback(async () => {
    setOutputs(await listOutputs());
  }, []);

  useEffect(() => {
    if (!supported) {
      return undefined;
    }
    const timer = setTimeout(() => void load(), 0);
    const stop = watchDevices(() => void load());
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [supported, load]);

  const allow = async () => {
    setError('');
    try {
      await allowListingOutputs();
      await load();
    } catch {
      setError('O Studio não recebeu permissão para listar os dispositivos de som.');
    }
  };

  return (
    <section aria-label="Saída de som">
      <h4>Som</h4>
      <Field
        label="Saída de som"
        hint={
          supported
            ? 'Onde o áudio toca neste computador, como uma TV ou uma mesa de som.'
            : 'Este sistema não permite escolher a saída de som.'
        }
      >
        <select
          disabled={!supported}
          value={selected}
          onChange={(event) => {
            setSelected(event.target.value);
            saveOutput(event.target.value);
          }}
        >
          <option value="">Padrão do sistema</option>
          {outputs.map((output) => (
            <option key={output.id} value={output.id}>
              {output.label}
            </option>
          ))}
        </select>
      </Field>
      {supported && outputs.length === 0 ? (
        <button type="button" onClick={() => void allow()}>
          Mostrar os dispositivos de som
        </button>
      ) : null}
      {error === '' ? null : <p className="error">{error}</p>}
    </section>
  );
}

function About() {
  const [version, setVersion] = useState('…');
  const [folder, setFolder] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const load = async () => {
      const [found, data] = await Promise.all([appVersion(), dataFolder()]);
      if (live) {
        setVersion(found);
        setFolder(data);
      }
    };
    void load();
    return () => {
      live = false;
    };
  }, []);

  return (
    <section>
      <h4>Sobre</h4>
      <p className="about">
        <strong>Sabiá Studio</strong> <span className="version">versão {version}</span>
      </p>
      {folder === null ? null : <p className="muted hint">Dados em {folder}</p>}
    </section>
  );
}

type Check =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'current' }
  | { state: 'none' }
  | { state: 'available'; update: Update }
  | { state: 'failed' };

function Updates() {
  const [check, setCheck] = useState<Check>({ state: 'idle' });

  const run = async () => {
    setCheck({ state: 'checking' });
    try {
      const [current, latest] = await Promise.all([appVersion(), checkForUpdate()]);
      if (latest === null) {
        setCheck({ state: 'none' });
      } else if (isNewer(latest.version, current)) {
        setCheck({ state: 'available', update: latest });
      } else {
        setCheck({ state: 'current' });
      }
    } catch {
      setCheck({ state: 'failed' });
    }
  };

  return (
    <section>
      <h4>Atualizações</h4>
      <button type="button" disabled={check.state === 'checking'} onClick={() => void run()}>
        {check.state === 'checking' ? 'Verificando…' : 'Verificar atualizações'}
      </button>
      {check.state === 'current' ? (
        <p className="ok-text">Você está na versão mais recente.</p>
      ) : null}
      {check.state === 'none' ? (
        <p className="muted hint">Nenhuma versão do Studio foi publicada no GitHub ainda.</p>
      ) : null}
      {check.state === 'failed' ? (
        <p className="error">Não foi possível consultar o GitHub. Tente de novo mais tarde.</p>
      ) : null}
      {check.state === 'available' ? (
        <div className="update">
          <p>
            <strong>Nova versão {check.update.version}</strong>
            {check.update.published === null ? '' : ` · ${check.update.published.slice(0, 10)}`}
          </p>
          {check.update.notes === '' ? null : <pre>{check.update.notes}</pre>}
          <button
            type="button"
            className="primary"
            onClick={() => void openReleasePage(check.update.url)}
          >
            Abrir a página de download
          </button>
        </div>
      ) : null}
    </section>
  );
}

/** What the engine uses for whatever is not set. */
const AUTOMATIC = {
  whisper_model: 'large-v3',
  beam_size: 8,
  batch_size: 8,
  separator: 'karaoke',
  asr_engine: 'whisper',
  align_backend: 'qwen',
};

function AiSettings({ config, onChange }: { config: Config; onChange: (patch: Config) => void }) {
  const [installing, setInstalling] = useState(false);
  const reinstall = async () => {
    if (
      await confirmAction('Isto apaga e baixa de novo os componentes de IA (vários GB). Continuar?')
    ) {
      setInstalling(true);
    }
  };
  const beam = whole(config.beam_size, AUTOMATIC.beam_size);
  const preset = EFFORTS.find((effort) => effort.beam === beam);
  const automatic = Object.entries(AUTOMATIC).every(
    ([key, value]) => (config[key] ?? value) === value,
  );

  return (
    <section>
      <h4>IA</h4>
      <p className="muted hint">
        Processador: <Accelerator />
      </p>
      {automatic ? (
        <p className="ok-text">Automático: não há nada para configurar.</p>
      ) : (
        <>
          <p>Há ajustes manuais em uso.</p>
          <button
            type="button"
            className="primary"
            onClick={() =>
              onChange(Object.fromEntries(Object.keys(AUTOMATIC).map((key) => [key, null])))
            }
          >
            Voltar ao automático
          </button>
        </>
      )}
      <details>
        <summary>Avançado</summary>
        <p className="muted hint">Os ajustes valem para os próximos processamentos.</p>
        <Choices
          label="Separação da voz"
          hint="Para trocar em uma música só, use os botões de IA dela."
          value={text(config.separator, AUTOMATIC.separator)}
          options={SEPARATORS}
          onChange={(value) => onChange({ separator: value })}
        />
        <Choices
          label="Alinhamento das palavras"
          value={text(config.align_backend, AUTOMATIC.align_backend)}
          options={ALIGNERS}
          onChange={(value) => onChange({ align_backend: value })}
        />
        <p className="muted hint">Os próximos só contam para músicas sem letra pronta.</p>
        <Choices
          label="Motor de transcrição"
          value={text(config.asr_engine, AUTOMATIC.asr_engine)}
          options={ENGINES}
          onChange={(value) => onChange({ asr_engine: value })}
        />
        <Choices
          label="Modelo de transcrição"
          hint="Modelos maiores baixam mais dados na primeira vez."
          value={text(config.whisper_model, AUTOMATIC.whisper_model)}
          options={MODELS}
          onChange={(value) => onChange({ whisper_model: value })}
        />
        <Field
          label="Esforço da transcrição"
          hint="Quanto mais esforço, mais preciso e mais lento."
        >
          <select
            value={preset === undefined ? 'custom' : String(preset.beam)}
            onChange={(event) => onChange({ beam_size: Number(event.target.value) })}
          >
            {preset === undefined ? <option value="custom">Personalizado ({beam})</option> : null}
            {EFFORTS.map((effort) => (
              <option key={effort.beam} value={effort.beam}>
                {effort.label} (beam {effort.beam})
              </option>
            ))}
          </select>
        </Field>
        <Field
          label="Tamanho do lote"
          hint="Mais rápido com lotes maiores, mas usa mais memória da GPU (1 a 64)."
        >
          <input
            type="number"
            min={1}
            max={64}
            value={whole(config.batch_size, AUTOMATIC.batch_size)}
            onChange={(event) => {
              const next = Math.round(Number(event.target.value));
              if (Number.isFinite(next) && next >= 1 && next <= 64) {
                onChange({ batch_size: next });
              }
            }}
          />
        </Field>
        <button type="button" onClick={() => void reinstall()}>
          Reinstalar componentes de IA…
        </button>
      </details>
      {installing ? <SetupLog onClose={() => setInstalling(false)} /> : null}
    </section>
  );
}

function Alacarte({ config, onChange }: { config: Config; onChange: (patch: Config) => void }) {
  const [url, setUrl] = useState(text(config.alacarte_url, ''));
  const [token, setToken] = useState(text(config.alacarte_token, ''));
  const configured = url.trim() !== '' && token.trim() !== '';
  const dirty = url !== text(config.alacarte_url, '') || token !== text(config.alacarte_token, '');
  return (
    <section>
      <h4>Alacarte</h4>
      <p className="muted hint">
        {configured
          ? 'Servidor configurado: as músicas são baixadas por ele.'
          : 'Não configurado: sem a URL e o token, o Studio não baixa músicas.'}
      </p>
      <input
        type="url"
        placeholder="https://alacarte.exemplo.com"
        aria-label="URL do Alacarte"
        value={url}
        onChange={(event) => setUrl(event.target.value)}
      />
      <input
        type="password"
        placeholder="Token da integração"
        aria-label="Token do Alacarte"
        autoComplete="off"
        value={token}
        onChange={(event) => setToken(event.target.value)}
      />
      <button
        type="button"
        disabled={!dirty}
        onClick={() =>
          onChange({
            alacarte_url: url.trim().replace(/\/+$/, ''),
            alacarte_token: token.trim(),
          })
        }
      >
        Salvar
      </button>
    </section>
  );
}

function Library({
  config,
  onChange,
  onReload,
}: {
  config: Config;
  onChange: (patch: Config) => void;
  onReload: () => void;
}) {
  const source = config.library_source;
  const folder =
    typeof source === 'object' &&
    source !== null &&
    'path' in source &&
    typeof source.path === 'string'
      ? source.path
      : null;
  const exportDir = typeof config.export_dir === 'string' ? config.export_dir : null;

  const chooseLibrary = async () => {
    const path = await pickFolder('Pasta com as suas músicas');
    if (path === null || path === '') {
      return;
    }
    await call('set_library_source', z.unknown(), { source: { kind: 'folder', path } });
    onReload();
  };
  const chooseExport = async () => {
    const path = await pickFolder('Pasta onde salvar os arquivos exportados');
    if (path !== null && path !== '') {
      onChange({ export_dir: path });
    }
  };

  return (
    <section>
      <h4>Pastas</h4>
      <p className="muted hint">Músicas: {folder ?? 'nenhuma pasta escolhida.'}</p>
      <button type="button" onClick={() => void chooseLibrary()}>
        Pasta de músicas…
      </button>
      <p className="muted hint">Saída: {exportDir ?? 'pergunta a cada exportação.'}</p>
      <button type="button" onClick={() => void chooseExport()}>
        Pasta de saída…
      </button>
    </section>
  );
}

/** Version, updates and the AI's model and effort, kept in the engine's own configuration. */
export function SettingsPanel({ node, onClose }: { node: Node; onClose: () => void }) {
  const [config, setConfig] = useState<Config | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    const load = async () => {
      try {
        const loaded = await loadConfig();
        if (live) {
          setConfig(loaded);
        }
      } catch {
        if (live) {
          setError('Não foi possível ler a configuração.');
        }
      }
    };
    void load();
    return () => {
      live = false;
    };
  }, []);

  const reload = async () => setConfig(await loadConfig());

  const change = async (patch: Config) => {
    setConfig((before) => ({ ...before, ...patch }));
    try {
      await saveConfigPatch(patch);
      setError('');
    } catch {
      setError('Não foi possível salvar a configuração.');
    }
  };

  return (
    <div className="modal">
      <dialog open className="sheet settings" aria-label="Configurações">
        <header>
          <h3>Configurações</h3>
          <button type="button" className="ghost" onClick={onClose}>
            Fechar
          </button>
        </header>
        <div className="body">
          <About />
          <AudioOutputSetting />
          <Updates />
          {config === null ? (
            <p className="muted">{error === '' ? 'Carregando…' : error}</p>
          ) : (
            <>
              <AiSettings config={config} onChange={(patch) => void change(patch)} />
              <Alacarte config={config} onChange={(patch) => void change(patch)} />
              <Library
                config={config}
                onChange={(patch) => void change(patch)}
                onReload={() => void reload()}
              />
            </>
          )}
          <ServerPanel node={node} />
          {config !== null && error !== '' ? <p className="error">{error}</p> : null}
        </div>
      </dialog>
    </div>
  );
}

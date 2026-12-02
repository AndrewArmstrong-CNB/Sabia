import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';

import { call, onEngineEvent } from './api';

const progressSchema = z.object({ percent: z.number(), action: z.string() });

type State = 'running' | 'done' | 'failed';

/** Installs the AI components and shows everything the installer says; nothing else in the app is usable meanwhile. */
export function SetupLog({ onClose }: { onClose: () => void }) {
  const [lines, setLines] = useState<string[]>([]);
  const [percent, setPercent] = useState(0);
  const [state, setState] = useState<State>('running');
  const started = useRef(false);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    const unlisten: (() => void)[] = [];
    const run = async () => {
      unlisten.push(
        await onEngineEvent('setup-progress', progressSchema, (progress) => {
          setPercent(progress.percent);
          setLines((current) =>
            current.at(-1) === progress.action ? current : [...current, progress.action],
          );
          if (progress.percent >= 100) {
            setState('done');
          }
        }),
        await onEngineEvent('setup-error', z.string(), (message) => {
          setLines((current) => [...current, `Erro: ${message}`]);
          setState('failed');
        }),
      );
      // Listening first, so the opening lines are not missed.
      if (live && !started.current) {
        started.current = true;
        try {
          await call('trigger_setup', z.null());
        } catch (failure) {
          setLines((current) => [...current, `Erro: ${String(failure)}`]);
          setState('failed');
        }
      }
    };
    void run();
    return () => {
      live = false;
      for (const stop of unlisten) {
        stop();
      }
    };
  }, []);

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [lines]);

  return (
    <div className="modal">
      <dialog open className="sheet setup" aria-label="Instalando componentes de IA">
        <header>
          <h3>Instalando componentes de IA</h3>
          <span className="muted">{state === 'running' ? `${percent}%` : ''}</span>
        </header>
        <div className="progress wide">
          <span style={{ width: `${percent}%` }} />
        </div>
        <pre className="log">
          {lines.join('\n')}
          <div ref={end} />
        </pre>
        {state === 'running' ? (
          <p className="muted">
            Isso baixa vários GB e pode levar vários minutos. Não feche o aplicativo.
          </p>
        ) : null}
        {state === 'done' ? <p className="ok-text">Instalação concluída.</p> : null}
        {state === 'failed' ? (
          <p className="error">A instalação falhou. Veja o registro acima.</p>
        ) : null}
        <footer className="options">
          <button
            type="button"
            className="primary"
            disabled={state === 'running'}
            onClick={onClose}
          >
            {state === 'done' ? 'Continuar' : 'Fechar'}
          </button>
        </footer>
      </dialog>
    </div>
  );
}

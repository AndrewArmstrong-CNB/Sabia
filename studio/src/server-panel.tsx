import { useState } from 'react';

import { connectWithToken, disconnectServer, loginToServer, type SongRequest } from './server';
import type { Song } from './types';
import type { Node } from './use-node';

type Way = 'token' | 'login';

const STATUS: Record<SongRequest['status'], string> = {
  pending: 'Aguardando aprovação',
  approved: 'Aguardando um Studio',
  claimed: 'Assumido por este Studio',
  processing: 'Em processamento',
  done: 'Disponível no servidor',
  failed: 'Falhou',
  rejected: 'Recusada',
};

function ConnectForm({ onConnected }: { onConnected: () => void }) {
  const [way, setWay] = useState<Way>('token');
  const [server, setServer] = useState('');
  const [token, setToken] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const ready =
    server.trim() !== '' &&
    (way === 'token' ? token.trim() !== '' : username.trim() !== '' && password !== '');

  const connect = async () => {
    setBusy(true);
    setError('');
    try {
      if (way === 'token') {
        await connectWithToken(server, token);
      } else {
        await loginToServer(server, username.trim(), password);
      }
      setToken('');
      setPassword('');
      onConnected();
    } catch (failure) {
      setError(String(failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="connect"
      onSubmit={(event) => {
        event.preventDefault();
        void connect();
      }}
    >
      <label className="setting">
        <span className="name">Endereço do servidor</span>
        <input
          type="url"
          value={server}
          placeholder="http://192.168.0.10:8080"
          onChange={(event) => setServer(event.target.value)}
        />
      </label>
      <nav className="tabs">
        <button
          type="button"
          aria-pressed={way === 'token'}
          className={way === 'token' ? 'active' : ''}
          onClick={() => setWay('token')}
        >
          Token do aplicativo web
        </button>
        <button
          type="button"
          aria-pressed={way === 'login'}
          className={way === 'login' ? 'active' : ''}
          onClick={() => setWay('login')}
        >
          Entrar com a conta
        </button>
      </nav>
      {way === 'token' ? (
        <label className="setting">
          <span className="name">Token</span>
          <input
            type="password"
            value={token}
            autoComplete="off"
            onChange={(event) => setToken(event.target.value)}
          />
          <span className="muted hint">Crie em Pedir uma música → Nós do Studio.</span>
        </label>
      ) : (
        <>
          <label className="setting">
            <span className="name">Usuário</span>
            <input
              value={username}
              autoComplete="username"
              onChange={(event) => setUsername(event.target.value)}
            />
          </label>
          <label className="setting">
            <span className="name">Senha</span>
            <input
              type="password"
              value={password}
              autoComplete="current-password"
              onChange={(event) => setPassword(event.target.value)}
            />
            <span className="muted hint">
              Só a conta de um administrador cria o acesso. A senha não é guardada.
            </span>
          </label>
        </>
      )}
      {error === '' ? null : <p className="error">{error}</p>}
      <button type="submit" className="primary" disabled={busy || !ready}>
        {busy ? 'Conectando…' : 'Conectar'}
      </button>
    </form>
  );
}

function RequestActions({
  request,
  node,
  mine,
}: {
  request: SongRequest;
  node: Node;
  mine: boolean;
}) {
  const song = node.libraryOf(request);
  let label = 'Baixar';
  if (song !== undefined) {
    label = song.is_analyzed ? 'Enviar ao servidor' : 'Processar';
  }
  if (mine) {
    label = song === undefined ? 'Baixando…' : 'Processando…';
  }
  return (
    <div className="actions">
      <button
        type="button"
        className="primary"
        disabled={mine}
        title={
          song === undefined
            ? 'Pede a música ao Alacarte e espera ela chegar na pasta de músicas'
            : 'Processa a música da pasta de músicas e a envia ao servidor'
        }
        onClick={() => void node.fulfil(request)}
      >
        {label}
      </button>
    </div>
  );
}

function LibraryHint({ song }: { song: Song | undefined }) {
  let text =
    'Não está na pasta de músicas. Baixe pelo Alacarte; depois de chegar, poderá processar.';
  if (song !== undefined) {
    text = song.is_analyzed
      ? 'A música já está processada na pasta de músicas. Será só exportada e enviada ao servidor.'
      : 'A música já está na pasta de músicas. Pode processar.';
  }
  return <span className="muted hint">{text}</span>;
}

function OnServerHint({ show }: { show: boolean }) {
  return show ? (
    <span className="muted hint">
      O servidor já tem esta música. Confira antes de processar de novo.
    </span>
  ) : null;
}

function RequestHints({ request, node }: { request: SongRequest; node: Node }) {
  return (
    <>
      <OnServerHint show={node.onServer(request)} />
      <LibraryHint song={node.libraryOf(request)} />
    </>
  );
}

export function RequestItem({ request, node }: { request: SongRequest; node: Node }) {
  const mine = request.id in node.working;
  const canMake =
    request.status === 'approved' ||
    request.status === 'claimed' ||
    request.status === 'processing';

  return (
    <li className="request">
      <div className="info">
        <strong>
          {request.title} — {request.artist}
        </strong>
        <span className="muted">
          {[request.album, request.year === null ? '' : String(request.year)]
            .filter((part) => part !== '')
            .join(' · ')}
          {` · pedido por ${request.requestedBy} · ${STATUS[request.status]}`}
        </span>
        {canMake && !mine ? <RequestHints request={request} node={node} /> : null}
        {mine && node.working[request.id] !== '' ? (
          <span className="muted">{node.working[request.id]}…</span>
        ) : null}
        {request.referenceUrl === null ? null : (
          <span className="muted hint">Referência: {request.referenceUrl}</span>
        )}
      </div>
      {canMake ? <RequestActions request={request} node={node} mine={mine} /> : null}
    </li>
  );
}

/** Connects this Studio to a Sabiá server and lists the requests it can make while it is open. */
export function ServerPanel({ node }: { node: Node }) {
  const [error, setError] = useState('');

  const disconnect = async () => {
    try {
      await disconnectServer();
      await node.refresh();
    } catch (failure) {
      setError(String(failure));
    }
  };

  return (
    <section aria-label="Servidor">
      <h4>Servidor</h4>
      {node.link === null ? (
        <ConnectForm onConnected={() => void node.refresh()} />
      ) : (
        <>
          <p>
            Conectado a <strong>{node.link}</strong>. Enquanto o Studio estiver aberto, ele aparece
            como um nó disponível no servidor.
          </p>
          {node.requests.length === 0 ? (
            <p className="muted">Nenhum pedido aguardando.</p>
          ) : (
            <ul className="requests">
              {node.requests.map((request) => (
                <RequestItem key={request.id} request={request} node={node} />
              ))}
            </ul>
          )}
          {node.sent.length === 0 ? null : (
            <>
              <h5>Enviados ao servidor</h5>
              <ul className="requests">
                {node.sent.map((request) => (
                  <RequestItem key={request.id} request={request} node={node} />
                ))}
              </ul>
            </>
          )}
          {node.error === '' ? null : <p className="error">{node.error}</p>}
          {error === '' ? null : <p className="error">{error}</p>}
          <button type="button" className="ghost" onClick={() => void disconnect()}>
            Desconectar
          </button>
        </>
      )}
    </section>
  );
}

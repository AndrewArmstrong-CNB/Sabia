/**
 * Single source of truth for `invoke`/`listen`: posts JSON to `/api/cmd/<name>`
 * and multiplexes events over a single `/ws` connection.
 */

export type UnlistenFn = () => void;

export type EventCallback<T> = (event: { payload: T }) => void;

type InvokeArgs = Record<string, unknown> | undefined;

const TV_STORAGE_KEY = 'sabia.tv';
const TV_HEADER = 'X-Sabia-Tv';

const isScreenWindow = (): boolean => {
  try {
    return window.sessionStorage.getItem('sabia.screen') === '1';
  } catch {
    return false;
  }
};

/** A screen window keeps its TV session to itself, so the operator's own window is not moved onto it. */
const tvStorage = (): Storage => (isScreenWindow() ? window.sessionStorage : window.localStorage);

/** What this browser publishes as a playback surface of its own; never on behalf of a TV. */
const OWN_SURFACE_COMMANDS = new Set([
  'set_playback_status',
  'set_playback_progress',
  'set_playback_options',
  'set_remote_microphones',
  'save_playback_session',
]);

/** Names the TV session this page acts on, for requests that are not commands. */
export const tvHeaders = (): Record<string, string> =>
  activeTv === null ? {} : { [TV_HEADER]: activeTv };

/** Apple TV session this page acts on; `null` is this computer's own playback. */
let activeTv: string | null = (() => {
  try {
    return tvStorage().getItem(TV_STORAGE_KEY);
  } catch {
    return null;
  }
})();
const activeTvListeners = new Set<() => void>();

export const getActiveTv = (): string | null => activeTv;

export const subscribeActiveTv = (listener: () => void): (() => void) => {
  activeTvListeners.add(listener);

  return () => activeTvListeners.delete(listener);
};

/** Commands and events follow the chosen TV, so the socket is reopened scoped to it. */
export const setActiveTv = (id: string | null): void => {
  if (id === activeTv) {
    return;
  }
  activeTv = id;
  try {
    if (id === null) {
      tvStorage().removeItem(TV_STORAGE_KEY);
    } else {
      tvStorage().setItem(TV_STORAGE_KEY, id);
    }
  } catch {
    // Storage is only a convenience; the choice still applies to this page.
  }
  const stale = socket;
  socket = null;
  connecting = null;
  stale?.close();
  void ensureSocket().catch(() => undefined);
  for (const listener of activeTvListeners) {
    listener();
  }
};

const apiCall = async (name: string, args: InvokeArgs): Promise<unknown> => {
  const res = await fetch(`/api/cmd/${name}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      // A screen window is the surface of its own session, so what it publishes belongs to that session.
      ...(OWN_SURFACE_COMMANDS.has(name) && !isScreenWindow() ? {} : tvHeaders()),
    },
    body: JSON.stringify(args ?? {}),
  });

  if (res.status === 401) {
    // The session ended (or never existed): reloading shows the sign-in screen.
    window.location.reload();
  }

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    if (res.status === 404 && activeTv !== null) {
      // The TV session is gone; fall back to this computer instead of failing every call.
      setActiveTv(null);
    }
    throw new Error(body || `HTTP ${res.status}`);
  }

  if (res.status === 204) {
    return undefined;
  }

  const body: unknown = await res.json();
  return body;
};

type WsEnvelope = {
  type: string;
  payload?: unknown;
};

type WsListener = (payload: unknown) => void;

let socket: WebSocket | null = null;
let connecting: Promise<WebSocket> | null = null;
const wsListeners = new Map<string, Set<WsListener>>();
const WS_RETRY_MS = 2000;
const WS_KEEPALIVE_MS = 25_000;

const wsUrl = (): string => {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';

  // A screen window tells the server it is the display, which keeps its session open.
  const scope =
    activeTv === null
      ? ''
      : `?tv=${encodeURIComponent(activeTv)}${isScreenWindow() ? '&screen=true' : ''}`;

  return `${proto}//${window.location.host}/ws${scope}`;
};

function parseWsEnvelope(data: unknown): WsEnvelope | null {
  let parsed: unknown;

  try {
    parsed = typeof data === 'string' ? JSON.parse(data) : null;
  } catch {
    return null;
  }

  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('type' in parsed) ||
    typeof parsed.type !== 'string'
  ) {
    return null;
  }

  return {
    type: parsed.type,
    payload: 'payload' in parsed ? parsed.payload : undefined,
  };
}

function dispatchWsMessage(message: MessageEvent<unknown>): void {
  const envelope = parseWsEnvelope(message.data);
  if (!envelope) {
    return;
  }

  const subscribers = wsListeners.get(envelope.type);
  if (!subscribers) {
    return;
  }

  for (const fn of subscribers) {
    try {
      fn(envelope.payload);
    } catch {
      // Listeners must not break the fan-out loop.
    }
  }
}

// A screen waits for play requests over this socket, so a dropped one must come back by itself.
const reconnectWhileListening = (): void => {
  if (wsListeners.size === 0) {
    return;
  }
  window.setTimeout(() => {
    ensureSocket().catch(reconnectWhileListening);
  }, WS_RETRY_MS);
};

const ensureSocket = (): Promise<WebSocket> => {
  if (socket && socket.readyState === WebSocket.OPEN) {
    return Promise.resolve(socket);
  }

  if (connecting) {
    return connecting;
  }

  connecting = new Promise((resolve, reject) => {
    const next = new WebSocket(wsUrl());

    next.addEventListener('open', () => {
      socket = next;
      connecting = null;
      resolve(next);
      // Idle sockets are dropped by proxies, so a quiet screen keeps this one warm.
      const keepalive = window.setInterval(() => {
        if (next.readyState === WebSocket.OPEN) {
          next.send(JSON.stringify({ type: 'ping' }));
        }
      }, WS_KEEPALIVE_MS);
      next.addEventListener('close', () => window.clearInterval(keepalive), { once: true });
    });

    next.addEventListener('error', (error) => {
      connecting = null;
      reject(error);
    });

    next.addEventListener('close', () => {
      if (socket === next) {
        socket = null;
        reconnectWhileListening();
      }
    });

    next.addEventListener('message', dispatchWsMessage);
  });

  return connecting;
};

const webListen = async (event: string, cb: EventCallback<unknown>): Promise<UnlistenFn> => {
  // Wait for the WS to actually open before resolving. Server-side events go
  // out over a `tokio::broadcast` channel that only delivers to clients with
  // an active outbound task, so anything emitted before this socket finishes
  // its handshake is gone forever. Awaiting here lets call sites do
  // `await listen(...); invoke(...)` and trust that the invoke can't race
  // ahead of the subscription. Failures fall through so the listener is still
  // registered for a later reconnect attempt.
  try {
    await ensureSocket();
  } catch {
    // Server might be down momentarily; the next attempt re-opens.
  }

  let subscribers = wsListeners.get(event);

  if (!subscribers) {
    subscribers = new Set();
    wsListeners.set(event, subscribers);
  }

  const wrapped: WsListener = (payload) => cb({ payload });

  subscribers.add(wrapped);

  return () => {
    const set = wsListeners.get(event);

    set?.delete(wrapped);

    if (set && set.size === 0) {
      wsListeners.delete(event);
    }
  };
};

// ─── Exports ────────────────────────────────────────────────────────────────

export function invoke<T>(name: string, args?: InvokeArgs): Promise<T>;
export function invoke(name: string, args?: InvokeArgs): Promise<unknown> {
  return apiCall(name, args);
}

/**
 * Command that must still reach the server while the page is being torn down.
 * A plain `fetch` is dropped when the tab closes, so the web transport uses a
 * beacon instead. Only for small bodies (browsers cap beacons at 64 KiB).
 */
export const invokeOnUnload = (name: string, args?: InvokeArgs): void => {
  const body = new Blob([JSON.stringify(args ?? {})], { type: 'application/json' });
  if (!navigator.sendBeacon(`/api/cmd/${name}`, body)) {
    void invoke(name, args).catch(() => undefined);
  }
};

export function listen<T>(event: string, cb: EventCallback<T>): Promise<UnlistenFn>;
export function listen(event: string, cb: EventCallback<unknown>): Promise<UnlistenFn> {
  return webListen(event, cb);
}

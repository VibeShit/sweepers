// WebSocket connection to a room with automatic reconnect. The reconnect token lives in sessionStorage per tab+room.
import type { ClientMsg, ServerMsg } from '../shared/protocol';

export interface Net {
  send(m: ClientMsg): void;
  close(): void;
}

export function connect(
  code: string,
  hello: () => { name: string; color: string },
  onMsg: (m: ServerMsg) => void,
  onStatus: (s: 'open' | 'reconnecting' | 'closed', reason?: string) => void,
): Net {
  const key = `sw:token:${code}`;
  let ws: WebSocket | null = null;
  let closed = false;
  let retry = 0;
  const queue: string[] = [];

  const open = () => {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}/api/room/${code}/ws`);
    ws.onopen = () => {
      retry = 0;
      const token = safeGet(key) ?? undefined;
      ws!.send(JSON.stringify({ t: 'hello', ...hello(), token }));
      for (const q of queue.splice(0)) ws!.send(q);
      onStatus('open');
    };
    ws.onmessage = (ev) => {
      let m: ServerMsg;
      try {
        m = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (m.t === 'welcome') safeSet(key, m.token);
      onMsg(m);
    };
    ws.onclose = (ev) => {
      ws = null;
      if (closed) return;
      // 4000: rejected (full), 4001: replaced by another tab, 4002: kicked
      if (ev.code >= 4000 && ev.code <= 4002) {
        closed = true;
        onStatus('closed', ev.reason || 'Disconnected');
        return;
      }
      onStatus('reconnecting');
      setTimeout(open, Math.min(5000, 300 * 2 ** retry++));
    };
  };
  open();

  return {
    send(m) {
      const s = JSON.stringify(m);
      if (ws && ws.readyState === WebSocket.OPEN) ws.send(s);
      else if (m.t !== 'cur') queue.push(s);
    },
    close() {
      closed = true;
      ws?.close();
    },
  };
}

export function safeGet(k: string, store: Storage = sessionStorage): string | null {
  try {
    return store.getItem(k);
  } catch {
    return null;
  }
}

export function safeSet(k: string, v: string, store: Storage = sessionStorage): void {
  try {
    store.setItem(k, v);
  } catch {
    /* storage unavailable */
  }
}

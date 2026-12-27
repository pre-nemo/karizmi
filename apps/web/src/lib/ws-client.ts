import type { WsClientMessage, WsServerMessage } from '@karizmi/shared';

export type WsConnectionStatus = 'connecting' | 'open' | 'reconnecting' | 'closed';

export interface ExamWebSocketController {
  send: (msg: WsClientMessage) => void;
  close: () => void;
}

export function createExamWebSocket(
  examId: string,
  options: {
    attemptId?: string;
    leaseToken?: string;
    onMessage: (msg: WsServerMessage) => void;
    onRevoked?: () => void;
    onStatusChange?: (status: WsConnectionStatus) => void;
  },
): ExamWebSocketController {
  let ws: WebSocket | null = null;
  let closedByClient = false;
  let reconnectTimer: number | null = null;
  let pingTimer: number | null = null;
  let backoffMs = 1000;

  const setStatus = (status: WsConnectionStatus) => {
    options.onStatusChange?.(status);
  };

  const buildUrl = (): string => {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const base = `${proto}//${window.location.host}/api/ws/exams/${encodeURIComponent(examId)}`;
    return options.attemptId ? `${base}?attemptId=${encodeURIComponent(options.attemptId)}` : base;
  };

  const clearTimers = () => {
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (pingTimer !== null) {
      window.clearInterval(pingTimer);
      pingTimer = null;
    }
  };

  const connect = (isReconnect = false) => {
    if (closedByClient || typeof WebSocket === 'undefined') return;
    setStatus(isReconnect ? 'reconnecting' : 'connecting');

    try {
      ws = options.leaseToken
        ? new WebSocket(buildUrl(), ['karizmi', 'lease.' + options.leaseToken])
        : new WebSocket(buildUrl());
    } catch {
      scheduleReconnect();
      return;
    }

    ws.onopen = () => {
      backoffMs = 1000;
      setStatus('open');
      if (pingTimer !== null) window.clearInterval(pingTimer);
      pingTimer = window.setInterval(() => {
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'PING' } satisfies WsClientMessage));
        }
      }, 20_000);
    };

    ws.onmessage = (event) => {
      try {
        const parsed = JSON.parse(String(event.data)) as WsServerMessage;
        options.onMessage(parsed);
      } catch {
        // ignore malformed frames
      }
    };

    ws.onerror = () => {
      // let onclose drive reconnection
    };

    ws.onclose = (ev) => {
      if (pingTimer !== null) {
        window.clearInterval(pingTimer);
        pingTimer = null;
      }
      if (!closedByClient && [4401, 4403, 4409].includes(ev.code)) options.onRevoked?.();
      if (closedByClient || [4401, 4403, 4409].includes(ev.code)) {
        setStatus('closed');
        return;
      }
      scheduleReconnect();
    };
  };

  const scheduleReconnect = () => {
    if (closedByClient) return;
    setStatus('reconnecting');
    const delay = backoffMs;
    backoffMs = Math.min(15_000, backoffMs * 2);
    reconnectTimer = window.setTimeout(() => connect(true), delay);
  };

  connect(false);

  return {
    send(msg: WsClientMessage) {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(msg));
      }
    },
    close() {
      closedByClient = true;
      clearTimers();
      if (ws) {
        try {
          ws.close(1000, 'client_closed');
        } catch {
          // ignore
        }
        ws = null;
      }
      setStatus('closed');
    },
  };
}

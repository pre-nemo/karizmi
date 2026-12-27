import type { UserRole, WsServerMessage } from '@karizmi/shared';

export interface SocketLike {
  readyState: number;
  send: (data: string) => void;
  close?: (code?: number, reason?: string) => void;
  terminate?: () => void;
}

interface RoomClient {
  socket: SocketLike;
  tenantId: string;
  examId: string;
  userId: string;
  sessionId?: string;
  role: UserRole;
  attemptId?: string;
}

/**
 * Bidirectional WebSocket Room Hub strictly namespaced by tenantId + examId.
 * Supports instant teacher/proctor alerts, live remote unlock, active-only question hot-patching,
 * and session/attempt revocation disconnects.
 */
class ExamWebSocketHub {
  private readonly rooms = new Map<string, Set<RoomClient>>();

  private key(tenantId: string, examId: string): string {
    return `${tenantId}:${examId}`;
  }

  join(client: RoomClient): () => void {
    const k = this.key(client.tenantId, client.examId);
    let set = this.rooms.get(k);
    if (!set) {
      set = new Set();
      this.rooms.set(k, set);
    }

    // Cap concurrent sockets per (userId, examId) to prevent zombie/connection flood
    const maxPerUser = client.role === 'STUDENT' ? 3 : 6;
    const sameUser: RoomClient[] = [];
    for (const existing of set) {
      if (existing.userId === client.userId) sameUser.push(existing);
    }
    while (sameUser.length >= maxPerUser) {
      const oldest = sameUser.shift();
      if (oldest) {
        set.delete(oldest);
        try {
          oldest.socket.close?.(4008, 'replaced_by_newer_connection');
        } catch {
          // ignore
        }
      }
    }

    set.add(client);
    return () => {
      const cur = this.rooms.get(k);
      if (!cur) return;
      cur.delete(client);
      if (cur.size === 0) this.rooms.delete(k);
    };
  }

  private safeSend(roomKey: string, client: RoomClient, payload: string): void {
    try {
      // WebSocket.OPEN === 1
      if (client.socket.readyState === 1) {
        client.socket.send(payload);
        return;
      }
      if (client.socket.readyState > 1) {
        this.removeClient(roomKey, client);
      }
    } catch {
      this.removeClient(roomKey, client);
    }
  }

  private removeClient(roomKey: string, client: RoomClient): void {
    const set = this.rooms.get(roomKey);
    if (!set) return;
    set.delete(client);
    if (set.size === 0) this.rooms.delete(roomKey);
  }

  broadcastToStaff(tenantId: string, examId: string, msg: WsServerMessage): void {
    const k = this.key(tenantId, examId);
    const set = this.rooms.get(k);
    if (!set) return;
    const raw = JSON.stringify(msg);
    for (const c of [...set]) {
      if (c.role !== 'STUDENT') {
        this.safeSend(k, c, raw);
      }
    }
  }

  broadcastToStudents(tenantId: string, examId: string, msg: WsServerMessage): void {
    const k = this.key(tenantId, examId);
    const set = this.rooms.get(k);
    if (!set) return;
    const raw = JSON.stringify(msg);
    for (const c of [...set]) {
      if (c.role === 'STUDENT') {
        this.safeSend(k, c, raw);
      }
    }
  }

  /**
   * Deliver sensitive exam content patches (e.g. QUESTION_UPDATED) ONLY to students
   * whose attempt is currently verified as 'AKTIF' in PostgreSQL (never locked/paused/unapproved).
   */
  broadcastToActiveStudents(
    tenantId: string,
    examId: string,
    activeAttemptIds: ReadonlySet<string>,
    msg: WsServerMessage,
  ): void {
    const k = this.key(tenantId, examId);
    const set = this.rooms.get(k);
    if (!set) return;
    const raw = JSON.stringify(msg);
    for (const c of [...set]) {
      if (c.role === 'STUDENT' && c.attemptId && activeAttemptIds.has(c.attemptId)) {
        this.safeSend(k, c, raw);
      }
    }
  }

  sendToAttempt(tenantId: string, examId: string, attemptId: string, msg: WsServerMessage): void {
    const k = this.key(tenantId, examId);
    const set = this.rooms.get(k);
    if (!set) return;
    const raw = JSON.stringify(msg);
    for (const c of [...set]) {
      if (c.role === 'STUDENT' && c.attemptId === attemptId) {
        this.safeSend(k, c, raw);
      }
    }
  }

  sendToUser(tenantId: string, examId: string, userId: string, msg: WsServerMessage): void {
    const k = this.key(tenantId, examId);
    const set = this.rooms.get(k);
    if (!set) return;
    const raw = JSON.stringify(msg);
    for (const c of [...set]) {
      if (c.role === 'STUDENT' && c.userId === userId) {
        this.safeSend(k, c, raw);
      }
    }
  }

  disconnectStaff(tenantId: string, examId: string, userId: string) {
    const room = this.rooms.get(this.key(tenantId, examId));
    if (!room) return;
    for (const client of room)
      if (client.userId === userId) {
        room.delete(client);
        client.socket.close?.(4403, 'assignment_revoked');
      }
  }

  disconnectSession(sessionId: string): void {
    for (const [k, set] of [...this.rooms.entries()]) {
      for (const c of [...set]) {
        if (c.sessionId === sessionId) {
          set.delete(c);
          try {
            c.socket.close?.(4401, 'session_logged_out');
          } catch {
            // ignore
          }
        }
      }
      if (set.size === 0) this.rooms.delete(k);
    }
  }

  disconnectAttempt(tenantId: string, examId: string, attemptId: string): void {
    const k = this.key(tenantId, examId);
    const set = this.rooms.get(k);
    if (!set) return;
    for (const c of [...set]) {
      if (c.role === 'STUDENT' && c.attemptId === attemptId) {
        set.delete(c);
        try {
          c.socket.close?.(4409, 'device_transferred');
        } catch {
          // ignore
        }
      }
    }
    if (set.size === 0) this.rooms.delete(k);
  }

  getConnectedCounts(tenantId: string, examId: string): { staff: number; students: number } {
    const set = this.rooms.get(this.key(tenantId, examId));
    if (!set) return { staff: 0, students: 0 };
    let staff = 0;
    let students = 0;
    for (const c of set) {
      if (c.role === 'STUDENT') students++;
      else staff++;
    }
    return { staff, students };
  }
}

export const wsHub = new ExamWebSocketHub();

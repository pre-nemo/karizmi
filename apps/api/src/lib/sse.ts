import { EventEmitter } from 'node:events';

export interface ProctorEventMessage {
  id: number;
  tenantId: string;
  examId: string;
  attemptId: string | null;
  userId: string | null;
  eventType: string;
  evidenceSource: string;
  message: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

class ProctorEventHub {
  private readonly emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(500);
  }

  private channel(tenantId: string, examId: string): string {
    return `${tenantId}:${examId}`;
  }

  publish(event: ProctorEventMessage): void {
    this.emitter.emit(this.channel(event.tenantId, event.examId), event);
  }

  subscribe(
    tenantId: string,
    examId: string,
    listener: (event: ProctorEventMessage) => void,
  ): () => void {
    const ch = this.channel(tenantId, examId);
    this.emitter.on(ch, listener);
    return () => {
      this.emitter.off(ch, listener);
    };
  }
}

export const proctorHub = new ProctorEventHub();

import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu';
import { LoadError } from '@/components/ui/empty';
import { Label } from '@/components/ui/label';
import * as React from 'react';
import {
  Clock,
  KeyRound,
  LockOpen,
  Megaphone,
  Pause,
  PencilLine,
  Play,
  RefreshCw,
  Smartphone,
} from 'lucide-react';
import { toast } from 'sonner';
import { apiRequest } from '@/lib/api';
import { createExamWebSocket, type WsConnectionStatus } from '@/lib/ws-client';
import { formatTimeShort } from '@/lib/utils';
import { CalmShieldArt } from '@/components/art/EducationalArt';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { SelectField, SelectItem, SelectGroup } from '@/components/ui/select';
import { StatusIndicator } from '@/components/ui/status-indicator';
import { DataTable, TableContainer, TableHeader, TableBody, TableRow, Td, Th } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';

interface RoomParticipant {
  user_id: string;
  identifier: string;
  full_name: string;
  attempt_id: string | null;
  status: string;
  lease_version: number | null;
  extra_minutes: number | null;
  final_receipt_code: string | null;
  locked_at: string | null;
  lock_reason: string | null;
  lock_violation_type: string | null;
  violation_count: number;
  dismissed_violation_count: number;
  unlock_count: number;
  answered_count: number;
  event_count: number;
  staleConnection: boolean;
}

interface RoomEvent {
  id: number;
  event_type: string;
  evidence_source: string;
  message: string;
  created_at: string;
}

interface RoomViolation {
  id: string;
  attempt_id: string;
  full_name: string;
  violation_type: string;
  is_exemption: boolean;
  exemption_reason: string;
  triggered_lock: boolean;
  dismissed_as_false_positive: boolean;
  created_at: string;
}

interface RoomData {
  exam: { id: string; title: string; room_code: string; security_profile: string };
  totalQuestions: number;
  denominators: {
    totalScheduled: number;
    locked: number;
    active: number;
    staleConnection: number;
    paused: number;
    held: number;
    submitted: number;
    notStarted: number;
  };
  participants: RoomParticipant[];
  events: RoomEvent[];
  violations: RoomViolation[];
  unlockGovernance: {
    proctorCanUnlock: boolean;
    maxProctorUnlocks: number;
  };
  serverTime: string;
}

const SOURCE_LABEL: Record<string, string> = {
  SERVER_VERIFIED: 'Server',
  ADMIN_CONFIG: 'Kebijakan',
  CLIENT_SIGNAL: 'Browser',
  HUMAN_OBSERVATION: 'Pengawas',
};

export function ProctorRoom({
  examId,
  onOpenExamsForRevision,
  isProctor = false,
}: {
  examId: string;
  isProctor?: boolean;
  onOpenExamsForRevision?: () => void;
}) {
  const [room, setRoom] = React.useState<RoomData | null>(null);
  const [wsStatus, setWsStatus] = React.useState<WsConnectionStatus>('connecting');
  const [statusFilter, setStatusFilter] = React.useState('ALL');
  const [liveQuestionMap, setLiveQuestionMap] = React.useState<
    Record<string, { currentQuestionNumber: number; answeredCount: number }>
  >({});

  // Unlock modal (1-click unlock + 6-digit PIN + false-positive + extra minutes)
  const [unlockTarget, setUnlockTarget] = React.useState<RoomParticipant | null>(null);
  const [unlockReason, setUnlockReason] = React.useState('');
  const [unlockExtraMin, setUnlockExtraMin] = React.useState('0');
  const [dismissFp, setDismissFp] = React.useState(false);
  const [generatedPin, setGeneratedPin] = React.useState<{ pin: string; expiresAt: string } | null>(null);
  const [unlockBusy, setUnlockBusy] = React.useState(false);
  const [unlockError, setUnlockError] = React.useState('');

  // Bulk unlock modal
  const [bulkError, setBulkError] = React.useState('');
  const [bulkUnlockOpen, setBulkUnlockOpen] = React.useState(false);
  const [bulkReason, setBulkReason] = React.useState('');
  const [bulkExtraMin, setBulkExtraMin] = React.useState('5');
  const [bulkBusy, setBulkBusy] = React.useState(false);

  // Room announcement modal
  const [annOpen, setAnnOpen] = React.useState(false);
  const [annMessage, setAnnMessage] = React.useState('');
  const [annBusy, setAnnBusy] = React.useState(false);

  // Other proctor actions (pause, resume, transfer-device, extra-time)
  const [pendingAction, setPendingAction] = React.useState<{
    attemptId: string;
    studentName: string;
    action: 'approve' | 'pause' | 'resume' | 'transfer-device' | 'extra-time';
    title: string;
  } | null>(null);
  const [actionReason, setActionReason] = React.useState('');
  const [extraMinutes, setExtraMinutes] = React.useState('10');
  const [actionBusy, setActionBusy] = React.useState(false);

  // Direct human observation form
  const [obsOpen, setObsOpen] = React.useState(false);
  const [obsNote, setObsNote] = React.useState('');

  const ATTEMPT_STATUS_LABELS: Record<string, string> = {
    AKTIF: 'Mengerjakan',
    JEDA_AMAN: 'Dijeda',
    SELESAI: 'Selesai',
    BELUM_MASUK: 'Belum masuk',
    PRA_CEK: 'Menunggu izin',
    DITAHAN_PRASYARAT: 'Menunggu prasyarat',
    REKONSILIASI_TERTUNDA: 'Menunggu sinkronisasi',
  };

  const [unavailable, setUnavailable] = React.useState(false);
  const latest = React.useRef(0);

  const loadRoom = React.useCallback(async () => {
    if (!examId) return;
    const seq = ++latest.current;
    try {
      const res = await apiRequest<RoomData>(`/proctor/exams/${examId}/room`);
      if (seq !== latest.current) return;
      setUnavailable(false);
      setRoom(res);
    } catch {
      if (seq === latest.current) setUnavailable(true);
    }
  }, [examId]);

  React.useEffect(() => {
    setRoom(null);
    setUnavailable(false);
    setStatusFilter('ALL');
    void loadRoom();
    return () => {
      latest.current++;
    };
  }, [loadRoom]);

  // Bidirectional real-time WebSocket subscription for instant alerts & live student progress
  React.useEffect(() => {
    if (!examId) return;
    setLiveQuestionMap({});
    const controller = createExamWebSocket(examId, {
      onStatusChange: setWsStatus,
      onMessage: (msg) => {
        if (msg.type === 'ATTEMPT_LOCKED') {
          toast.error(`${msg.studentName} terkunci: ${msg.lockReason}`, {
            id: `lock-${msg.attemptId}`,
            duration: 6000,
          });
          void loadRoom();
          return;
        }
        if (msg.type === 'PARTICIPANT_PROGRESS') {
          setLiveQuestionMap((prev) => ({
            ...prev,
            [msg.attemptId]: {
              currentQuestionNumber: msg.currentQuestionNumber,
              answeredCount: msg.answeredCount,
            },
          }));
          return;
        }
        if (
          msg.type === 'ATTEMPT_UNLOCKED' ||
          msg.type === 'ATTEMPT_STATE_CHANGED' ||
          msg.type === 'ROOM_EVENT'
        ) {
          void loadRoom();
        }
      },
    });
    return () => controller.close();
  }, [examId, loadRoom]);

  const openUnlockDialog = (p: RoomParticipant) => {
    setUnlockTarget(p);
    setUnlockReason('');
    setUnlockExtraMin('0');
    setDismissFp(false);
    setGeneratedPin(null);
    setUnlockError('');
  };

  const handleRemoteUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!unlockTarget?.attempt_id) return;
    setUnlockBusy(true);
    setUnlockError('');
    try {
      await apiRequest(`/proctor/attempts/${unlockTarget.attempt_id}/unlock`, {
        method: 'POST',
        body: JSON.stringify({
          reason: unlockReason,
          extraMinutes: Number(unlockExtraMin) || 0,
          dismissAsFalsePositive: dismissFp,
        }),
      });
      toast.success(`Kunci ${unlockTarget.full_name} telah dibuka.`);
      setUnlockTarget(null);
      void loadRoom();
    } catch (err) {
      setUnlockError(err instanceof Error ? err.message : 'Gagal membuka kunci.');
    } finally {
      setUnlockBusy(false);
    }
  };

  const handleIssuePin = async () => {
    if (!unlockTarget?.attempt_id) return;
    setUnlockBusy(true);
    setUnlockError('');
    try {
      const res = await apiRequest<{ pin: string; expiresAt: string }>(
        `/proctor/attempts/${unlockTarget.attempt_id}/unlock-pin`,
        { method: 'POST' },
      );
      setGeneratedPin(res);
    } catch (err) {
      setUnlockError(err instanceof Error ? err.message : 'Gagal membuat PIN.');
    } finally {
      setUnlockBusy(false);
    }
  };

  const handleBulkUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!examId) return;
    setBulkBusy(true);
    setBulkError('');
    try {
      const result = await apiRequest<{ unlockedCount: number }>(`/proctor/exams/${examId}/unlock-all`, {
        method: 'POST',
        body: JSON.stringify({
          reason: bulkReason,
          extraMinutes: Number(bulkExtraMin) || 0,
        }),
      });
      toast.success(result.unlockedCount + ' sesi dibuka.');
      setBulkUnlockOpen(false);
      setBulkReason('');
      void loadRoom();
    } catch (err) {
      setBulkError(err instanceof Error ? err.message : 'Gagal membuka kunci.');
    } finally {
      setBulkBusy(false);
    }
  };

  const handleSendAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!examId || !annMessage.trim()) return;
    setAnnBusy(true);
    try {
      await apiRequest(`/proctor/exams/${examId}/announcements`, {
        method: 'POST',
        body: JSON.stringify({ message: annMessage.trim() }),
      });
      toast.success('Pengumuman terkirim ke seluruh peserta aktif.');
      setAnnMessage('');
      setAnnOpen(false);
      void loadRoom();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal mengirim pengumuman.');
    } finally {
      setAnnBusy(false);
    }
  };

  const executeAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingAction) return;
    setActionBusy(true);
    try {
      await apiRequest(`/proctor/attempts/${pendingAction.attemptId}/${pendingAction.action}`, {
        method: 'POST',
        body: JSON.stringify({
          reason: actionReason,
          extraMinutes: pendingAction.action === 'extra-time' ? Number(extraMinutes) || 10 : undefined,
        }),
      });
      toast.success('Tindakan pengawas diterapkan.');
      setPendingAction(null);
      setActionReason('');
      void loadRoom();
    } finally {
      setActionBusy(false);
    }
  };

  const submitObservation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!examId) return;
    await apiRequest(`/proctor/exams/${examId}/observations`, {
      method: 'POST',
      body: JSON.stringify({ note: obsNote }),
    });
    toast.success('Catatan observasi tersimpan.');
    setObsNote('');
    setObsOpen(false);
    void loadRoom();
  };

  const filteredParticipants = React.useMemo(() => {
    if (!room) return [];
    if (statusFilter === 'ALL') return room.participants;
    if (statusFilter === 'STALE') return room.participants.filter((p) => p.staleConnection);
    return room.participants.filter((p) => p.status === statusFilter);
  }, [room, statusFilter]);

  const canUnlock = (p: RoomParticipant) =>
    !isProctor ||
    !!(room?.unlockGovernance.proctorCanUnlock && p.unlock_count < room.unlockGovernance.maxProctorUnlocks);
  const targetViolations = React.useMemo(() => {
    if (!room || !unlockTarget?.attempt_id) return [];
    return room.violations.filter((v) => v.attempt_id === unlockTarget.attempt_id).slice(0, 6);
  }, [room, unlockTarget]);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap gap-3 items-center">
          <StatusIndicator
            tone={wsStatus === 'open' ? 'ok' : 'warning'}
            label={wsStatus === 'open' ? 'Terhubung langsung' : 'Menyambung ulang…'}
          />
          {room?.serverTime && <Badge variant="plain">Pembaruan {formatTimeShort(room.serverTime)}</Badge>}
        </div>
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          {room &&
          room.exam.id === examId &&
          !unavailable &&
          room.denominators.locked >= 2 &&
          room.participants.filter((p) => p.status === 'TERKUNCI_PELANGGARAN').every(canUnlock) ? (
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                setBulkError('');
                setBulkUnlockOpen(true);
              }}
            >
              <LockOpen className="h-4 w-4" />
              Buka semua ({room.denominators.locked})
            </Button>
          ) : null}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setAnnOpen(true)}
            disabled={unavailable || !room}
          >
            <Megaphone className="h-4 w-4" />
            Pengumuman
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline">Opsi ruang</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem onSelect={() => void loadRoom()}>
                <RefreshCw size={16} />
                Muat ulang
              </DropdownMenuItem>
              <DropdownMenuItem disabled={unavailable || !room} onSelect={() => setObsOpen(true)}>
                Catat observasi
              </DropdownMenuItem>
              {onOpenExamsForRevision && (
                <DropdownMenuItem onSelect={onOpenExamsForRevision}>
                  <PencilLine size={16} />
                  Revisi soal
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {unavailable ? (
        <LoadError retry={loadRoom}>
          Data belum dapat diperbarui. Periksa koneksi sebelum mengambil tindakan.
        </LoadError>
      ) : !room ? (
        <p role="status">Memuat data ujian…</p>
      ) : null}

      {room && !unavailable && room.exam.id === examId ? (
        <>
          {/* Calm status summary strip (less cards, single clear overview container) */}
          <div className="py-5 border-t border-border flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-6 flex-1">
              <Button
                variant="plain"
                type="button"
                onClick={() =>
                  setStatusFilter(statusFilter === 'TERKUNCI_PELANGGARAN' ? 'ALL' : 'TERKUNCI_PELANGGARAN')
                }
                className="text-left space-y-1 cursor-pointer rounded-[12px] p-1 -m-1 krz-hover-muted"
              >
                <div
                  className={`text-xs font-medium ${
                    room.denominators.locked > 0 ? 'text-error-foreground' : 'text-muted-foreground'
                  }`}
                >
                  Terkunci
                </div>
                <div
                  className={`text-3xl font-semibold tabular-nums ${
                    room.denominators.locked > 0 ? 'text-error-foreground' : 'text-foreground'
                  }`}
                >
                  {room.denominators.locked}
                </div>
              </Button>

              <div className="space-y-1">
                <div className="text-xs font-medium text-muted-foreground">Aktif</div>
                <div className="text-3xl font-semibold tabular-nums">
                  {room.denominators.active}
                  <span className="text-sm font-normal text-muted-foreground">
                    /{room.denominators.totalScheduled}
                  </span>
                </div>
              </div>

              <div className="space-y-1">
                <div className="text-xs font-medium text-muted-foreground">Selesai</div>
                <div className="text-3xl font-semibold tabular-nums">
                  {room.denominators.submitted}
                  <span className="text-sm font-normal text-muted-foreground">
                    /{room.denominators.totalScheduled}
                  </span>
                </div>
              </div>

              <div className="space-y-1">
                <div className="text-xs font-medium text-muted-foreground">Belum masuk</div>
                <div className="text-3xl font-semibold tabular-nums">
                  {room.denominators.notStarted + room.denominators.staleConnection}
                </div>
              </div>
            </div>

            {room.denominators.locked === 0 ? (
              <div className="hidden md:flex items-center gap-3 pl-5 border-l border-border">
                <CalmShieldArt className="w-[74px] h-[50px]" />
                <div className="text-xs text-muted-foreground leading-snug max-w-[140px]">
                  <div className="font-semibold text-foreground">Status sesi</div>
                  Tidak ada sesi terkunci
                </div>
              </div>
            ) : null}
          </div>

          <div className="max-w-[260px]">
            <SelectField
              aria-label="Filter status peserta"
              value={statusFilter}
              onValueChange={(value) => setStatusFilter(value)}
            >
              <SelectItem value="ALL">Semua peserta ({room.denominators.totalScheduled})</SelectItem>
              <SelectGroup label="Perlu ditinjau">
                <SelectItem value="TERKUNCI_PELANGGARAN">Terkunci ({room.denominators.locked})</SelectItem>
                <SelectItem value="STALE">Koneksi tertunda</SelectItem>
                <SelectItem value="JEDA_AMAN">Dijeda</SelectItem>
              </SelectGroup>
              <SelectGroup label="Tahap ujian">
                <SelectItem value="BELUM_MASUK">Belum masuk</SelectItem>
                <SelectItem value="AKTIF">Sedang mengerjakan</SelectItem>
                <SelectItem value="SELESAI">Selesai</SelectItem>
              </SelectGroup>
            </SelectField>
          </div>

          <TableContainer
            footer={`Menampilkan ${filteredParticipants.length} dari ${room.denominators.totalScheduled} peserta terdaftar`}
          >
            <DataTable className="stack-table">
              <TableHeader>
                <TableRow>
                  <Th>Peserta</Th>
                  <Th>Status</Th>
                  <Th className="text-right">Progres</Th>
                  <Th className="text-right">Sinyal</Th>
                  <Th className="text-right">Tindakan</Th>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredParticipants.length === 0 ? (
                  <TableRow>
                    <Td colSpan={5} className="text-center py-10 text-muted-foreground">
                      Tidak ada peserta pada filter ini.
                    </Td>
                  </TableRow>
                ) : (
                  filteredParticipants.map((p) => {
                    const isLocked = p.status === 'TERKUNCI_PELANGGARAN';
                    const liveProg = p.attempt_id ? liveQuestionMap[p.attempt_id] : undefined;
                    const displayAnswered = liveProg ? liveProg.answeredCount : p.answered_count;
                    return (
                      <TableRow
                        key={p.user_id}
                        className={isLocked ? 'bg-error-surface/35' : 'krz-hover-row'}
                      >
                        <Td data-label="Peserta">
                          <div className="font-medium text-foreground">{p.full_name}</div>
                          <div className="text-xs text-muted-foreground tabular-nums">{p.identifier}</div>
                        </Td>
                        <Td data-label="Status">
                          <StatusIndicator
                            tone={
                              isLocked
                                ? 'error'
                                : p.status === 'SELESAI'
                                  ? 'ok'
                                  : p.staleConnection ||
                                      p.status === 'JEDA_AMAN' ||
                                      p.status === 'DITAHAN_PRASYARAT'
                                    ? 'warning'
                                    : p.status === 'AKTIF'
                                      ? 'info'
                                      : 'neutral'
                            }
                            label={
                              isLocked
                                ? 'Terkunci'
                                : p.staleConnection
                                  ? 'Koneksi tertunda'
                                  : ATTEMPT_STATUS_LABELS[p.status] || p.status.replace(/_/g, ' ')
                            }
                          />
                          {isLocked && p.lock_reason && (
                            <span className="block text-xs text-muted-foreground">{p.lock_reason}</span>
                          )}
                        </Td>
                        <Td data-label="Progres" className="text-right tabular-nums">
                          <div>
                            {displayAnswered}/{room.totalQuestions}
                          </div>
                          {liveProg && p.status === 'AKTIF' ? (
                            <div className="text-xs text-primary">Soal #{liveProg.currentQuestionNumber}</div>
                          ) : null}
                        </Td>
                        <Td data-label="Sinyal" className="text-right tabular-nums text-muted-foreground">
                          {p.violation_count}
                          {p.unlock_count > 0 ? ` (${p.unlock_count}× buka)` : ''}
                        </Td>
                        <Td data-label="Tindakan" className="text-right">
                          {p.attempt_id && isLocked && !canUnlock(p) ? (
                            <Badge>Perlu guru atau admin</Badge>
                          ) : p.attempt_id && isLocked ? (
                            <Button variant="primary" size="sm" onClick={() => openUnlockDialog(p)}>
                              <LockOpen className="h-4 w-4" />
                              Buka kunci
                            </Button>
                          ) : p.attempt_id && (p.status === 'PRA_CEK' || p.status === 'DITAHAN_PRASYARAT') ? (
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() =>
                                setPendingAction({
                                  attemptId: p.attempt_id!,
                                  studentName: p.full_name,
                                  action: 'approve',
                                  title: `Setujui masuk ${p.full_name}`,
                                })
                              }
                            >
                              Setujui masuk
                            </Button>
                          ) : p.attempt_id && (p.status==='JEDA_AMAN'||p.status==='AKTIF') ? (
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button variant="outline" aria-label={'Tindakan untuk ' + p.full_name}>
                                  Tindakan
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent>
                                {p.status === 'JEDA_AMAN' ? (
                                  <DropdownMenuItem
                                    onSelect={() =>
                                      setPendingAction({
                                        attemptId: p.attempt_id!,
                                        studentName: p.full_name,
                                        action: 'resume',
                                        title: `Lanjutkan sesi ${p.full_name}`,
                                      })
                                    }
                                  >
                                    <Play className="h-3.5 w-3.5" />
                                    Lanjut
                                  </DropdownMenuItem>
                                ) : (
                                  <DropdownMenuItem
                                    onSelect={() =>
                                      setPendingAction({
                                        attemptId: p.attempt_id!,
                                        studentName: p.full_name,
                                        action: 'pause',
                                        title: `Jeda sesi ${p.full_name}`,
                                      })
                                    }
                                  >
                                    <Pause className="h-3.5 w-3.5" />
                                    Jeda
                                  </DropdownMenuItem>
                                )}
                                <DropdownMenuItem
                                  onSelect={() =>
                                    setPendingAction({
                                      attemptId: p.attempt_id!,
                                      studentName: p.full_name,
                                      action: 'transfer-device',
                                      title: `Pindah perangkat ${p.full_name}`,
                                    })
                                  }
                                >
                                  <Smartphone className="h-3.5 w-3.5" />
                                  Pindah perangkat
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  onSelect={() =>
                                    setPendingAction({
                                      attemptId: p.attempt_id!,
                                      studentName: p.full_name,
                                      action: 'extra-time',
                                      title: `Tambah waktu ${p.full_name}`,
                                    })
                                  }
                                >
                                  <Clock className="h-3.5 w-3.5" />
                                  Tambah waktu
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          ) : p.final_receipt_code ? (
                            <span className="text-xs tabular-nums text-muted-foreground">
                              {p.final_receipt_code}
                            </span>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </Td>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </DataTable>
          </TableContainer>

          {/* Neutral Event Log */}
          <section className="space-y-3">
            <h2 className="text-lg font-semibold">Linimasa kejadian ruang</h2>
            <div className="divide-y divide-border border-y border-border">
              {room.events.length === 0 ? (
                <div className="p-6 text-sm text-muted-foreground">Belum ada catatan kejadian.</div>
              ) : (
                room.events.slice(0, 12).map((ev) => (
                  <div
                    key={ev.id}
                    className="px-6 py-4 flex flex-wrap items-baseline justify-between gap-2 text-sm"
                  >
                    <span className="text-foreground">{ev.message}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      <Badge>{SOURCE_LABEL[ev.evidence_source] || ev.evidence_source}</Badge>{' '}
                      {formatTimeShort(ev.created_at)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </section>
        </>
      ) : null}

      {/* Unlock Locked Participant Dialog */}
      <Dialog open={Boolean(unlockTarget)} onOpenChange={(o) => !o && setUnlockTarget(null)}>
        <DialogContent title={`Buka kunci: ${unlockTarget?.full_name || ''}`} className="max-w-[540px]">
          {unlockTarget ? (
            <div className="space-y-5">
              <div className="rounded-[16px] border border-border bg-background p-4 space-y-1.5 text-sm">
                <div className="font-medium text-error-foreground">
                  Sebab kunci: {unlockTarget.lock_reason || 'Pelanggaran pengamanan web'}
                </div>
                <div className="text-xs text-muted-foreground tabular-nums">
                  <Badge>{unlockTarget.answered_count} jawaban tercatat</Badge>{' '}
                  <Badge>{unlockTarget.unlock_count} kali dibuka</Badge>
                </div>
              </div>

              {targetViolations.length > 0 ? (
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-muted-foreground">Riwayat sesi peserta</div>
                  <div className="rounded-[14px] border border-border divide-y divide-border text-xs">
                    {targetViolations.map((v) => (
                      <div key={v.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                        <span>
                          {v.is_exemption ? `Pengecualian: ${v.exemption_reason}` : v.violation_type}
                        </span>
                        <span className="text-muted-foreground tabular-nums">
                          {formatTimeShort(v.created_at)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {generatedPin ? (
                <div className="rounded-[16px] border border-primary/30 bg-secondary/50 p-5 text-center space-y-1.5">
                  <div className="text-xs font-medium text-primary">PIN buka kunci (berlaku 5 menit)</div>
                  <div className="text-3xl font-semibold tracking-tight tabular-nums text-foreground">
                    {generatedPin.pin}
                  </div>
                </div>
              ) : null}

              <form onSubmit={handleRemoteUnlock} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <SelectField
                    label="Kompensasi waktu"
                    value={unlockExtraMin}
                    onValueChange={(value) => setUnlockExtraMin(value)}
                  >
                    <SelectItem value="0">Tanpa tambahan</SelectItem>
                    <SelectItem value="2">+2 menit</SelectItem>
                    <SelectItem value="5">+5 menit</SelectItem>
                    <SelectItem value="10">+10 menit</SelectItem>
                  </SelectField>
                  <div className="flex items-end pb-2">
                    <Label className="flex items-center gap-2.5 text-sm cursor-pointer">
                      <Checkbox checked={dismissFp} onCheckedChange={(v) => setDismissFp(Boolean(v))} />
                      <span>Bukan pelanggaran</span>
                    </Label>
                  </div>
                </div>

                <Textarea
                  label="Alasan buka kunci (tercatat di audit)"
                  placeholder="Contoh: Notifikasi sistem muncul, sudah dicek langsung di meja"
                  rows={3}
                  value={unlockReason}
                  onChange={(e) => setUnlockReason(e.target.value)}
                  required
                />

                {unlockError ? (
                  <p
                    role="alert"
                    className="rounded-[12px] bg-error-surface px-4 py-3 text-sm text-error-foreground"
                  >
                    {unlockError}
                  </p>
                ) : null}

                <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={unlockBusy}
                    onClick={() => void handleIssuePin()}
                  >
                    <KeyRound className="h-4 w-4" />
                    Buat PIN 6 digit
                  </Button>
                  <Button type="submit" variant="primary" pending={unlockBusy}>
                    <LockOpen className="h-4 w-4" />
                    Buka kunci sekarang
                  </Button>
                </div>
              </form>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Room Announcement Dialog */}
      <Dialog open={annOpen} onOpenChange={setAnnOpen}>
        <DialogContent
          title="Kirim pengumuman ruang"
          description="Pesan langsung muncul secara singkat pada layar seluruh peserta yang sedang ujian."
        >
          <form onSubmit={handleSendAnnouncement} className="space-y-4">
            <Textarea
              label="Isi pengumuman"
              rows={3}
              placeholder="Contoh: Waktu ujian ditambah 5 menit."
              value={annMessage}
              onChange={(e) => setAnnMessage(e.target.value)}
              required
            />
            <div className="flex flex-wrap justify-end gap-3 pt-1">
              <Button variant="outline" onClick={() => setAnnOpen(false)}>
                Batal
              </Button>
              <Button type="submit" variant="primary" pending={annBusy}>
                Kirim sekarang
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Bulk Unlock Dialog */}
      <Dialog open={bulkUnlockOpen} onOpenChange={setBulkUnlockOpen}>
        <DialogContent title={`Buka kunci ${room?.denominators.locked ?? 0} peserta`}>
          <form onSubmit={handleBulkUnlock} className="space-y-4">
            {bulkError && (
              <p role="alert" className="text-sm text-destructive">
                {bulkError}
              </p>
            )}
            <Input
              label="Kompensasi waktu (menit)"
              type="number"
              min={0}
              max={60}
              value={bulkExtraMin}
              onChange={(e) => setBulkExtraMin(e.target.value)}
            />
            <Textarea
              label="Alasan insiden ruang"
              placeholder="Contoh: Listrik lab sempat padam sesaat"
              value={bulkReason}
              onChange={(e) => setBulkReason(e.target.value)}
              required
            />
            <div className="flex flex-wrap justify-end gap-3 pt-1">
              <Button variant="outline" onClick={() => setBulkUnlockOpen(false)}>
                Batal
              </Button>
              <Button type="submit" variant="primary" pending={bulkBusy}>
                Buka kunci semua
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Other Proctor Actions Dialog */}
      <Dialog open={Boolean(pendingAction)} onOpenChange={(o) => !o && setPendingAction(null)}>
        <DialogContent title={pendingAction?.title || 'Konfirmasi tindakan'}>
          <form onSubmit={executeAction} className="space-y-4">
            {pendingAction?.action === 'extra-time' ? (
              <Input
                label="Tambahan menit"
                type="number"
                min={1}
                max={120}
                value={extraMinutes}
                onChange={(e) => setExtraMinutes(e.target.value)}
                required
              />
            ) : null}
            <Textarea
              label="Alasan (dicatat di log audit)"
              placeholder="Contoh: Baterai HP habis, pindah ke PC cadangan 02"
              value={actionReason}
              onChange={(e) => setActionReason(e.target.value)}
              required
            />
            <div className="flex flex-wrap justify-end gap-3 pt-2">
              <Button variant="outline" onClick={() => setPendingAction(null)}>
                Batal
              </Button>
              <Button type="submit" pending={actionBusy}>
                Terapkan
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Human Observation Dialog */}
      <Dialog open={obsOpen} onOpenChange={setObsOpen}>
        <DialogContent title="Catat observasi ruang">
          <form onSubmit={submitObservation} className="space-y-4">
            <Textarea
              label="Catatan faktual"
              placeholder="Contoh: Wi-Fi ruang sempat terputus 2 menit pada pukul 09:15"
              value={obsNote}
              onChange={(e) => setObsNote(e.target.value)}
              required
            />
            <div className="flex flex-wrap justify-end gap-3 pt-2">
              <Button variant="outline" onClick={() => setObsOpen(false)}>
                Batal
              </Button>
              <Button type="submit">Simpan catatan</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

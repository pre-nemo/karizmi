import { Badge } from '@/components/ui/badge';
import { Schedule } from '@/components/Schedule';
import { hasReceipt } from './receipt';
import { Empty, LoadError } from '@/components/ui/empty';
import * as React from 'react';
import { Lock, ShieldCheck } from 'lucide-react';
import { PROFILE_LABELS_ID, type SecurityProfile, type WebGuardPolicy } from '@karizmi/shared';
import { apiRequest } from '@/lib/api';
import { enterExamFullscreen } from '@/lib/exam-guard';
import { saveAttemptLease, loadAttemptLease } from '@/lib/indexeddb';
import { collectPreflightPayload } from '@/lib/security-adapter';
import { formatDateTime } from '@/lib/utils';
import { ReceiptArt } from '@/components/art/EducationalArt';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { SelectField, SelectItem } from '@/components/ui/select';
import { StatusIndicator } from '@/components/ui/status-indicator';
import { Textarea } from '@/components/ui/textarea';
import type { LockedAttemptPayload, StartedAttemptData } from './ExamSession';

const ExamSession = React.lazy(() => import('./ExamSession').then((m) => ({ default: m.ExamSession })));

interface StudentExamItem {
  id: string;
  title: string;
  subject: string;
  instructions: string;
  room_code: string;
  status: string;
  duration_minutes: number;
  starts_at: string;
  ends_at: string;
  security_profile: SecurityProfile;
  question_count: number;
  attempt_id: string | null;
  attempt_status: string | null;
  lock_reason: string | null;
  lock_violation_type: string | null;
  locked_at: string | null;
  violation_count: number | null;
  final_receipt_code: string | null;
  total_score: number | null;
  max_score: number | null;
  submitted_at: string | null;
  accommodation_extra_minutes: number;
}

export function StudentPortal({
  studentName = 'Peserta',
  autoOpenExamId,
  onActiveExamChange,
}: {
  studentName?: string;
  autoOpenExamId?: string | null;
  onActiveExamChange?: (active: boolean) => void;
}) {
  const [exams, setExams] = React.useState<StudentExamItem[]>([]);
  const [loadFailed, setLoadFailed] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [selectedExam, setSelectedExam] = React.useState<StudentExamItem | null>(null);
  const [preflight, setPreflight] = React.useState<{
    webGuardPolicy: WebGuardPolicy;
    existingAttemptLocked: boolean;
    existingLockReason: string | null;
    checks: {
      fullscreen: boolean;
      indexedDb: boolean;
      online: boolean;
      viewportOk: boolean;
      securityReady: boolean;
    };
    verdict: { passed: boolean; statusLabel: string; reason: string; iosFullscreenFallback: boolean };
  } | null>(null);
  const [starting, setStarting] = React.useState(false);
  const [startError, setStartError] = React.useState('');

  const [activeAttempt, setActiveAttempt] = React.useState<StartedAttemptData | null>(null);
  const [lockedAttempt, setLockedAttempt] = React.useState<LockedAttemptPayload | null>(null);
  const [completedReceipt, setCompletedReceipt] = React.useState<{
    receiptCode: string;
    submittedAt: string;
    status: string;
    examTitle: string;
  } | null>(null);

  // Appeal dialog
  const [appealAttemptId, setAppealAttemptId] = React.useState<string | null>(null);
  const [appealCategory, setAppealCategory] = React.useState('GANGGUAN_TEKNIS');
  const [appealStatement, setAppealStatement] = React.useState('');
  const [appealNotice, setAppealNotice] = React.useState('');

  // Bug fix: ensure autoOpenExamId only triggers preflight once on initial mount
  const autoOpenedRef = React.useRef(false);

  const openPreflight = React.useCallback(async (exam: StudentExamItem) => {
    setSelectedExam(exam);
    setStartError('');
    setPreflight(null);
    try {
      const payload = await collectPreflightPayload(exam.security_profile);
      const res = await apiRequest<{
        webGuardPolicy: WebGuardPolicy;
        existingAttemptLocked: boolean;
        existingLockReason: string | null;
        checks: {
          fullscreen: boolean;
          indexedDb: boolean;
          online: boolean;
          viewportOk: boolean;
          securityReady: boolean;
        };
        verdict: { passed: boolean; statusLabel: string; reason: string; iosFullscreenFallback: boolean };
      }>(`/exams/${exam.id}/preflight`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setPreflight(res);
    } catch (err) {
      setStartError(err instanceof Error ? err.message : 'Gagal memeriksa perangkat.');
    }
  }, []);

  const loadExams = React.useCallback(async () => {
    setLoadFailed(false);
    setLoading(true);
    try {
      const res = await apiRequest<{ exams: StudentExamItem[] }>('/exams');
      setExams(res.exams);
      if (autoOpenExamId && !autoOpenedRef.current) {
        autoOpenedRef.current = true;
        const found = res.exams.find((e) => e.id === autoOpenExamId && e.attempt_status !== 'SELESAI');
        if (found) void openPreflight(found);
      }
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }, [autoOpenExamId, openPreflight]);

  React.useEffect(() => {
    void loadExams();
  }, [loadExams]);

  const startOrResumeExam = async (exam: StudentExamItem, requestFs = true) => {
    setStarting(true);
    setStartError('');
    try {
      // Request fullscreen directly inside the user click gesture before async network call
      if (
        requestFs &&
        exam.security_profile !== 'WEB_PRACTICE' &&
        exam.attempt_status !== 'TERKUNCI_PELANGGARAN'
      ) {
        void enterExamFullscreen();
      }

      const payload = await collectPreflightPayload(exam.security_profile);
      const existingLease = await loadAttemptLease(exam.id);
      const headers: Record<string, string> = {};
      if (existingLease) headers['x-attempt-lease'] = existingLease;

      const res = await apiRequest<
        | ({ completed: false; locked: false } & StartedAttemptData)
        | ({ completed: false; locked: true } & LockedAttemptPayload)
        | { completed: true; receiptCode: string; submittedAt: string; status: string }
      >(`/exams/${exam.id}/start`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });

      if (res.completed) {
        if (!hasReceipt(res))
          throw new Error('Tanda terima belum tersedia. Periksa kembali atau hubungi pengawas.');
        setCompletedReceipt({
          receiptCode: res.receiptCode,
          submittedAt: res.submittedAt,
          status: res.status,
          examTitle: exam.title,
        });
        setSelectedExam(null);
        return;
      }

      if (res.locked) {
        await saveAttemptLease(exam.id,res.leaseToken);
        setLockedAttempt(res);
        setActiveAttempt(null);
        onActiveExamChange?.(true);
        setSelectedExam(null);
        return;
      }

      setLockedAttempt(null);
      setActiveAttempt(res);
      onActiveExamChange?.(true);
      setSelectedExam(null);
    } catch (err) {
      setStartError(err instanceof Error ? err.message : 'Tidak dapat memulai ujian.');
    } finally {
      setStarting(false);
    }
  };

  const handleAppealSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!appealAttemptId) return;
    setAppealNotice('');
    try {
      await apiRequest('/appeals', {
        method: 'POST',
        body: JSON.stringify({
          attemptId: appealAttemptId,
          category: appealCategory,
          statement: appealStatement,
        }),
      });
      setAppealNotice('Pengajuan tercatat.');
      setAppealStatement('');
      window.setTimeout(() => {
        setAppealAttemptId(null);
        setAppealNotice('');
      }, 1000);
    } catch (err) {
      setAppealNotice(err instanceof Error ? err.message : 'Gagal mengirim pengajuan.');
    }
  };

  if (activeAttempt || lockedAttempt) {
    return (
      <React.Suspense
        fallback={
          <div className="min-h-dvh bg-background flex items-center justify-center text-sm text-muted-foreground">
            Menyiapkan ruang ujian...
          </div>
        }
      >
        <ExamSession
          initialData={activeAttempt}
          initialLocked={lockedAttempt}
          onRequestReload={async (examId, profile) => {
            const matched = exams.find((e) => e.id === examId);
            if (matched) {
              await startOrResumeExam(matched, profile !== 'WEB_PRACTICE');
            } else {
              // Reload directly by examId
              const payload = await collectPreflightPayload(profile);
              const existingLease = await loadAttemptLease(examId);
              const headers: Record<string, string> = {};
              if (existingLease) headers['x-attempt-lease'] = existingLease;
              const res = await apiRequest<
                | ({ completed: false; locked: false } & StartedAttemptData)
                | ({ completed: false; locked: true } & LockedAttemptPayload)
              >(`/exams/${examId}/start`, {
                method: 'POST',
                headers,
                body: JSON.stringify(payload),
              });
              if (!res.locked) {
                setLockedAttempt(null);
                setActiveAttempt(res);
              }
            }
          }}
          onFinished={(receipt) => {
            setActiveAttempt(null);
            setLockedAttempt(null);
            onActiveExamChange?.(false);
            setCompletedReceipt(receipt);
            void loadExams();
          }}
          onExitToPortal={() => {
            setActiveAttempt(null);
            setLockedAttempt(null);
            onActiveExamChange?.(false);
            void loadExams();
          }}
        />
      </React.Suspense>
    );
  }

  if (completedReceipt) {
    return (
      <div className="max-w-[500px] mx-auto py-12 space-y-8">
        <div className="py-8 space-y-6">
          <ReceiptArt className="w-[152px] h-[104px]" />
          <div className="space-y-1.5">
            <h1 className="text-[26px] font-semibold">
              {completedReceipt.status === 'REKONSILIASI_TERTUNDA'
                ? 'Menunggu sinkronisasi'
                : 'Jawaban terkumpul'}
            </h1>
            <p className="text-sm text-muted-foreground">{completedReceipt.examTitle}</p>
          </div>
          <div className="rounded-[16px] bg-background border border-border p-5 space-y-2.5 text-sm tabular-nums">
            <div className="flex flex-wrap justify-between gap-2">
              <span className="text-muted-foreground">Nomor tanda terima</span>
              <span className="font-semibold text-foreground">{completedReceipt.receiptCode}</span>
            </div>
            <div className="flex flex-wrap justify-between gap-2">
              <span className="text-muted-foreground">Waktu server</span>
              <span>{formatDateTime(completedReceipt.submittedAt)}</span>
            </div>
          </div>
          <Button variant="primary" className="w-full" onClick={() => setCompletedReceipt(null)}>
            Kembali ke daftar ujian
          </Button>
        </div>
      </div>
    );
  }

  const firstName = studentName.trim().split(/\s+/)[0] || 'Peserta';

  return (
    <div className="space-y-9">
      <div className="welcome">
        <div>
          <h1>
            Halo, <span>{firstName}</span>
          </h1>
          <p className="mt-4 text-muted-foreground">Jadwal ujian dan hasil Anda</p>
        </div>
        {exams.length > 0 && (
          <img src="/art/schedule.webp" width="830" height="415" alt="" className="welcome-art" />
        )}
      </div>

      {loadFailed ? (
        <LoadError retry={loadExams}>Data gagal dimuat. Periksa koneksi Anda.</LoadError>
      ) : loading ? (
        <div className="text-sm text-muted-foreground py-8">Memuat jadwal...</div>
      ) : exams.length === 0 ? (
        <Empty
          art="calendar"
          title="Belum ada jadwal ujian"
          description="Ujian akan muncul di sini setelah dijadwalkan untuk Anda."
        />
      ) : (
        <div className="divide-y divide-border border-y border-border">
          {exams.map((exam) => {
            const done = exam.attempt_status === 'SELESAI' || exam.attempt_status === 'REKONSILIASI_TERTUNDA';
            const locked = exam.attempt_status === 'TERKUNCI_PELANGGARAN';
            const inProgress = exam.attempt_status === 'AKTIF' || exam.attempt_status === 'JEDA_AMAN';
            return (
              <div
                key={exam.id}
                className="py-6 flex flex-col sm:flex-row sm:items-center justify-between gap-5"
              >
                <div className="space-y-2 min-w-0">
                  <h2 className="text-lg font-semibold text-foreground">{exam.title}</h2>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground tabular-nums">
                    <Badge>{exam.subject}</Badge>
                    <Badge variant="plain">{exam.question_count} soal</Badge>
                    <Badge variant="plain">
                      {exam.duration_minutes + exam.accommodation_extra_minutes} menit
                    </Badge>
                    <Badge>{PROFILE_LABELS_ID[exam.security_profile] || exam.security_profile}</Badge>
                  </div>
                  <p className="text-sm tabular-nums text-muted-foreground">
                    <Schedule start={exam.starts_at} end={exam.ends_at} />
                  </p>
                  {locked ? (
                    <div className="pt-1">
                      <StatusIndicator tone="error" label="Terkunci" className="text-xs" />
                      <span className="ml-2 text-sm text-muted-foreground">
                        {exam.lock_reason || 'Menunggu buka kunci guru'}
                      </span>
                    </div>
                  ) : null}
                  {done && exam.final_receipt_code ? (
                    <div className="pt-1 text-xs text-primary tabular-nums">
                      Tanda terima: {exam.final_receipt_code}
                      {exam.total_score !== null && exam.max_score !== null ? (
                        <Badge className="ml-2" variant="secondary">
                          Nilai {exam.total_score}/{exam.max_score}
                        </Badge>
                      ) : (
                        ''
                      )}
                    </div>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  {done && exam.attempt_id ? (
                    <>
                      <StatusIndicator
                        tone={exam.attempt_status === 'REKONSILIASI_TERTUNDA' ? 'warning' : 'ok'}
                        label={
                          exam.attempt_status === 'REKONSILIASI_TERTUNDA'
                            ? 'Menunggu sinkronisasi'
                            : 'Selesai'
                        }
                      />
                      <Button variant="outline" size="sm" onClick={() => setAppealAttemptId(exam.attempt_id)}>
                        Ajukan tinjauan
                      </Button>
                    </>
                  ) : locked ? (
                    <Button variant="secondary" onClick={() => void startOrResumeExam(exam, false)}>
                      <Lock className="h-4 w-4" />
                      Lihat status kunci
                    </Button>
                  ) : (
                    <Button variant="primary" onClick={() => void openPreflight(exam)}>
                      {inProgress ? 'Lanjutkan' : 'Mulai ujian'}
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Concise Pure-Web Readiness Preflight Dialog */}
      <Dialog open={Boolean(selectedExam)} onOpenChange={(o) => !o && setSelectedExam(null)}>
        <DialogContent title={selectedExam?.title || 'Pemeriksaan kesiapan'}>
          {selectedExam ? (
            <div className="space-y-6">
              {selectedExam.instructions ? (
                <p className="text-sm text-muted-foreground leading-relaxed">{selectedExam.instructions}</p>
              ) : null}

              <div className="divide-y divide-border">
                <div className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                  <span>Layar penuh</span>
                  <StatusIndicator
                    tone={preflight?.checks.fullscreen ? 'ok' : 'warning'}
                    label={
                      preflight
                        ? preflight.verdict.iosFullscreenFallback
                          ? 'Terbatas di Safari'
                          : preflight.checks.fullscreen
                            ? 'Tersedia'
                            : 'Tidak tersedia'
                        : startError
                          ? 'Belum diketahui'
                          : 'Memeriksa…'
                    }
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                  <span>Penyimpanan lokal</span>
                  <StatusIndicator
                    tone={preflight?.checks.indexedDb ? 'ok' : 'warning'}
                    label={
                      preflight
                        ? preflight.checks.indexedDb
                          ? 'Tersedia'
                          : 'Terbatas'
                        : startError
                          ? 'Belum diketahui'
                          : 'Memeriksa…'
                    }
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                  <span>Koneksi</span>
                  <StatusIndicator
                    tone={preflight?.checks.online ? 'ok' : 'warning'}
                    label={
                      preflight
                        ? preflight.checks.online
                          ? 'Tersambung'
                          : 'Terputus'
                        : startError
                          ? 'Belum diketahui'
                          : 'Memeriksa…'
                    }
                  />
                </div>
              </div>

              {selectedExam.security_profile !== 'WEB_PRACTICE' && !selectedExam.instructions ? (
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Tetap di layar penuh. Hubungi pengawas jika tampilan terganggu.
                </p>
              ) : null}

              {preflight && !preflight.verdict.passed ? (
                <p
                  role="alert"
                  className="rounded-[12px] bg-error-surface px-4 py-3 text-sm text-error-foreground"
                >
                  {preflight.verdict.reason}
                </p>
              ) : null}

              {startError ? (
                <p
                  role="alert"
                  className="rounded-[12px] bg-error-surface px-4 py-3 text-sm text-error-foreground"
                >
                  {startError}
                </p>
              ) : null}

              <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
                <Button variant="outline" onClick={() => setSelectedExam(null)}>
                  Batal
                </Button>
                {(startError && !preflight) || (preflight && !preflight.verdict.passed) ? (
                  <Button variant="secondary" onClick={() => void openPreflight(selectedExam)}>
                    Periksa ulang
                  </Button>
                ) : (
                  <Button
                    variant="primary"
                    pending={starting}
                    disabled={!preflight}
                    onClick={() => void startOrResumeExam(selectedExam, true)}
                  >
                    <ShieldCheck className="h-4 w-4" />
                    Buka soal
                  </Button>
                )}
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Appeal Submission Dialog */}
      <Dialog open={Boolean(appealAttemptId)} onOpenChange={(o) => !o && setAppealAttemptId(null)}>
        <DialogContent title="Ajukan tinjauan">
          <form onSubmit={handleAppealSubmit} className="space-y-4">
            <SelectField
              label="Kategori"
              value={appealCategory}
              onValueChange={(value) => setAppealCategory(value)}
            >
              <SelectItem value="GANGGUAN_TEKNIS">Gangguan perangkat atau jaringan</SelectItem>
              <SelectItem value="WAKTU_UJIAN">Penyesuaian waktu ujian</SelectItem>
              <SelectItem value="TINJAUAN_NILAI">Tinjauan nilai</SelectItem>
              <SelectItem value="KEJADIAN_RUANG">Klarifikasi kejadian ruang</SelectItem>
              <SelectItem value="LAINNYA">Lainnya</SelectItem>
            </SelectField>
            <Textarea
              label="Penjelasan singkat"
              placeholder="Jelaskan kendala yang dialami"
              value={appealStatement}
              onChange={(e) => setAppealStatement(e.target.value)}
              required
            />
            {appealNotice ? <p className="text-sm text-primary">{appealNotice}</p> : null}
            <div className="flex flex-wrap justify-end gap-3 pt-2">
              <Button variant="outline" onClick={() => setAppealAttemptId(null)}>
                Batal
              </Button>
              <Button type="submit">Kirim</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

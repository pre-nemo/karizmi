import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu';
import { LoadError } from '@/components/ui/empty';
import * as React from 'react';
import { ArrowLeft, Download } from 'lucide-react';
import { toast } from 'sonner';
import type { AnswerPayload, QuestionType } from '@karizmi/shared';
import { apiRequest, getApiUrl } from '@/lib/api';
import { formatTimeShort } from '@/lib/utils';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { MathText } from '@/components/ui/math-text';
import { SelectField, SelectItem } from '@/components/ui/select';
import { StatusIndicator } from '@/components/ui/status-indicator';
import { Switch } from '@/components/ui/switch';
import { DataTable, TableContainer, TableHeader, TableBody, TableRow, Td, Th } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';

interface ResultRow {
  user_id: string;
  identifier: string;
  full_name: string;
  attempt_id: string | null;
  status: string;
  final_receipt_code: string | null;
  auto_score: number | null;
  manual_score: number | null;
  total_score: number | null;
  max_score: number | null;
  pending_manual_count: number;
}

interface SnapshotMini {
  id: string;
  order_index: number;
  type: QuestionType;
  stem: string;
  points: number;
  version: number;
  is_bonus: boolean;
}

interface GradingSummary {
  exam: { id: string; title: string; subject: string; status: string };
  denominators: {
    totalScheduled: number;
    submitted: number;
    locked?: number;
    fullyGraded: number;
    pendingManual: number;
    notSubmitted: number;
  };
  averageScore: number | null;
  results: ResultRow[];
  snapshots?: SnapshotMini[];
}

interface AttemptDetail {
  attempt: {
    id: string;
    identifier: string;
    full_name: string;
    exam_title: string;
    total_score: number | null;
    max_score: number | null;
    blindMode: boolean;
  };
  items: Array<{
    snapshot_id: string;
    order_index: number;
    type: QuestionType;
    stem: string;
    max_points: number;
    rubric: string;
    answer: AnswerPayload | null;
    auto_points: number | null;
    manual_points: number | null;
    feedback: string | null;
  }>;
  incidents: Array<{
    id: number;
    event_type: string;
    evidence_source: string;
    message: string;
    created_at: string;
  }>;
}

interface ByQuestionData {
  question: {
    id: string;
    order_index: number;
    type: QuestionType;
    stem: string;
    points: number;
    rubric: string;
  };
  responses: Array<{
    attempt_id: string;
    identifier: string;
    full_name: string;
    answer: AnswerPayload | null;
    auto_points: number | null;
    manual_points: number | null;
    feedback: string | null;
  }>;
}

interface ItemAnalysisRow {
  snapshot_id: string;
  order_index: number;
  type: QuestionType;
  stem: string;
  max_points: number;
  version: number;
  is_bonus: boolean;
  answered_count: number;
  correct_count: number;
  correctRatePct: number | null;
  avg_points: number | null;
}

const ATTEMPT_STATUS_LABELS: Record<string, string> = {
  AKTIF: 'Mengerjakan',
  JEDA_AMAN: 'Dijeda',
  SELESAI: 'Selesai',
  BELUM_MASUK: 'Belum masuk',
  PRA_CEK: 'Menunggu izin',
  TERKUNCI_PELANGGARAN: 'Terkunci',
  REKONSILIASI_TERTUNDA: 'Menunggu sinkronisasi',
};

const TYPE_SHORT: Record<QuestionType, string> = {
  MULTIPLE_CHOICE: 'PG',
  MULTIPLE_SELECT: 'PG Kompleks',
  TRUE_FALSE: 'B/S',
  SHORT_ANSWER: 'Isian',
  MATCHING: 'Menjodohkan',
  ORDERING: 'Mengurutkan',
  ESSAY: 'Uraian',
};

function formatStudentAnswer(answer: AnswerPayload | null): React.ReactNode {
  if (!answer) return 'Tidak diisi';
  if (answer.textAnswer?.trim()) return answer.textAnswer;
  if (answer.selectedOptionIds?.length)
    return (
      <span className="inline-flex flex-wrap gap-2">
        {answer.selectedOptionIds.map((id) => (
          <Badge key={id}>Opsi {id}</Badge>
        ))}
      </span>
    );
  if (answer.matchingPairs && Object.keys(answer.matchingPairs).length)
    return (
      <span className="flex flex-wrap gap-2">
        {Object.entries(answer.matchingPairs).map(([key, value]) => (
          <Badge key={key}>
            {key} → {value || '—'}
          </Badge>
        ))}
      </span>
    );
  if (answer.orderedIds?.length)
    return (
      <ol className="list-decimal pl-5 space-y-1">
        {answer.orderedIds.map((id) => (
          <li key={id}>{id}</li>
        ))}
      </ol>
    );
  return 'Tidak diisi';
}

export function GradingPanel({ examId }: { examId: string }) {
  const [summary, setSummary] = React.useState<GradingSummary | null>(null);
  const [tab, setTab] = React.useState<'roster' | 'by_question' | 'analysis'>('roster');

  // Per-student detail state
  const [detail, setDetail] = React.useState<AttemptDetail | null>(null);
  const [blindMode, setBlindMode] = React.useState(false);
  const [scores, setScores] = React.useState<Record<string, { score: string; feedback: string }>>({});

  // Grade-by-question state
  const [selectedSnapshotId, setSelectedSnapshotId] = React.useState('');
  const [byQuestion, setByQuestion] = React.useState<ByQuestionData | null>(null);
  const [qScores, setQScores] = React.useState<Record<string, { score: string; feedback: string }>>({});

  // Item analysis state
  const [analysis, setAnalysis] = React.useState<{
    totalSubmitted: number;
    items: ItemAnalysisRow[];
  } | null>(null);
  const [releaseConfirmOpen, setReleaseConfirmOpen] = React.useState(false);

  const [unavailable, setUnavailable] = React.useState(false);
  const latest = React.useRef(0);

  const loadSummary = React.useCallback(async () => {
    if (!examId) return;
    const seq = ++latest.current;
    try {
      const res = await apiRequest<GradingSummary>(`/grading/exams/${examId}/results`);
      if (seq !== latest.current) return;
      setUnavailable(false);
      setSummary(res);
      const snaps = res.snapshots ?? [];
      if (snaps.length > 0) {
        const preferred = snaps.find((s) => s.type === 'ESSAY') ?? snaps[0];
        setSelectedSnapshotId((prev) => (snaps.some((s) => s.id === prev) ? prev : preferred.id));
      }
    } catch {
      if (seq === latest.current) setUnavailable(true);
    }
  }, [examId]);

  React.useEffect(() => {
    setSummary(null);
    setUnavailable(false);
    setByQuestion(null);
    setAnalysis(null);
    setSelectedSnapshotId('');
    void loadSummary();
    return () => {
      latest.current++;
    };
  }, [loadSummary]);

  const loadByQuestion = React.useCallback(async () => {
    if (!examId || !selectedSnapshotId) return;
    try {
      const res = await apiRequest<ByQuestionData>(
        `/grading/exams/${examId}/by-question/${selectedSnapshotId}?blind=${blindMode}`,
      );
      setByQuestion(res);
      const map: Record<string, { score: string; feedback: string }> = {};
      for (const r of res.responses) {
        map[r.attempt_id] = {
          score: r.manual_points !== null ? String(r.manual_points) : '',
          feedback: r.feedback || '',
        };
      }
      setQScores(map);
    } catch {
      toast.error('Gagal memuat jawaban per soal.');
    }
  }, [blindMode, examId, selectedSnapshotId]);

  const loadAnalysis = React.useCallback(async () => {
    if (!examId) return;
    try {
      const res = await apiRequest<{ totalSubmitted: number; items: ItemAnalysisRow[] }>(
        `/grading/exams/${examId}/item-analysis`,
      );
      setAnalysis(res);
    } catch {
      toast.error('Gagal memuat analisis butir soal.');
    }
  }, [examId]);

  React.useEffect(() => {
    if (tab === 'by_question') void loadByQuestion();
    if (tab === 'analysis') void loadAnalysis();
  }, [loadAnalysis, loadByQuestion, tab]);

  const openAttempt = async (attemptId: string, blind = blindMode) => {
    const res = await apiRequest<AttemptDetail>(`/grading/attempts/${attemptId}?blind=${blind}`);
    setDetail(res);
    const nextScores: Record<string, { score: string; feedback: string }> = {};
    for (const item of res.items) {
      nextScores[item.snapshot_id] = {
        score: item.manual_points !== null ? String(item.manual_points) : '',
        feedback: item.feedback || '',
      };
    }
    setScores(nextScores);
  };

  const saveManualGrade = async (
    attemptId: string,
    snapshotId: string,
    scoreVal: string,
    feedbackVal: string,
  ) => {
    try {
      await apiRequest(`/grading/attempts/${attemptId}/snapshots/${snapshotId}`, {
        method: 'PUT',
        body: JSON.stringify({
          score: Number(scoreVal || 0),
          feedback: feedbackVal || '',
        }),
      });
      toast.success('Skor uraian tersimpan.');
      if (detail) await openAttempt(attemptId, blindMode);
      if (tab === 'by_question') await loadByQuestion();
      await loadSummary();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menyimpan skor.');
    }
  };

  const releaseResults = async () => {
    if (!examId) return;
    try {
      await apiRequest(`/exams/${examId}/status`, {
        method: 'POST',
        body: JSON.stringify({ status: 'RESULTS_RELEASED' }),
      });
      setReleaseConfirmOpen(false);
      toast.success('Nilai resmi telah dirilis ke peserta.');
      void loadSummary();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal merilis nilai.');
    }
  };

  if (detail) {
    return (
      <div className="space-y-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <Button
              variant="plain"
              type="button"
              onClick={() => setDetail(null)}
              className="krz-pressable inline-flex min-h-11 items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <ArrowLeft className="h-4 w-4" />
              Kembali ke rekap
            </Button>
            <h2 className="text-[26px] font-semibold">{detail.attempt.full_name}</h2>
            <div className="text-sm text-muted-foreground tabular-nums">
              <Badge>{detail.attempt.identifier}</Badge>{' '}
              <Badge variant="plain">
                {detail.attempt.total_score == null
                  ? 'Menunggu uraian'
                  : 'Total ' + detail.attempt.total_score + ' / ' + (detail.attempt.max_score ?? '—')}
              </Badge>
            </div>
          </div>

          <div className="flex items-center gap-3 text-sm">
            <span>Mode penilaian anonim</span>
            <Switch
              aria-label="Mode penilaian anonim"
              checked={blindMode}
              onCheckedChange={(v) => {
                setBlindMode(v);
                void openAttempt(detail.attempt.id, v);
              }}
            />
          </div>
        </div>

        <div className="divide-y divide-border border-y border-border">
          {detail.items.map((item) => (
            <div key={item.snapshot_id} className="p-6 sm:p-7 space-y-4">
              <div className="flex items-center justify-between gap-4 text-sm">
                <span className="font-semibold tabular-nums">
                  Soal {item.order_index} <Badge>{TYPE_SHORT[item.type]}</Badge>
                </span>
                <span className="text-muted-foreground tabular-nums">Maks {item.max_points} poin</span>
              </div>
              <div className="text-base">
                <MathText text={item.stem} />
              </div>
              <div className="rounded-[14px] bg-background border border-border p-4 text-sm">
                <div className="text-xs text-muted-foreground mb-1">Jawaban peserta</div>
                <div>{formatStudentAnswer(item.answer)}</div>
              </div>

              {item.type === 'ESSAY' ? (
                <div className="pt-2 space-y-3">
                  {item.rubric ? (
                    <div className="text-xs text-muted-foreground">Rubrik: {item.rubric}</div>
                  ) : null}
                  <div className="grid grid-cols-1 sm:grid-cols-[150px_1fr] gap-3 items-end">
                    <Input
                      label={`Skor (0–${item.max_points})`}
                      type="number"
                      min={0}
                      max={item.max_points}
                      value={scores[item.snapshot_id]?.score ?? ''}
                      onChange={(e) =>
                        setScores((p) => ({
                          ...p,
                          [item.snapshot_id]: { ...p[item.snapshot_id], score: e.target.value },
                        }))
                      }
                    />
                    <Textarea
                      label="Umpan balik"
                      rows={2}
                      value={scores[item.snapshot_id]?.feedback ?? ''}
                      onChange={(e) =>
                        setScores((p) => ({
                          ...p,
                          [item.snapshot_id]: { ...p[item.snapshot_id], feedback: e.target.value },
                        }))
                      }
                    />
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      void saveManualGrade(
                        detail.attempt.id,
                        item.snapshot_id,
                        scores[item.snapshot_id]?.score ?? '0',
                        scores[item.snapshot_id]?.feedback ?? '',
                      )
                    }
                  >
                    Simpan skor uraian
                  </Button>
                </div>
              ) : (
                <div className="text-sm text-primary tabular-nums">
                  Skor otomatis: {item.auto_points ?? 0} / {item.max_points}
                </div>
              )}
            </div>
          ))}
        </div>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold">Catatan teknis ruang (terpisah dari nilai)</h2>
          <div className="divide-y divide-border border-y border-border">
            {detail.incidents.length === 0 ? (
              <div className="p-6 text-sm text-muted-foreground">Tidak ada catatan kejadian.</div>
            ) : (
              detail.incidents.map((ev) => (
                <div key={ev.id} className="px-6 py-3.5 text-sm flex justify-between gap-4">
                  <span>{ev.message}</span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {formatTimeShort(ev.created_at)}
                  </span>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h2 className="text-2xl font-semibold">Rekap nilai</h2>
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2.5">
          {examId ? (
            <>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline">
                    <Download size={16} />
                    Ekspor
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  <DropdownMenuItem asChild>
                    <a href={getApiUrl(`/grading/exams/${examId}/export?format=csv`)}>Unduh CSV</a>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <a href={getApiUrl(`/grading/exams/${examId}/export?format=xlsx`)}>Unduh Excel</a>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              {!unavailable && summary?.exam.id === examId && summary.exam.status !== 'RESULTS_RELEASED' ? (
                <Button variant="primary" size="sm" onClick={() => setReleaseConfirmOpen(true)}>
                  Rilis nilai ke siswa
                </Button>
              ) : null}
            </>
          ) : null}
        </div>
      </div>

      {unavailable ? (
        <LoadError retry={loadSummary}>
          Data belum dapat diperbarui. Muat ulang sebelum merilis nilai.
        </LoadError>
      ) : !summary ? (
        <p role="status">Memuat data ujian…</p>
      ) : null}

      {summary && !unavailable && summary.exam.id === examId ? (
        <>
          {/* Compact 4-column summary bar (single unified surface, less cards) */}
          <div className="py-5 border-t border-border grid grid-cols-2 sm:grid-cols-4 gap-6">
            <div className="space-y-1">
              <div className="text-xs font-medium text-muted-foreground">Mengumpulkan</div>
              <div className="text-3xl font-semibold tabular-nums">
                {summary.denominators.submitted}
                <span className="text-sm font-normal text-muted-foreground">
                  /{summary.denominators.totalScheduled}
                </span>
              </div>
            </div>
            <div className="space-y-1">
              <div className="text-xs font-medium text-muted-foreground">Menunggu uraian</div>
              <div className="text-3xl font-semibold tabular-nums">{summary.denominators.pendingManual}</div>
            </div>
            <div className="space-y-1">
              <div className="text-xs font-medium text-muted-foreground">Belum mengumpulkan</div>
              <div className="text-3xl font-semibold tabular-nums">{summary.denominators.notSubmitted}</div>
            </div>
            <div className="space-y-1">
              <div className="text-xs font-medium text-muted-foreground">Rata-rata tuntas</div>
              <div className="text-3xl font-semibold tabular-nums">
                {summary.averageScore !== null ? summary.averageScore : '—'}
              </div>
            </div>
          </div>

          <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)} className="space-y-5">
            <TabsList aria-label="Tampilan hasil" className="max-sm:grid max-sm:grid-cols-1">
              <TabsTrigger value="roster">Rekap peserta</TabsTrigger>
              <TabsTrigger value="by_question">Koreksi per soal</TabsTrigger>
              <TabsTrigger value="analysis">Analisis butir</TabsTrigger>
            </TabsList>

            <TabsContent value="roster">
              <TableContainer
                footer={`Menampilkan ${summary.results.length} dari ${summary.denominators.totalScheduled} peserta terdaftar`}
              >
                <DataTable className="stack-table">
                  <TableHeader>
                    <TableRow>
                      <Th>Peserta</Th>
                      <Th>Status</Th>
                      <Th className="text-right">Otomatis</Th>
                      <Th className="text-right">Uraian</Th>
                      <Th className="text-right">Total</Th>
                      <Th className="text-right">Aksi</Th>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {summary.results.map((r) => (
                      <TableRow key={r.user_id} className="krz-hover-row">
                        <Td data-label="Peserta">
                          <div className="font-medium">{r.full_name}</div>
                          <div className="text-xs text-muted-foreground tabular-nums">{r.identifier}</div>
                        </Td>
                        <Td data-label="Status">
                          <StatusIndicator
                            tone={
                              r.status === 'SELESAI'
                                ? 'ok'
                                : r.status === 'TERKUNCI_PELANGGARAN'
                                  ? 'error'
                                  : r.status === 'BELUM_MASUK'
                                    ? 'neutral'
                                    : 'warning'
                            }
                            label={ATTEMPT_STATUS_LABELS[r.status] || r.status.replace(/_/g, ' ')}
                          />
                        </Td>
                        <Td data-label="Otomatis" className="text-right tabular-nums">
                          {r.auto_score ?? '—'}
                        </Td>
                        <Td data-label="Uraian" className="text-right tabular-nums">
                          {r.pending_manual_count > 0 ? 'Perlu nilai' : (r.manual_score ?? '—')}
                        </Td>
                        <Td data-label="Total" className="text-right font-semibold tabular-nums">
                          {r.total_score !== null ? `${r.total_score}/${r.max_score}` : '—'}
                        </Td>
                        <Td data-label="Aksi" className="text-right">
                          {r.attempt_id ? (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => void openAttempt(r.attempt_id!)}
                            >
                              Periksa
                            </Button>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </Td>
                      </TableRow>
                    ))}
                  </TableBody>
                </DataTable>
              </TableContainer>
            </TabsContent>

            <TabsContent value="by_question" className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="w-full min-w-0 sm:w-64">
                  <SelectField
                    aria-label="Pilih soal untuk dikoreksi"
                    value={selectedSnapshotId}
                    onValueChange={(value) => setSelectedSnapshotId(value)}
                  >
                    {(summary.snapshots ?? []).map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        <span className="inline-flex flex-wrap items-center gap-2">
                          Soal {s.order_index}
                          <Badge>{TYPE_SHORT[s.type]}</Badge>
                          <Badge variant="plain">{s.points} poin</Badge>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectField>
                </div>
                <div className="flex items-center gap-3 text-sm">
                  <span>Mode penilaian anonim</span>
                  <Switch
                    aria-label="Mode penilaian anonim"
                    checked={blindMode}
                    onCheckedChange={setBlindMode}
                  />
                </div>
              </div>

              {byQuestion ? (
                <div className="space-y-4">
                  <div className="py-5 border-t border-border space-y-2">
                    <div className="text-xs font-medium text-muted-foreground tabular-nums">
                      Soal {byQuestion.question.order_index}{' '}
                      <Badge>Maks {byQuestion.question.points} poin</Badge>
                    </div>
                    <div className="text-base font-medium text-foreground">
                      <MathText text={byQuestion.question.stem} />
                    </div>
                    {byQuestion.question.rubric ? (
                      <div className="text-xs text-muted-foreground pt-1">
                        Rubrik: {byQuestion.question.rubric}
                      </div>
                    ) : null}
                  </div>

                  <div className="divide-y divide-border border-y border-border">
                    {byQuestion.responses.length === 0 ? (
                      <div className="p-8 text-center text-sm text-muted-foreground">
                        Belum ada peserta yang mengumpulkan jawaban.
                      </div>
                    ) : (
                      byQuestion.responses.map((r) => (
                        <div key={r.attempt_id} className="p-6 space-y-3">
                          <div className="flex items-center justify-between gap-3">
                            <span className="text-sm font-semibold text-foreground">
                              {r.full_name} ({r.identifier})
                            </span>
                            {byQuestion.question.type !== 'ESSAY' ? (
                              <span className="text-xs font-medium text-primary tabular-nums">
                                Skor otomatis: {r.auto_points ?? 0}/{byQuestion.question.points}
                              </span>
                            ) : null}
                          </div>
                          <div className="rounded-[14px] border border-border bg-background p-4 text-sm">
                            {formatStudentAnswer(r.answer)}
                          </div>
                          {byQuestion.question.type === 'ESSAY' ? (
                            <div className="flex flex-col sm:flex-row gap-3 items-end">
                              <div className="w-full sm:w-36">
                                <Input
                                  label="Skor"
                                  type="number"
                                  min={0}
                                  max={byQuestion.question.points}
                                  value={qScores[r.attempt_id]?.score ?? ''}
                                  onChange={(e) =>
                                    setQScores((prev) => ({
                                      ...prev,
                                      [r.attempt_id]: {
                                        ...prev[r.attempt_id],
                                        score: e.target.value,
                                      },
                                    }))
                                  }
                                />
                              </div>
                              <div className="flex-1 w-full">
                                <Input
                                  label="Umpan balik"
                                  placeholder="Catatan singkat"
                                  value={qScores[r.attempt_id]?.feedback ?? ''}
                                  onChange={(e) =>
                                    setQScores((prev) => ({
                                      ...prev,
                                      [r.attempt_id]: {
                                        ...prev[r.attempt_id],
                                        feedback: e.target.value,
                                      },
                                    }))
                                  }
                                />
                              </div>
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() =>
                                  void saveManualGrade(
                                    r.attempt_id,
                                    byQuestion.question.id,
                                    qScores[r.attempt_id]?.score ?? '0',
                                    qScores[r.attempt_id]?.feedback ?? '',
                                  )
                                }
                              >
                                Simpan
                              </Button>
                            </div>
                          ) : null}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              ) : null}
            </TabsContent>

            <TabsContent value="analysis">
              <TableContainer
                footer={
                  analysis
                    ? `Analisis dari ${analysis.totalSubmitted} peserta yang telah mengumpulkan`
                    : 'Memuat analisis butir...'
                }
              >
                <DataTable className="stack-table">
                  <TableHeader>
                    <TableRow>
                      <Th>No</Th>
                      <Th>Ringkasan soal</Th>
                      <Th>Jenis</Th>
                      <Th className="text-right">Menjawab</Th>
                      <Th className="text-right">Benar</Th>
                      <Th className="text-right">Rata-rata</Th>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {!analysis || analysis.items.length === 0 ? (
                      <TableRow>
                        <Td colSpan={6} className="text-center py-10 text-muted-foreground">
                          Belum ada data analisis butir.
                        </Td>
                      </TableRow>
                    ) : (
                      analysis.items.map((it) => (
                        <TableRow key={it.snapshot_id} className="krz-hover-row">
                          <Td data-label="No" className="font-semibold tabular-nums">
                            #{it.order_index}
                            {it.version > 1 ? (
                              <span className="block text-[11px] font-normal text-info-foreground">
                                v{it.version}
                              </span>
                            ) : null}
                          </Td>
                          <Td data-label="Ringkasan soal" className="max-w-[360px]">
                            <div className="line-clamp-2 text-sm">
                              <MathText text={it.stem} />
                            </div>
                            {it.is_bonus ? (
                              <span className="text-xs font-medium text-primary">Soal bonus</span>
                            ) : null}
                          </Td>
                          <Td data-label="Jenis" className="text-xs text-muted-foreground">
                            {TYPE_SHORT[it.type]}
                          </Td>
                          <Td data-label="Menjawab" className="text-right tabular-nums">
                            {it.answered_count}
                          </Td>
                          <Td data-label="Benar" className="text-right tabular-nums">
                            {it.type === 'ESSAY'
                              ? 'Uraian'
                              : it.correctRatePct !== null
                                ? `${it.correctRatePct}%`
                                : '—'}
                          </Td>
                          <Td data-label="Rata-rata" className="text-right tabular-nums">
                            {it.avg_points !== null ? `${it.avg_points}/${it.max_points}` : '—'}
                          </Td>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </DataTable>
              </TableContainer>
            </TabsContent>
          </Tabs>
        </>
      ) : null}

      <AlertDialog open={releaseConfirmOpen} onOpenChange={setReleaseConfirmOpen}>
        <AlertDialogContent
          title="Rilis nilai ke seluruh siswa?"
          description={
            summary && summary.denominators.pendingManual > 0
              ? `Masih ada ${summary.denominators.pendingManual} peserta yang nilai uraiannya belum selesai. Nilai akhir akan langsung terlihat oleh peserta.`
              : 'Nilai resmi ujian akan langsung terlihat pada halaman portal masing-masing peserta.'
          }
        >
          <div className="flex flex-wrap justify-end gap-3">
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction onClick={() => void releaseResults()}>Ya, rilis nilai</AlertDialogAction>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

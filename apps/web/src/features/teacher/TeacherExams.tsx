import { SubjectChoice } from './QuestionControls';
import { collectSubjects } from './SubjectDirectory';
import { Badge } from '@/components/ui/badge';
import { ExamRowInfo } from './AssessmentInfo';
import { DateTimePicker } from '@/components/ui/date-time-picker';
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from '@/components/ui/collapsible';
import { Empty, LoadError } from '@/components/ui/empty';
import { ExamWorkspace, type ExamTab } from './ExamWorkspace';
import { Label } from '@/components/ui/label';
import * as React from 'react';
import {
  Accessibility,
  Copy,
  Eye,
  MoreHorizontal,
  PencilLine,
  Plus,
  Printer,
  Radio,
  Shield,
  Trash2,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  PROFILE_LABELS_ID,
  getPresetWebGuardPolicy,
  type EligibilityMode,
  type QuestionType,
  type SecurityProfile,
  type WebGuardPolicy,
} from '@karizmi/shared';
import { apiRequest } from '@/lib/api';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { MathText } from '@/components/ui/math-text';
import { SelectField, SelectItem } from '@/components/ui/select';
import { StatusIndicator } from '@/components/ui/status-indicator';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';

interface ExamRow {
  can_delete: boolean;
  instructions?: string;
  id: string;
  title: string;
  subject: string;
  room_code: string;
  status: 'DRAFT' | 'PUBLISHED' | 'CLOSED' | 'RESULTS_RELEASED';
  duration_minutes: number;
  starts_at: string;
  ends_at: string;
  security_profile: SecurityProfile;
  eligibility_mode: EligibilityMode;
  class_id: string | null;
  class_ids: string[];
  question_count: number;
  attempt_count: number;
  submitted_count: number;
  locked_count: number;
  selected_participant_count: number;
  class_name: string | null;
}

interface QuestionSummary {
  id: string;
  subject: string;
  collection_id: string | null;
  collection_name: string | null;
  type: QuestionType;
  stem: string;
  points: number;
}

interface ClassRow {
  id: string;
  name: string;
}

interface StudentOption {
  id: string;
  identifier: string;
  full_name: string;
  class_name?: string | null;
  class_id?: string | null;
}

interface AccommodationRow {
  id: string;
  user_id: string;
  identifier: string;
  full_name: string;
  extra_minutes: number;
  allow_screen_reader_mode: boolean;
  notes: string;
}

const STATUS_META: Record<ExamRow['status'], { tone: 'ok' | 'info' | 'neutral' | 'warning'; label: string }> =
  {
    DRAFT: { tone: 'neutral', label: 'Draf' },
    PUBLISHED: { tone: 'ok', label: 'Diterbitkan' },
    CLOSED: { tone: 'warning', label: 'Ditutup' },
    RESULTS_RELEASED: { tone: 'info', label: 'Nilai dirilis' },
  };

const PROFILE_OPTIONS: Array<{ value: SecurityProfile; title: string; summary: string }> = [
  {
    value: 'WEB_STRICT',
    title: 'Ketat',
    summary:
      'Meminta layar penuh. Sesi dapat terkunci saat gangguan pertama terdeteksi hingga guru membukanya.',
  },
  {
    value: 'WEB_MODERATE',
    title: 'Moderat',
    summary: 'Satu kali peringatan dahulu, lalu kunci pada pelanggaran kedua.',
  },
  {
    value: 'WEB_PRACTICE',
    title: 'Latihan',
    summary: 'Tanpa penguncian sesi. Cocok untuk kuis latihan atau diagnostik.',
  },
];

function toLocalDatetimeValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function TeacherExams({
  onWorkspaceChange,
  initialAction,
  onClearInitialAction,
  onExamsChanged,
  onOpenProctor,
  onOpenGrading,
}: {
  onWorkspaceChange: (open: boolean) => void;
  initialAction?: 'create' | null;
  onClearInitialAction?: () => void;
  onExamsChanged?: () => void;
  onOpenProctor: (examId: string) => void;
  onOpenGrading: (examId: string) => void;
}) {
  const [exams, setExams] = React.useState<ExamRow[]>([]);
  const [questions, setQuestions] = React.useState<QuestionSummary[]>([]);
  const [classes, setClasses] = React.useState<ClassRow[]>([]);
  const [students, setStudents] = React.useState<StudentOption[]>([]);
  const [loadFailed, setLoadFailed] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [statusTab, setStatusTab] = React.useState<'ALL' | 'PUBLISHED' | 'DRAFT' | 'CLOSED'>('ALL');

  // 4-step Guided Exam Creator
  const [createOpen, setCreateOpen] = React.useState(false);
  const [step, setStep] = React.useState<1 | 2 | 3 | 4>(1);
  const [title, setTitle] = React.useState('');
  const [catalog, setCatalog] = React.useState<string[]>([]);
  React.useEffect(() => {
    if (!createOpen) return;
    let stale = false;
    apiRequest<{ subjects: { subject: string }[] }>('/subjects')
      .then((res) => {
        if (!stale) setCatalog(collectSubjects([], [], res.subjects).map((s) => s.name));
      })
      .catch(() => {
        if (!stale) setCatalog([]);
      });
    return () => {
      stale = true;
    };
  }, [createOpen]);
  const [subject, setSubject] = React.useState('Matematika');
  const [instructions, setInstructions] = React.useState('');
  const [duration, setDuration] = React.useState('45');
  const [startsAtLocal, setStartsAtLocal] = React.useState(() =>
    toLocalDatetimeValue(new Date(Date.now() - 5 * 60_000)),
  );
  const [endsAtLocal, setEndsAtLocal] = React.useState(() =>
    toLocalDatetimeValue(new Date(Date.now() + 6 * 3600_000)),
  );
  const [eligibilityMode, setEligibilityMode] = React.useState<EligibilityMode>('ALL_STUDENTS');
  const [selectedClassIds, setSelectedClassIds] = React.useState<string[]>([]);
  const [selectedStudentIds, setSelectedStudentIds] = React.useState<string[]>([]);
  const [studentSearch, setStudentSearch] = React.useState('');
  const [questionSearch, setQuestionSearch] = React.useState('');
  const [selectedQIds, setSelectedQIds] = React.useState<string[]>([]);
  const [profile, setProfile] = React.useState<SecurityProfile>('WEB_STRICT');
  const [guardPolicy, setGuardPolicy] = React.useState<WebGuardPolicy>(() =>
    getPresetWebGuardPolicy('WEB_STRICT'),
  );
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState('');

  const [workspace, setWorkspace] = React.useState<{ exam: ExamRow; initial: ExamTab } | null>(null);
  const [search, setSearch] = React.useState('');
  const [remove, setRemove] = React.useState<ExamRow | null>(null);
  const [deleting, setDeleting] = React.useState(false);
  const [deleteError, setDeleteError] = React.useState('');
  const restoreId = React.useRef('');
  const initialLink = React.useRef(true);
  const listTitle = React.useRef<HTMLHeadingElement>(null);

  // Print Login Cards Dialog
  const [cardsExam, setCardsExam] = React.useState<ExamRow | null>(null);
  const [cardsStudents, setCardsStudents] = React.useState<StudentOption[]>([]);

  // Accommodations Dialog
  const [accExam, setAccExam] = React.useState<ExamRow | null>(null);
  const [accRows, setAccRows] = React.useState<AccommodationRow[]>([]);
  const [accUserId, setAccUserId] = React.useState('');
  const [accExtraMin, setAccExtraMin] = React.useState('15');
  const [accScreenReader, setAccScreenReader] = React.useState(false);
  const [accNotes, setAccNotes] = React.useState('');
  const [accBusy, setAccBusy] = React.useState(false);

  const defaults = React.useRef<{
    default_security_profile: SecurityProfile;
    default_web_guard_policy: WebGuardPolicy;
  } | null>(null);
  const loadAll = React.useCallback(async () => {
    setLoadFailed(false);
    setLoading(true);
    try {
      const [eRes, qRes, cRes, sRes, tRes] = await Promise.all([
        apiRequest<{ exams: ExamRow[] }>('/exams'),
        apiRequest<{ questions: QuestionSummary[] }>('/questions'),
        apiRequest<{ classes: ClassRow[] }>('/classes'),
        apiRequest<{ users: StudentOption[] }>('/users?role=STUDENT'),
        apiRequest<{ tenant: typeof defaults.current }>('/tenant/settings'),
      ]);
      setExams(eRes.exams);
      setQuestions(qRes.questions);
      setClasses(cRes.classes);
      setStudents(sRes.users);
      defaults.current = tRes.tenant;
      if (tRes.tenant) {
        setProfile(tRes.tenant.default_security_profile);
        setGuardPolicy(tRes.tenant.default_web_guard_policy);
      }
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadAll();
  }, [loadAll]);

  React.useEffect(() => {
    if (initialAction === 'create' && !loading && !loadFailed) {
      setStep(1);
      setCreateOpen(true);
      onClearInitialAction?.();
    }
  }, [initialAction, onClearInitialAction, loading, loadFailed]);

  const handleSelectProfile = (next: SecurityProfile) => {
    setProfile(next);
    setGuardPolicy(
      defaults.current?.default_security_profile === next
        ? defaults.current.default_web_guard_policy
        : getPresetWebGuardPolicy(next),
    );
  };

  const handleCreateExam = async () => {
    setError('');
    setSaving(true);
    try {
      const startsIso = new Date(startsAtLocal).toISOString();
      const endsIso = new Date(endsAtLocal).toISOString();
      await apiRequest('/exams', {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          subject: subject.trim(),
          eligibilityMode,
          classIds: eligibilityMode === 'CLASS' ? selectedClassIds : [],
          participantUserIds: eligibilityMode === 'SELECTED' ? selectedStudentIds : [],
          instructions: instructions.trim(),
          durationMinutes: Number(duration) || 45,
          startsAt: startsIso,
          endsAt: endsIso,
          securityProfile: profile,
          questionIds: selectedQIds,
          securityPolicy: guardPolicy,
        }),
      });
      setCreateOpen(false);
      setStep(1);
      setTitle('');
      setSelectedQIds([]);
      setSelectedClassIds([]);
      setSelectedStudentIds([]);
      setEligibilityMode('ALL_STUDENTS');
      toast.success('Draf ujian tersimpan.');
      void loadAll();
      onExamsChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat ujian.');
    } finally {
      setSaving(false);
    }
  };

  const [pendingStatus, setPendingStatus] = React.useState<{
    exam: ExamRow;
    status: 'PUBLISHED' | 'CLOSED' | 'RESULTS_RELEASED';
  } | null>(null);

  const updateStatus = async (examId: string, status: 'PUBLISHED' | 'CLOSED' | 'RESULTS_RELEASED') => {
    try {
      await apiRequest(`/exams/${examId}/status`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      });
      toast.success(
        status === 'PUBLISHED'
          ? 'Ujian diterbitkan sesuai jadwal.'
          : status === 'CLOSED'
            ? 'Sesi ujian ditutup.'
            : 'Nilai ujian dirilis ke peserta.',
      );
      void loadAll();
      onExamsChanged?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal memperbarui status.');
    }
  };

  const handleDuplicateExam = async (examId: string) => {
    try {
      await apiRequest(`/exams/${examId}/duplicate`, { method: 'POST' });
      toast.success('Salinan draf ujian dibuat.');
      void loadAll();
      onExamsChanged?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menduplikasi ujian.');
    }
  };

  function openWorkspace(exam: ExamRow, initial: ExamTab) {
    setWorkspace({ exam, initial });
    onWorkspaceChange(true);
  }
  React.useEffect(() => {
    if (workspace || loading || loadFailed) return;
    const openFromLink = () => {
      const [route, id, section] = window.location.hash.split('/');
      if (route !== '#ujian') return;
      const exam = exams.find((row) => row.id === id);
      if (!exam) {
        history.replaceState(null, '', location.pathname + location.search);
        toast.error('Sesi tidak ditemukan atau tidak dapat diakses.');
        return;
      }
      const initial = section === 'participants' || section === 'preview' ? section : 'questions';
      setWorkspace({ exam, initial });
      onWorkspaceChange(true);
    };
    if (initialLink.current) {
      initialLink.current = false;
      openFromLink();
    }
    window.addEventListener('popstate', openFromLink);
    return () => window.removeEventListener('popstate', openFromLink);
  }, [workspace, exams, loading, loadFailed, onWorkspaceChange]);
  React.useEffect(() => {
    if (!workspace && !loading && restoreId.current) {
      const target = document.getElementById('open-exam-' + restoreId.current) ?? listTitle.current;
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: 'nearest' });
      restoreId.current = '';
    }
  }, [workspace, loading]);
  async function deleteSession() {
    if (!remove || deleting) return;
    setDeleting(true);
    setDeleteError('');
    try {
      await apiRequest('/exams/' + remove.id, { method: 'DELETE' });
      setExams((old) => old.filter((e) => e.id !== remove.id));
      setRemove(null);
      onExamsChanged?.();
      toast.success('Sesi ujian dihapus.');
      listTitle.current?.focus();
    } catch (e) {
      setDeleteError(
        e instanceof Error && !(e instanceof TypeError)
          ? e.message
          : 'Penghapusan belum terkonfirmasi. Periksa koneksi dan muat ulang daftar.',
      );
    } finally {
      setDeleting(false);
    }
  }

  const openLoginCards = async (exam: ExamRow) => {
    setCardsExam(exam);
    try {
      const res = await apiRequest<{
        exam: { eligibility_mode: EligibilityMode; class_id: string | null; class_ids: string[] };
        selectedUserIds: string[];
        students: StudentOption[];
      }>(`/exams/${exam.id}/participants`);
      const pool = res.students.length > 0 ? res.students : students;
      const mode = res.exam.eligibility_mode;
      const classSet = new Set(
        res.exam.class_ids && res.exam.class_ids.length > 0
          ? res.exam.class_ids
          : res.exam.class_id
            ? [res.exam.class_id]
            : [],
      );
      const filtered = pool.filter((s) => {
        if (mode === 'ALL_STUDENTS') return true;
        if (mode === 'SELECTED') return res.selectedUserIds.includes(s.id);
        return s.class_id ? classSet.has(s.class_id) : false;
      });
      setCardsStudents(filtered);
    } catch {
      setCardsStudents(students);
    }
  };

  const openAccommodations = async (exam: ExamRow) => {
    setAccExam(exam);
    setAccUserId(students[0]?.id ?? '');
    const res = await apiRequest<{ accommodations: AccommodationRow[] }>(`/exams/${exam.id}/accommodations`);
    setAccRows(res.accommodations);
  };

  const saveAccommodation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accExam || !accUserId) return;
    setAccBusy(true);
    try {
      await apiRequest(`/exams/${accExam.id}/accommodations`, {
        method: 'POST',
        body: JSON.stringify({
          userId: accUserId,
          extraMinutes: Number(accExtraMin) || 0,
          allowScreenReaderMode: accScreenReader,
          notes: accNotes,
        }),
      });
      setAccNotes('');
      toast.success('Akomodasi peserta tersimpan.');
      const res = await apiRequest<{ accommodations: AccommodationRow[] }>(
        `/exams/${accExam.id}/accommodations`,
      );
      setAccRows(res.accommodations);
    } finally {
      setAccBusy(false);
    }
  };

  const visibleExams = exams.filter((ex) => {
    if (
      ![ex.title, ex.subject, ex.room_code].some((value) =>
        value.toLowerCase().includes(search.trim().toLowerCase()),
      )
    )
      return false;
    if (statusTab === 'ALL') return true;
    if (statusTab === 'CLOSED') return ex.status === 'CLOSED' || ex.status === 'RESULTS_RELEASED';
    return ex.status === statusTab;
  });

  if (workspace)
    return (
      <ExamWorkspace
        {...workspace}
        classes={classes}
        onClose={(changed) => {
          restoreId.current = workspace.exam.id;
          setWorkspace(null);
          onWorkspaceChange(false);
          if (changed) {
            void loadAll();
            onExamsChanged?.();
          }
        }}
      />
    );

  const eligibilityLabel = (exam: ExamRow): string => {
    if (exam.eligibility_mode === 'SELECTED') {
      return `${exam.selected_participant_count ?? 0} siswa terpilih`;
    }
    if (exam.eligibility_mode === 'CLASS') {
      return exam.class_name || `${exam.class_ids?.length || 1} kelas`;
    }
    return 'Semua siswa';
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 ref={listTitle} tabIndex={-1} className="outline-none text-3xl sm:text-4xl font-semibold">
            Ujian
          </h1>
          <p className="text-sm text-muted-foreground">Pilih judul ujian untuk mengelola soal dan peserta.</p>
        </div>
        <Button
          disabled={loading || loadFailed}
          variant="primary"
          onClick={() => {
            setStep(1);
            setCreateOpen(true);
          }}
        >
          <Plus className="h-4 w-4" />
          Buat ujian
        </Button>
      </div>

      {exams.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-4">
          <Tabs value={statusTab} onValueChange={(v) => setStatusTab(v as typeof statusTab)}>
            <TabsList aria-label="Status ujian" className="max-sm:grid max-sm:grid-cols-2">
              <TabsTrigger value="ALL">Semua ({exams.length})</TabsTrigger>
              <TabsTrigger value="PUBLISHED">
                Terbit ({exams.filter((e) => e.status === 'PUBLISHED').length})
              </TabsTrigger>
              <TabsTrigger value="DRAFT">
                Draf ({exams.filter((e) => e.status === 'DRAFT').length})
              </TabsTrigger>
              <TabsTrigger value="CLOSED">
                Selesai (
                {exams.filter((e) => e.status === 'CLOSED' || e.status === 'RESULTS_RELEASED').length})
              </TabsTrigger>
            </TabsList>
          </Tabs>
          <div className="exam-search w-full sm:max-w-64">
            <Input
              type="search"
              aria-label="Cari ujian"
              placeholder="Judul, mapel, atau kode"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>
      )}
      <div className="border-t border-border">
        {loadFailed ? (
          <LoadError retry={loadAll}>Data gagal dimuat. Periksa koneksi Anda.</LoadError>
        ) : loading ? (
          <div className="p-10 text-center text-sm text-muted-foreground">Memuat daftar ujian...</div>
        ) : exams.length > 0 && search.trim() && visibleExams.length === 0 ? (
          <Empty title="Ujian tidak ditemukan" art={false}>
            <Button variant="outline" onClick={() => setSearch('')}>
              Hapus pencarian
            </Button>
          </Empty>
        ) : visibleExams.length === 0 ? (
          <Empty
            art={exams.length ? false : 'inbox'}
            title={exams.length ? 'Tidak ada ujian di kategori ini' : 'Belum ada ujian'}
            description={
              exams.length
                ? 'Pilih kategori lain untuk melihat sesi lainnya.'
                : 'Pilih Buat ujian untuk menyiapkan sesi pertama.'
            }
          />
        ) : (
          <div className="divide-y divide-border">
            {visibleExams.map((exam) => {
              const st = STATUS_META[exam.status];
              return (
                <div
                  key={exam.id}
                  className="px-1 py-4 flex flex-col sm:flex-row sm:items-start justify-between gap-x-4 gap-y-1"
                >
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <h2 className="min-w-0">
                        <Button
                          variant="plain"
                          id={'open-exam-' + exam.id}
                          className="text-left text-[1.06rem] font-semibold tracking-tight rounded-lg hover:text-primary"
                          onClick={() => openWorkspace(exam, 'questions')}
                        >
                          {exam.title}
                        </Button>
                      </h2>
                      <StatusIndicator tone={st.tone} label={st.label} className="text-xs" />
                      {exam.locked_count > 0 ? (
                        <StatusIndicator
                          tone="error"
                          label={`${exam.locked_count} terkunci`}
                          className="text-xs"
                        />
                      ) : null}
                    </div>
                    <ExamRowInfo
                      start={exam.starts_at}
                      end={exam.ends_at}
                      minutes={exam.duration_minutes}
                      details={[
                        ['Mata pelajaran', exam.subject],
                        ['Kode ruang', exam.room_code],
                        ['Jumlah soal', String(exam.question_count)],
                        ['Peserta', eligibilityLabel(exam)],
                        ['Pengamanan', PROFILE_LABELS_ID[exam.security_profile] || exam.security_profile],
                        ['Terkumpul', exam.submitted_count + ' dari ' + exam.attempt_count + ' upaya'],
                      ]}
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {exam.status === 'DRAFT' ? (
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => setPendingStatus({ exam, status: 'PUBLISHED' })}
                      >
                        Terbitkan
                      </Button>
                    ) : null}
                    {exam.status === 'PUBLISHED' ? (
                      <Button
                        variant={exam.locked_count > 0 ? 'primary' : 'secondary'}
                        size="sm"
                        onClick={() => onOpenProctor(exam.id)}
                      >
                        <Radio className="h-4 w-4" />
                        {exam.locked_count > 0 ? `Pantau (${exam.locked_count})` : 'Pantau'}
                      </Button>
                    ) : null}
                    {exam.status === 'CLOSED' || exam.status === 'RESULTS_RELEASED' ? (
                      <Button variant="outline" size="sm" onClick={() => onOpenGrading(exam.id)}>
                        Hasil
                      </Button>
                    ) : null}

                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="plain"
                          type="button"
                          aria-label={`Menu ujian ${exam.title}`}
                          data-exam-menu={exam.id}
                          className="krz-pressable krz-hover-muted flex h-11 w-11 items-center justify-center rounded-[12px] text-muted-foreground hover:text-foreground cursor-pointer"
                        >
                          <MoreHorizontal className="h-5 w-5" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => openWorkspace(exam, 'questions')}>
                          <PencilLine className="h-4 w-4 text-primary" />
                          {exam.status === 'RESULTS_RELEASED' ? 'Lihat soal' : 'Revisi soal'}
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => openWorkspace(exam, 'participants')}>
                          <Users className="h-4 w-4" />
                          Atur peserta ujian
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => openWorkspace(exam, 'preview')}>
                          <Eye className="h-4 w-4" />
                          Pratinjau sebagai siswa
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onSelect={() => void openAccommodations(exam)}>
                          <Accessibility className="h-4 w-4" />
                          Akomodasi waktu
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => void openLoginCards(exam)}>
                          <Printer className="h-4 w-4" />
                          Cetak kartu masuk
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onSelect={() => void handleDuplicateExam(exam.id)}>
                          <Copy className="h-4 w-4" />
                          Duplikat sesi
                        </DropdownMenuItem>
                        {exam.status === 'PUBLISHED' ? (
                          <DropdownMenuItem onSelect={() => onOpenGrading(exam.id)}>
                            Lihat hasil sementara
                          </DropdownMenuItem>
                        ) : null}
                        {exam.status === 'PUBLISHED' ? (
                          <DropdownMenuItem
                            destructive
                            onSelect={() => setPendingStatus({ exam, status: 'CLOSED' })}
                          >
                            Tutup sesi ujian
                          </DropdownMenuItem>
                        ) : null}
                        {exam.status === 'CLOSED' ? (
                          <DropdownMenuItem
                            onSelect={() => setPendingStatus({ exam, status: 'RESULTS_RELEASED' })}
                          >
                            Rilis nilai ke siswa
                          </DropdownMenuItem>
                        ) : null}
                        {exam.can_delete && (
                          <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              destructive
                              onSelect={() => {
                                setDeleteError('');
                                setRemove(exam);
                              }}
                            >
                              <Trash2 size={16} />
                              Hapus sesi ujian
                            </DropdownMenuItem>
                          </>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <AlertDialog
        open={!!pendingStatus}
        onOpenChange={(open) => {
          if (!open) setPendingStatus(null);
        }}
      >
        {pendingStatus && (
          <AlertDialogContent
            title={
              pendingStatus.status === 'PUBLISHED'
                ? 'Terbitkan ujian?'
                : pendingStatus.status === 'CLOSED'
                  ? 'Tutup sesi ujian?'
                  : 'Rilis nilai ke siswa?'
            }
            description={
              pendingStatus.exam.title +
              '. ' +
              (pendingStatus.status === 'PUBLISHED'
                ? 'Peserta yang ditugaskan dapat masuk sesuai jadwal.'
                : pendingStatus.status === 'CLOSED'
                  ? pendingStatus.exam.submitted_count +
                    ' dari ' +
                    pendingStatus.exam.attempt_count +
                    ' upaya sudah dikumpulkan. Sesi akan ditutup untuk semua peserta.'
                  : 'Nilai akan terlihat oleh peserta. Pastikan koreksi sudah selesai.')
            }
          >
            <div className="flex flex-wrap gap-3 justify-end">
              <AlertDialogCancel>Batal</AlertDialogCancel>
              <AlertDialogAction
                variant={pendingStatus.status === 'CLOSED' ? 'destructive' : 'primary'}
                onClick={() => void updateStatus(pendingStatus.exam.id, pendingStatus.status)}
              >
                {pendingStatus.status === 'PUBLISHED'
                  ? 'Terbitkan'
                  : pendingStatus.status === 'CLOSED'
                    ? 'Tutup sesi'
                    : 'Rilis nilai'}
              </AlertDialogAction>
            </div>
          </AlertDialogContent>
        )}
      </AlertDialog>

      {/* 4-Step Guided Exam Builder */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent title="Buat sesi ujian" className="max-w-[620px]">
          <div className="space-y-6">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-border pb-3.5 text-sm">
              {[
                { num: 1, label: '1. Info' },
                { num: 2, label: '2. Peserta' },
                { num: 3, label: '3. Soal' },
                { num: 4, label: '4. Pengamanan' },
              ].map((s) => (
                <span
                  key={s.num}
                  className={step === s.num ? 'font-semibold text-primary' : 'text-muted-foreground'}
                >
                  {s.label}
                </span>
              ))}
            </div>

            {step === 1 ? (
              <div className="space-y-4">
                <Input
                  label="Judul ujian"
                  placeholder="UTS Matematika Kelas XI"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  required
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <SubjectChoice subjects={catalog} value={subject} onChange={setSubject} />
                  <Input
                    label="Durasi pengerjaan (menit)"
                    type="number"
                    min={5}
                    value={duration}
                    onChange={(e) => setDuration(e.target.value)}
                    required
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <DateTimePicker label="Mulai dibuka" value={startsAtLocal} onChange={setStartsAtLocal} />
                  <DateTimePicker label="Batas akhir masuk" value={endsAtLocal} onChange={setEndsAtLocal} />
                </div>
                <Textarea
                  label="Instruksi singkat untuk siswa"
                  placeholder="Kerjakan secara mandiri."
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                />
                <div className="flex flex-wrap justify-end gap-3 pt-2">
                  <Button variant="outline" onClick={() => setCreateOpen(false)}>
                    Batal
                  </Button>
                  <Button
                    variant="primary"
                    disabled={
                      title.trim().length < 3 || !startsAtLocal.split('T')[1] || !endsAtLocal.split('T')[1]
                    }
                    onClick={() => setStep(2)}
                  >
                    Lanjut
                  </Button>
                </div>
              </div>
            ) : null}

            {step === 2 ? (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {[
                    { id: 'ALL_STUDENTS', label: 'Semua siswa' },
                    { id: 'CLASS', label: 'Pilih kelas' },
                    { id: 'SELECTED', label: 'Pilih siswa tertentu' },
                  ].map((m) => (
                    <Button
                      variant="plain"
                      key={m.id}
                      type="button"
                      onClick={() => setEligibilityMode(m.id as EligibilityMode)}
                      className={`krz-pressable min-h-12 rounded-[14px] border px-3 text-sm font-medium cursor-pointer ${
                        eligibilityMode === m.id
                          ? 'bg-secondary border-primary text-primary font-semibold'
                          : 'bg-card border-border text-foreground'
                      }`}
                    >
                      {m.label}
                    </Button>
                  ))}
                </div>

                {eligibilityMode === 'CLASS' ? (
                  <div className="rounded-[16px] border border-border divide-y divide-border max-h-56 overflow-y-auto">
                    {classes.map((c) => {
                      const checked = selectedClassIds.includes(c.id);
                      return (
                        <Label
                          key={c.id}
                          className="krz-hover-row flex items-center gap-3 px-4 py-3 text-sm cursor-pointer"
                        >
                          <Checkbox
                            checked={checked}
                            onCheckedChange={(v) =>
                              setSelectedClassIds((prev) =>
                                v ? [...prev, c.id] : prev.filter((x) => x !== c.id),
                              )
                            }
                          />
                          <span>{c.name}</span>
                        </Label>
                      );
                    })}
                  </div>
                ) : null}

                {eligibilityMode === 'SELECTED' ? (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <Input
                        type="search"
                        aria-label="Cari nama atau NISN siswa"
                        placeholder="Cari nama atau NISN siswa…"
                        value={studentSearch}
                        onChange={(e) => setStudentSearch(e.target.value)}
                      />
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {selectedStudentIds.length} dipilih
                      </span>
                    </div>
                    <div className="rounded-[16px] border border-border divide-y divide-border max-h-56 overflow-y-auto">
                      {students
                        .filter((s) => {
                          const q = studentSearch.trim().toLowerCase();
                          if (!q) return true;
                          return (
                            s.full_name.toLowerCase().includes(q) || s.identifier.toLowerCase().includes(q)
                          );
                        })
                        .map((s) => {
                          const checked = selectedStudentIds.includes(s.id);
                          return (
                            <Label
                              key={s.id}
                              className="krz-hover-row flex items-center justify-between gap-3 px-4 py-3 text-sm cursor-pointer"
                            >
                              <span className="flex items-center gap-3">
                                <Checkbox
                                  checked={checked}
                                  onCheckedChange={(v) =>
                                    setSelectedStudentIds((prev) =>
                                      v ? [...prev, s.id] : prev.filter((x) => x !== s.id),
                                    )
                                  }
                                />
                                <span>{s.full_name}</span>
                              </span>
                              <span className="text-xs text-muted-foreground tabular-nums">
                                {s.identifier}
                              </span>
                            </Label>
                          );
                        })}
                    </div>
                  </div>
                ) : null}

                <div className="flex flex-wrap justify-between gap-3 pt-2">
                  <Button variant="outline" onClick={() => setStep(1)}>
                    Kembali
                  </Button>
                  <Button
                    variant="primary"
                    disabled={
                      (eligibilityMode === 'CLASS' && selectedClassIds.length === 0) ||
                      (eligibilityMode === 'SELECTED' && selectedStudentIds.length === 0)
                    }
                    onClick={() => setStep(3)}
                  >
                    Lanjut
                  </Button>
                </div>
              </div>
            ) : null}

            {step === 3 ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm text-muted-foreground tabular-nums">
                    {selectedQIds.length} dari {questions.length} soal dipilih
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="plain"
                      type="button"
                      onClick={() => setSelectedQIds(questions.map((q) => q.id))}
                      className="text-xs font-medium text-primary hover:underline cursor-pointer"
                    >
                      Pilih semua
                    </Button>
                    <Button
                      variant="plain"
                      type="button"
                      onClick={() => setSelectedQIds([])}
                      className="text-xs font-medium text-muted-foreground hover:underline cursor-pointer"
                    >
                      Kosongkan
                    </Button>
                  </div>
                </div>
                <Input
                  type="search"
                  aria-label="Cari soal dari bank"
                  placeholder="Cari soal dari bank…"
                  value={questionSearch}
                  onChange={(e) => setQuestionSearch(e.target.value)}
                />
                <div className="max-h-60 overflow-y-auto divide-y divide-border border border-border rounded-[16px]">
                  {questions
                    .filter((q) => {
                      const s = questionSearch.trim().toLowerCase();
                      if (!s) return true;
                      return q.stem.toLowerCase().includes(s) || q.subject.toLowerCase().includes(s);
                    })
                    .map((q) => {
                      const checked = selectedQIds.includes(q.id);
                      return (
                        <Label
                          key={q.id}
                          className="krz-hover-row flex items-start gap-3 p-3.5 cursor-pointer"
                        >
                          <Checkbox
                            checked={checked}
                            className="mt-0.5"
                            onCheckedChange={(v) =>
                              setSelectedQIds((prev) =>
                                v ? [...prev, q.id] : prev.filter((x) => x !== q.id),
                              )
                            }
                          />
                          <span className="text-sm flex-1 line-clamp-2">
                            <MathText text={q.stem} />
                          </span>
                          <span className="text-xs text-muted-foreground tabular-nums shrink-0">
                            {q.points}p
                          </span>
                        </Label>
                      );
                    })}
                </div>
                <div className="flex flex-wrap justify-between gap-3 pt-2">
                  <Button variant="outline" onClick={() => setStep(2)}>
                    Kembali
                  </Button>
                  <Button variant="primary" disabled={selectedQIds.length === 0} onClick={() => setStep(4)}>
                    Lanjut
                  </Button>
                </div>
              </div>
            ) : null}

            {step === 4 ? (
              <div className="space-y-5">
                <div className="space-y-2.5">
                  {PROFILE_OPTIONS.map((opt) => {
                    const active = profile === opt.value;
                    return (
                      <Button
                        variant="plain"
                        key={opt.value}
                        aria-pressed={active}
                        type="button"
                        onClick={() => handleSelectProfile(opt.value)}
                        className={`krz-pressable w-full text-left rounded-[16px] border p-4 cursor-pointer space-y-1 ${
                          active ? 'bg-secondary border-primary' : 'bg-card border-border krz-hover-surface'
                        }`}
                      >
                        <div className="text-sm font-semibold text-foreground">{opt.title}</div>
                        <div className="text-xs text-muted-foreground leading-relaxed">{opt.summary}</div>
                      </Button>
                    );
                  })}
                </div>

                {profile !== 'WEB_PRACTICE' ? (
                  <Collapsible className="rounded-[16px] border border-border bg-background px-4 py-3 text-sm">
                    <CollapsibleTrigger asChild>
                      <Button variant="ghost">Pengaturan lanjutan</Button>
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <div className="pt-4 space-y-3.5">
                        <Input
                          label="Toleransi layar mati karena diam (detik)"
                          type="number"
                          min={15}
                          max={300}
                          value={String(guardPolicy.idleGraceSeconds)}
                          onChange={(e) =>
                            setGuardPolicy((p) => ({
                              ...p,
                              idleGraceSeconds: Number(e.target.value) || 45,
                            }))
                          }
                        />
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-sm">Jeda timer saat sesi terkunci</span>
                          <Switch
                            aria-label="Jeda timer saat sesi terkunci"
                            checked={guardPolicy.pauseTimerOnLock}
                            onCheckedChange={(v) => setGuardPolicy((p) => ({ ...p, pauseTimerOnLock: v }))}
                          />
                        </div>
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-sm">Watermark identitas tipis di layar soal</span>
                          <Switch
                            aria-label="Watermark identitas tipis di layar soal"
                            checked={guardPolicy.enableWatermark}
                            onCheckedChange={(v) => setGuardPolicy((p) => ({ ...p, enableWatermark: v }))}
                          />
                        </div>
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-sm">Periksa layar tambahan bila didukung</span>
                          <Switch
                            aria-label="Periksa layar tambahan bila didukung"
                            checked={guardPolicy.detectMultiMonitor}
                            onCheckedChange={(v) => setGuardPolicy((p) => ({ ...p, detectMultiMonitor: v }))}
                          />
                        </div>
                      </div>
                    </CollapsibleContent>
                  </Collapsible>
                ) : null}

                {error ? (
                  <p
                    role="alert"
                    className="rounded-[12px] bg-error-surface px-4 py-3 text-sm text-error-foreground"
                  >
                    {error}
                  </p>
                ) : null}

                <div className="flex flex-wrap justify-between gap-3 pt-2">
                  <Button variant="outline" onClick={() => setStep(3)}>
                    Kembali
                  </Button>
                  <Button variant="primary" pending={saving} onClick={handleCreateExam}>
                    <Shield className="h-4 w-4" />
                    Simpan draf ujian
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={!!remove}
        onOpenChange={(v) => {
          if (!v && !deleting) setRemove(null);
        }}
      >
        {remove && (
          <AlertDialogContent
            title={remove.attempt_count ? 'Sesi tidak dapat dihapus' : 'Hapus sesi ujian?'}
            description={
              remove.attempt_count
                ? 'Sesi ini memiliki ' +
                  remove.attempt_count +
                  ' upaya siswa. Jawaban dan hasil perlu dipertahankan.'
                : 'Sesi, daftar peserta, dan revisi soal akan dihapus permanen. Soal asli di bank tetap ada.'
            }
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              (
                document.querySelector<HTMLElement>(`[data-exam-menu="${remove.id}"]`) ?? listTitle.current
              )?.focus();
            }}
          >
            <div className="mb-5 space-y-2">
              <p className="font-semibold">{remove.title}</p>
              <Badge>{remove.room_code}</Badge>
            </div>
            {deleteError && (
              <p role="alert" className="mb-4 text-sm text-error-foreground">
                {deleteError}
              </p>
            )}
            <div className="flex flex-wrap gap-2 justify-end">
              <AlertDialogCancel disabled={deleting}>
                {remove.attempt_count ? 'Kembali' : 'Batal'}
              </AlertDialogCancel>
              {!remove.attempt_count && (
                <Button variant="destructive" disabled={deleting} pending={deleting} onClick={deleteSession}>
                  Hapus sesi
                </Button>
              )}
            </div>
          </AlertDialogContent>
        )}
      </AlertDialog>

      {/* Printable Login Cards Dialog */}
      <Dialog open={Boolean(cardsExam)} onOpenChange={(o) => !o && setCardsExam(null)}>
        <DialogContent title={`Kartu login: ${cardsExam?.title || ''}`} className="max-w-[680px]">
          {cardsExam ? (
            <div className="space-y-5">
              <div className="flex items-center justify-between gap-3 krz-no-print">
                <p className="text-xs text-muted-foreground tabular-nums">
                  <Badge>{cardsStudents.length} kartu siap cetak</Badge>{' '}
                  <Badge variant="secondary">Ruang {cardsExam.room_code}</Badge>
                </p>
                <Button variant="primary" size="sm" onClick={() => window.print()}>
                  <Printer className="h-4 w-4" />
                  Cetak kartu
                </Button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[54vh] overflow-y-auto pr-1">
                {cardsStudents.map((s) => (
                  <div
                    key={s.id}
                    className="rounded-[16px] border border-border bg-background p-4 space-y-1.5 text-xs"
                  >
                    <div className="font-semibold text-sm text-foreground">{s.full_name}</div>
                    <div className="text-muted-foreground">{cardsExam.title}</div>
                    <div className="pt-1 flex justify-between tabular-nums">
                      <span>Nomor peserta</span>
                      <strong className="text-foreground">{s.identifier}</strong>
                    </div>
                    <div className="flex justify-between tabular-nums">
                      <span>Kode ruang</span>
                      <strong className="text-primary">{cardsExam.room_code}</strong>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Accommodations Modal */}
      <Dialog open={Boolean(accExam)} onOpenChange={(o) => !o && setAccExam(null)}>
        <DialogContent title={`Akomodasi: ${accExam?.title || ''}`} className="max-w-[540px]">
          <div className="space-y-5">
            <form onSubmit={saveAccommodation} className="space-y-4">
              <SelectField label="Peserta" value={accUserId} onValueChange={(value) => setAccUserId(value)}>
                {students.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.full_name} ({s.identifier})
                  </SelectItem>
                ))}
              </SelectField>
              <Input
                label="Tambahan waktu (menit)"
                type="number"
                min={0}
                max={240}
                value={accExtraMin}
                onChange={(e) => setAccExtraMin(e.target.value)}
              />
              <div className="flex items-center justify-between rounded-[14px] border border-border bg-background/60 px-4 py-3">
                <span className="text-sm">Mode pembaca layar / alat bantu ketik</span>
                <Switch
                  aria-label="Mode pembaca layar / alat bantu ketik"
                  checked={accScreenReader}
                  onCheckedChange={setAccScreenReader}
                />
              </div>
              <Input
                label="Catatan singkat"
                placeholder="Opsional"
                value={accNotes}
                onChange={(e) => setAccNotes(e.target.value)}
              />
              <Button type="submit" variant="primary" pending={accBusy} disabled={!accUserId}>
                Simpan akomodasi
              </Button>
            </form>

            {accRows.length > 0 ? (
              <div className="border-t border-border pt-4 space-y-2">
                <div className="text-xs font-medium text-muted-foreground">Akomodasi aktif</div>
                <div className="divide-y divide-border rounded-[16px] border border-border bg-background">
                  {accRows.map((row) => (
                    <div key={row.id} className="px-4 py-3 text-sm flex items-center justify-between gap-3">
                      <div>
                        <div className="font-medium">{row.full_name}</div>
                        <div className="text-xs text-muted-foreground">
                          <Badge>+{row.extra_minutes} menit</Badge>{' '}
                          {row.allow_screen_reader_mode && <Badge>Pembaca layar</Badge>}
                        </div>
                      </div>
                      <span className="text-xs text-muted-foreground">{row.notes || '—'}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

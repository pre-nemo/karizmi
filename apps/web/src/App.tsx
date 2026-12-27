import * as React from 'react';
import { Library, BookOpen, Building2, ClipboardList, FileCheck, Home, Radio } from 'lucide-react';
import type { AuthUser } from '@karizmi/shared';
import { AppShell, type NavItem, type QuickExamLink } from '@/components/AppShell';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { apiRequest, setCsrfToken } from '@/lib/api';
import { wipeAllLocalExamData } from '@/lib/indexeddb';

// Route-level code splitting so initial mobile bundle stays well under 150 KB gzip (PRD NFR-004)
const LandingPage = React.lazy(() =>
  import('@/features/marketing/LandingPage').then((m) => ({ default: m.LandingPage })),
);
const LoginPage = React.lazy(() =>
  import('@/features/auth/LoginPage').then((m) => ({ default: m.LoginPage })),
);
const StudentPortal = React.lazy(() =>
  import('@/features/student/StudentPortal').then((m) => ({ default: m.StudentPortal })),
);

// Code-split staff/admin modules so student mobile payload stays ultra-light (PRD NFR-004)
const TeacherHome = React.lazy(() =>
  import('@/features/teacher/TeacherHome').then((m) => ({ default: m.TeacherHome })),
);
const TeacherExams = React.lazy(() =>
  import('@/features/teacher/TeacherExams').then((m) => ({ default: m.TeacherExams })),
);
const QuestionBank = React.lazy(() =>
  import('@/features/teacher/QuestionBank').then((m) => ({ default: m.QuestionBank })),
);
const ExamDirectory = React.lazy(() =>
  import('@/components/ExamDirectory').then((m) => ({ default: m.ExamDirectory })),
);
const ProctorRoom = React.lazy(() =>
  import('@/features/proctor/ProctorRoom').then((m) => ({ default: m.ProctorRoom })),
);
const GradingPanel = React.lazy(() =>
  import('@/features/teacher/GradingPanel').then((m) => ({ default: m.GradingPanel })),
);
const AdminPanel = React.lazy(() =>
  import('@/features/admin/AdminPanel').then((m) => ({ default: m.AdminPanel })),
);

const MfaDialog = React.lazy(() =>
  import('@/features/admin/MfaDialog').then((m) => ({ default: m.MfaDialog })),
);
export function App() {
  const [mfaOpen, setMfaOpen] = React.useState(false);
  const [view, setView] = React.useState<'landing' | 'login' | 'app'>('landing');
  const [user, setUser] = React.useState<AuthUser | null>(null);
  const [checkingSession, setCheckingSession] = React.useState(true);
  const [managingExam, setManagingExam] = React.useState(false);
  const [writingQuestions, setWritingQuestions] = React.useState(false);
  const [activeNav, setActiveNav] = React.useState('home');
  const [directoryVisit, resetDirectory] = React.useReducer((n) => n + 1, 0);
  const [focusedExamId, setFocusedExamId] = React.useState<string | null>(null);
  const [examFullscreenMode, setExamFullscreenMode] = React.useState(false);
  const [quickExams, setQuickExams] = React.useState<QuickExamLink[]>([]);

  // Cross-view launch intents from TeacherHome quick actions
  const [questionLaunchAction, setQuestionLaunchAction] = React.useState<'create' | 'import' | null>(null);
  const [examLaunchAction, setExamLaunchAction] = React.useState<'create' | null>(null);

  const defaultNavForRole = React.useCallback((role: AuthUser['role']): string => {
    if (role === 'STUDENT') return 'student_exams';
    if (role === 'PROCTOR') return 'proctor';
    if (window.location.hash.startsWith('#ujian/')) return 'exams';
    if (role === 'INSTITUTION_ADMIN' || role === 'PLATFORM_ADMIN') return 'admin';
    return 'home';
  }, []);

  const refreshQuickExams = React.useCallback((role: AuthUser['role']) => {
    if (role === 'STUDENT') return;
    apiRequest<{ exams: QuickExamLink[] }>('/exams')
      .then((r) => setQuickExams(r.exams))
      .catch(() => {});
  }, []);

  React.useEffect(() => {
    apiRequest<{ user: AuthUser | null; csrfToken: string | null }>('/auth/me')
      .then((res) => {
        if (res.user) {
          setUser(res.user);
          setCsrfToken(res.csrfToken);
          setActiveNav(defaultNavForRole(res.user.role));
          setView('app');
          refreshQuickExams(res.user.role);
        }
      })
      .catch(() => {})
      .finally(() => setCheckingSession(false));
  }, [defaultNavForRole, refreshQuickExams]);

  const navItemsForUser = (u: AuthUser): NavItem[] => {
    if (u.role === 'STUDENT') {
      return [{ id: 'student_exams', label: 'Ujian', icon: <ClipboardList className="h-4 w-4" /> }];
    }
    if (u.role === 'PROCTOR') {
      return [{ id: 'proctor', label: 'Pantau ruang', icon: <Radio className="h-4 w-4" /> }];
    }
    const items: NavItem[] = [
      { id: 'home', label: 'Beranda', icon: <Home className="h-4 w-4" /> },
      { id: 'exams', label: 'Ujian', icon: <ClipboardList className="h-4 w-4" /> },
      { id: 'subjects', label: 'Mata pelajaran', icon: <Library className="h-4 w-4" /> },
      { id: 'questions', label: 'Bank soal', icon: <BookOpen className="h-4 w-4" /> },
      { id: 'proctor', label: 'Pantau ruang', icon: <Radio className="h-4 w-4" /> },
      { id: 'grading', label: 'Hasil', icon: <FileCheck className="h-4 w-4" /> },
    ];
    if (u.role === 'INSTITUTION_ADMIN' || u.role === 'PLATFORM_ADMIN') {
      items.unshift({ id: 'admin', label: 'Sekolah', icon: <Building2 className="h-4 w-4" /> });
    }
    return items;
  };

  const updateName = React.useCallback(
    (name: string) =>
      setUser((prev) => (prev && prev.fullName !== name ? { ...prev, fullName: name } : prev)),
    [],
  );
  const handleLogout = async () => {
    try {
      await apiRequest('/auth/logout', { method: 'POST' });
    } catch {
      // Proceed with local cleanup even if network fails
    }
    await wipeAllLocalExamData();
    setCsrfToken(null);
    setUser(null);
    setFocusedExamId(null);
    setQuickExams([]);
    setView('login');
  };

  return (
    <TooltipProvider>
      <Toaster />

      {checkingSession ? (
        <div className="min-h-dvh bg-background flex items-center justify-center text-sm text-muted-foreground">
          Memuat Karizmi...
        </div>
      ) : view === 'landing' && !user ? (
        <React.Suspense fallback={<div className="min-h-dvh bg-background" />}>
          <LandingPage onEnterApp={() => setView('login')} />
        </React.Suspense>
      ) : !user || view === 'login' ? (
        <React.Suspense fallback={<div className="min-h-dvh bg-background" />}>
          <LoginPage
            onBack={() => setView('landing')}
            onLoggedIn={(u, matchedExamId) => {
              setUser(u);
              setFocusedExamId(matchedExamId ?? null);
              setActiveNav(defaultNavForRole(u.role));
              setView('app');
              refreshQuickExams(u.role);
            }}
          />
        </React.Suspense>
      ) : (
        <AppShell
          user={user}
          navItems={navItemsForUser(user)}
          activeNav={activeNav}
          onSelectNav={(id) => {
            if (user.role !== 'STUDENT') setFocusedExamId(null);
            if (activeNav === id && (id === 'subjects' || id === 'questions')) resetDirectory();
            setActiveNav(id);
            if (user.role !== 'STUDENT') refreshQuickExams(user.role);
          }}
          onMfa={() => setMfaOpen(true)}
          onLogout={() => {
            setMfaOpen(false);
            void handleLogout();
          }}
          quickExams={quickExams}
          onQuickOpenExam={(id) => {
            setFocusedExamId(id);
            setActiveNav('proctor');
          }}
          hideChrome={
            (user.role === 'STUDENT' && examFullscreenMode) ||
            (activeNav === 'exams' && managingExam) ||
            ((activeNav === 'questions' || activeNav === 'subjects') && writingQuestions)
          }
        >
          <React.Suspense fallback={<div className="text-sm text-muted-foreground py-8">Memuat...</div>}>
            {activeNav === 'home' ? (
              <TeacherHome
                user={user}
                onCreateQuestion={() => {
                  setQuestionLaunchAction('create');
                  setActiveNav('questions');
                }}
                onImportQuestions={() => {
                  setQuestionLaunchAction('import');
                  setActiveNav('questions');
                }}
                onCreateExam={() => {
                  setExamLaunchAction('create');
                  setActiveNav('exams');
                }}
                onOpenExams={() => setActiveNav('exams')}
                onOpenProctor={(id) => {
                  setFocusedExamId(id);
                  setActiveNav('proctor');
                }}
                onOpenGrading={(id) => {
                  setFocusedExamId(id);
                  setActiveNav('grading');
                }}
              />
            ) : null}

            {activeNav === 'student_exams' ? (
              <StudentPortal
                studentName={user.fullName}
                autoOpenExamId={focusedExamId}
                onActiveExamChange={(active) => setExamFullscreenMode(active)}
              />
            ) : null}

            {activeNav === 'exams' ? (
              <TeacherExams
                onWorkspaceChange={setManagingExam}
                initialAction={examLaunchAction}
                onClearInitialAction={() => setExamLaunchAction(null)}
                onExamsChanged={() => refreshQuickExams(user.role)}
                onOpenProctor={(id) => {
                  setFocusedExamId(id);
                  setActiveNav('proctor');
                }}
                onOpenGrading={(id) => {
                  setFocusedExamId(id);
                  setActiveNav('grading');
                }}
              />
            ) : null}

            {activeNav === 'questions' || activeNav === 'subjects' ? (
              <QuestionBank
                key={activeNav + directoryVisit}
                subjectsOnly={activeNav === 'subjects'}
                onEditorChange={setWritingQuestions}
                initialAction={questionLaunchAction}
                onClearInitialAction={() => setQuestionLaunchAction(null)}
              />
            ) : null}

            {activeNav === 'proctor' || activeNav === 'grading' ? (
              <ExamDirectory
                key={activeNav}
                results={activeNav === 'grading'}
                selected={focusedExamId}
                onSelect={setFocusedExamId}
              >
                {(exam) =>
                  activeNav === 'proctor' ? (
                    <ProctorRoom
                      isProctor={user.role === 'PROCTOR'}
                      examId={exam.id}
                      onOpenExamsForRevision={
                        user.role === 'PROCTOR' ? undefined : () => setActiveNav('exams')
                      }
                    />
                  ) : (
                    <GradingPanel examId={exam.id} />
                  )
                }
              </ExamDirectory>
            ) : null}
            {activeNav === 'admin' ? (
              <AdminPanel
                currentUser={user}
                onMfa={() => setMfaOpen(true)}
                onUserName={updateName}
                onSchoolName={(name) => setUser((prev) => (prev ? { ...prev, tenantName: name } : prev))}
              />
            ) : null}
            {mfaOpen && user.role !== 'STUDENT' && (
              <MfaDialog
                enabled={user.mfaEnabled}
                close={() => setMfaOpen(false)}
                onEnabled={() => setUser((prev) => (prev ? { ...prev, mfaEnabled: true } : prev))}
              />
            )}
          </React.Suspense>
        </AppShell>
      )}
    </TooltipProvider>
  );
}

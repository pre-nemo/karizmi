import * as React from 'react';
import {
  ArrowUpRight,
  ArrowRight,
  Check,
  ChevronDown,
  Globe2,
  Menu,
  Plus,
  WifiOff,
  LockKeyholeOpen,
  MessageSquareText,
  ArrowUp,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { DeskStudyArt } from '@/components/art/EducationalArt';
import { Item, ItemGroup, ItemContent, ItemMedia, ItemTitle } from '@/components/ui/item';
import { ExamExample } from './ExamExample';
import { SchoolPricing } from './SchoolPricing';
import './landing.css';

const copy = {
  id: {
    skip: 'Langsung ke isi utama',
    menu: 'Navigasi',
    language: 'Pilih bahasa',
    enter: 'Masuk',
    nav: ['Cara kerja', 'Untuk sekolah', 'Harga', 'Tanya jawab'],
    title: ['Ujian digital,', 'lebih sederhana.'],
    lead: 'Guru menyusun soal dan memantau kelas. Siswa mengerjakan ujian langsung di browser, dari HP hingga laptop.',
    cta: 'Buka Karizmi',
    detail: 'Satu ruang untuk guru dan siswa',
    example: 'Contoh penggunaan',
    school:
      'Menjelang ujian matematika, guru membagikan kode ruang. Siswa masuk dengan akun sekolah, memeriksa perangkat, lalu mulai saat siap.',
    follow:
      'Jika koneksi terputus, siswa bisa melihat status jawaban dan meminta bantuan sebelum mengumpulkan.',
    trust: 'Saat ujian tidak berjalan sesuai rencana',
    safeguards: [
      [
        'Koneksi terputus',
        'Setelah terhubung kembali, siswa bisa memeriksa status jawaban terakhir dan mencoba menyimpannya lagi.',
      ],
      [
        'Sesi terkunci',
        'Pengawas dapat meninjau kejadian dan membantu siswa melanjutkan ujian sesuai aturan sekolah.',
      ],
      [
        'Nilai perlu ditinjau',
        'Siswa bisa mengajukan banding. Admin sekolah dapat meninjau pengajuan dan mencatat alasan keputusannya.',
      ],
    ],
    faqTitle: 'Pertanyaan yang sering diajukan',
    closing: 'Sudah punya akun sekolah?',
    faq: [
      [
        'Bagaimana guru menyiapkan ujian?',
        'Guru dapat menulis atau mengimpor soal ke bank soal. Setelah memilih soal, guru menentukan kelas, jadwal, durasi, dan pengamanan sebelum menerbitkan ujian.',
      ],
      [
        'Apa yang saya perlukan untuk masuk?',
        'Pilih sekolah, lalu gunakan nomor peserta dan PIN dari sekolah. Masukkan kode ruang jika diberikan. Guru dan staf masuk dengan ID atau email dan kata sandi.',
      ],
      [
        'Bagaimana jika koneksi terputus?',
        'Biarkan halaman ujian terbuka. Periksa status simpan setelah tersambung kembali. Jika masih tertunda, hubungi pengawas sebelum menutup halaman.',
      ],
      [
        'Apakah layar penuh mengunci perangkat?',
        'Tidak. Layar penuh membantu siswa fokus. Browser dapat melaporkan perubahan tampilan, tetapi tidak mengendalikan aplikasi lain. Pengawas dapat meninjau gangguan sesi.',
      ],
    ],
    footer: 'Pratinjau dengan data simulasi',
    top: 'Kembali ke atas',
  },
  en: {
    skip: 'Skip to content',
    menu: 'Navigation',
    language: 'Choose language',
    enter: 'Sign in',
    nav: ['How it works', 'For schools', 'Pricing', 'FAQ'],
    title: ['Digital exams,', 'made simpler.'],
    lead: 'Teachers prepare questions and follow the class. Students take exams in their browser, on a phone or a laptop.',
    cta: 'Open Karizmi',
    detail: 'One workspace for teachers and students',
    example: 'Example scenario',
    school:
      'Before a maths exam, the teacher shares a room code. Students sign in with their school accounts, check their devices and start when ready.',
    follow:
      'If a connection drops, students can check the status of their answers and ask for help before submitting.',
    trust: 'When an exam doesn’t go as planned',
    safeguards: [
      [
        'The connection drops',
        'After reconnecting, students can check whether their latest answer was received and try saving it again.',
      ],
      [
        'A session locks',
        'The proctor can review what happened and help the student resume under school rules.',
      ],
      [
        'A grade needs a second look',
        'Students can appeal. The school can review the request and record the reason for its decision.',
      ],
    ],
    faqTitle: 'Frequently asked questions',
    closing: 'Already have a school account?',
    faq: [
      [
        'How do teachers prepare an exam?',
        'Teachers write or import questions into a question bank. They choose questions, assign a class, and set the schedule, duration and safeguards before publishing.',
      ],
      [
        'What do I need to sign in?',
        'Choose your school and use the student ID and PIN it provided. Enter a room code if given one. Teachers and staff sign in with an ID or email and password.',
      ],
      [
        'What if I lose my connection?',
        'Keep the exam open. Check the save status after reconnecting. If any answers are still pending, contact your proctor before closing the page.',
      ],
      [
        'Does fullscreen lock my device?',
        'No. Fullscreen helps you focus. A browser can report changes to the exam view, but it cannot control other apps. Your proctor can review disruptions.',
      ],
    ],
    footer: 'Preview with simulated data',
    top: 'Back to top',
  },
};

const sections = ['workflow', 'schools', 'pricing', 'faq'];
const icons = [WifiOff, LockKeyholeOpen, MessageSquareText];

export function LandingPage({ onEnterApp }: { onEnterApp: () => void }) {
  const [locale, setLocale] = React.useState<'id' | 'en'>(() => {
    try {
      return localStorage.getItem('karizmi_mkt_locale') === 'en' ? 'en' : 'id';
    } catch {
      return 'id';
    }
  });
  React.useEffect(() => {
    document.documentElement.lang = locale;
    return () => {
      document.documentElement.lang = 'id';
    };
  }, [locale]);
  const sectionTarget = React.useRef<string | null>(null);
  const t = copy[locale];
  const [openQuestion, setOpenQuestion] = React.useState<number | null>(null);
  return (
    <div className="site" lang={locale} id="top">
      <Button variant="plain" asChild>
        <a href="#main-content" className="skip-link">
          {t.skip}
        </a>
      </Button>
      <header className="site-nav">
        <span className="wordmark">
          <img width="36" height="36" alt="" src="/mark.svg" />
          Karizmi
        </span>
        <nav className="flex gap-2" aria-label={t.menu}>
          {t.nav.map((label, i) => (
            <Button variant="ghost" key={label} asChild>
              <a href={'#' + sections[i]}>{label}</a>
            </Button>
          ))}
        </nav>
        <div className="flex items-center gap-1 sm:gap-3">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="px-2" aria-label={t.language}>
                <Globe2 size={17} aria-hidden />
                {locale.toUpperCase()}
                <ChevronDown size={15} className="hidden sm:block" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              {(['id', 'en'] as const).map((lang) => (
                <DropdownMenuItem
                  key={lang}
                  lang={lang}
                  onSelect={() => {
                    setLocale(lang);
                    try {
                      localStorage.setItem('karizmi_mkt_locale', lang);
                    } catch {
                      /* Pilihan bertahan selama halaman terbuka. */
                    }
                  }}
                >
                  {lang === 'id' ? 'Bahasa Indonesia' : 'English'}
                  {locale === lang && (
                    <Check
                      className="ml-auto"
                      size={16}
                      aria-label={locale === 'id' ? 'Dipilih' : 'Selected'}
                    />
                  )}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <Button className="site-signin" variant="plain" onClick={onEnterApp}>
            {t.enter}
            <ArrowUpRight size={17} />
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" aria-label={t.menu} className="site-menu px-2">
                <Menu size={20} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              onCloseAutoFocus={(event) => {
                const id = sectionTarget.current;
                if (!id) return;
                event.preventDefault();
                sectionTarget.current = null;
                const section = document.getElementById(id);
                section?.focus({ preventScroll: true });
                section?.scrollIntoView();
              }}
            >
              {t.nav.map((label, i) => (
                <DropdownMenuItem
                  key={label}
                  onSelect={() => {
                    sectionTarget.current = sections[i];
                  }}
                  asChild
                >
                  <a href={'#' + sections[i]}>{label}</a>
                </DropdownMenuItem>
              ))}
              <DropdownMenuItem onSelect={onEnterApp}>
                {t.enter}
                <ArrowUpRight size={16} />
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>
      <main id="main-content">
        <section className="cover">
          <div className="cover-copy">
            <h1>
              {t.title[0]}
              <br />
              {t.title[1]}
            </h1>
            <p>{t.lead}</p>
            <Button className="cover-cta" variant="plain" onClick={onEnterApp}>
              {t.cta}
              <span>
                <ArrowRight size={19} />
              </span>
            </Button>
          </div>
          <img
            src="/art/student.webp"
            alt=""
            width="1254"
            height="1254"
            fetchPriority="high"
            className="cover-art"
          />
        </section>
        <section tabIndex={-1} id="workflow" className="site-section">
          <ExamExample locale={locale} />
        </section>
        <section tabIndex={-1} id="schools" className="school-example site-section">
          <DeskStudyArt className="w-full max-w-md mx-auto" />
          <div>
            <h2>{t.detail}</h2>
            <p>
              <strong className="block mb-1">{t.example}</strong>
              {t.school}
            </p>
            <p>{t.follow}</p>
          </div>
        </section>
        <section id="support" className="site-section support" aria-labelledby="support-title">
          <div>
            <h2 id="support-title">{t.trust}</h2>
            <ItemGroup>
              {t.safeguards.map(([name, desc], index) => {
                const Icon = icons[index];
                return (
                  <Item role="listitem" key={name}>
                    <ItemMedia>
                      <Icon size={22} strokeWidth={1.7} aria-hidden />
                    </ItemMedia>
                    <ItemContent>
                      <ItemTitle>{name}</ItemTitle>
                      <span className="support-body">{desc}</span>
                    </ItemContent>
                  </Item>
                );
              })}
            </ItemGroup>
          </div>
          <div className="mentor-scene">
            <img loading="lazy" decoding="async" src="/art/mentor.webp" alt="" width="1120" height="896" />
          </div>
        </section>
        <SchoolPricing locale={locale} />
        <section tabIndex={-1} id="faq" className="site-section faq">
          <h2>{t.faqTitle}</h2>
          <div>
            {t.faq.map(([title, body], index) => (
              <Collapsible
                key={index}
                open={openQuestion === index}
                onOpenChange={(open) => setOpenQuestion(open ? index : null)}
              >
                <h3>
                  <CollapsibleTrigger asChild>
                    <Button variant="plain" className="faq-toggle">
                      {title}
                      <Plus size={21} aria-hidden />
                    </Button>
                  </CollapsibleTrigger>
                </h3>
                <CollapsibleContent className="faq-body">{body}</CollapsibleContent>
              </Collapsible>
            ))}
          </div>
        </section>
        <section className="closing" aria-labelledby="closing-title">
          <div>
            <h2 id="closing-title">{t.closing}</h2>
            <Button variant="plain" className="site-signin" onClick={onEnterApp}>
              {t.enter}
              <ArrowUpRight size={18} aria-hidden />
            </Button>
          </div>
          <img src="/art/schoolyard.webp" alt="" width="2016" height="672" loading="lazy" decoding="async" />
        </section>
      </main>
      <footer className="site-footer">
        <div>
          <span className="wordmark">
            <img width="32" height="32" alt="" src="/mark.svg" />
            Karizmi
          </span>
          <span>by Terakarsa</span>
        </div>
        <span>{t.footer}</span>
        <Button variant="ghost" asChild>
          <a href="#top">
            {t.top}
            <ArrowUp size={16} aria-hidden />
          </a>
        </Button>
      </footer>
    </div>
  );
}

import { Button } from '@/components/ui/button';
import * as React from 'react';
import { ChevronsLeft, ChevronsRight, LogOut, Menu, Radio, ShieldCheck } from 'lucide-react';
import type { AuthUser } from '@karizmi/shared';
import { cn } from '@/lib/utils';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Separator } from '@/components/ui/separator';
import { Sheet, SheetContent, SheetTrigger } from '@/components/ui/sheet';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

export interface NavItem {
  id: string;
  label: string;
  icon: React.ReactNode;
}

export interface QuickExamLink {
  id: string;
  title: string;
  status: string;
}

const ROLE_LABELS: Record<string, string> = {
  STUDENT: 'Peserta',
  TEACHER: 'Guru',
  PROCTOR: 'Pengawas',
  INSTITUTION_ADMIN: 'Admin Sekolah',
  PLATFORM_ADMIN: 'Admin Platform',
};

function getInitials(name: string): string {
  const cleaned = name.replace(/\([^)]*\)/g, '').trim();
  const parts = cleaned
    .split(/\s+/)
    .map((p) => p.replace(/[^A-Za-zÀ-ÿ0-9]/g, ''))
    .filter(Boolean);
  if (parts.length === 0) return 'KR';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function AppShell({
  user,
  navItems,
  activeNav,
  onSelectNav,
  onLogout,
  onMfa,
  quickExams = [],
  onQuickOpenExam,
  hideChrome = false,
  children,
}: {
  user: AuthUser;
  navItems: NavItem[];
  activeNav: string;
  onSelectNav: (id: string) => void;
  onLogout: () => void;
  onMfa: () => void;
  quickExams?: QuickExamLink[];
  onQuickOpenExam?: (examId: string) => void;
  hideChrome?: boolean;
  children: React.ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const [collapsed, setCollapsed] = React.useState(false);
  const [profileOpen, setProfileOpen] = React.useState(false);

  const initials = getInitials(user.fullName);
  const roleLabel = ROLE_LABELS[user.role] || user.role;
  const isStaff = user.role !== 'STUDENT';
  const liveExams = quickExams.filter((e) => e.status === 'PUBLISHED').slice(0, 3);

  const mfaButton = isStaff && (
    <Button
      variant="ghost"
      className="w-full justify-start px-3"
      onClick={() => {
        setProfileOpen(false);
        setMobileOpen(false);
        onMfa();
      }}
    >
      <ShieldCheck size={16} className="text-primary" />
      {user.mfaEnabled ? 'MFA aktif' : 'Aktifkan MFA'}
    </Button>
  );
  const renderProfilePopover = (compact: boolean) => (
    <Popover open={profileOpen} onOpenChange={setProfileOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="plain"
          type="button"
          aria-label={`Profil ${user.fullName}`}
          className={cn(
            'krz-pressable krz-hover-muted flex items-center gap-2.5 min-h-11 rounded-[14px] cursor-pointer text-left min-w-0',
            compact ? 'w-11 justify-center px-0' : 'flex-1 px-2',
          )}
        >
          <Avatar className="h-8 w-8 shrink-0">
            <AvatarFallback>{initials}</AvatarFallback>
          </Avatar>
          {!compact ? (
            <span className="min-w-0 text-sm font-semibold text-foreground">
              <span className="block truncate">{user.fullName}</span>
              <span className="block text-xs font-normal text-muted-foreground">{roleLabel}</span>
            </span>
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={8} className="w-72 p-4">
        <div className="flex flex-col items-center text-center pt-1 pb-3">
          <Avatar className="h-12 w-12 mb-2.5">
            <AvatarFallback className="text-sm">{initials}</AvatarFallback>
          </Avatar>
          <div className="text-sm font-semibold text-foreground">{user.fullName}</div>
          <div className="text-xs text-muted-foreground mt-0.5">
            <span className="block">{roleLabel}</span>
            <span className="block">{user.tenantName}</span>
          </div>
          <div className="text-xs text-muted-foreground tabular-nums mt-0.5">ID: {user.identifier}</div>
        </div>
        <Separator className="my-2" />
        <div className="space-y-1">
          {mfaButton}
          {user.role === 'INSTITUTION_ADMIN' || user.role === 'PLATFORM_ADMIN' ? (
            <Button
              variant="plain"
              type="button"
              onClick={() => {
                setProfileOpen(false);
                onSelectNav('admin');
              }}
              className="krz-pressable krz-hover-muted flex w-full items-center gap-2.5 min-h-11 rounded-[12px] px-3 text-sm font-medium text-foreground cursor-pointer"
            >
              <ShieldCheck className="h-4 w-4 text-primary" />
              Pengaturan sekolah
            </Button>
          ) : null}
          <Button
            variant="plain"
            type="button"
            onClick={() => {
              setProfileOpen(false);
              onLogout();
            }}
            className="krz-pressable krz-hover-muted flex w-full items-center gap-2.5 min-h-11 rounded-[12px] px-3 text-sm font-medium text-destructive cursor-pointer"
          >
            <LogOut className="h-4 w-4" />
            Keluar
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );

  const renderNavList = (closeOnPick = false, isCollapsed = false) => (
    <nav aria-label="Navigasi utama" className="space-y-1">
      {navItems.map((item) => {
        const active = item.id === activeNav;
        const btn = (
          <Button
            variant="plain"
            key={item.id}
            type="button"
            aria-current={active ? 'page' : undefined}
            aria-label={isCollapsed ? item.label : undefined}
            onClick={() => {
              onSelectNav(item.id);
              if (closeOnPick) setMobileOpen(false);
            }}
            className={cn(
              'krz-pressable flex w-full items-center min-h-11 rounded-[14px] text-sm cursor-pointer text-left',
              isCollapsed ? 'justify-center px-0' : 'gap-3 px-3.5',

              active
                ? 'bg-secondary text-primary font-semibold'
                : 'text-muted-foreground font-medium krz-hover-muted hover:text-foreground',
            )}
          >
            <span className="shrink-0">{item.icon}</span>
            {!isCollapsed ? <span className="truncate">{item.label}</span> : null}
          </Button>
        );

        if (isCollapsed) {
          return (
            <Tooltip key={item.id}>
              <TooltipTrigger asChild>{btn}</TooltipTrigger>
              <TooltipContent side="right">{item.label}</TooltipContent>
            </Tooltip>
          );
        }
        return btn;
      })}
    </nav>
  );

  return (
    <div className="min-h-dvh bg-background text-foreground flex flex-col lg:flex-row">
      <Button variant="plain" asChild>
        <a href="#main-content" className="skip-link">
          Langsung ke isi utama
        </a>
      </Button>

      {/* Collapsible Stratify + Apple-inspired desktop sidebar */}
      {!hideChrome ? (
        <aside
          className={cn(
            'krz-no-print hidden lg:flex lg:shrink-0 lg:flex-col lg:justify-between border-r border-border lg:sticky lg:top-0 lg:h-dvh lg:overflow-auto bg-[#f9fafc] py-5 gap-8',
            collapsed ? 'lg:w-[76px] px-3' : 'lg:w-[15.5rem] px-4',
          )}
        >
          <div className="space-y-6">
            {/* Top profile row + collapse button (Stratify Ref 1 & 2) */}
            <div className={cn('flex items-center', collapsed ? 'flex-col gap-2' : 'justify-between gap-1')}>
              {renderProfilePopover(collapsed)}
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="plain"
                    type="button"
                    aria-expanded={!collapsed}
                    aria-label={collapsed ? 'Lebarkan menu samping' : 'Ciutkan menu samping'}
                    onClick={() => setCollapsed((c) => !c)}
                    className="krz-pressable krz-hover-muted flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    {collapsed ? <ChevronsRight className="h-4 w-4" /> : <ChevronsLeft className="h-4 w-4" />}
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="right">
                  {collapsed ? 'Lebarkan sidebar' : 'Ciutkan sidebar'}
                </TooltipContent>
              </Tooltip>
            </div>

            {renderNavList(false, collapsed)}

            {/* Quick active exam shortcuts (Stratify Ref 1 "Today" pattern) */}
            {!collapsed && isStaff && liveExams.length > 0 && onQuickOpenExam ? (
              <div className="pt-3 border-t border-border/80 space-y-1.5">
                <div className="px-3 text-xs font-medium text-muted-foreground">Ujian diterbitkan</div>
                <div className="space-y-0.5">
                  {liveExams.map((ex) => (
                    <Button
                      variant="plain"
                      key={ex.id}
                      type="button"
                      onClick={() => onQuickOpenExam(ex.id)}
                      className="krz-pressable krz-hover-muted flex w-full items-center gap-2 min-h-11 rounded-[12px] px-3 text-xs font-medium text-foreground/85 hover:text-foreground cursor-pointer text-left"
                    >
                      <Radio className="h-3.5 w-3.5 text-primary shrink-0" />
                      <span className="truncate">{ex.title}</span>
                    </Button>
                  ))}
                </div>
              </div>
            ) : null}
          </div>

          <div className="pt-4 border-t border-border/80">
            {!collapsed ? (
              <div className="px-3 space-y-2">
                <div className="flex items-center gap-2 font-semibold tracking-tight text-foreground">
                  <img src="/mark.svg" width="22" height="22" alt="" />
                  Karizmi
                </div>
                <div className="text-xs text-muted-foreground truncate">{user.tenantName}</div>
              </div>
            ) : (
              <div className="flex justify-center text-sm font-semibold text-primary">
                <img src="/mark.svg" width="28" height="28" alt="Karizmi" />
              </div>
            )}
          </div>
        </aside>
      ) : null}

      {/* Navigasi perangkat kecil */}
      {!hideChrome ? (
        <header className="krz-no-print lg:hidden sticky top-0 z-30 @container krz-chrome flex items-center justify-between gap-3 border-b border-border px-4 py-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
              <SheetTrigger asChild>
                <Button
                  variant="plain"
                  type="button"
                  aria-label="Buka menu navigasi"
                  className="krz-pressable krz-hover-muted flex h-11 w-11 items-center justify-center rounded-[14px] text-foreground cursor-pointer"
                >
                  <Menu className="h-5 w-5" />
                </Button>
              </SheetTrigger>
              <SheetContent side="left" title="Karizmi">
                <div className="space-y-6">
                  <div className="flex items-center gap-3">
                    <Avatar className="h-10 w-10">
                      <AvatarFallback>{initials}</AvatarFallback>
                    </Avatar>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-foreground truncate">{user.fullName}</div>
                      <div className="text-xs text-muted-foreground truncate">
                        <span className="block">{roleLabel}</span>
                        <span className="block">{user.tenantName}</span>
                      </div>
                    </div>
                  </div>
                  {renderNavList(true, false)}
                  {mfaButton}
                  <Separator />
                  <Button
                    variant="plain"
                    type="button"
                    onClick={() => {
                      setMobileOpen(false);
                      onLogout();
                    }}
                    className="krz-pressable krz-hover-muted flex w-full items-center gap-2.5 min-h-11 rounded-[14px] px-3.5 text-sm font-medium text-destructive cursor-pointer"
                  >
                    <LogOut className="h-4 w-4" />
                    Keluar
                  </Button>
                </div>
              </SheetContent>
            </Sheet>
            <span className="hidden @min-[16rem]:block font-semibold text-base tracking-[-0.015em]">
              {navItems.find((n) => n.id === activeNav)?.label || 'Karizmi'}
            </span>
          </div>
          <Avatar className="h-8 w-8">
            <AvatarFallback>{initials}</AvatarFallback>
          </Avatar>
        </header>
      ) : null}

      <main
        id="main-content"
        className={
          hideChrome
            ? 'flex-1 w-full min-w-0'
            : 'flex-1 min-w-0 w-full max-w-[1120px] mx-auto px-4 sm:px-9 xl:px-14 py-7 sm:py-11'
        }
      >
        {children}
      </main>
    </div>
  );
}

import * as React from 'react';
import type { AuthUser } from '@karizmi/shared';
import { Directory } from './Directory';
import { SchoolSecurity } from './SchoolSecurity';
import { failure, useSchoolData } from './directory-data';
import { LoadError } from '@/components/ui/empty';
import { apiRequest } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';

import { SelectField, SelectItem } from '@/components/ui/select';
import { StatusIndicator } from '@/components/ui/status-indicator';
import { DataTable, TableContainer, TableHeader, TableBody, TableRow, Td, Th } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';

interface AppealItem {
  id: string;
  exam_title: string;
  student_name: string;
  student_identifier: string;
  category: string;
  statement: string;
  status: string;
  decision_note: string;
  created_at: string;
}

const auditLabels: Record<string, string> = {
  CLASS_CREATED: 'Kelas dibuat',
  CLASS_UPDATED: 'Kelas diperbarui',
  CLASSES_CSV_IMPORTED: 'Kelas diimpor',
  USERS_CSV_IMPORTED: 'Akun diimpor',
  USER_CREATED: 'Akun dibuat',
  USER_UPDATED: 'Akun diperbarui',
  STUDENTS_ASSIGNED: 'Penempatan siswa diubah',
  MFA_ENABLED: 'MFA diaktifkan',
  TENANT_SETTINGS_UPDATED: 'Pengaturan sekolah diubah',
  PROCTOR_BULK_UNLOCK: 'Kunci dibuka massal',
  LOGIN_SUCCESS: 'Masuk',
  LOGOUT: 'Keluar',
};
interface AuditItem {
  id: number;
  actor_name: string | null;
  actor_role: string;
  action: string;
  target_type: string;
  reason: string;
  created_at: string;
}

const loadAppeals = async () => (await apiRequest<{ appeals: AppealItem[] }>('/appeals')).appeals;
const loadLogs = async () => (await apiRequest<{ logs: AuditItem[] }>('/audit?limit=80')).logs;

export function AdminPanel({
  currentUser,
  onMfa,
  onUserName,
  onSchoolName,
}: {
  currentUser: AuthUser;
  onMfa: () => void;
  onUserName: (name: string) => void;
  onSchoolName: (name: string) => void;
}) {
  return (
    <div className="space-y-6">
      <header className="flex flex-wrap gap-3 items-baseline justify-between [overflow-wrap:anywhere]">
        <h1 className="text-3xl sm:text-4xl font-semibold">Sekolah</h1>
        <span className="text-muted-foreground">{currentUser.tenantName}</span>
      </header>
      <Tabs defaultValue="users">
        <TabsList aria-label="Pengelolaan sekolah" className="max-sm:grid max-sm:grid-cols-2">
          <TabsTrigger value="users">Kelas & peserta</TabsTrigger>
          <TabsTrigger value="security">Pengamanan & MFA</TabsTrigger>
          <TabsTrigger value="appeals">Banding</TabsTrigger>
          <TabsTrigger value="audit">Log audit</TabsTrigger>
        </TabsList>
        <TabsContent value="users" className="pt-7">
          <Directory self={currentUser.id} mfa={currentUser.mfaEnabled} onSelfChange={onUserName} />
        </TabsContent>
        <TabsContent value="security" className="pt-7">
          <SchoolSecurity user={currentUser} onMfa={onMfa} onName={onSchoolName} />
        </TabsContent>
        <TabsContent value="appeals" className="pt-7">
          <Appeals />
        </TabsContent>
        <TabsContent value="audit" className="pt-7">
          <Audit />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function Audit() {
  const { data: logs, error, refresh } = useSchoolData(loadLogs);
  if (error) return <LoadError retry={refresh}>{error}</LoadError>;
  if (!logs) return <p role="status">Memuat log…</p>;
  return (
    <TableContainer footer={`Menampilkan ${logs.length} log audit terbaru`}>
      <DataTable className="stack-table">
        <TableHeader>
          <TableRow>
            <Th>Waktu</Th>
            <Th>Aktor</Th>
            <Th>Tindakan</Th>
            <Th>Alasan</Th>
          </TableRow>
        </TableHeader>
        <TableBody>
          {logs.map((l) => (
            <TableRow key={l.id} className="krz-hover-row">
              <Td data-label="Waktu" className="text-xs tabular-nums text-muted-foreground">
                {formatDateTime(l.created_at)}
              </Td>
              <Td data-label="Aktor" className="text-sm">
                {l.actor_name || 'Sistem'}{' '}
                <span className="text-xs text-muted-foreground">({l.actor_role})</span>
              </Td>
              <Td data-label="Tindakan" className="tabular-nums text-xs">
                {auditLabels[l.action] ?? l.action.replaceAll('_', ' ')}
              </Td>
              <Td data-label="Alasan" className="text-sm text-muted-foreground">
                {l.reason || '—'}
              </Td>
            </TableRow>
          ))}
        </TableBody>
      </DataTable>
    </TableContainer>
  );
}
function Appeals() {
  const { data: appeals, error, refresh } = useSchoolData(loadAppeals);
  const [sending, setSending] = React.useState(false);
  const [message, setMessage] = React.useState('');
  // Resolve appeal modal
  const [activeAppeal, setActiveAppeal] = React.useState<AppealItem | null>(null);
  const [appealDecision, setAppealDecision] = React.useState<'DISETUJUI' | 'DITOLAK'>('DISETUJUI');
  const [appealNote, setAppealNote] = React.useState('');

  if (error) return <LoadError retry={refresh}>{error}</LoadError>;
  if (!appeals) return <p role="status">Memuat banding…</p>;
  const resolveAppeal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeAppeal) return;
    setSending(true);
    setMessage('');
    try {
      await apiRequest(`/appeals/${activeAppeal.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: appealDecision, decisionNote: appealNote }),
      });
      setActiveAppeal(null);
      setAppealNote('');
      refresh();
    } catch (err) {
      setMessage(failure(err));
    } finally {
      setSending(false);
    }
  };

  return (
    <div>
      <TableContainer footer={`Total ${appeals.length} pengajuan banding`}>
        <DataTable className="stack-table">
          <TableHeader>
            <TableRow>
              <Th>Peserta & ujian</Th>
              <Th>Kategori</Th>
              <Th>Keterangan</Th>
              <Th>Status</Th>
              <Th className="text-right">Aksi</Th>
            </TableRow>
          </TableHeader>
          <TableBody>
            {appeals.length === 0 ? (
              <TableRow>
                <Td colSpan={5} className="text-center py-10 text-muted-foreground">
                  Belum ada pengajuan banding.
                </Td>
              </TableRow>
            ) : (
              appeals.map((a) => (
                <TableRow key={a.id} className="krz-hover-row">
                  <Td data-label="Peserta & ujian">
                    <div className="font-medium">{a.student_name}</div>
                    <div className="text-xs text-muted-foreground">{a.exam_title}</div>
                  </Td>
                  <Td data-label="Kategori" className="text-xs text-muted-foreground">
                    {a.category.replace(/_/g, ' ')}
                  </Td>
                  <Td data-label="Keterangan" className="max-w-[300px] text-sm">
                    {a.statement}
                  </Td>
                  <Td data-label="Status">
                    <StatusIndicator
                      tone={a.status === 'DISETUJUI' ? 'ok' : a.status === 'DITOLAK' ? 'error' : 'warning'}
                      label={a.status}
                    />
                  </Td>
                  <Td data-label="Aksi" className="text-right">
                    <Button variant="outline" size="sm" onClick={() => setActiveAppeal(a)}>
                      Putuskan
                    </Button>
                  </Td>
                </TableRow>
              ))
            )}
          </TableBody>
        </DataTable>
      </TableContainer>
      {/* Appeal Decision Modal */}
      <Dialog open={Boolean(activeAppeal)} onOpenChange={(o) => !o && !sending && setActiveAppeal(null)}>
        <DialogContent title="Keputusan banding">
          <form onSubmit={resolveAppeal} className="space-y-4">
            <SelectField
              label="Keputusan"
              value={appealDecision}
              onValueChange={(value) => setAppealDecision(value as 'DISETUJUI' | 'DITOLAK')}
            >
              <SelectItem value="DISETUJUI">Setujui</SelectItem>
              <SelectItem value="DITOLAK">Tolak</SelectItem>
            </SelectField>
            <Textarea
              label="Catatan keputusan tertulis"
              value={appealNote}
              onChange={(e) => setAppealNote(e.target.value)}
              required
            />
            <div className="flex flex-wrap justify-end gap-3">
              <Button variant="outline" onClick={() => setActiveAppeal(null)}>
                Batal
              </Button>
              {message && <p role="alert">{message}</p>}
              <Button type="submit" pending={sending}>
                Simpan keputusan
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

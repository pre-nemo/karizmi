import * as React from 'react';
import type { UserRole } from '@karizmi/shared';
import { ApiError } from '@/lib/api';

export type Classroom = {
  id: string;
  name: string;
  grade_level: string;
  academic_year: string;
  student_count: number;
};
export type Person = {
  id: string;
  identifier: string;
  full_name: string;
  email: string | null;
  role: UserRole;
  class_id: string | null;
  class_name: string | null;
  is_minor: boolean;
  mfa_enabled: boolean;
  active: boolean;
};
export const roleNames: Record<UserRole, string> = {
  STUDENT: 'Siswa',
  TEACHER: 'Guru',
  PROCTOR: 'Pengawas',
  INSTITUTION_ADMIN: 'Admin sekolah',
  PLATFORM_ADMIN: 'Admin platform',
};
export const className = (c: Classroom) => c.name + ' (' + c.academic_year + ')';
export const failure = (err: unknown) =>
  err instanceof ApiError
    ? err.message
    : 'Belum ada konfirmasi dari server. Periksa koneksi dan muat ulang data.';
export function useSchoolData<T>(load: () => Promise<T>) {
  const [data, setData] = React.useState<T>();
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(true);
  const [version, refresh] = React.useReducer((x) => x + 1, 0);
  React.useEffect(() => {
    let active = true;
    setBusy(true);
    setError('');
    load()
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active)
          setError(err instanceof ApiError ? err.message : 'Data belum dapat dimuat. Periksa koneksi Anda.');
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [version, load]);
  return { data, error, busy, refresh, setData };
}

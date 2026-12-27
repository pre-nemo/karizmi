import { Toaster as SonnerToaster, type ToasterProps } from 'sonner';
import { AlertCircle, CheckCircle2, Info, Loader2, ShieldAlert } from 'lucide-react';

/**
 * Single root Toaster following Emil Kowalski's Sonner guidelines:
 * mounted ONCE at App root, shared theme tokens, calm motion,
 * clear action buttons, never redundant with active exam distraction rules.
 */
export function Toaster(props: ToasterProps) {
  return (
    <SonnerToaster
      theme="light"
      position="bottom-right"
      offset={20}
      mobileOffset={14}
      visibleToasts={3}
      icons={{
        success: <CheckCircle2 className="h-4 w-4 text-primary" />,
        info: <Info className="h-4 w-4 text-info-foreground" />,
        warning: <ShieldAlert className="h-4 w-4 text-warning-foreground" />,
        error: <AlertCircle className="h-4 w-4 text-error-foreground" />,
        loading: <Loader2 className="h-4 w-4 animate-spin text-primary" />,
      }}
      toastOptions={{
        style: {
          background: '#FFFFFF',
          color: 'var(--foreground)',
          border: '1px solid var(--border)',
          borderRadius: '18px',
          padding: '14px 16px',
          fontFamily: 'var(--font-sans)',
          boxShadow: '0 14px 36px -12px rgba(32, 42, 39, 0.16), 0 0 0 1px rgba(32, 42, 39, 0.04)',
        },
        actionButtonStyle: {
          background: 'var(--primary)',
          color: '#FFFFFF',
          borderRadius: '10px',
          padding: '6px 12px',
          minHeight: '44px',
          fontWeight: 500,
          fontSize: '13px',
        },
        cancelButtonStyle: {
          background: 'var(--muted)',
          color: 'var(--foreground)',
          borderRadius: '10px',
          padding: '6px 12px',
          minHeight: '44px',
          fontWeight: 500,
          fontSize: '13px',
        },
      }}
      {...props}
    />
  );
}

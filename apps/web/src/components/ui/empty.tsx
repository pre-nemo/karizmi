import type { ReactNode } from 'react';
import { Button } from './button';

// Adaptasi Empty, EmptyHeader, EmptyMedia dan EmptyContent dari shadcn/ui.
export function Empty({
  title,
  description,
  children,
  art,
}: {
  title: string;
  description?: string;
  children?: ReactNode;
  art: 'accounts' | 'calendar' | 'draft' | 'grading' | 'inbox' | 'questions' | 'room' | false;
}) {
  return (
    <div data-slot="empty" className="flex min-w-0 flex-col items-center text-center py-12 gap-5">
      <div data-slot="empty-header" className="max-w-md space-y-2">
        {art && (
          <div data-slot="empty-media">
            <img
              src={`/art/${art}.webp`}
              alt=""
              width={512}
              height={346}
              className="mx-auto w-56 max-w-full mb-6"
            />
          </div>
        )}
        <p data-slot="empty-title" className="font-semibold text-xl tracking-tight">
          {title}
        </p>
        {description && (
          <p data-slot="empty-description" className="text-muted-foreground text-sm leading-relaxed">
            {description}
          </p>
        )}
      </div>
      {children && <div data-slot="empty-content">{children}</div>}
    </div>
  );
}

export function LoadError({ retry, children }: { retry: () => void; children: ReactNode }) {
  return (
    <div
      data-slot="alert"
      role="alert"
      className="flex flex-wrap gap-3 items-center justify-between border-y border-border py-4"
    >
      <p className="text-sm text-error-foreground">{children}</p>
      <Button variant="outline" onClick={retry}>
        Coba lagi
      </Button>
    </div>
  );
}

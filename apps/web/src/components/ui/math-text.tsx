import * as React from 'react';

type KatexModule = typeof import('katex');
let katexPromise: Promise<KatexModule> | null = null;
function loadKatex(): Promise<KatexModule> {
  if (!katexPromise) {
    katexPromise = Promise.all([import('katex'), import('katex/dist/katex.min.css')])
      .then(([m]) => m)
      .catch((err) => {
        katexPromise = null;
        throw err;
      });
  }
  return katexPromise;
}

/**
 * Lazily loads KaTeX only when text actually contains math ($...$ or $$...$$),
 * keeping initial student exam JS bundle well below NFR-004 budget (<= 150 KB gzipped).
 */
export function MathText({ text, className }: { text: string; className?: string }) {
  const hasMath = text.includes('$');
  const [katexMod, setKatexMod] = React.useState<KatexModule | null>(null);

  React.useEffect(() => {
    if (!hasMath) return;
    let mounted = true;
    loadKatex()
      .then((m) => {
        if (mounted) setKatexMod(m);
      })
      .catch(() => {
        /* Pertahankan teks sumber jika pemuat matematika gagal. */
      });
    return () => {
      mounted = false;
    };
  }, [hasMath]);

  const parts = React.useMemo(() => {
    if (!hasMath) return [{ type: 'text' as const, value: text }];
    const regex = /(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g;
    const tokens: Array<{ type: 'text' | 'inline' | 'block'; value: string }> = [];
    let last = 0;
    let m: RegExpExecArray | null;

    while ((m = regex.exec(text)) !== null) {
      if (m.index > last) {
        tokens.push({ type: 'text', value: text.slice(last, m.index) });
      }
      const raw = m[0];
      if (raw.startsWith('$$')) {
        tokens.push({ type: 'block', value: raw.slice(2, -2) });
      } else {
        tokens.push({ type: 'inline', value: raw.slice(1, -1) });
      }
      last = m.index + raw.length;
    }
    if (last < text.length) {
      tokens.push({ type: 'text', value: text.slice(last) });
    }
    return tokens;
  }, [text, hasMath]);

  return (
    <span className={className}>
      {parts.map((part, idx) => {
        if (part.type === 'text' || !katexMod) {
          return <React.Fragment key={idx}>{part.value}</React.Fragment>;
        }
        const html = katexMod.default.renderToString(part.value, {
          displayMode: part.type === 'block',
          throwOnError: false,
          strict: false,
          trust: false,
          maxExpand: 500,
          maxSize: 12,
        });
        return (
          <span
            key={idx}
            className={part.type === 'block' ? 'block my-2 overflow-x-auto' : 'inline'}
            dangerouslySetInnerHTML={{ __html: html }}
          />
        );
      })}
    </span>
  );
}

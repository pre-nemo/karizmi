import { cn } from '@/lib/utils';

interface ArtProps {
  className?: string;
}

export function DeskStudyArt({ className }: ArtProps) {
  return <img alt="" src="/art/books.webp" width="960" height="480" loading="lazy" className={className} />;
}

/**
 * Editorial calm shield illustration for Proctor Room when zero students are locked.
 */
export function CalmShieldArt({ className }: ArtProps) {
  return (
    <svg
      viewBox="0 0 180 120"
      fill="none"
      aria-hidden="true"
      focusable="false"
      className={cn('select-none shrink-0', className)}
    >
      <circle cx="90" cy="60" r="46" fill="#E7EFFF" opacity="0.65" />
      <circle cx="132" cy="36" r="14" fill="#F6EEDB" />
      {/* Soft rounded shield */}
      <path
        d="M90 22L122 33V60C122 81 108 94 90 100C72 94 58 81 58 60V33L90 22Z"
        fill="#FFFFFF"
        stroke="#2149C2"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path
        d="M77 60L86 69L104 51"
        stroke="#2149C2"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Gentle leaf curve */}
      <path d="M40 82C46 72 52 70 58 72" stroke="#53635B" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="42" cy="84" r="3" fill="#2149C2" opacity="0.6" />
    </svg>
  );
}

/**
 * Editorial verified receipt illustration for Student completion confirmation.
 */
export function ReceiptArt({ className }: ArtProps) {
  return (
    <svg
      viewBox="0 0 180 124"
      fill="none"
      aria-hidden="true"
      focusable="false"
      className={cn('select-none shrink-0', className)}
    >
      <rect x="26" y="16" width="128" height="92" rx="26" fill="#F6EEDB" opacity="0.72" />
      <rect x="52" y="22" width="76" height="82" rx="16" fill="#FFFFFF" stroke="#2149C2" strokeWidth="1.8" />
      <rect x="66" y="40" width="48" height="6" rx="3" fill="#E7EFFF" />
      <rect x="66" y="54" width="38" height="5" rx="2.5" fill="#CBD5CA" />
      <rect x="66" y="66" width="44" height="5" rx="2.5" fill="#CBD5CA" />
      {/* Verified seal */}
      <circle cx="118" cy="86" r="18" fill="#2149C2" />
      <path
        d="M111 86L116 91L126 81"
        stroke="#FFFFFF"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

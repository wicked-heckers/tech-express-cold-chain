import { cn } from '../../lib/cn';

export interface MiniCargoTruckIconProps {
  /** Accent color for the reefer unit stripe or load indicator. */
  accent?: 'emerald' | 'indigo' | 'amber' | 'rose';
  className?: string;
}

const ACCENT_FILLS = {
  emerald: '#10B981',
  indigo: '#6366F1',
  amber: '#F59E0B',
  rose: '#EF4444',
} as const;

/**
 * Crisp 3D-shaded isometric mini refrigerated box truck illustration for the
 * bottom horizontal scrolling fleet strip.
 */
export function MiniCargoTruckIcon({
  accent = 'emerald',
  className,
}: MiniCargoTruckIconProps) {
  const stripe = ACCENT_FILLS[accent];

  return (
    <svg
      viewBox="0 0 112 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={cn('h-11 w-20 shrink-0 select-none', className)}
      aria-hidden="true"
    >
      {/* Ground soft contact shadow */}
      <ellipse cx="56" cy="56" rx="44" ry="5.5" fill="#94A3B8" fillOpacity="0.22" />

      {/* Rear Cargo Box (3D Isometric) */}
      {/* Left/Side face */}
      <path
        d="M12 18L66 10V42L12 50V18Z"
        fill="#FFFFFF"
        stroke="#CBD5E1"
        strokeWidth="1.1"
        strokeLinejoin="round"
      />
      {/* Top roof */}
      <path
        d="M12 18L30 9L82 3L66 10L12 18Z"
        fill="#F8FAFC"
        stroke="#CBD5E1"
        strokeWidth="1.1"
        strokeLinejoin="round"
      />
      {/* Rear/Front-facing cargo edge */}
      <path
        d="M66 10L82 3V35L66 42V10Z"
        fill="#E2E8F0"
        stroke="#CBD5E1"
        strokeWidth="1.1"
        strokeLinejoin="round"
      />

      {/* Cooling unit pod on top-front of cargo box */}
      <path
        d="M54 10L66 8.2V14.5L54 16.3V10Z"
        fill="#334155"
        rx="1.5"
      />
      <circle cx="62" cy="11.5" r="1.4" fill={stripe} />

      {/* Subtle cargo side ribs & cold-chain accent stripe */}
      <path d="M16 44.5L62 37.8" stroke={stripe} strokeWidth="2.2" strokeLinecap="round" />
      <path d="M22 21V40M32 19.5V38.5M42 18V37M52 16.5V35.5" stroke="#E2E8F0" strokeWidth="1" />

      {/* Cab Chassis */}
      <path
        d="M67 24L86 21.5L96 29.5V43.5L67 47.5V24Z"
        fill="#F1F5F9"
        stroke="#CBD5E1"
        strokeWidth="1.1"
        strokeLinejoin="round"
      />
      {/* Cab Roof */}
      <path
        d="M67 24L79 18L94 21L86 21.5L67 24Z"
        fill="#FFFFFF"
        stroke="#CBD5E1"
        strokeWidth="1"
        strokeLinejoin="round"
      />
      {/* Windshield */}
      <path
        d="M78 24.5L88 23.2L94 29.8L83 31.2L78 24.5Z"
        fill="#334155"
      />
      {/* Cab Side Window */}
      <path
        d="M69.5 26L76 25L79.5 31.2L69.5 32.5V26Z"
        fill="#475569"
      />
      {/* Front bumper & grille */}
      <path
        d="M86 35.5L96 34V43.5L86 45V35.5Z"
        fill="#CBD5E1"
      />
      <rect x="89" y="38.5" width="4" height="2" rx="0.8" fill="#FEF08A" transform="rotate(-8 89 38.5)" />

      {/* Wheels */}
      <g>
        <circle cx="28" cy="49.5" r="6.2" fill="#1E293B" />
        <circle cx="28" cy="49.5" r="2.7" fill="#CBD5E1" />
        <circle cx="54" cy="45.8" r="6.2" fill="#1E293B" />
        <circle cx="54" cy="45.8" r="2.7" fill="#CBD5E1" />
        <circle cx="83" cy="45.5" r="6" fill="#1E293B" />
        <circle cx="83" cy="45.5" r="2.6" fill="#CBD5E1" />
      </g>
    </svg>
  );
}

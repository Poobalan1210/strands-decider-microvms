// Strands Decider mark: one input strand splits into possible answers; the chosen one is highlighted.
export default function Logo({ size = 32, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className={className} role="img" aria-label="Strands Decider">
      <defs>
        <linearGradient id="sd-bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#4f46e5" /><stop offset="1" stopColor="#312e81" /></linearGradient>
        <linearGradient id="sd-hi" gradientUnits="userSpaceOnUse" x1="13" y1="32" x2="55" y2="32"><stop offset="0" stopColor="#fcd34d" /><stop offset="1" stopColor="#f59e0b" /></linearGradient>
      </defs>
      <rect width="64" height="64" rx="15" fill="url(#sd-bg)" />
      <path d="M13 32 H24 C30 32 30 18 37 18 H44" fill="none" stroke="#c7d2fe" strokeWidth="4" strokeLinecap="round" opacity=".55" />
      <path d="M24 32 C30 32 30 46 37 46 H44" fill="none" stroke="#c7d2fe" strokeWidth="4" strokeLinecap="round" opacity=".55" />
      <path d="M13 32 H44" fill="none" stroke="url(#sd-hi)" strokeWidth="4.5" strokeLinecap="round" />
      <circle cx="13" cy="32" r="5" fill="#ffffff" />
      <circle cx="48" cy="18" r="3.5" fill="#c7d2fe" opacity=".7" />
      <circle cx="48" cy="46" r="3.5" fill="#c7d2fe" opacity=".7" />
      <circle cx="49" cy="32" r="6" fill="url(#sd-hi)" />
      <path d="M46.3 32.2 l1.9 1.9 l3.6 -3.8" fill="none" stroke="#312e81" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

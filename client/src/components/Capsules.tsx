/** The PharmaFlow mark: one flat capsule. */
export function CapsuleMark({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={className}>
      <g transform="rotate(45 12 12)">
        <path d="M7.5 12V6.5a4.5 4.5 0 0 1 9 0V12z" fill="#147d66" />
        <path
          d="M8.25 12v5.5a3.75 3.75 0 0 0 7.5 0V12z"
          fill="#fff"
          stroke="#147d66"
          strokeWidth="1.5"
        />
      </g>
    </svg>
  );
}

const COLUMNS = 4;
const ROWS = 5;
const TAKEN = 7;

/** A blister pack with some capsules already taken, for the sign-in screen. */
export function BlisterPack({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 360 520" aria-hidden className={className}>
      <defs>
        <linearGradient id="foil" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fdfdfd" />
          <stop offset="0.45" stopColor="#e6e7e8" />
          <stop offset="0.6" stopColor="#f3f3f4" />
          <stop offset="1" stopColor="#d3d5d6" />
        </linearGradient>
        <linearGradient id="cap" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#0c5a49" />
          <stop offset="0.35" stopColor="#1b9379" />
          <stop offset="1" stopColor="#0d6250" />
        </linearGradient>
        <linearGradient id="body" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#d9d8d3" />
          <stop offset="0.35" stopColor="#ffffff" />
          <stop offset="1" stopColor="#d2d1cb" />
        </linearGradient>
        <linearGradient id="empty" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#bcbfc0" />
          <stop offset="1" stopColor="#e2e3e4" />
        </linearGradient>
        <pattern
          id="press"
          width="8"
          height="8"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <path d="M0 0H8M0 0V8" stroke="#fff" strokeOpacity="0.55" />
        </pattern>
      </defs>
      <rect x="4" y="4" width="352" height="512" rx="22" fill="url(#foil)" />
      <rect x="4" y="4" width="352" height="512" rx="22" fill="url(#press)" />
      <rect
        x="4.5"
        y="4.5"
        width="351"
        height="511"
        rx="21.5"
        fill="none"
        stroke="#fff"
      />
      {Array.from({ length: COLUMNS * ROWS }, (_, index) => {
        const x = 32 + (index % COLUMNS) * 80;
        const y = 28 + Math.floor(index / COLUMNS) * 96;
        return (
          <g key={index} transform={`translate(${x} ${y})`}>
            {index < TAKEN ? (
              <>
                <rect width="56" height="80" rx="28" fill="url(#empty)" />
                <path
                  d="M18 26l9 7 11-5-4 12 6 10-12 1-7 9-3-13-8-6z"
                  fill="#8f9394"
                />
                <rect
                  x="0.5"
                  y="0.5"
                  width="55"
                  height="79"
                  rx="27.5"
                  fill="none"
                  stroke="#aeb1b2"
                />
              </>
            ) : (
              <>
                <rect
                  width="56"
                  height="80"
                  rx="28"
                  fill="#fff"
                  fillOpacity="0.55"
                  stroke="#b9bcbd"
                />
                <path d="M12 40h32v16a16 16 0 0 1-32 0z" fill="url(#body)" />
                <path d="M11 42V24a17 17 0 0 1 34 0v18z" fill="url(#cap)" />
                <path
                  d="M18 22a8 8 0 0 1 5-8"
                  fill="none"
                  stroke="#fff"
                  strokeLinecap="round"
                  strokeOpacity="0.7"
                  strokeWidth="3"
                />
              </>
            )}
          </g>
        );
      })}
    </svg>
  );
}

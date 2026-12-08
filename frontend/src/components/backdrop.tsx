/**
 * Decorative dashed line art: a manuscript page and a magnifying lens,
 * with guide lines converging on the drop zone.
 */
export function Backdrop() {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0 overflow-hidden [mask-image:radial-gradient(ellipse_75%_70%_at_50%_50%,black_35%,transparent_100%)]"
    >
      <div className="absolute top-1/2 left-1/2 h-[28rem] w-[44rem] -translate-x-1/2 -translate-y-1/2 rounded-full bg-teal-400/[0.06] blur-3xl" />
      <svg
        viewBox="0 0 1440 900"
        preserveAspectRatio="xMidYMid slice"
        className="absolute inset-0 size-full text-white/[0.13]"
        fill="none"
        stroke="currentColor"
        strokeWidth="1"
        strokeDasharray="4 6"
      >
        {/* Manuscript page with folded corner */}
        <path d="M985 110H1255L1375 230V830H985Z" />
        <path d="M1255 110V230H1375" />
        <path d="M1035 300H1325M1035 340H1325M1035 380H1250M1035 460H1325M1035 500H1290M1035 540H1200" />
        <rect x="1035" y="600" width="140" height="110" />
        <path d="M1035 670L1075 640L1110 660L1175 615" />

        {/* Magnifying lens */}
        <circle cx="330" cy="610" r="215" />
        <circle cx="330" cy="610" r="185" />
        <path d="M482 762L610 890M503 741L631 869" />

        {/* Guides converging toward the centre */}
        <path d="M150 230H430L720 520" />
        <path d="M1290 230H1010L720 520" />
        <path d="M720 0V180M720 740V900" />
        <path d="M0 450H120M1320 450H1440" />
      </svg>
    </div>
  )
}

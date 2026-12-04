export function HeroEarthBackground() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden select-none"
    >
      {/* Subtle space vignette in dark mode */}
      <div className="absolute inset-0 bg-transparent dark:bg-[radial-gradient(circle_at_center,rgba(10,10,10,0.45)_0%,transparent_72%)]" />

      {/* Centered square composition */}
      <div className="absolute inset-0 flex items-center justify-center">
        <svg
          viewBox="0 0 800 800"
          className="h-[min(92vw,760px)] w-[min(92vw,760px)] opacity-80 transition-opacity duration-500 dark:opacity-65"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <defs>
            {/* Earth clip path */}
            <clipPath id="earth-clip">
              <circle cx="400" cy="400" r="155" />
            </clipPath>

            {/* Subtle depth shadow for Earth */}
            <radialGradient id="earth-depth" cx="34%" cy="30%" r="70%">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.22" />
              <stop offset="60%" stopColor="#000000" stopOpacity="0" />
              <stop offset="100%" stopColor="#0a0a0a" stopOpacity="0.34" />
            </radialGradient>

            {/* Soft atmospheric halo */}
            <radialGradient id="earth-halo" cx="50%" cy="50%" r="50%">
              <stop offset="70%" stopColor="#4a90e2" stopOpacity="0.26" />
              <stop offset="100%" stopColor="#4a90e2" stopOpacity="0" />
            </radialGradient>

            {/* Satellite scanning beam gradient */}
            <linearGradient id="scan-beam" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#27ae60" stopOpacity="0.6" />
              <stop offset="65%" stopColor="#2ecc71" stopOpacity="0.25" />
              <stop offset="100%" stopColor="#2ecc71" stopOpacity="0" />
            </linearGradient>
          </defs>

          {/* Subtle background stars */}
          <g className="fill-[#344C44]/40 dark:fill-white/80">
            <circle cx="110" cy="140" r="2" />
            <circle cx="215" cy="95" r="1.5" />
            <circle cx="650" cy="130" r="2.2" />
            <circle cx="710" cy="240" r="1.5" />
            <circle cx="95" cy="520" r="1.8" />
            <circle cx="165" cy="675" r="2" />
            <circle cx="675" cy="620" r="2" />
            <circle cx="590" cy="705" r="1.5" />
            <circle cx="310" cy="65" r="1.4" />
            <circle cx="490" cy="730" r="1.8" />
            <circle cx="735" cy="430" r="1.4" />
            <circle cx="68" cy="340" r="1.6" />
          </g>

          {/* Atmospheric halo */}
          <circle cx="400" cy="400" r="205" fill="url(#earth-halo)" />

          {/* Orbit path */}
          <circle
            cx="400"
            cy="400"
            r="265"
            className="stroke-[#1E5A41]/45 dark:stroke-[#BBF8D6]/30"
            strokeWidth="1.5"
            strokeDasharray="6 8"
          />

          {/* Earth */}
          <g clipPath="url(#earth-clip)">
            {/* Ocean */}
            <circle cx="400" cy="400" r="155" fill="#4a90e2" />

            {/* Rotating grid + continents */}
            <g>
              <animateTransform
                attributeName="transform"
                type="rotate"
                from="0 400 400"
                to="360 400 400"
                dur="90s"
                repeatCount="indefinite"
              />

              {/* Subtle latitude & longitude grid */}
              <g stroke="#ffffff" strokeOpacity="0.14" strokeWidth="1">
                <ellipse cx="400" cy="400" rx="155" ry="52" />
                <ellipse cx="400" cy="400" rx="155" ry="108" />
                <ellipse cx="400" cy="400" rx="52" ry="155" />
                <ellipse cx="400" cy="400" rx="108" ry="155" />
                <line x1="245" y1="400" x2="555" y2="400" />
                <line x1="400" y1="245" x2="400" y2="555" />
              </g>

              {/* Recognizable flat-design world continents */}
              <g fill="#27ae60">
                {/* Europe */}
                <path d="M352 292 L366 286 L378 292 L386 284 L398 288 L402 298 L392 310 L380 314 L374 324 L360 326 L350 318 L346 306 Z" />
                {/* UK & Ireland */}
                <path d="M338 296 L345 294 L347 304 L340 307 Z" />
                {/* Greenland */}
                <path d="M306 262 L332 256 L344 268 L328 280 L310 276 Z" />
                {/* Africa */}
                <path d="M348 334 L378 332 L398 344 L408 366 L396 392 L386 426 L372 448 L358 444 L350 416 L342 384 L332 362 L338 344 Z" />
                {/* Madagascar */}
                <path d="M404 416 L410 412 L412 430 L405 432 Z" />
                {/* Asia (including Middle East, India, SE Asia) */}
                <path d="M402 288 L438 278 L482 284 L518 302 L532 324 L516 344 L496 356 L484 374 L468 378 L458 394 L448 376 L434 366 L416 364 L402 346 L396 322 Z" />
                {/* Japan */}
                <path d="M524 334 L532 328 L536 342 L528 348 Z" />
                {/* Indonesia / Maritime SE Asia */}
                <path d="M474 398 L496 396 L504 406 L482 408 Z" />
                {/* Australia */}
                <path d="M484 426 L516 422 L530 438 L524 462 L498 466 L480 450 Z" />
                {/* Americas (western edge) */}
                <path d="M250 296 L284 288 L302 308 L294 334 L278 352 L288 372 L310 388 L318 416 L302 454 L286 476 L274 462 L272 424 L256 388 L246 344 Z" />
              </g>
            </g>

            {/* Slight 3D depth shading & atmospheric rim */}
            <circle cx="400" cy="400" r="155" fill="url(#earth-depth)" />
            <circle
              cx="400"
              cy="400"
              r="153.5"
              stroke="#ffffff"
              strokeOpacity="0.24"
              strokeWidth="3"
            />
          </g>

          {/* Orbiting modern satellite with scanning rays */}
          <g>
            <animateTransform
              attributeName="transform"
              type="rotate"
              from="0 400 400"
              to="360 400 400"
              dur="36s"
              repeatCount="indefinite"
            />
            {/* Positioned on the orbit ring at (400, 135) */}
            <g transform="translate(400, 135)">
              {/* Scanning cone & rays pointing down to Earth's surface */}
              <polygon
                points="0,19 -54,116 54,116"
                fill="url(#scan-beam)"
              >
                <animate
                  attributeName="opacity"
                  values="0.55;0.95;0.55"
                  dur="2.8s"
                  repeatCount="indefinite"
                />
              </polygon>
              <line
                x1="0"
                y1="19"
                x2="-46"
                y2="112"
                stroke="#2ecc71"
                strokeOpacity="0.5"
                strokeWidth="1.2"
                strokeDasharray="4 4"
              />
              <line
                x1="0"
                y1="19"
                x2="0"
                y2="110"
                stroke="#2ecc71"
                strokeOpacity="0.65"
                strokeWidth="1.2"
                strokeDasharray="4 4"
              />
              <line
                x1="0"
                y1="19"
                x2="46"
                y2="112"
                stroke="#2ecc71"
                strokeOpacity="0.5"
                strokeWidth="1.2"
                strokeDasharray="4 4"
              />

              {/* Sleek modern satellite */}
              {/* Left segmented solar wing */}
              <rect
                x="-48"
                y="-7"
                width="32"
                height="14"
                rx="2"
                fill="#27ae60"
                stroke="#1E5A41"
                strokeWidth="1.2"
              />
              <line x1="-37" y1="-7" x2="-37" y2="7" stroke="#BBF8D6" strokeOpacity="0.65" strokeWidth="1" />
              <line x1="-26" y1="-7" x2="-26" y2="7" stroke="#BBF8D6" strokeOpacity="0.65" strokeWidth="1" />
              <line x1="-48" y1="0" x2="-16" y2="0" stroke="#BBF8D6" strokeOpacity="0.65" strokeWidth="1" />

              {/* Right segmented solar wing */}
              <rect
                x="16"
                y="-7"
                width="32"
                height="14"
                rx="2"
                fill="#27ae60"
                stroke="#1E5A41"
                strokeWidth="1.2"
              />
              <line x1="26" y1="-7" x2="26" y2="7" stroke="#BBF8D6" strokeOpacity="0.65" strokeWidth="1" />
              <line x1="37" y1="-7" x2="37" y2="7" stroke="#BBF8D6" strokeOpacity="0.65" strokeWidth="1" />
              <line x1="16" y1="0" x2="48" y2="0" stroke="#BBF8D6" strokeOpacity="0.65" strokeWidth="1" />

              {/* Truss arms */}
              <line x1="-16" y1="0" x2="-11" y2="0" stroke="#94A3B8" strokeWidth="2.2" />
              <line x1="11" y1="0" x2="16" y2="0" stroke="#94A3B8" strokeWidth="2.2" />

              {/* Hexagonal spacecraft bus */}
              <polygon
                points="-7,-11 7,-11 11,0 7,11 -7,11 -11,0"
                fill="#E2E8F0"
                stroke="#475569"
                strokeWidth="1.5"
              />
              {/* Top telemetry antenna */}
              <line x1="0" y1="-11" x2="0" y2="-17" stroke="#64748B" strokeWidth="1.4" />
              <circle cx="0" cy="-18" r="1.8" fill="#2ecc71" />

              {/* Core status indicator */}
              <circle cx="0" cy="-2" r="3" fill="#27ae60" />

              {/* Downward optical scanner dish */}
              <path d="M-6 11 Q0 18 6 11 Z" fill="#94A3B8" stroke="#475569" strokeWidth="1.2" />
              <circle cx="0" cy="17" r="2.2" fill="#2ecc71" />
            </g>
          </g>
        </svg>
      </div>
    </div>
  )
}

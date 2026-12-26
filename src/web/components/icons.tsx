import type { SVGProps } from "react";

function Icon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      width={24}
      height={24}
      {...props}
    />
  );
}

export const TodayIcon = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" />
  </Icon>
);

export const CardsIcon = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <rect x="3" y="7" width="14" height="13" rx="2" />
    <path d="M7 4h12a2 2 0 0 1 2 2v11" />
  </Icon>
);

export const TestIcon = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <rect x="4" y="3" width="16" height="18" rx="2" />
    <path d="M8 8l1.5 1.5L12 7M8 14l1.5 1.5L12 13M14.5 8.5H17M14.5 14.5H17" />
  </Icon>
);

export const ProgressIcon = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <path d="M4 20V10M10 20V4M16 20v-7M21 20H3" />
  </Icon>
);

/** Three spines and a leaning book on a shelf. */
export const LibraryIcon = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <path d="M3 20.5h18M5.5 20.5V5.5M9 20.5V8M12.5 20.5V5.5M15.2 8.6l4.3 11.9" />
  </Icon>
);

export const SettingsIcon = (p: SVGProps<SVGSVGElement>) => (
  <Icon {...p}>
    <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
    <circle cx="16" cy="7" r="2" />
    <circle cx="10" cy="17" r="2" />
  </Icon>
);

export const ChevronIcon = (p: SVGProps<SVGSVGElement>) => (
  <Icon width={18} height={18} {...p}>
    <path d="M9 6l6 6-6 6" />
  </Icon>
);

export const CheckIcon = (p: SVGProps<SVGSVGElement>) => (
  <Icon width={18} height={18} strokeWidth={2.2} {...p}>
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </Icon>
);

export const FlagIcon = (p: SVGProps<SVGSVGElement>) => (
  <Icon width={20} height={20} {...p}>
    <path d="M5 21V4M5 4h11l-2 4 2 4H5" />
  </Icon>
);

export const PencilIcon = (p: SVGProps<SVGSVGElement>) => (
  <Icon width={16} height={16} {...p}>
    <path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4" />
  </Icon>
);

export const BackIcon = (p: SVGProps<SVGSVGElement>) => (
  <Icon width={18} height={18} strokeWidth={2} {...p}>
    <path d="M15 6l-6 6 6 6" />
  </Icon>
);

/**
 * The frog (井の中の蛙): lily-green body, the app's one accent in its eyes. Decorative; `lids` blink slowly
 * (CSS, paused when hidden / reduced motion). It dresses for the weather (styles/today.css picks the one `frog-wear`
 * group; none without that CSS). Everything that moves on a tap sits in `frog-hop`, see lib/frogTap.ts.
 */
export function Frog({ className, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 46 40" width={46} height={40} aria-hidden="true" className={`frog-svg ${className ?? ""}`} {...props}>
      <ellipse className="frog-ring" cx="23" cy="37.5" rx="24" ry="5" fill="none" stroke="var(--ink)" strokeWidth="1.5" opacity="0" />
      <g className="frog-hop">
        <g className="frog-body">
          <ellipse cx="7.5" cy="33" rx="7" ry="5" fill="#6f9a62" />
          <ellipse cx="38.5" cy="33" rx="7" ry="5" fill="#6f9a62" />
          <path
            d="M6 29.5C6 19 13.5 13 23 13s17 6 17 16.5c0 5.2-7.6 7.5-17 7.5S6 34.7 6 29.5z"
            fill="#8db580"
            stroke="#5e8f55"
            strokeWidth="1.2"
          />
          <ellipse cx="23" cy="31.5" rx="10" ry="4.6" fill="#c7dfb6" />
          <circle cx="14" cy="12.5" r="7" fill="#8db580" stroke="#5e8f55" strokeWidth="1.2" />
          <circle cx="32" cy="12.5" r="7" fill="#8db580" stroke="#5e8f55" strokeWidth="1.2" />
          <circle cx="14" cy="12" r="4.7" fill="#e9a23b" />
          <circle cx="32" cy="12" r="4.7" fill="#e9a23b" />
          <ellipse cx="14" cy="12.2" rx="3" ry="1.4" fill="#1d1a10" />
          <ellipse cx="32" cy="12.2" rx="3" ry="1.4" fill="#1d1a10" />
          <circle cx="12.4" cy="10.3" r="1.1" fill="#fff" opacity="0.85" />
          <circle cx="30.4" cy="10.3" r="1.1" fill="#fff" opacity="0.85" />
          <ellipse className="frog-lid" cx="14" cy="12" rx="5.2" ry="5.2" fill="#7aa86d" />
          <ellipse className="frog-lid" cx="32" cy="12" rx="5.2" ry="5.2" fill="#7aa86d" />
          <path d="M15.5 23.5q7.5 4.6 15 0" fill="none" stroke="#3f6b35" strokeWidth="1.4" strokeLinecap="round" />
          <ellipse cx="17" cy="37" rx="4.2" ry="2" fill="#6f9a62" />
          <ellipse cx="29" cy="37" rx="4.2" ry="2" fill="#6f9a62" />
        </g>

        {/* a clear day: sunglasses, pushed down so the eyes look over them */}
        <g className="frog-wear" data-wear="shades" display="none">
          <path d="M7 11.2h14v2.4c0 3.6-2.8 5.9-6.6 5.9S7 17.2 7 13.6zM25 11.2h14v2.4c0 3.6-3.6 5.9-7.4 5.9S25 17.2 25 13.6z" fill="#1b2230" />
          <path d="M6.4 11.6h33.2" stroke="#1b2230" strokeWidth="2" strokeLinecap="round" />
          <path d="M10 13.4l3.4 3.6M28 13.4l3.4 3.6" stroke="#fff" strokeOpacity="0.6" strokeWidth="1.5" strokeLinecap="round" />
        </g>

        {/* snow: a knitted scarf */}
        <g className="frog-wear" data-wear="scarf" display="none">
          <path d="M31.5 30.5l5.6-1.4 2.2 9-5.8 1.4z" fill="#c4492f" />
          <path d="M33 35.6l5.7-1.4" stroke="#f7e6cf" strokeWidth="1.7" />
          <path d="M34 39.4l.4 1.9M36 38.9l.4 1.9M38.2 38.4l.4 1.9" stroke="#c4492f" strokeWidth="1.1" strokeLinecap="round" />
          <path d="M6.6 25.6Q23 34 39.4 25.6L40 30.2Q23 38.4 6 30.2z" fill="#dc5f41" stroke="#b03f27" strokeWidth="0.8" strokeLinejoin="round" />
          <path d="M12 28.3l-.8 4.2M18.2 29.7l-.4 4.4M27.8 29.7l.4 4.4M34 28.3l.8 4.2" stroke="#f7e6cf" strokeWidth="1.7" />
        </g>

        {/* rain, storm: a lily leaf held up by its stem */}
        <g className="frog-wear" data-wear="leaf" display="none">
          <path d="M39.5 32C42 22 38 8 26-6" fill="none" stroke="#4d7a44" strokeWidth="2" strokeLinecap="round" />
          <path d="M-1 4.5C1-6 12-13 25-13S47-6 48.5 3.5C44 .4 39.5.6 36 3.4 32-.2 26.5-.4 22.5 2.8 18-.4 13-.2 9.5 3.4 6.5 1.6 2.5 2 -1 4.5z" fill="#5fa052" stroke="#3f7436" strokeWidth="1.1" strokeLinejoin="round" />
          <path d="M25-12.5C18-9.5 12-4 9.5 2.6M25-12.5C23.5-8 22.5-3 22.5 2M25-12.5C31-9 35-3.5 36 2.6" fill="none" stroke="#a9d199" strokeWidth="1" strokeLinecap="round" />
          <circle cx="39.5" cy="29.5" r="2.5" fill="#8db580" stroke="#5e8f55" strokeWidth="1" />
          <g className="frog-drips ambient-anim" fill="#a9cbe8" stroke="#5f8bb0" strokeWidth="0.5">
            <path d="M-1 5.5q2.2 3.2 0 4.4q-2.2-1.2 0-4.4z" />
            <path d="M48.5 4.5q2.2 3.2 0 4.4q-2.2-1.2 0-4.4z" />
          </g>
        </g>

        <path className="frog-tongue" d="M20 25Q4 22-9 8" fill="none" stroke="#e58a94" strokeWidth="2.6" strokeLinecap="round" opacity="0" />
      </g>
      <g className="frog-fly" opacity="0">
        <ellipse cx="-11" cy="4.8" rx="2.6" ry="1.5" transform="rotate(-30 -11 4.8)" fill="#fff" stroke="#5b6472" strokeWidth="0.5" />
        <ellipse cx="-7" cy="4.8" rx="2.6" ry="1.5" transform="rotate(30 -7 4.8)" fill="#fff" stroke="#5b6472" strokeWidth="0.5" />
        <circle cx="-9" cy="7" r="2.2" fill="#232a36" />
      </g>
      <g className="frog-zzz ambient-anim" display="none" fill="none" stroke="var(--ink)" strokeLinecap="round" strokeLinejoin="round">
        <path d="M41 6h4l-4 4.5h4" strokeWidth="1.5" />
        <path d="M46.5-2h5l-5 5.5h5" strokeWidth="1.7" />
        <path d="M53-11h6l-6 6.5h6" strokeWidth="1.9" />
      </g>
    </svg>
  );
}

/** Weather in front of the Today header's sun / moon (100 x 100, same box). styles/today.css shows the parts that apply. */
export function OrbWeather() {
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true" className="orb-weather">
      <defs>
        <linearGradient id="orb-puff" x2="0" y2="1">
          <stop offset="0.1" stopColor="rgb(var(--cloud-color))" />
          <stop offset="1" stopColor="rgb(var(--cloud-color))" stopOpacity="0.45" />
        </linearGradient>
        <linearGradient id="orb-haze" gradientUnits="userSpaceOnUse" x1="-12" x2="112">
          <stop offset="0" stopColor="rgb(var(--cloud-color))" stopOpacity="0" />
          <stop offset="0.5" stopColor="rgb(var(--cloud-color))" stopOpacity="0.9" />
          <stop offset="1" stopColor="rgb(var(--cloud-color))" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path className="orb-cap" d="M27.5 41C30 31.5 39 25.5 50 25.5S70 31.5 72.5 41C69.5 44.5 66.5 43.5 65 40.5 62.5 45.5 57.5 45 55.5 40.5 53 44 48.5 44 46.5 40 44 46.5 38 46 36 41.5 33.5 44.5 30 44.5 27.5 41z" fill="#fdfeff" stroke="#b9cbdb" strokeWidth="1" />
      <g className="orb-back ambient-anim">
        <path d={CLOUD} fill="url(#orb-puff)" transform="translate(-14 14) scale(.62)" />
      </g>
      <path className="orb-bolt ambient-anim" d="M58 74L47 92h9l-5 15 17-20h-9l6-13z" fill="#ffd873" />
      <g className="orb-drops ambient-anim" strokeWidth="3" strokeLinecap="round">
        <path d="M38 88l-2.5 8" />
        <path d="M56 90l-2.5 8" />
        <path d="M74 88l-2.5 8" />
      </g>
      <g className="orb-flakes ambient-anim" fill="#fff" stroke="#a9bfd2" strokeWidth="0.8">
        <circle cx="34" cy="88" r="3" />
        <circle cx="56" cy="92" r="2.4" />
        <circle cx="77" cy="87" r="3" />
      </g>
      <g className="orb-front ambient-anim">
        <path d={CLOUD} fill="url(#orb-puff)" transform="translate(18 40)" />
      </g>
      <g className="orb-mist ambient-anim" stroke="url(#orb-haze)" fill="none">
        <path d="M-12 45q31-7 62 0t62 0" strokeWidth="9" />
        <path d="M-12 62q31 7 62 0t62 0" strokeWidth="12" />
        <path d="M-12 80q31-6 62 0t62 0" strokeWidth="10" />
      </g>
    </svg>
  );
}
const CLOUD = "M16 44C6 44 0 38 0 30.5 0 23 6 17.5 13.5 17.5 16 7.5 24 1 34.5 1 45 1 52.5 7 55 15.5 57 14.7 59 14.3 61.5 14.3 71 14.3 78 20.5 78 29 78 38 71 44 62 44z";

/** Lily pad with a notch; `flower` adds the bloom (Test: correct answer). */
export function LilyPad({ flower, ...p }: SVGProps<SVGSVGElement> & { flower?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width={24} height={24} aria-hidden="true" {...p}>
      <path d="M12 2a10 10 0 1 0 9.4 6.6L12 12l3.3-9.4A10 10 0 0 0 12 2z" fill="var(--done)" />
      <path d="M12 12 6.5 7.5M12 12l-6 2.5M12 12l2.5 6" stroke="var(--done-ink)" strokeOpacity="0.25" strokeWidth="1" />
      {flower && (
        <g className="bloom-flower">
          <circle cx="16.5" cy="7.5" r="3.4" fill="#f6d2dc" />
          <circle cx="16.5" cy="7.5" r="1.5" fill="#e9a23b" />
        </g>
      )}
    </svg>
  );
}

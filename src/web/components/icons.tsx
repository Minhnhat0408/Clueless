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
 * (CSS, paused when hidden / reduced motion).
 */
export function Frog(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 46 40" width={46} height={40} aria-hidden="true" {...props}>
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
    </svg>
  );
}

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

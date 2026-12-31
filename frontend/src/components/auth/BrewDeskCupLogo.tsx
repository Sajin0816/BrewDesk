'use client';

import { useId } from 'react';

interface BrewDeskCupLogoProps {
  variant?: 'loading' | 'static';
  size?: number;
  className?: string;
}

/**
 * Inline SVG coffee cup mark for BrewDesk loading and login surfaces.
 * Uses CSS-only animations and respects prefers-reduced-motion.
 */
export function BrewDeskCupLogo({
  variant = 'static',
  size = 96,
  className = '',
}: BrewDeskCupLogoProps) {
  const clipId = useId();
  const isLoading = variant === 'loading';

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 120 120"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label="BrewDesk"
      className={className}
    >
      <defs>
        <clipPath id={clipId}>
          {/* Interior of the mug */}
          <path d="M31 46 H81 V76 C81 88.5 70 96 56 96 C42 96 31 88.5 31 76 Z" />
        </clipPath>
      </defs>

      {/* Three thin rising steam lines */}
      <g
        stroke="var(--brewdesk-cream)"
        strokeWidth="2.2"
        strokeLinecap="round"
        fill="none"
      >
        <path
          d="M44 37 C41 31, 47 26, 44 19"
          className={isLoading ? 'brewdesk-steam-1' : 'brewdesk-steam-slow-1'}
        />
        <path
          d="M56 35 C53 28, 59 22, 56 14"
          className={isLoading ? 'brewdesk-steam-2' : 'brewdesk-steam-slow-2'}
        />
        <path
          d="M68 37 C65 31, 71 26, 68 19"
          className={isLoading ? 'brewdesk-steam-3' : 'brewdesk-steam-slow-3'}
        />
      </g>

      {/* Coffee liquid clipped inside cup */}
      <g clipPath={`url(#${clipId})`}>
        <g className={isLoading ? 'brewdesk-liquid-rise' : ''}>
          {/* Liquid body with gentle wave crest */}
          <path
            d="M16 53 Q 28 49, 41 53 T 66 53 T 91 53 T 116 53 V 104 H 16 Z"
            fill="var(--brewdesk-caramel)"
            className={isLoading ? 'brewdesk-liquid-wave' : 'brewdesk-liquid-wave-slow'}
          />
          <path
            d="M16 55 Q 31 59, 46 55 T 76 55 T 106 55 V 104 H 16 Z"
            fill="var(--brewdesk-caramel)"
            opacity="0.72"
          />
        </g>
      </g>

      {/* Cup body outline */}
      <path
        d="M28 44 H84 V76 C84 90.5 71.5 99 56 99 C40.5 99 28 90.5 28 76 Z"
        stroke="var(--brewdesk-cream)"
        strokeWidth="3"
        strokeLinejoin="round"
        fill="none"
      />

      {/* Cup handle */}
      <path
        d="M84 52 H91 C96.5 52 100 56.5 100 63 C100 69.5 96.5 74 91 74 H84"
        stroke="var(--brewdesk-cream)"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />

      {/* Saucer */}
      <path
        d="M22 105 H90"
        stroke="var(--brewdesk-muted)"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  );
}

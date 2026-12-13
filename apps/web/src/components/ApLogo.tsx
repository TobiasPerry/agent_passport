"use client";

// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)
// Custom geometric AP (Agent Passport) monogram and official passport symbols.
import { useId } from "react";

interface ApLogoProps {
  className?: string;
  /** Passport emblem tones are for the dark passport object; use "ink" on
   *  light page chrome (white backgrounds). */
  tone?: "gold" | "silver" | "crimson" | "mono" | "ink";
  withSeal?: boolean;
}

export function ApLogo({
  className = "h-8 w-8",
  tone = "gold",
  withSeal = false,
}: ApLogoProps) {
  const uid = useId();
  const gradId = `ap-foil-${tone}-${withSeal ? "seal" : "mark"}-${uid}`;

  const stops =
    tone === "silver"
      ? ["#FFFFFF", "#D2DCE8", "#8D9EB3"]
      : tone === "crimson"
        ? ["#FEE2E2", "#F87171", "#B91C1C"]
        : tone === "mono"
          ? ["#FFFFFF", "#EDEDED", "#A1A1A1"]
          : tone === "ink"
            ? ["#2A2A2C", "#0B0B0C", "#0B0B0C"]
            : ["#FFF9EC", "#E4C893", "#9E7E49"];

  if (withSeal) {
    return (
      <svg
        className={className}
        viewBox="0 0 120 120"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-label="Agent Passport Seal"
      >
        <defs>
          <linearGradient
            id={gradId}
            x1="10"
            y1="10"
            x2="110"
            y2="110"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor={stops[0]} />
            <stop offset="50%" stopColor={stops[1]} />
            <stop offset="100%" stopColor={stops[2]} />
          </linearGradient>
        </defs>
        <circle
          cx="60"
          cy="60"
          r="52"
          stroke={`url(#${gradId})`}
          strokeWidth="1.2"
          strokeOpacity="0.72"
        />
        <circle
          cx="60"
          cy="60"
          r="46"
          stroke={`url(#${gradId})`}
          strokeWidth="0.7"
          strokeDasharray="2 3"
          strokeOpacity="0.52"
        />
        <line
          x1="60"
          y1="8"
          x2="60"
          y2="14"
          stroke={`url(#${gradId})`}
          strokeWidth="1.2"
          strokeOpacity="0.7"
        />
        <line
          x1="60"
          y1="106"
          x2="60"
          y2="112"
          stroke={`url(#${gradId})`}
          strokeWidth="1.2"
          strokeOpacity="0.7"
        />
        <line
          x1="8"
          y1="60"
          x2="14"
          y2="60"
          stroke={`url(#${gradId})`}
          strokeWidth="1.2"
          strokeOpacity="0.7"
        />
        <line
          x1="106"
          y1="60"
          x2="112"
          y2="60"
          stroke={`url(#${gradId})`}
          strokeWidth="1.2"
          strokeOpacity="0.7"
        />
        <path
          d="M28 79L43.5 39H50.5L60 64.5V79H54.2L51.3 70.5H36.8L33.8 79H28ZM38.8 65H49.4L44.2 49.4L38.8 65Z"
          fill={`url(#${gradId})`}
        />
        <path
          d="M62.5 79V39H77.8C86.2 39 91.5 43.8 91.5 51.3C91.5 58.8 86.2 63.6 77.8 63.6H68.5V79H62.5ZM68.5 58.1H77.3C82.4 58.1 85.4 55.6 85.4 51.3C85.4 47.0 82.4 44.5 77.3 44.5H68.5V58.1Z"
          fill={`url(#${gradId})`}
        />
      </svg>
    );
  }

  return (
    <svg
      className={className}
      viewBox="0 0 80 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-label="Agent Passport AP Logo"
    >
      <defs>
        <linearGradient
          id={gradId}
          x1="8"
          y1="14"
          x2="70"
          y2="52"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor={stops[0]} />
          <stop offset="50%" stopColor={stops[1]} />
          <stop offset="100%" stopColor={stops[2]} />
        </linearGradient>
      </defs>
      <path
        d="M8 52L22 14H28.5L37.5 38.5V52H32L29.3 44H16.2L13.5 52H8ZM18 39H27.6L22.8 24.4L18 39Z"
        fill={`url(#${gradId})`}
      />
      <path
        d="M41.5 52V14H56C63.8 14 68.8 18.6 68.8 25.8C68.8 33 63.8 37.6 56 37.6H47.2V52H41.5ZM47.2 32.4H55.5C60.2 32.4 63 30 63 25.8C63 21.7 60.2 19.3 55.5 19.3H47.2V32.4Z"
        fill={`url(#${gradId})`}
      />
    </svg>
  );
}

export function EPassportChipIcon({
  className = "h-4 w-7",
  color = "#E4C893",
}: {
  className?: string;
  color?: string;
}) {
  return (
    <svg
      className={className}
      viewBox="0 0 42 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <rect
        x="1.5"
        y="1.5"
        width="39"
        height="21"
        rx="2"
        stroke={color}
        strokeWidth="1.5"
        strokeOpacity="0.85"
      />
      <line
        x1="2"
        y1="12"
        x2="14"
        y2="12"
        stroke={color}
        strokeWidth="1.5"
        strokeOpacity="0.85"
      />
      <line
        x1="28"
        y1="12"
        x2="40"
        y2="12"
        stroke={color}
        strokeWidth="1.5"
        strokeOpacity="0.85"
      />
      <circle
        cx="21"
        cy="12"
        r="5"
        stroke={color}
        strokeWidth="1.5"
        strokeOpacity="0.85"
      />
    </svg>
  );
}

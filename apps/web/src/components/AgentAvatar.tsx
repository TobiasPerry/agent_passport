// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)
import { getAgentMeta } from "@/lib/agentMeta";

interface AgentAvatarProps {
  agentId: string;
  displayName?: string;
  size?: number;
  className?: string;
}

/** App-icon style agent logo: rounded square, hairline border. */
export function AgentAvatar({ agentId, displayName, size = 40, className = "" }: AgentAvatarProps) {
  const meta = getAgentMeta(agentId, displayName);
  const radius = Math.round(size * 0.25);
  if (meta.logo) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={meta.logo}
        alt=""
        width={size}
        height={size}
        style={{ width: size, height: size, borderRadius: radius }}
        className={`shrink-0 border border-line bg-canvas object-cover ${className}`}
      />
    );
  }
  return (
    <span
      aria-hidden
      style={{ width: size, height: size, borderRadius: radius, fontSize: Math.round(size * 0.38) }}
      className={`flex shrink-0 items-center justify-center border border-line bg-surface font-semibold text-muted ${className}`}
    >
      {meta.name.charAt(0)}
    </span>
  );
}

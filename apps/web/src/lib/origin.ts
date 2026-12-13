export function getRequestOrigin(request: Request): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) {
    return configured.replace(/\/$/, "");
  }
  const forwardedHost = request.headers.get("x-forwarded-host");
  const forwardedProto = request.headers.get("x-forwarded-proto") ?? "https";
  if (forwardedHost) {
    return `${forwardedProto}://${forwardedHost}`.replace(/\/$/, "");
  }
  return new URL(request.url).origin.replace(/\/$/, "");
}

export function isLocalOrigin(origin: string): boolean {
  try {
    const host = new URL(origin).hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  } catch {
    return false;
  }
}

/**
 * Allows http://localhost CIMD documents automatically when the Authority itself
 * is serving a local development origin, unless CIMD_ALLOW_LOCALHOST is explicitly "false".
 */
export function allowLocalhostCimd(origin: string): boolean {
  const envVal = process.env.CIMD_ALLOW_LOCALHOST;
  if (envVal !== undefined) return envVal === "true";
  return isLocalOrigin(origin) || process.env.NODE_ENV !== "production";
}

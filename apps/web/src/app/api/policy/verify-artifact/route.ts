import { NextResponse } from "next/server";
import {
  buildSignedPassportArtifact,
  verifySignedPassportArtifact,
} from "@agent-passport/core/policy/passport-file";
import { getPassport, isChainActive } from "@agent-passport/core/store";
import { withAuthority } from "@/lib/authority";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Exports an issued passport as a portable `.passport.signed` JSON artifact.
 */
export const GET = withAuthority(async function GET(request: Request) {
  const passportId = new URL(request.url).searchParams.get("passport_id") ?? "";
  if (!passportId.trim()) {
    return NextResponse.json(
      { error: "Missing required query param 'passport_id'" },
      { status: 400 }
    );
  }

  const passport = getPassport(passportId.trim());
  if (!passport) {
    return NextResponse.json(
      { error: `Passport '${passportId}' not found` },
      { status: 404 }
    );
  }

  const artifact = buildSignedPassportArtifact(passport);
  return NextResponse.json(artifact, {
    headers: {
      "Content-Disposition": `attachment; filename="${passport.passport_id}.passport.signed.json"`,
      "Cache-Control": "no-store",
    },
  });
});

/**
 * Verifies a `.passport.signed` cryptographic artifact (Ed25519 chain, strict attenuation,
 * expiry, and live revocation/quarantine check if known to this Authority).
 */
export const POST = withAuthority(async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON artifact body" },
      { status: 400 }
    );
  }

  const offline = verifySignedPassportArtifact(body);
  let liveStatus: { active: boolean; status: string; reason?: string } | undefined;

  if (offline.summary?.passport_id) {
    const stored = getPassport(offline.summary.passport_id);
    if (stored) {
      liveStatus = isChainActive(stored);
    }
  }

  const overallValid =
    offline.valid && (liveStatus ? liveStatus.active : true);

  return NextResponse.json(
    {
      valid: overallValid,
      offline_crypto: offline,
      ...(liveStatus ? { live_authority_status: liveStatus } : {}),
    },
    { status: overallValid ? 200 : 422 }
  );
});

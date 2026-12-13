import { NextRequest, NextResponse } from "next/server";

export function isAuthRequired(): boolean {
  return Boolean(process.env.BOARD_API_KEY?.trim());
}

export function extractApiKey(req: NextRequest): string | null {
  const authHeader = req.headers.get("authorization");
  if (authHeader?.toLowerCase().startsWith("bearer ")) {
    return authHeader.slice(7).trim();
  }
  const customHeader = req.headers.get("x-board-key");
  if (customHeader) {
    return customHeader.trim();
  }
  const queryKey = req.nextUrl.searchParams.get("key");
  if (queryKey) {
    return queryKey.trim();
  }
  return null;
}

export function requireAuth(req: NextRequest): NextResponse | null {
  const expected = process.env.BOARD_API_KEY?.trim();
  if (!expected) {
    return null;
  }
  const provided = extractApiKey(req);
  if (provided === expected) {
    return null;
  }
  return NextResponse.json(
    {
      error: "Unauthorized. Provide Authorization: Bearer <BOARD_API_KEY> or x-board-key header.",
      authRequired: true,
    },
    { status: 401 }
  );
}

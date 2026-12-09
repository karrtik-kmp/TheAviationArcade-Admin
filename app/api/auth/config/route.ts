import { firebaseSettings } from "@/lib/firebase-config";
import { demoLogin } from "@/lib/demo-server";
import { authSessionKind } from "@/lib/auth-policy";
import { setting } from "@/lib/settings";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    const host = new URL(request.url).host;
    return Response.json({ ...firebaseSettings(host), demoLogin: demoLogin(host), mode: authSessionKind(setting("AUTH_SESSION_KIND")) }, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch {
    return Response.json(
      { error: "Authentication configuration is unavailable." },
      { status: 503, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}

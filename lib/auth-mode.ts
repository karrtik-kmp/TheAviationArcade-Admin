"use client";
import { authModeOf, type AuthMode } from "@/lib/auth-client-logic";
import { sitePath } from "@/lib/paths";

export type AuthConfig = {
  configured: boolean;
  config: { apiKey: string; authDomain: string; projectId: string; appId: string } | null;
  emulatorUrl: string | null;
  demoLogin?: { email: string; password: string } | null;
  mode: AuthMode;
};

let config: Promise<AuthConfig> | null = null;

/**
 * `/api/auth/config`, fetched once per page load (D10a: the mode is read at runtime, never at build time, and not
 * kept across page loads so a server restart in the other mode takes effect). Loads no Firebase code.
 */
export function getAuthConfig(): Promise<AuthConfig> {
  config ??= fetch(sitePath("/api/auth/config"), { cache: "no-store" })
    .then(async (response) => {
      if (!response.ok) throw new Error("Sign-in setup could not be loaded. Please retry.");
      const body = (await response.json()) as AuthConfig;
      return { ...body, mode: authModeOf(body.mode) };
    })
    .catch((error) => {
      config = null;
      throw error;
    });
  return config;
}

export const getAuthMode = async () => (await getAuthConfig()).mode;

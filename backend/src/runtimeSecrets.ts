import { config } from "./config.js";

/**
 * API keys set at runtime from the Manage connections page. They're kept in
 * server memory only: never written to disk and never sent back to the browser,
 * and they're lost when the backend restarts. For production, set the key in
 * the environment (e.g. WORLDPOP_API_KEY) or a secrets manager instead.
 */
let worldPopKey: string | null | undefined; // undefined = fall back to the environment

export function getWorldPopApiKey(): string | null {
  return worldPopKey === undefined ? (config.worldPop.apiKey ?? null) : worldPopKey;
}

export function setWorldPopApiKey(key: string | null): void {
  worldPopKey = key;
}

/**
 * Demo keys (prefix `demo_`) let the connection flow be shown without a real
 * key. They're stored like any key but never sent to the provider.
 */
export function isDemoKey(key: string | null | undefined): boolean {
  return !!key && key.startsWith("demo_");
}

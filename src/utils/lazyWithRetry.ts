import React, { ComponentType } from 'react';

const RELOAD_COOLDOWN_MS = 15_000;
const CHUNK_RELOAD_SESSION_KEY = 'supermanager_chunk_reload_at';

/**
 * Verifică dacă o eroare este provocată de eșecul descărcării unui chunk JS/CSS
 * (ex. deploy nou pe GitHub Pages în timp ce tab-ul mobil avea vechiul index.html în cache).
 */
export function isChunkLoadError(error: unknown): boolean {
  if (!error) return false;
  const errObj = error as { name?: unknown; message?: unknown };
  const name = typeof errObj.name === 'string' ? errObj.name : '';
  const message =
    typeof errObj.message === 'string'
      ? errObj.message
      : typeof error === 'string'
      ? error
      : '';
  const combined = `${name} ${message}`.toLowerCase();

  return (
    name === 'ChunkLoadError' ||
    combined.includes('chunkloaderror') ||
    combined.includes('failed to fetch dynamically imported module') ||
    combined.includes('importing a module script failed') ||
    combined.includes('error loading dynamically imported module') ||
    combined.includes('unable to preload css')
  );
}

/**
 * Declanșează un `window.location.reload()` protejat în `sessionStorage`
 * (maxim 1 reload la 15 secunde, prevenind buclele infinite când lipsește conexiunea).
 */
export function trySafeAppReload(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.sessionStorage.getItem(CHUNK_RELOAD_SESSION_KEY);
    const lastReloadAt = raw ? Number(raw) : 0;
    const now = Date.now();
    if (!Number.isFinite(lastReloadAt) || lastReloadAt <= 0 || now - lastReloadAt >= RELOAD_COOLDOWN_MS) {
      window.sessionStorage.setItem(CHUNK_RELOAD_SESSION_KEY, String(now));
      window.location.reload();
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * Învăluie `React.lazy` cu protecție la erori de tip chunk/rețea post-deploy.
 */
export function lazyWithRetry<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>
): React.LazyExoticComponent<T> {
  return React.lazy(async () => {
    try {
      return await factory();
    } catch (error) {
      if (isChunkLoadError(error)) {
        const reloaded = trySafeAppReload();
        if (reloaded) {
          // Păstrează Suspense fallback activ până finalizează reload-ul browserului
          return new Promise<never>(() => {});
        }
      }
      throw error;
    }
  });
}

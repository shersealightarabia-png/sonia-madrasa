export interface SoniaBackendHealth {
  available: boolean;
  geminiConfigured: boolean;
  liveConfigured: boolean;
}

export const SHARED_BACKEND_ORIGIN =
  'https://ais-pre-m3znfhs3i2gyf4fj756vny-1014985027099.europe-west2.run.app';
export const SHARED_BACKEND_WSS =
  'wss://ais-pre-m3znfhs3i2gyf4fj756vny-1014985027099.europe-west2.run.app';

/**
 * Resolves the active backend server URL.
 * When running on Firebase Hosting (e.g. gen-lang-client-0290388268.web.app or firebaseapp.com)
 * or any client origin without server.ts, routes all voice and API requests to the shared backend server!
 */
export function resolveBackendBaseUrl(): string {
  if (typeof window === 'undefined') return SHARED_BACKEND_ORIGIN;
  const host = window.location.hostname.toLowerCase();
  if (host.includes('web.app') || host.includes('firebaseapp.com') || host.includes('github.io')) {
    return SHARED_BACKEND_ORIGIN;
  }
  return window.location.origin;
}

/**
 * Resolves the WebSocket URL for live full-duplex session with Kore.
 */
export function resolveLiveWsUrl(subjectId: string, studentName: string): string {
  const base = resolveBackendBaseUrl();
  const wsProto = base.startsWith('https:') ? 'wss:' : 'ws:';
  const wsHost = base.replace(/^https?:\/\//, '');
  return `${wsProto}//${wsHost}/api/live-sonia?subjectId=${encodeURIComponent(
    subjectId
  )}&studentName=${encodeURIComponent(studentName)}`;
}

let cachedHealth: SoniaBackendHealth | null = null;
let cachedAt = 0;
const HEALTH_CACHE_MS = 60_000;

/**
 * Safely probes GET /api/sonia-health with strict content-type checking.
 * On static Firebase Hosting, queries the shared backend server directly via CORS!
 */
export async function probeSoniaBackend(
  baseUrl = resolveBackendBaseUrl(),
  timeoutMs = 3500,
  forceRefresh = false
): Promise<SoniaBackendHealth> {
  const now = Date.now();
  if (!forceRefresh && cachedHealth && now - cachedAt < HEALTH_CACHE_MS) {
    return cachedHealth;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${baseUrl}/api/sonia-health`, {
      method: 'GET',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!res.ok || !ct.includes('application/json')) {
      const result: SoniaBackendHealth = {
        available: false,
        geminiConfigured: false,
        liveConfigured: false,
      };
      cachedHealth = result;
      cachedAt = now;
      return result;
    }

    const data = await res.json();
    const result: SoniaBackendHealth = {
      available: Boolean(data?.ok),
      geminiConfigured: Boolean(data?.geminiConfigured),
      liveConfigured: Boolean(data?.liveConfigured),
    };
    cachedHealth = result;
    cachedAt = now;
    return result;
  } catch {
    const result: SoniaBackendHealth = {
      available: false,
      geminiConfigured: false,
      liveConfigured: false,
    };
    cachedHealth = result;
    cachedAt = now;
    return result;
  } finally {
    clearTimeout(timer);
  }
}

export function resetSoniaHealthCache(): void {
  cachedHealth = null;
  cachedAt = 0;
}

export interface KoreTtsAudio {
  audioBase64: string;
  mimeType: string;
}

/**
 * Requests natural Egyptian Arabic female voice ("Kore") from server.ts POST /api/sonia-tts.
 */
export async function requestKoreTts(
  text: string,
  signal?: AbortSignal,
  baseUrl = resolveBackendBaseUrl()
): Promise<KoreTtsAudio | null> {
  const clean = text.trim();
  if (!clean) return null;
  try {
    const res = await fetch(`${baseUrl}/api/sonia-tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ text: clean.slice(0, 1100) }),
      signal,
    });
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!res.ok || !ct.includes('application/json')) return null;
    const data = await res.json();
    if (!data?.audioBase64) return null;
    return {
      audioBase64: String(data.audioBase64),
      mimeType: String(data.mimeType || 'audio/wav'),
    };
  } catch {
    return null;
  }
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export function float32ToPcm16Base64(samples: Float32Array): string {
  const pcm = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return bytesToBase64(new Uint8Array(pcm.buffer));
}

export function pcm16Base64ToFloat32(b64: string): Float32Array {
  const bytes = base64ToBytes(b64);
  const int16 = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
  const out = new Float32Array(int16.length);
  for (let i = 0; i < int16.length; i++) {
    out[i] = int16[i] / 0x8000;
  }
  return out;
}

export function playBase64AudioClip(
  audioBase64: string,
  mimeType: string,
  callbacks: { onStart?: () => void; onEnd?: () => void; onError?: () => void }
): { stop: () => void } {
  let stopped = false;
  let audioEl: HTMLAudioElement | null = null;
  let objUrl: string | null = null;

  const cleanup = () => {
    if (audioEl) {
      audioEl.onplay = null;
      audioEl.onended = null;
      audioEl.onerror = null;
      try {
        audioEl.pause();
      } catch {}
      audioEl = null;
    }
    if (objUrl) {
      try {
        URL.revokeObjectURL(objUrl);
      } catch {}
      objUrl = null;
    }
  };

  try {
    const bytes = base64ToBytes(audioBase64);
    const blob = new Blob([bytes.buffer as ArrayBuffer], { type: mimeType || 'audio/wav' });
    objUrl = URL.createObjectURL(blob);
    audioEl = new Audio(objUrl);
    audioEl.onplay = () => {
      if (!stopped) callbacks.onStart?.();
    };
    audioEl.onended = () => {
      cleanup();
      if (!stopped) callbacks.onEnd?.();
    };
    audioEl.onerror = () => {
      cleanup();
      if (!stopped) callbacks.onError?.();
    };
    void audioEl.play().catch(() => {
      cleanup();
      if (!stopped) callbacks.onError?.();
    });
  } catch {
    cleanup();
    callbacks.onError?.();
  }

  return {
    stop() {
      stopped = true;
      cleanup();
    },
  };
}

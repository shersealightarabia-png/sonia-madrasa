export type CallStatus = 'listening' | 'speaking' | 'break' | 'denied' | 'unsupported' | 'starting';

export interface RecognitionInstanceLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((ev: any) => void) | null;
  onerror: ((ev: any) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort?: () => void;
}

export interface HandsFreeControllerOptions {
  createRecognition: (() => RecognitionInstanceLike) | null;
  onTranscript: (finalText: string) => void;
  onInterim?: (interimText: string) => void;
  onStatusChange: (status: CallStatus) => void;
  onPermissionDenied?: (errorCode?: string) => void;
  restartDelayMs?: number;
  afterSpeakDelayMs?: number;
  setTimeoutFn?: (cb: () => void, ms: number) => any;
  clearTimeoutFn?: (handle: any) => void;
}

/**
 * Pure hands-free continuous voice conversation controller (NO mic button needed!).
 * - Starts continuous ar-EG recognition automatically on Classroom open.
 * - Pauses recognition immediately while Sonia speaks so she never hears herself.
 * - Resumes recognition automatically after Sonia finishes speaking.
 * - Auto-restarts in the background on unexpected stop / transient errors.
 * - Stops retrying cleanly only on break, unmount, or explicit mic permission denial.
 */
export function createHandsFreeVoiceController(opts: HandsFreeControllerOptions) {
  const setTimer = opts.setTimeoutFn ?? ((cb, ms) => setTimeout(cb, ms));
  const clearTimer = opts.clearTimeoutFn ?? ((h) => clearTimeout(h));
  const restartDelayMs = opts.restartDelayMs ?? 450;
  const afterSpeakDelayMs = opts.afterSpeakDelayMs ?? 350;

  let active = false;
  let speaking = false;
  let pausedForBreak = false;
  let denied = false;
  let running = false;
  let rec: RecognitionInstanceLike | null = null;
  let restartTimer: any = null;
  let lastFinalText = '';
  let lastFinalAt = 0;

  const clearRestartTimer = () => {
    if (restartTimer !== null) {
      clearTimer(restartTimer);
      restartTimer = null;
    }
  };

  const destroyCurrentRec = () => {
    if (!rec) return;
    const old = rec;
    rec = null;
    old.onstart = null;
    old.onresult = null;
    old.onerror = null;
    old.onend = null;
    try {
      old.abort ? old.abort() : old.stop();
    } catch {
      try {
        old.stop();
      } catch {}
    }
    running = false;
  };

  const scheduleRestart = (delayMs: number) => {
    clearRestartTimer();
    if (!active || speaking || pausedForBreak || denied || !opts.createRecognition) return;
    restartTimer = setTimer(() => {
      restartTimer = null;
      startRecInternal();
    }, delayMs);
  };

  const startRecInternal = () => {
    if (!active || speaking || pausedForBreak || denied) return;
    if (!opts.createRecognition) {
      opts.onStatusChange('unsupported');
      return;
    }
    if (running) return;

    destroyCurrentRec();

    try {
      const instance = opts.createRecognition();
      instance.lang = 'ar-EG';
      instance.continuous = true;
      instance.interimResults = true;
      instance.maxAlternatives = 1;

      instance.onstart = () => {
        if (!active || speaking || pausedForBreak || denied) {
          destroyCurrentRec();
          return;
        }
        running = true;
        opts.onStatusChange('listening');
      };

      instance.onresult = (event: any) => {
        if (!active || speaking || pausedForBreak) return;
        let interim = '';
        let finalChunk = '';
        const startIdx = typeof event?.resultIndex === 'number' ? event.resultIndex : 0;
        const results = event?.results || [];
        for (let i = startIdx; i < results.length; i++) {
          const item = results[i];
          const text = String(item?.[0]?.transcript || '').trim();
          if (!text) continue;
          if (item.isFinal) {
            finalChunk += (finalChunk ? ' ' : '') + text;
          } else {
            interim += (interim ? ' ' : '') + text;
          }
        }
        if (interim && opts.onInterim) opts.onInterim(interim);
        if (finalChunk) {
          const now = Date.now();
          if (finalChunk === lastFinalText && now - lastFinalAt < 1800) {
            return; // ignore duplicate rapid trigger
          }
          lastFinalText = finalChunk;
          lastFinalAt = now;
          opts.onInterim?.('');
          opts.onTranscript(finalChunk);
        }
      };

      instance.onerror = (ev: any) => {
        const code = String(ev?.error || '');
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          denied = true;
          clearRestartTimer();
          destroyCurrentRec();
          opts.onStatusChange('denied');
          opts.onPermissionDenied?.(code);
          return;
        }
        if (code === 'aborted') {
          return;
        }
        // Transient error (no-speech, network, audio-capture): restart quietly in background
        running = false;
        scheduleRestart(code === 'no-speech' ? 250 : restartDelayMs + 250);
      };

      instance.onend = () => {
        running = false;
        rec = null;
        if (active && !speaking && !pausedForBreak && !denied) {
          scheduleRestart(restartDelayMs);
        }
      };

      rec = instance;
      opts.onStatusChange('starting');
      instance.start();
    } catch {
      running = false;
      rec = null;
      scheduleRestart(restartDelayMs + 300);
    }
  };

  return {
    start() {
      active = true;
      denied = false;
      if (!opts.createRecognition) {
        opts.onStatusChange('unsupported');
        return;
      }
      if (pausedForBreak) {
        opts.onStatusChange('break');
        return;
      }
      if (speaking) {
        opts.onStatusChange('speaking');
        return;
      }
      startRecInternal();
    },

    notifyTeacherSpeakingStart() {
      speaking = true;
      clearRestartTimer();
      destroyCurrentRec();
      opts.onInterim?.('');
      opts.onStatusChange('speaking');
    },

    notifyTeacherSpeakingEnd() {
      speaking = false;
      if (!active) return;
      if (pausedForBreak) {
        opts.onStatusChange('break');
        return;
      }
      if (denied) {
        opts.onStatusChange('denied');
        return;
      }
      if (!opts.createRecognition) {
        opts.onStatusChange('unsupported');
        return;
      }
      scheduleRestart(afterSpeakDelayMs);
    },

    setBreak(isBreak: boolean) {
      pausedForBreak = isBreak;
      clearRestartTimer();
      if (isBreak) {
        destroyCurrentRec();
        opts.onInterim?.('');
        opts.onStatusChange('break');
      } else if (active && !speaking && !denied) {
        scheduleRestart(250);
      }
    },

    stop() {
      active = false;
      clearRestartTimer();
      destroyCurrentRec();
    },

    getState() {
      return { active, speaking, pausedForBreak, denied, running };
    },
  };
}

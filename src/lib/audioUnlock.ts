let sharedOutputCtx: AudioContext | null = null;

export function getOrCreateOutputAudioContext(): AudioContext {
  if (!sharedOutputCtx || sharedOutputCtx.state === 'closed') {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    sharedOutputCtx = new AudioCtx({ sampleRate: 24000 });
  }
  return sharedOutputCtx;
}

export async function unlockAudioPlayback(): Promise<boolean> {
  try {
    const ctx = getOrCreateOutputAudioContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    // Play a 1-sample silent buffer to satisfy strict iOS/Android autoplay policies
    const buf = ctx.createBuffer(1, 1, ctx.sampleRate);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.start(0);
    return ctx.state === 'running';
  } catch {
    return false;
  }
}

export function isAudioContextRunning(): boolean {
  return Boolean(sharedOutputCtx && sharedOutputCtx.state === 'running');
}

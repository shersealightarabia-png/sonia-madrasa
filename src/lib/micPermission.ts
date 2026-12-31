export interface MicFailureInfo {
  code: string;
  permissionState: string;
  inIframe: boolean;
  policyAllowsMic: boolean | null;
  blockedByFrame: boolean;
  shortMessage: string;
  rawMessage: string;
}

export interface MicAcquireResult {
  stream: MediaStream | null;
  error: MicFailureInfo | null;
}

export function isRunningInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function checkMicPermissionPolicy(): boolean | null {
  if (typeof document === 'undefined') return null;
  const docAny = document as unknown as {
    permissionsPolicy?: { allowsFeature?: (name: string) => boolean };
    featurePolicy?: { allowsFeature?: (name: string) => boolean };
  };
  try {
    if (typeof docAny.permissionsPolicy?.allowsFeature === 'function') {
      return docAny.permissionsPolicy.allowsFeature('microphone');
    }
    if (typeof docAny.featurePolicy?.allowsFeature === 'function') {
      return docAny.featurePolicy.allowsFeature('microphone');
    }
  } catch {
    return null;
  }
  return null;
}

export async function queryBrowserMicPermissionState(): Promise<string> {
  if (typeof navigator === 'undefined' || !navigator.permissions?.query) {
    return 'unknown';
  }
  try {
    const status = await navigator.permissions.query({
      name: 'microphone' as PermissionName,
    });
    return status.state || 'unknown';
  } catch {
    return 'unknown';
  }
}

export async function buildMicFailureInfo(err: unknown): Promise<MicFailureInfo> {
  const errObj = err as { name?: string; message?: string } | null;
  const code = String(errObj?.name || 'UNKNOWN_ERROR');
  const rawMessage = String(errObj?.message || '');
  const inIframe = isRunningInIframe();
  const policyAllowsMic = checkMicPermissionPolicy();
  const permissionState = await queryBrowserMicPermissionState();

  const lowerRaw = rawMessage.toLowerCase();
  const policyBlocked =
    policyAllowsMic === false ||
    lowerRaw.includes('permissions policy') ||
    lowerRaw.includes('feature policy') ||
    lowerRaw.includes('disallowed by') ||
    (inIframe && permissionState === 'granted' && (code === 'NotAllowedError' || code === 'PermissionDeniedError')) ||
    (inIframe && code === 'NotAllowedError' && lowerRaw.includes('permission denied'));

  let shortMessage = '';

  if (policyAllowsMic === false || lowerRaw.includes('permissions policy') || lowerRaw.includes('feature policy')) {
    shortMessage =
      'المعاينة جوه إطار AI Studio قافلة الميكروفون (Permissions Policy) رغم إنك سامح بيه في المتصفح — افتح الحصة في صفحة كاملة بره الإطار عشان المايك يشتغل.';
  } else if (code === 'NotAllowedError' || code === 'PermissionDeniedError' || code === 'not-allowed') {
    if (inIframe && permissionState === 'granted') {
      shortMessage =
        'إذن الميكروفون مسموح في المتصفح فعلاً، لكن إطار المعاينة في AI Studio مانعه — افتح الحصة في صفحة كاملة بره الإطار.';
    } else if (inIframe) {
      shortMessage = `تم رفض إذن الميكروفون (${code}${rawMessage ? `: ${rawMessage}` : ''}) جوه إطار المعاينة — جرب فتح الحصة في صفحة كاملة.`;
    } else {
      shortMessage = `تم رفض إذن الميكروفون من المتصفح أو النظام (${code}${rawMessage ? `: ${rawMessage}` : ''}) — حالة الإذن: ${permissionState}.`;
    }
  } else if (code === 'NotFoundError' || code === 'DevicesNotFoundError') {
    shortMessage = `مفيش ميكروفون متوصل بالجهاز أو المتصفح مش لاقيه (${code}).`;
  } else if (code === 'NotReadableError' || code === 'TrackStartError') {
    shortMessage = `الميكروفون مشغول في تطبيق تاني أو مش قادر يشتغل (${code}${rawMessage ? `: ${rawMessage}` : ''}).`;
  } else if (code === 'SecurityError' || code === 'service-not-allowed') {
    shortMessage = `المتصفح منع الميكروفون لأسباب أمان أو رابط غير آمن (${code}${rawMessage ? `: ${rawMessage}` : ''}).`;
  } else if (code === 'MEDIA_DEVICES_UNAVAILABLE') {
    shortMessage = 'المتصفح الحالي لا يدعم تشغيل الميكروفون (mediaDevices.getUserMedia غير متاح).';
  } else {
    shortMessage = `تعذر تشغيل الميكروفون (${code}${rawMessage ? `: ${rawMessage}` : ''}) — حالة الإذن: ${permissionState}.`;
  }

  return {
    code,
    permissionState,
    inIframe,
    policyAllowsMic,
    blockedByFrame: Boolean(policyBlocked || (inIframe && (code === 'NotAllowedError' || code === 'PermissionDeniedError' || code === 'not-allowed' || code === 'SecurityError'))),
    shortMessage,
    rawMessage,
  };
}

/**
 * Call this synchronously inside the user's click handler when entering Classroom
 * so the browser keeps the active user gesture token for getUserMedia.
 */
export function requestMicStreamOnGesture(): Promise<MicAcquireResult> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return buildMicFailureInfo({
      name: 'MEDIA_DEVICES_UNAVAILABLE',
      message: 'navigator.mediaDevices.getUserMedia is not available',
    }).then((error) => ({ stream: null, error }));
  }

  let rawPromise: Promise<MediaStream>;
  try {
    rawPromise = navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
  } catch (syncErr) {
    return buildMicFailureInfo(syncErr).then((error) => ({ stream: null, error }));
  }

  return rawPromise
    .then((stream) => ({ stream, error: null }))
    .catch(async (err) => ({
      stream: null,
      error: await buildMicFailureInfo(err),
    }));
}

export function stopMediaStreamSafely(stream: MediaStream | null | undefined): void {
  if (!stream) return;
  try {
    for (const track of stream.getTracks()) {
      try {
        track.stop();
      } catch {}
    }
  } catch {}
}

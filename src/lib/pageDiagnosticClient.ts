import { resolveBackendBaseUrl } from './koreVoiceClient';

export interface PageDiagnosticResult {
  ok: boolean;
  pageNumber: number;
  hasTextLayer: boolean;
  textLayerChars: number;
  imageBytes: number;
  imageWidth: number;
  imageHeight: number;
  bodyChars: number;
  questionsCount: number;
  timingMs: Record<string, number>;
  methodChosen: string;
  sampleBody: string;
  error?: string;
}

export async function requestTestPageDiagnostic(params: {
  idToken: string;
  driveAccessToken: string;
  fileId: string;
  driveFileId: string;
  title: string;
  subjectId: string;
  pageNumber?: number;
  baseUrl?: string;
}): Promise<PageDiagnosticResult | null> {
  const baseUrl = params.baseUrl || resolveBackendBaseUrl();
  try {
    const res = await fetch(`${baseUrl}/api/owner/test-page-diagnostic`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${params.idToken}`,
        'X-Drive-Access-Token': params.driveAccessToken,
      },
      body: JSON.stringify({
        fileId: params.fileId,
        driveFileId: params.driveFileId,
        title: params.title,
        subjectId: params.subjectId,
        pageNumber: params.pageNumber ?? 25,
      }),
    });
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('application/json')) return null;
    return await res.json();
  } catch {
    return null;
  }
}

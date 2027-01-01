import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';

if (!getApps().length) {
  initializeApp({
    projectId: process.env.VITE_FIREBASE_PROJECT_ID || 'gen-lang-client-0290388268',
  });
}

export const adminDb = getFirestore();
export const adminAuth = getAuth();

export async function verifyIdToken(token: string) {
  if (!token) throw new Error('No token provided');
  return await adminAuth.verifyIdToken(token);
}

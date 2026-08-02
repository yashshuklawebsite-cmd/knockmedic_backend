import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import config from './index.js';

export const initFirebase = () => {
  if (getApps().length) return;

  initializeApp({
    credential: cert({
      projectId:   config.firebase.projectId,
      clientEmail: config.firebase.clientEmail,
      privateKey:  config.firebase.privateKey,
    }),
  });

  console.log('✅ Firebase Admin initialized');
};

export const adminAuth = () => getAuth();

export default { initFirebase, adminAuth };
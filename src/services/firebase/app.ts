import { initializeApp } from 'firebase/app';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  doc,
  setDoc,
  getDoc,
  connectFirestoreEmulator,
} from 'firebase/firestore';
import { getAuth, connectAuthEmulator } from 'firebase/auth';
import { getFunctions, connectFunctionsEmulator } from 'firebase/functions';
import firebaseConfig from '../../../firebase-applet-config.json';

// Emulatoare Firebase: se activeaza DOAR in modul dev, explicit, prin VITE_USE_EMULATORS=true.
// In productie (build) acest bloc nu se executa niciodata.
export const USING_EMULATORS =
  import.meta.env.DEV && import.meta.env.VITE_USE_EMULATORS === 'true';

// Initialize Firebase App & Services
export const app = initializeApp(firebaseConfig);

const firestoreDatabaseId: string | undefined =
  (firebaseConfig as any).firestoreDatabaseId || undefined;

function createFirestoreInstance() {
  if (!USING_EMULATORS) {
    try {
      const settings = {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      };
      return firestoreDatabaseId
        ? initializeFirestore(app, settings, firestoreDatabaseId)
        : initializeFirestore(app, settings);
    } catch (err) {
      console.warn('[Firebase] Fallback la cache Firestore în memorie:', err);
    }
  }
  return firestoreDatabaseId ? getFirestore(app, firestoreDatabaseId) : getFirestore(app);
}

export const db = createFirestoreInstance();
export const auth = getAuth(app);
export const functions = getFunctions(app, 'europe-west1');

if (USING_EMULATORS) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  connectFunctionsEmulator(functions, '127.0.0.1', 5001);
  console.info('[Firebase] Aplicatia foloseste emulatoarele locale (Auth:9099, Firestore:8080, Functions:5001).');
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData?.map((provider) => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// Expose testing helpers ONLY in local DEV builds (eliminated in production builds)
if (import.meta.env.DEV && typeof window !== 'undefined') {
  const supermanagerHelper = {
    auth,
    db,
    doc,
    setDoc,
    testHackBudget: async () => {
      const user = auth.currentUser;
      if (!user) {
        console.warn('⚠️ Trebuie să fii autentificat în aplicație pentru a rula testul.');
        return 'Neautentificat (Autentifică-te mai întâi în aplicație)';
      }
      try {
        const userDocRef = doc(db, 'users', user.uid);
        const snap = await getDoc(userDocRef);
        const currentBudget = snap.exists() ? (snap.data()?.budget ?? 0) : 0;
        const fakeHackedBudget = currentBudget === 999999999 ? 888888888 : 999999999;

        console.log(`[Test Securitate] Buget existent: €${currentBudget}. Se încearcă modificarea ilegală la €${fakeHackedBudget} pentru UID: ${user.uid}...`);
        await setDoc(userDocRef, { budget: fakeHackedBudget }, { merge: true });
        console.error('❌ EȘEC SECURITATE: Modificarea neautorizată a fost permisă!');
        return 'VULNERABIL: Scriere permisă!';
      } catch (err: any) {
        console.log('✅ SUCCES SECURITATE: Firestore a BLOCAT încercarea de fraudă!');
        console.log('Cod eroare:', err?.code || err?.message);
        return `BLOCAT CU SUCCES (${err?.code || err?.message})`;
      }
    },
    testHackGlobalPlayers: async () => {
      console.log('[Test Securitate] Se încearcă scrierea neautorizată în all_players...');
      try {
        const docRef = doc(db, 'all_players', 'fake_hacked_player');
        await setDoc(docRef, { name: 'Hacked Player', marketValue: 100000000 });
        console.error('❌ EȘEC SECURITATE: Scriere neautorizată permisă!');
        return 'VULNERABIL';
      } catch (err: any) {
        console.log('✅ SUCCES SECURITATE: Firestore a BLOCAT scrierea în all_players!');
        console.log('Cod eroare:', err?.code || err?.message);
        return `BLOCAT CU SUCCES (${err?.code || err?.message})`;
      }
    },
  };

  (window as any).__supermanager = supermanagerHelper;
  (window as any).testHackBudget = supermanagerHelper.testHackBudget;
  (window as any).testHackGlobalPlayers = supermanagerHelper.testHackGlobalPlayers;

  try {
    if (window.parent && window.parent !== window) {
      (window.parent as any).__supermanager = supermanagerHelper;
      (window.parent as any).testHackBudget = supermanagerHelper.testHackBudget;
    }
  } catch {}
  try {
    if (window.top && window.top !== window) {
      (window.top as any).__supermanager = supermanagerHelper;
      (window.top as any).testHackBudget = supermanagerHelper.testHackBudget;
    }
  } catch {}
}

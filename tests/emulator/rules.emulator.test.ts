// Teste end-to-end cu Firebase Auth + Firestore Emulator pe fluxul de utilizator.
// Rulare: `npm run test:emulator` (emulator izolat, nu contacteaza proiectul real).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { initializeApp, deleteApp, FirebaseApp } from 'firebase/app';
import { getAuth, connectAuthEmulator, createUserWithEmailAndPassword, signOut } from 'firebase/auth';
import {
  getFirestore,
  connectFirestoreEmulator,
  doc,
  setDoc,
  getDoc,
  updateDoc,
  terminate,
} from 'firebase/firestore';

let app: FirebaseApp;
const auth = () => getAuth(app);
const db = () => getFirestore(app);

function hostPort(envValue: string | undefined, fallbackHost: string, fallbackPort: number) {
  const [host, port] = (envValue ?? `${fallbackHost}:${fallbackPort}`).split(':');
  return { host, port: Number(port) };
}
const authEmu = hostPort(process.env.FIREBASE_AUTH_EMULATOR_HOST, '127.0.0.1', 9099);
const fsEmu = hostPort(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1', 8080);

async function expectDenied(promise: Promise<unknown>, message: string) {
  await assert.rejects(promise, (err: any) => {
    assert.equal(err?.code, 'permission-denied', `${message} (cod primit: ${err?.code})`);
    return true;
  });
}

describe('Flux Auth + Firestore pe emulator', () => {
  before(() => {
    app = initializeApp({ projectId: 'demo-supermanager-test', apiKey: 'fake-api-key-emulator' }, `emu-${Date.now()}`);
    connectAuthEmulator(auth(), `http://${authEmu.host}:${authEmu.port}`, { disableWarnings: true });
    connectFirestoreEmulator(db(), fsEmu.host, fsEmu.port);
  });

  after(async () => {
    await terminate(db());
    await deleteApp(app);
  });

  test('POZITIV: utilizatorul isi creeaza si isi actualizeaza propriul profil', async () => {
    const cred = await createUserWithEmailAndPassword(auth(), `a${Date.now()}@test.ro`, 'Parola123!');
    const ref = doc(db(), 'users', cred.user.uid);
    await setDoc(ref, {
      id: cred.user.uid,
      email: cred.user.email,
      name: 'Manager Test',
      teamName: 'Steaua Test FC',
    });
    await updateDoc(ref, { teamName: 'Campioana FC' });
    const snap = await getDoc(ref);
    assert.equal(snap.exists(), true);
    assert.equal(snap.data()?.teamName, 'Campioana FC');
    await signOut(auth());
  });

  test('NEGATIV: utilizatorul NU poate crea document cu buget', async () => {
    const cred = await createUserWithEmailAndPassword(auth(), `b${Date.now()}@test.ro`, 'Parola123!');
    await expectDenied(
      setDoc(doc(db(), 'users', cred.user.uid), {
        id: cred.user.uid,
        name: 'Hacker',
        budget: 999999999,
      }),
      'crearea cu buget trebuie blocata'
    );
    await signOut(auth());
  });

  test('NEGATIV: utilizatorul NU isi poate adauga sau modifica bugetul la update', async () => {
    const cred = await createUserWithEmailAndPassword(auth(), `c${Date.now()}@test.ro`, 'Parola123!');
    const ref = doc(db(), 'users', cred.user.uid);
    await setDoc(ref, { id: cred.user.uid, name: 'Manager', teamName: 'FC Test' });
    await expectDenied(updateDoc(ref, { budget: 999999999 }), 'modificarea bugetului trebuie blocata');
    await signOut(auth());
  });

  test('NEGATIV: utilizatorul NU poate citi documentul altui utilizator', async () => {
    const owner = await createUserWithEmailAndPassword(auth(), `d${Date.now()}@test.ro`, 'Parola123!');
    await setDoc(doc(db(), 'users', owner.user.uid), {
      id: owner.user.uid,
      name: 'Proprietar',
      teamName: 'Proprietar FC',
    });
    await signOut(auth());

    await createUserWithEmailAndPassword(auth(), `e${Date.now()}@test.ro`, 'Parola123!');
    await expectDenied(
      getDoc(doc(db(), 'users', owner.user.uid)),
      'citirea documentului altui utilizator trebuie blocata'
    );
    await signOut(auth());
  });

  test('NEGATIV: utilizator neautentificat NU poate scrie in all_players', async () => {
    await expectDenied(
      setDoc(doc(db(), 'all_players', 'jucator_fals'), { name: 'Fals', marketValue: 100000000 }),
      'scrierea neautentificata in all_players trebuie blocata'
    );
  });
});

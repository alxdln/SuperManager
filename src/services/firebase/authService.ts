import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  updatePassword,
  updateEmail,
  reauthenticateWithCredential,
  EmailAuthProvider,
  GoogleAuthProvider,
  OAuthProvider,
  signInWithPopup,
  sendPasswordResetEmail,
} from 'firebase/auth';
import { doc, getDoc, setDoc, updateDoc, collection, getDocs } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { auth, db, functions, handleFirestoreError, OperationType } from './app';
import { UserMembership } from '../../types/football';

export function getFirebaseAuthErrorMessage(error: any): string {
  const code = error?.code || '';
  switch (code) {
    case 'auth/email-already-in-use':
      return 'Această adresă de email este deja asociată unui cont existent.';
    case 'auth/invalid-email':
      return 'Adresa de email introdusă nu este validă.';
    case 'auth/weak-password':
      return 'Parola este prea slabă. Alege o parolă de minim 8 caractere.';
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
    case 'auth/user-not-found':
      return 'Emailul sau parola introdusă este incorectă.';
    case 'auth/user-disabled':
      return 'Acest cont de utilizator a fost suspendat sau dezactivat.';
    case 'auth/too-many-requests':
      return 'Prea multe încercări eșuate. Te rugăm să încerci din nou peste câteva minute.';
    case 'auth/requires-recent-login':
      return 'Pentru securitate, sesiunea ta a expirat. Te rugăm să te reconectezi înainte de a schimba parola.';
    case 'auth/popup-closed-by-user':
      return 'Fereastra de autentificare a fost închisă înainte de finalizare.';
    case 'auth/network-request-failed':
      return 'Eroare de conexiune la serverul de autentificare.';
    default:
      return error?.message || 'A apărut o eroare la autentificare.';
  }
}

export interface StoredUserAccount {
  id: string; // Firebase Auth UID
  email: string;
  name: string;
  teamName: string;
  avatar: string;
  favoriteClubId?: string;
  budget: number;
  leagueId?: string;
  leagueName?: string;
  leagueCode?: string;
  leagueStatus?: 'none' | 'pending_approval' | 'active';
  starterPackClaimed?: boolean;
  membership?: UserMembership;
  fanCoins?: number;
  checkinsCount?: number;
  shortlistPlayerIds?: string[];
  createdAt: string;
}

/**
 * Creeaza sau actualizeaza DOAR campurile de profil permise clientului in `users/{uid}`.
 * - La creare: `id`, `email`, `name`, `teamName`, `avatar`, `favoriteClubId`, `createdAt`
 * - La actualizare: doar `name`, `teamName`, `avatar`, `favoriteClubId`
 * Campurile protejate (`budget`, `membership`, `leagueId`, `starterPackClaimed`, etc.) sunt scrise
 * exclusiv prin Cloud Functions.
 */
export async function saveFirestoreUserAccount(account: StoredUserAccount): Promise<boolean> {
  const accountId = account.id;
  if (!accountId) return false;

  try {
    const docRef = doc(db, 'users', accountId);
    const existingSnap = await getDoc(docRef);

    if (!existingSnap.exists()) {
      const createPayload: Record<string, string> = {
        id: accountId,
        email: (account.email || '').trim().toLowerCase(),
        name: (account.name || 'Manager SuperLiga').trim(),
        teamName: (account.teamName || 'Clubul Meu FC').trim(),
        avatar:
          account.avatar ||
          `https://ui-avatars.com/api/?name=${encodeURIComponent(account.name || 'Manager')}&background=05df72&color=0b0e14&bold=true`,
        favoriteClubId: account.favoriteClubId || 'c_fcsb',
        createdAt: account.createdAt || new Date().toISOString(),
      };
      await setDoc(docRef, createPayload);
      return true;
    }

    const existingData = existingSnap.data() as Partial<StoredUserAccount>;
    const updatePatch: Record<string, string> = {};
    if (account.name !== undefined && account.name !== existingData.name) {
      updatePatch.name = account.name;
    }
    if (account.teamName !== undefined && account.teamName !== existingData.teamName) {
      updatePatch.teamName = account.teamName;
    }
    if (account.avatar !== undefined && account.avatar !== existingData.avatar) {
      updatePatch.avatar = account.avatar;
    }
    if (account.favoriteClubId !== undefined && account.favoriteClubId !== existingData.favoriteClubId) {
      updatePatch.favoriteClubId = account.favoriteClubId;
    }

    if (Object.keys(updatePatch).length > 0) {
      await updateDoc(docRef, updatePatch);
    }
    return true;
  } catch (err: any) {
    console.error('[AuthService] Eroare la salvarea profilului în Firestore:', err);
    if (err?.code === 'permission-denied' || String(err).includes('permission')) {
      handleFirestoreError(err, OperationType.WRITE, `users/${accountId}`);
    }
    return false;
  }
}

const inFlightInitByUid = new Map<string, Promise<StoredUserAccount>>();

/**
 * Apeleaza Cloud Function `initializeUserAccount` pentru initializarea pe server a campurilor
 * protejate (`budget`, `membership`, `starterPackClaimed`, `leagueStatus`).
 * Deduplica apelurile paralele pentru acelasi UID (ex: registerWithEmailPassword + onAuthStateChanged).
 */
export async function initializeUserAccountServer(params?: {
  name?: string;
  teamName?: string;
  avatar?: string;
  favoriteClubId?: string;
  email?: string;
}): Promise<StoredUserAccount> {
  const uid = auth.currentUser?.uid;
  if (uid && inFlightInitByUid.has(uid)) {
    return inFlightInitByUid.get(uid)!;
  }

  const callable = httpsCallable<
    {
      name?: string;
      teamName?: string;
      avatar?: string;
      favoriteClubId?: string;
      email?: string;
    },
    { ok: boolean; alreadyInitialized: boolean; user: StoredUserAccount }
  >(functions, 'initializeUserAccount', { timeout: 60_000 });

  const promise = callable(params || {})
    .then((response) => response.data.user)
    .finally(() => {
      if (uid) {
        inFlightInitByUid.delete(uid);
      }
    });

  if (uid) {
    inFlightInitByUid.set(uid, promise);
  }
  return promise;
}

export async function getFirestoreUser(uid: string): Promise<StoredUserAccount | null> {
  try {
    const docRef = doc(db, 'users', uid);
    const snap = await getDoc(docRef);
    if (snap && snap.exists()) {
      const data = snap.data() as StoredUserAccount;
      return { ...data, id: snap.id };
    }
    return null;
  } catch (err: any) {
    console.error('[AuthService] Eroare la citirea profilului din Firestore:', err);
    if (err?.code === 'permission-denied' || String(err).includes('permission')) {
      handleFirestoreError(err, OperationType.GET, `users/${uid}`);
    }
    return null;
  }
}

export async function findFirestoreUser(email: string): Promise<StoredUserAccount | null> {
  const normEmail = email.trim().toLowerCase();

  // Daca utilizatorul curent cauta propriul cont, citim direct `users/{uid}` (permis de reguli)
  if (auth.currentUser && auth.currentUser.email?.trim().toLowerCase() === normEmail) {
    return getFirestoreUser(auth.currentUser.uid);
  }

  try {
    const colRef = collection(db, 'users');
    const snapshot = await getDocs(colRef);
    let found: StoredUserAccount | null = null;
    snapshot.forEach((d: any) => {
      const data = d.data() as StoredUserAccount;
      if (data && data.email && data.email.trim().toLowerCase() === normEmail) {
        found = { ...data, id: data.id || d.id };
      }
    });
    return found;
  } catch (err: any) {
    console.warn('[AuthService] Căutarea globală în colecția users este permisă doar administratorilor:', err);
    return null;
  }
}

export async function updateFirestoreUserAccount(
  account: StoredUserAccount,
  _previousEmail?: string
): Promise<boolean> {
  return saveFirestoreUserAccount(account);
}

export async function registerWithEmailPassword(
  email: string,
  pass: string,
  name: string,
  teamName: string
): Promise<{ success: boolean; user?: StoredUserAccount; error?: string }> {
  if (pass.length < 8) {
    return { success: false, error: 'Parola trebuie să conțină cel puțin 8 caractere.' };
  }
  try {
    const cleanEmail = email.trim().toLowerCase();
    const cleanName = name.trim() || 'Manager SuperLiga';
    const cleanTeamName = teamName.trim() || `${cleanName} FC`;
    const userCredential = await createUserWithEmailAndPassword(auth, cleanEmail, pass);
    const defaultAvatar = `https://ui-avatars.com/api/?name=${encodeURIComponent(cleanName)}&background=05df72&color=0b0e14&bold=true`;

    // Cloud Function initializeaza atomic toate campurile profilului si cele protejate (budget, membership, starterPackClaimed)
    const initializedUser = await initializeUserAccountServer({
      email: cleanEmail,
      name: cleanName,
      teamName: cleanTeamName,
      avatar: defaultAvatar,
      favoriteClubId: 'c_fcsb',
    });

    return { success: true, user: initializedUser };
  } catch (err: any) {
    console.error('[AuthService] Eroare la înregistrarea contului:', err);
    return { success: false, error: getFirebaseAuthErrorMessage(err) };
  }
}

export async function loginWithEmailPassword(
  email: string,
  pass: string
): Promise<{ success: boolean; user?: StoredUserAccount; error?: string }> {
  if (pass.length < 8) {
    return { success: false, error: 'Parola trebuie să conțină cel puțin 8 caractere.' };
  }
  try {
    const userCredential = await signInWithEmailAndPassword(auth, email.trim().toLowerCase(), pass);
    const fbUser = userCredential.user;
    const cleanEmail = fbUser.email?.toLowerCase() || email.trim().toLowerCase();

    let account = await getFirestoreUser(fbUser.uid);

    if (!account || typeof account.budget !== 'number') {
      const fallbackName = account?.name || fbUser.displayName || 'Manager SuperLiga';
      const fallbackTeam = account?.teamName || `${fallbackName} FC`;
      const fallbackAvatar =
        account?.avatar ||
        fbUser.photoURL ||
        `https://ui-avatars.com/api/?name=${encodeURIComponent(fallbackName)}&background=05df72&color=0b0e14&bold=true`;

      if (!account) {
        await saveFirestoreUserAccount({
          id: fbUser.uid,
          email: cleanEmail,
          name: fallbackName,
          teamName: fallbackTeam,
          avatar: fallbackAvatar,
          favoriteClubId: 'c_fcsb',
          budget: 5000000,
          createdAt: new Date().toISOString(),
        });
      }

      account = await initializeUserAccountServer({
        email: cleanEmail,
        name: fallbackName,
        teamName: fallbackTeam,
        avatar: fallbackAvatar,
      });
    }

    return { success: true, user: account };
  } catch (err: any) {
    console.error('[AuthService] Eroare la autentificare:', err);
    return { success: false, error: getFirebaseAuthErrorMessage(err) };
  }
}

export async function logoutUser(): Promise<void> {
  await signOut(auth);
}

export async function changeUserPassword(
  oldPassword: string,
  newPassword: string
): Promise<{ success: boolean; message: string }> {
  if (!auth.currentUser || !auth.currentUser.email) {
    return { success: false, message: 'Nu ești conectat în contul de utilizator.' };
  }
  if (newPassword.length < 8) {
    return { success: false, message: 'Noua parolă trebuie să conțină cel puțin 8 caractere.' };
  }
  try {
    const credential = EmailAuthProvider.credential(auth.currentUser.email, oldPassword);
    await reauthenticateWithCredential(auth.currentUser, credential);
    await updatePassword(auth.currentUser, newPassword);
    return { success: true, message: 'Parola ta a fost actualizată cu succes!' };
  } catch (err: any) {
    console.error('[AuthService] Eroare la schimbarea parolei:', err);
    return { success: false, message: getFirebaseAuthErrorMessage(err) };
  }
}

export async function changeUserEmail(
  currentPassword: string,
  newEmail: string
): Promise<{ success: boolean; message: string; email?: string }> {
  if (!auth.currentUser || !auth.currentUser.email) {
    return { success: false, message: 'Nu ești conectat în contul de utilizator.' };
  }
  const normalizedEmail = newEmail.trim().toLowerCase();
  if (!normalizedEmail || !normalizedEmail.includes('@')) {
    return { success: false, message: 'Te rugăm să introduci o adresă de email validă.' };
  }
  if (normalizedEmail === auth.currentUser.email.toLowerCase()) {
    return { success: false, message: 'Noua adresă de email este identică cu cea curentă.' };
  }
  try {
    const credential = EmailAuthProvider.credential(auth.currentUser.email, currentPassword);
    await reauthenticateWithCredential(auth.currentUser, credential);
    await updateEmail(auth.currentUser, normalizedEmail);
    await updateDoc(doc(db, 'users', auth.currentUser.uid), { email: normalizedEmail });
    return { success: true, message: 'Adresa de email a fost actualizată cu succes!', email: normalizedEmail };
  } catch (err: any) {
    console.error('[AuthService] Eroare la schimbarea emailului:', err);
    return { success: false, message: getFirebaseAuthErrorMessage(err) };
  }
}

export async function sendPasswordResetLink(email: string): Promise<{ success: boolean; message: string }> {
  if (!email || !email.includes('@')) {
    return { success: false, message: 'Te rugăm să introduci o adresă de email validă.' };
  }
  try {
    await sendPasswordResetEmail(auth, email.trim().toLowerCase());
    return {
      success: true,
      message: `Un email de resetare a parolei a fost expediat către ${email}. Verifică și folderul Spam.`,
    };
  } catch (err: any) {
    console.error('[AuthService] Eroare la resetarea parolei:', err);
    return { success: false, message: getFirebaseAuthErrorMessage(err) };
  }
}

export async function signInWithGooglePopup(): Promise<{ success: boolean; user?: StoredUserAccount; error?: string }> {
  try {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    const result = await signInWithPopup(auth, provider);
    const fbUser = result.user;
    const email = fbUser.email?.toLowerCase() || '';
    const name = fbUser.displayName || 'Manager Google';
    const avatar =
      fbUser.photoURL ||
      `https://ui-avatars.com/api/?name=${encodeURIComponent(name)}&background=05df72&color=0b0e14&bold=true`;

    let existing = await getFirestoreUser(fbUser.uid);
    if (!existing) {
      await saveFirestoreUserAccount({
        id: fbUser.uid,
        email,
        name,
        teamName: `${name} FC`,
        avatar,
        favoriteClubId: 'c_fcsb',
        budget: 5000000,
        createdAt: new Date().toISOString(),
      });
    }
    existing = await initializeUserAccountServer({
      email,
      name,
      teamName: existing?.teamName || `${name} FC`,
      avatar: existing?.avatar || avatar,
    });
    return { success: true, user: existing };
  } catch (err: unknown) {
    const errMessage = getFirebaseAuthErrorMessage(err);
    console.warn('Firebase signInWithPopup error:', errMessage);
    return { success: false, error: errMessage };
  }
}

export async function signInWithApplePopup(): Promise<{ success: boolean; user?: StoredUserAccount; error?: string }> {
  try {
    const provider = new OAuthProvider('apple.com');
    provider.addScope('email');
    provider.addScope('name');
    const result = await signInWithPopup(auth, provider);
    const fbUser = result.user;
    const email = fbUser.email?.toLowerCase() || '';
    const name = fbUser.displayName || 'Manager Apple';
    const avatar =
      fbUser.photoURL ||
      `https://ui-avatars.com/api/?name=${encodeURIComponent(name)}&background=05df72&color=0b0e14&bold=true`;

    let existing = await getFirestoreUser(fbUser.uid);
    if (!existing) {
      await saveFirestoreUserAccount({
        id: fbUser.uid,
        email,
        name,
        teamName: `${name} FC`,
        avatar,
        favoriteClubId: 'c_fcsb',
        budget: 5000000,
        createdAt: new Date().toISOString(),
      });
    }
    existing = await initializeUserAccountServer({
      email,
      name,
      teamName: existing?.teamName || `${name} FC`,
      avatar: existing?.avatar || avatar,
    });
    return { success: true, user: existing };
  } catch (err: unknown) {
    const errMessage = getFirebaseAuthErrorMessage(err);
    console.warn('Firebase Apple signInWithPopup error:', errMessage);
    return { success: false, error: errMessage };
  }
}

export async function checkIfUserIsAdmin(uid?: string | null): Promise<boolean> {
  const targetUid = uid || auth.currentUser?.uid;
  if (!targetUid) return false;
  try {
    const adminDocRef = doc(db, 'admins', targetUid);
    const snap = await getDoc(adminDocRef);
    return snap.exists();
  } catch (err) {
    console.warn('Verificare rol administrator (admins/{uid}):', err);
    return false;
  }
}

// Fetch all registered managers/users across Firestore (pentru panoul Admin)
export async function getAllFirestoreUsers(): Promise<StoredUserAccount[]> {
  const usersById = new Map<string, StoredUserAccount>();

  try {
    const colRef = collection(db, 'users');
    const snapshot = await getDocs(colRef);
    snapshot.forEach((d: any) => {
      const data = d.data() as StoredUserAccount;
      if (data && (data.email || data.id || d.id)) {
        const normEmail = typeof data.email === 'string' ? data.email.trim().toLowerCase() : '';
        const userId = data.id || d.id;
        usersById.set(userId, { ...data, id: userId, email: normEmail });
      }
    });
  } catch (err: any) {
    console.warn('[AuthService] Citirea tuturor conturilor este permisă doar administratorilor:', err);
  }

  return Array.from(usersById.values());
}

export async function updateUserProfileOnServer(params: {
  avatar?: string;
  name?: string;
  teamName?: string;
}): Promise<{ ok: boolean; avatar?: string; name?: string; teamName?: string }> {
  const callable = httpsCallable<
    { avatar?: string; name?: string; teamName?: string },
    { ok: boolean; avatar: string; name: string; teamName: string }
  >(functions, 'updateUserProfileServer');
  const response = await callable(params);
  return response.data;
}

export async function deleteFirestoreUserAccount(userId: string, _email: string): Promise<boolean> {
  const callable = httpsCallable<
    { targetUserId: string },
    { success: boolean; deletedUserId: string }
  >(functions, 'deleteUserAccountAdmin');
  const response = await callable({ targetUserId: userId });
  if (!response.data?.success) {
    throw new Error('Ștergerea contului pe server nu a reușit.');
  }
  return true;
}

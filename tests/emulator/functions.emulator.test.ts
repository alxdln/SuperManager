import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { initializeApp, deleteApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  type Auth,
} from 'firebase/auth';
import {
  getFirestore,
  connectFirestoreEmulator,
  doc,
  setDoc,
  getDoc,
  collection,
  query,
  where,
  getDocs,
  type Firestore,
} from 'firebase/firestore';
import {
  getFunctions,
  connectFunctionsEmulator,
  httpsCallable,
  type Functions,
} from 'firebase/functions';

const PROJECT_ID = 'demo-supermanager-test';
const AUTH_PORT = 9199;
const FIRESTORE_PORT = 8180;
const FUNCTIONS_PORT = 5101;

interface PingServerResponse {
  ok: boolean;
  region: string;
  runtime: string;
  uid: string | null;
  echo: string | null;
  timestamp: number;
}

describe('Cloud Functions (Gen 2) Emulator Integration Tests', () => {
  let clientApp: FirebaseApp;
  let clientAuth: Auth;
  let clientDb: Firestore;
  let clientFunctions: Functions;

  const emailA = `manager-a-${Date.now()}@supermanager.ro`;
  const emailB = `manager-b-${Date.now()}@supermanager.ro`;
  const emailC = `manager-c-${Date.now()}@supermanager.ro`;
  const pass = 'ParolaTest123!';

  let uidA = '';
  let uidB = '';
  let uidC = '';
  let createdLeagueId = '';
  let createdLeagueCode = '';

  const grantAdminRole = async (uid: string, email = 'admin@supermanager.ro') => {
    const res = await fetch(
      `http://127.0.0.1:${FIRESTORE_PORT}/v1/projects/${PROJECT_ID}/databases/(default)/documents/admins/${uid}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer owner',
        },
        body: JSON.stringify({
          fields: {
            email: { stringValue: email },
          },
        }),
      }
    );
    assert.equal(res.ok, true);
  };

  const seedSeasonGameweek = async (currentGameweek: number | null) => {
    const url = `http://127.0.0.1:${FIRESTORE_PORT}/v1/projects/${PROJECT_ID}/databases/(default)/documents/app_settings/season`;
    if (currentGameweek === null) {
      const delRes = await fetch(url, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer owner' },
      });
      assert.ok(delRes.ok || delRes.status === 404);
      return;
    }
    const patchRes = await fetch(url, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer owner',
      },
      body: JSON.stringify({
        fields: {
          currentGameweek: { integerValue: String(currentGameweek) },
        },
      }),
    });
    assert.equal(patchRes.ok, true);
  };

  const seedMasterPlayersRest = async (
    playersList: Array<{
      id: string;
      position: 'GK' | 'DEF' | 'MID' | 'FWD';
      clubId?: string;
      marketValue?: number;
      name?: string;
      sportmonksId?: number;
      collectionName?: 'all_players' | 'custom_players';
    }>
  ) => {
    const baseDocUrl = `http://127.0.0.1:${FIRESTORE_PORT}/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
    const ownerHeaders = {
      'Content-Type': 'application/json',
      Authorization: 'Bearer owner',
    };
    await Promise.all(
      playersList.map(async (p) => {
        const col = p.collectionName || 'all_players';
        const fields: Record<string, any> = {
          id: { stringValue: p.id },
          name: { stringValue: p.name || `Player ${p.id}` },
          clubId: { stringValue: p.clubId || 'corvinul' },
          position: { stringValue: p.position },
          marketValue: { integerValue: String(p.marketValue ?? 1_000_000) },
          pointsTotal: { integerValue: '0' },
          pointsMatchday: { integerValue: '0' },
        };
        if (typeof p.sportmonksId === 'number') {
          fields.sportmonksId = { integerValue: String(p.sportmonksId) };
        }
        const res = await fetch(`${baseDocUrl}/${col}/${p.id}`, {
          method: 'PATCH',
          headers: ownerHeaders,
          body: JSON.stringify({ fields }),
        });
        assert.equal(res.ok, true, `Nu s-a putut popula jucătorul ${p.id} în ${col}`);
      })
    );
  };

  const buildStandard14Players = (prefix = 'p_') => [
    { id: `${prefix}gk1`, position: 'GK' as const },
    { id: `${prefix}d1`, position: 'DEF' as const },
    { id: `${prefix}d2`, position: 'DEF' as const },
    { id: `${prefix}d3`, position: 'DEF' as const },
    { id: `${prefix}d4`, position: 'DEF' as const },
    { id: `${prefix}m1`, position: 'MID' as const },
    { id: `${prefix}m2`, position: 'MID' as const },
    { id: `${prefix}m3`, position: 'MID' as const },
    { id: `${prefix}m4`, position: 'MID' as const },
    {
      id: prefix === 'p_' ? 'p_fabry' : `${prefix}f1`,
      position: 'FWD' as const,
      clubId: 'corvinul',
      name: 'Andrej Fabry',
      ...(prefix === 'p_' ? { sportmonksId: 9001 } : {}),
    },
    { id: `${prefix}f2`, position: 'FWD' as const },
    { id: `${prefix}gk2`, position: 'GK' as const },
    { id: `${prefix}b1`, position: 'DEF' as const },
    {
      id: prefix === 'p_a_' ? 'p_a_star_for_sale' : `${prefix}b2`,
      position: 'MID' as const,
    },
  ];

  const seedManagerSquadWithOwnershipRest = async (params: {
    leagueId: string;
    uid: string;
    formation: string;
    startingSlots: Record<string, string | null>;
    benchPlayerIds?: string[];
    captainPlayerId?: string | null;
    squadValue?: number;
    clearLeagueOwnershipFirst?: boolean;
  }) => {
    const baseDocUrl = `http://127.0.0.1:${FIRESTORE_PORT}/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
    const ownerHeaders = {
      'Content-Type': 'application/json',
      Authorization: 'Bearer owner',
    };

    if (params.clearLeagueOwnershipFirst) {
      const listRes = await fetch(`${baseDocUrl}/leagues/${params.leagueId}/owned_players?pageSize=300`, {
        headers: { Authorization: 'Bearer owner' },
      });
      if (listRes.ok) {
        const listJson: any = await listRes.json();
        const docs = Array.isArray(listJson.documents) ? listJson.documents : [];
        await Promise.all(
          docs.map((d: any) =>
            fetch(`http://127.0.0.1:${FIRESTORE_PORT}/v1/${d.name}`, {
              method: 'DELETE',
              headers: { Authorization: 'Bearer owner' },
            })
          )
        );
      }
    }

    const slotFields: Record<string, any> = {};
    for (const [k, v] of Object.entries(params.startingSlots)) {
      slotFields[k] = v ? { stringValue: v } : { nullValue: null };
    }
    const benchIds = params.benchPlayerIds || [];
    const ownedIds = Array.from(
      new Set([
        ...(Object.values(params.startingSlots).filter(Boolean) as string[]),
        ...benchIds,
      ])
    );

    const squadValue = params.squadValue ?? ownedIds.length * 1_000_000;

    const squadRes = await fetch(`${baseDocUrl}/squads/${params.uid}`, {
      method: 'PATCH',
      headers: ownerHeaders,
      body: JSON.stringify({
        fields: {
          userId: { stringValue: params.uid },
          leagueId: { stringValue: params.leagueId },
          formation: { stringValue: params.formation },
          startingSlots: { mapValue: { fields: slotFields } },
          benchPlayerIds: {
            arrayValue: {
              values: benchIds.map((id) => ({ stringValue: id })),
            },
          },
          captainPlayerId: params.captainPlayerId
            ? { stringValue: params.captainPlayerId }
            : { nullValue: null },
          squadValue: { integerValue: String(squadValue) },
          updatedAt: { stringValue: new Date().toISOString() },
        },
      }),
    });
    assert.equal(squadRes.ok, true);

    await Promise.all([
      fetch(`${baseDocUrl}/users/${params.uid}?updateMask.fieldPaths=starterPackClaimed`, {
        method: 'PATCH',
        headers: ownerHeaders,
        body: JSON.stringify({
          fields: {
            starterPackClaimed: { booleanValue: true },
          },
        }),
      }),
      fetch(
        `${baseDocUrl}/league_members/${params.leagueId}_${params.uid}?updateMask.fieldPaths=formation&updateMask.fieldPaths=squadValue`,
        {
          method: 'PATCH',
          headers: ownerHeaders,
          body: JSON.stringify({
            fields: {
              formation: { stringValue: params.formation },
              squadValue: { integerValue: String(squadValue) },
            },
          }),
        }
      ),
      ...ownedIds.map((pId) =>
        fetch(`${baseDocUrl}/leagues/${params.leagueId}/owned_players/${pId}`, {
          method: 'PATCH',
          headers: ownerHeaders,
          body: JSON.stringify({
            fields: {
              playerId: { stringValue: pId },
              ownerId: { stringValue: params.uid },
              acquiredAt: { stringValue: new Date().toISOString() },
              source: { stringValue: 'test_seed' },
            },
          }),
        })
      ),
      ...ownedIds.map(async (pId) => {
        const listingUrl = `${baseDocUrl}/transfer_market/${params.leagueId}_${pId}`;
        const existingRes = await fetch(listingUrl, {
          headers: { Authorization: 'Bearer owner' },
        });
        if (!existingRes.ok) return;
        const existingJson: any = await existingRes.json();
        if (existingJson?.fields?.isLeagueListing?.booleanValue === true) {
          await fetch(listingUrl, {
            method: 'DELETE',
            headers: { Authorization: 'Bearer owner' },
          });
        }
      }),
    ]);
  };

  before(async () => {
    clientApp = initializeApp(
      {
        projectId: PROJECT_ID,
        apiKey: 'fake-api-key-for-emulator',
        authDomain: `${PROJECT_ID}.firebaseapp.com`,
      },
      'functions-emulator-test-app'
    );
    clientAuth = getAuth(clientApp);
    connectAuthEmulator(clientAuth, `http://127.0.0.1:${AUTH_PORT}`, { disableWarnings: true });

    clientDb = getFirestore(clientApp);
    connectFirestoreEmulator(clientDb, '127.0.0.1', FIRESTORE_PORT);

    clientFunctions = getFunctions(clientApp, 'europe-west1');
    connectFunctionsEmulator(clientFunctions, '127.0.0.1', FUNCTIONS_PORT);

    await seedMasterPlayersRest([
      { id: 'p_tarnovanu', position: 'GK', clubId: 'fcsb', marketValue: 5_000_000, name: 'Ștefan Târnovanu' },
      { id: 'p_olaru', position: 'MID', clubId: 'fcsb', marketValue: 7_400_000, name: 'Darius Olaru' },
      { id: 'p_birligea', position: 'FWD', clubId: 'fcsb', marketValue: 6_000_000, name: 'Daniel Bîrligea' },
      ...buildStandard14Players('p_'),
      ...buildStandard14Players('p_a_'),
      ...buildStandard14Players('p_b_'),
    ]);
  });

  after(async () => {
    await signOut(clientAuth).catch(() => {});
    await deleteApp(clientApp);
  });

  describe('pingServer (health check)', () => {
    it('POZITIV: raspunde la apelul httpsCallable pingServer neautentificat pe Node 24', async () => {
      await signOut(clientAuth);
      const ping = httpsCallable<{ message?: string }, PingServerResponse>(
        clientFunctions,
        'pingServer'
      );
      const result = await ping({ message: 'salut-anonim' });

      assert.equal(result.data.ok, true);
      assert.equal(result.data.region, 'europe-west1');
      assert.match(result.data.runtime, /^v24\./, `Runtime neasteptat: ${result.data.runtime}`);
      assert.equal(result.data.uid, null);
      assert.equal(result.data.echo, 'salut-anonim');
    });

    it('POZITIV: transmite contextul Auth (uid) catre pingServer cand utilizatorul este autentificat', async () => {
      const cred = await createUserWithEmailAndPassword(clientAuth, emailA, pass);
      uidA = cred.user.uid;

      const ping = httpsCallable<{ message?: string }, PingServerResponse>(
        clientFunctions,
        'pingServer'
      );
      const result = await ping({ message: 'salut-autentificat' });

      assert.equal(result.data.ok, true);
      assert.equal(result.data.uid, uidA);
      assert.equal(result.data.echo, 'salut-autentificat');
    });
  });

  describe('initializeUserAccount (inregistrare in 2 pasi)', () => {
    it('NEGATIV: respinge apelul neautentificat', async () => {
      await signOut(clientAuth);
      const initUser = httpsCallable(clientFunctions, 'initializeUserAccount');
      await assert.rejects(
        () => initUser({ name: 'Anonim' }),
        (err: any) => err?.code === 'functions/unauthenticated'
      );
    });

    it('POZITIV: clientul creeaza profilul in users/{uid}, iar functia initializeaza bugetul si membership-ul', async () => {
      await signInWithEmailAndPassword(clientAuth, emailA, pass);

      // Pasul 1: Clientul scrie doar campurile de profil permise de regulile Firestore
      await setDoc(doc(clientDb, 'users', uidA), {
        id: uidA,
        email: emailA,
        name: 'Alex Fondator',
        teamName: 'Steaua Bucuresti FC',
        avatar: 'https://example.com/a.png',
        favoriteClubId: 'c_fcsb',
        createdAt: new Date().toISOString(),
      });

      // Pasul 2: Cloud Function initializeaza campurile protejate
      const initUser = httpsCallable<
        { name?: string; teamName?: string },
        { ok: boolean; alreadyInitialized: boolean; user: any }
      >(clientFunctions, 'initializeUserAccount');

      const res = await initUser({ name: 'Alex Fondator', teamName: 'Steaua Bucuresti FC' });
      assert.equal(res.data.ok, true);
      assert.equal(res.data.alreadyInitialized, false);
      assert.equal(res.data.user.budget, 5_000_000);
      assert.equal(res.data.user.membership, 'gratuit');
      assert.equal(res.data.user.starterPackClaimed, false);
      assert.equal(res.data.user.leagueStatus, 'none');

      // Al doilea apel este idempotent
      const res2 = await initUser({});
      assert.equal(res2.data.alreadyInitialized, true);
      assert.equal(res2.data.user.budget, 5_000_000);
    });
  });

  describe('createLeague & joinLeagueByCode (membrii in Firestore league_members)', () => {
    it('NEGATIV: createLeague respinge nume prea scurt si aplica bugetul fix de 5M', async () => {
      await signInWithEmailAndPassword(clientAuth, emailA, pass);
      const createLeague = httpsCallable<any, any>(clientFunctions, 'createLeague');
      const initUser = httpsCallable<any, any>(clientFunctions, 'initializeUserAccount');

      await assert.rejects(
        () => createLeague({ name: 'X', startingBudget: 5_000_000 }),
        (err: any) => err?.code === 'functions/invalid-argument'
      );

      // Folosim un cont separat pentru testul de buget fix, astfel incat emailA sa ramana fara liga
      const emailBudgetFix = `budget_fix_${Date.now()}@supermanager.ro`;
      await createUserWithEmailAndPassword(clientAuth, emailBudgetFix, pass);
      await initUser({ name: 'Budget Fix Tester', teamName: 'Budget Fix FC' });
      const validRes = await createLeague({ name: 'Liga Buget Fix', startingBudget: 99_000_000 });
      assert.equal(validRes.data.league.budget, 5_000_000);
    });

    it('POZITIV: Utilizatorul A creeaza o liga noua -> scrie in leagues, league_members si users', async () => {
      await signInWithEmailAndPassword(clientAuth, emailA, pass);
      const createLeague = httpsCallable<
        { name: string; startingBudget: number; maxSameClubPlayers: number },
        { ok: boolean; league: any; member: any; user: any }
      >(clientFunctions, 'createLeague');

      const res = await createLeague({
        name: 'Liga Prietenilor Emulator',
        startingBudget: 5_000_000,
        maxSameClubPlayers: 4,
      });

      assert.equal(res.data.ok, true);
      assert.equal(res.data.league.name, 'Liga Prietenilor Emulator');
      assert.equal(res.data.league.budget, 5_000_000);
      assert.equal(res.data.league.maxSameClubPlayers, 4);
      assert.equal(res.data.league.creatorId, uidA);
      assert.match(res.data.league.code, /^SUP-[A-Z0-9]{4}$/);

      createdLeagueId = res.data.league.id;
      createdLeagueCode = res.data.league.code;

      // Verificam documentul din `league_members` in Firestore
      const memberSnap = await getDoc(doc(clientDb, 'league_members', `${createdLeagueId}_${uidA}`));
      assert.equal(memberSnap.exists(), true);
      assert.equal(memberSnap.data()?.userId, uidA);
      assert.equal(memberSnap.data()?.role, 'creator');
      assert.equal(memberSnap.data()?.teamName, 'Steaua Bucuresti FC');

      // Verificam actualizarea `users/{uidA}`
      const userSnap = await getDoc(doc(clientDb, 'users', uidA));
      assert.equal(userSnap.data()?.leagueId, createdLeagueId);
      assert.equal(userSnap.data()?.leagueCode, createdLeagueCode);
      assert.equal(userSnap.data()?.budget, 5_000_000);
      assert.equal(userSnap.data()?.leagueStatus, 'active');
    });

    it('NEGATIV: joinLeagueByCode respinge un cod de liga inexistent', async () => {
      const credB = await createUserWithEmailAndPassword(clientAuth, emailB, pass);
      uidB = credB.user.uid;

      const initUser = httpsCallable(clientFunctions, 'initializeUserAccount');
      await initUser({ name: 'Bogdan Rival', teamName: 'Rapid Giulesti FC' });

      const joinLeague = httpsCallable(clientFunctions, 'joinLeagueByCode');
      await assert.rejects(
        () => joinLeague({ code: 'SUP-9999' }),
        (err: any) => err?.code === 'functions/not-found'
      );
    });

    it('POZITIV: Utilizatorul B se alatura ligii lui A prin cod -> ambii membri sunt in Firestore league_members', async () => {
      await signInWithEmailAndPassword(clientAuth, emailB, pass);

      const joinLeague = httpsCallable<
        { code: string },
        { ok: boolean; isPending: boolean; status: string; league: any; member: any; user: any }
      >(clientFunctions, 'joinLeagueByCode');

      const res = await joinLeague({ code: createdLeagueCode });
      assert.equal(res.data.ok, true);
      assert.equal(res.data.isPending, false);
      assert.equal(res.data.status, 'active');
      assert.equal(res.data.league.id, createdLeagueId);
      assert.equal(res.data.user.budget, 5_000_000);

      // Interogam colectia `league_members` din Firestore (din perspectiva lui B)
      const membersQuery = query(
        collection(clientDb, 'league_members'),
        where('leagueId', '==', createdLeagueId)
      );
      const membersSnap = await getDocs(membersQuery);
      assert.equal(membersSnap.size, 2, 'Trebuie sa existe exact 2 membri in league_members in Firestore');

      const memberIds = membersSnap.docs.map((d) => d.data().userId).sort();
      assert.deepEqual(memberIds, [uidA, uidB].sort());
    });
  });

  describe('respondLeagueJoinRequest, saveStarterSquad & updateLeagueSettingsServer', () => {
    it('POZITIV & NEGATIV: flux cerere cu aprobare (requireApproval: true pe liga) si verificare permisiuni', async () => {
      await signInWithEmailAndPassword(clientAuth, emailA, pass);
      const updateLeagueSettings = httpsCallable<any, any>(
        clientFunctions,
        'updateLeagueSettingsServer'
      );
      await updateLeagueSettings({
        leagueId: createdLeagueId,
        requireApproval: true,
      });

      const credC = await createUserWithEmailAndPassword(clientAuth, emailC, pass);
      uidC = credC.user.uid;

      const initUser = httpsCallable(clientFunctions, 'initializeUserAccount');
      await initUser({ name: 'Cristi Candidat', teamName: 'Universitatea Craiova FC' });

      // C trimite cerere catre liga cu requireApproval: true (determinat strict pe server)
      const joinLeague = httpsCallable<
        { code: string },
        { ok: boolean; isPending: boolean; status: string; requestId: string }
      >(clientFunctions, 'joinLeagueByCode');

      const reqRes = await joinLeague({ code: createdLeagueCode });
      assert.equal(reqRes.data.isPending, true);
      assert.equal(reqRes.data.status, 'pending_approval');
      const requestId = reqRes.data.requestId;

      // NEGATIV: Utilizatorul B (membru obisnuit, nu creator) nu poate aproba cererea lui C
      await signInWithEmailAndPassword(clientAuth, emailB, pass);
      const respondReq = httpsCallable(clientFunctions, 'respondLeagueJoinRequest');
      await assert.rejects(
        () => respondReq({ requestId, decision: 'accepted' }),
        (err: any) => err?.code === 'functions/permission-denied'
      );

      // POZITIV: Utilizatorul A (creatorul ligii) aproba cererea lui C -> serverul genereaza lotul (ignora starterSquad din client)
      await signInWithEmailAndPassword(clientAuth, emailA, pass);
      const approveRes: any = await respondReq({
        requestId,
        decision: 'accepted',
        starterSquad: {
          formation: '4-4-2',
          squadValue: 12_500_000,
          startingLineup: [{ slotLabel: 'GK', playerId: 'p_tarnovanu', isCaptain: true }],
          startingSlots: { gk: 'p_tarnovanu' },
          benchPlayerIds: ['p_olaru'],
          captainPlayerId: 'p_tarnovanu',
        },
      });
      assert.equal(approveRes.data.ok, true);
      assert.equal(approveRes.data.status, 'accepted');

      // Acum liga are 3 membri in `league_members` in Firestore (A, B, C)
      const membersSnap = await getDocs(
        query(collection(clientDb, 'league_members'), where('leagueId', '==', createdLeagueId))
      );
      assert.equal(membersSnap.size, 3);

      // Iar lotul lui C a fost generat pe server in `squads/{uidC}` cu 11 titulari + owned_players
      const squadCSnap = await getDoc(doc(clientDb, 'squads', uidC));
      assert.equal(squadCSnap.exists(), true);
      const squadCIds = Object.values(squadCSnap.data()?.startingSlots || {}).filter(Boolean) as string[];
      assert.equal(squadCIds.length, 11);
      const ownedCSnap = await getDocs(collection(clientDb, 'leagues', createdLeagueId, 'owned_players'));
      assert.equal(ownedCSnap.size, 11);
    });

    it('POZITIV: saveStarterSquad genereaza lotul pe server, marcheaza starterPackClaimed si actualizeaza league_members', async () => {
      await signInWithEmailAndPassword(clientAuth, emailA, pass);
      const saveSquad = httpsCallable(clientFunctions, 'saveStarterSquad');

      const res: any = await saveSquad({});
      assert.equal(res.data.ok, true);
      const starterIds = Object.values(res.data.startingSlots || {}).filter(Boolean) as string[];
      assert.equal(starterIds.length, 11);
      assert.ok(res.data.squadValue > 0);

      const userASnap = await getDoc(doc(clientDb, 'users', uidA));
      assert.equal(userASnap.data()?.starterPackClaimed, true);

      const memberASnap = await getDoc(doc(clientDb, 'league_members', `${createdLeagueId}_${uidA}`));
      assert.equal(memberASnap.data()?.squadValue, res.data.squadValue);
      assert.equal(memberASnap.data()?.formation, res.data.formation);
      assert.equal(memberASnap.data()?.startingLineup.length, 11);

      // Lotul lui A nu se suprapune cu cel al lui C
      const squadCSnap = await getDoc(doc(clientDb, 'squads', uidC));
      const cIds = new Set(Object.values(squadCSnap.data()?.startingSlots || {}).filter(Boolean) as string[]);
      for (const id of starterIds) {
        assert.equal(cIds.has(id), false);
      }
    });

    it('POZITIV & NEGATIV: updateLeagueSettingsServer permite doar creatorului sa modifice setarile ligii', async () => {
      const updateSettings = httpsCallable(clientFunctions, 'updateLeagueSettingsServer');

      // NEGATIV: Utilizatorul B (membru obisnuit) este refuzat
      await signInWithEmailAndPassword(clientAuth, emailB, pass);
      await assert.rejects(
        () => updateSettings({ leagueId: createdLeagueId, name: 'Liga Hacked' }),
        (err: any) => err?.code === 'functions/permission-denied'
      );

      // POZITIV: Utilizatorul A (creator) poate actualiza setarile ligii
      await signInWithEmailAndPassword(clientAuth, emailA, pass);
      const res: any = await updateSettings({
        leagueId: createdLeagueId,
        name: 'Liga Prietenilor Pro 2026',
        maxSquadSize: 18,
      });
      assert.equal(res.data.ok, true);
      assert.equal(res.data.league.name, 'Liga Prietenilor Pro 2026');
      assert.equal(res.data.league.maxSquadSize, 18);
    });
  });

  describe('Piata de Transferuri & Actiuni de Buget (Cloud Functions market.ts)', () => {
    let listingIdOlaru = '';

    it('NEGATIV & POZITIV: createMarketListing valideaza regulile lotului pe server si creeaza listarea determinista in transfer_market', async () => {
      await seedMasterPlayersRest([
        { id: 'p_tarnovanu', position: 'GK', clubId: 'fcsb', marketValue: 3_000_000, name: 'Ștefan Târnovanu' },
        { id: 'p_olaru', position: 'MID', clubId: 'fcsb', marketValue: 2_000_000, name: 'Darius Olaru' },
        { id: 'p_birligea', position: 'FWD', clubId: 'fcsb', marketValue: 2_000_000, name: 'Daniel Bîrligea' },
        { id: 'p_d5', position: 'DEF', clubId: 'cfr', marketValue: 1_000_000 },
      ]);

      // Seed A cu exact 11 jucatori -> lot minim atins -> failed-precondition
      await seedManagerSquadWithOwnershipRest({
        leagueId: createdLeagueId,
        uid: uidA,
        clearLeagueOwnershipFirst: true,
        formation: '4-4-2',
        startingSlots: {
          gk: 'p_tarnovanu',
          lb: 'p_d1',
          lcb: 'p_d2',
          rcb: 'p_d3',
          rb: 'p_d4',
          lm: 'p_m1',
          lcm: 'p_m2',
          rcm: 'p_olaru',
          rm: 'p_m4',
          ls: 'p_birligea',
          rs: 'p_f2',
        },
        benchPlayerIds: [],
        captainPlayerId: 'p_olaru',
        squadValue: 15_000_000,
      });

      await signInWithEmailAndPassword(clientAuth, emailA, pass);
      const createListing = httpsCallable<any, { ok: boolean; listing: any }>(
        clientFunctions,
        'createMarketListing'
      );

      // NEGATIV: lot minim atins (<= 11 jucatori in Firestore)
      await assert.rejects(
        () =>
          createListing({
            playerId: 'p_olaru',
            minAskingPrice: 10_000_000,
          }),
        (err: any) => err?.code === 'functions/failed-precondition'
      );

      // Adaugam jucatori pe bancă lui A (13 jucatori, dar tot 1 GK!) si loturi pentru B și C
      await seedManagerSquadWithOwnershipRest({
        leagueId: createdLeagueId,
        uid: uidA,
        formation: '4-4-2',
        startingSlots: {
          gk: 'p_tarnovanu',
          lb: 'p_d1',
          lcb: 'p_d2',
          rcb: 'p_d3',
          rb: 'p_d4',
          lm: 'p_m1',
          lcm: 'p_m2',
          rcm: 'p_olaru',
          rm: 'p_m4',
          ls: 'p_birligea',
          rs: 'p_f2',
        },
        benchPlayerIds: ['p_b1', 'p_d5'],
        captainPlayerId: 'p_olaru',
        squadValue: 17_000_000,
      });
      await seedManagerSquadWithOwnershipRest({
        leagueId: createdLeagueId,
        uid: uidB,
        formation: '4-4-2',
        startingSlots: {
          gk: 'p_b_gk1',
          lb: 'p_b_d1',
          lcb: 'p_b_d2',
          rcb: 'p_b_d3',
          rb: 'p_b_d4',
          lm: 'p_b_m1',
          lcm: 'p_b_m2',
          rcm: 'p_b_m3',
          rm: 'p_b_m4',
          ls: 'p_b_f1',
          rs: 'p_b_f2',
        },
        benchPlayerIds: [],
        captainPlayerId: 'p_b_f1',
        squadValue: 11_000_000,
      });
      await seedManagerSquadWithOwnershipRest({
        leagueId: createdLeagueId,
        uid: uidC,
        formation: '4-4-2',
        startingSlots: {
          gk: 'p_a_gk1',
          lb: 'p_a_d1',
          lcb: 'p_a_d2',
          rcb: 'p_a_d3',
          rb: 'p_a_d4',
          lm: 'p_a_m1',
          lcm: 'p_a_m2',
          rcm: 'p_a_m3',
          rm: 'p_a_m4',
          ls: 'p_a_f1',
          rs: 'p_a_f2',
        },
        benchPlayerIds: ['p_a_b1', 'p_a_b2'],
        captainPlayerId: 'p_a_f1',
        squadValue: 13_000_000,
      });

      // NEGATIV: singurul portar din lot
      await assert.rejects(
        () =>
          createListing({
            playerId: 'p_tarnovanu',
            minAskingPrice: 4_500_000,
          }),
        (err: any) => err?.code === 'functions/failed-precondition'
      );

      // POZITIV: Utilizatorul A listeaza p_olaru (cota oficiala 2.0M in all_players)
      const res = await createListing({
        playerId: 'p_olaru',
        minAskingPrice: 4_000_000,
      });

      assert.equal(res.data.ok, true);
      assert.equal(res.data.listing.id, `${createdLeagueId}_p_olaru`);
      assert.equal(res.data.listing.playerId, 'p_olaru');
      assert.equal(res.data.listing.currentBid, 2_000_000);
      assert.equal(res.data.listing.minAskingPrice, 4_000_000);
      listingIdOlaru = res.data.listing.id;

      // NEGATIV: dubla listare a aceluiasi jucator este respinsa
      await assert.rejects(
        () =>
          createListing({
            playerId: 'p_olaru',
            minAskingPrice: 4_000_000,
          }),
        (err: any) => err?.code === 'functions/already-exists'
      );
    });

    it('NEGATIV & POZITIV: placeMarketOffer, withdrawMarketOffer si refuseMarketOffer', async () => {
      const placeOffer = httpsCallable<any, any>(clientFunctions, 'placeMarketOffer');
      const withdrawOffer = httpsCallable<any, any>(clientFunctions, 'withdrawMarketOffer');
      const refuseOffer = httpsCallable<any, any>(clientFunctions, 'refuseMarketOffer');

      // NEGATIV: Vanzatorul (A) nu poate licita pentru propriul jucator
      await signInWithEmailAndPassword(clientAuth, emailA, pass);
      await assert.rejects(
        () => placeOffer({ itemId: listingIdOlaru, offerAmount: 2_500_000 }),
        (err: any) => err?.code === 'functions/failed-precondition'
      );

      // Comutam pe Utilizatorul B (cumparator)
      await signInWithEmailAndPassword(clientAuth, emailB, pass);

      // NEGATIV: Oferta mai mica decat cota de pornire / leagueBaseOffer (2M)
      await assert.rejects(
        () => placeOffer({ itemId: listingIdOlaru, offerAmount: 1_900_000 }),
        (err: any) => err?.code === 'functions/invalid-argument'
      );

      // NEGATIV: Oferta care depaseste bugetul + overdraft 30%
      await assert.rejects(
        () =>
          placeOffer({
            itemId: listingIdOlaru,
            offerAmount: 250_000_000,
            squadTotalValue: 10_000_000,
          }),
        (err: any) => err?.code === 'functions/failed-precondition'
      );

      // POZITIV: Utilizatorul B plaseaza o oferta secreta valida de 2.5M (sub clauza de 4M)
      const offerRes = await placeOffer({
        itemId: listingIdOlaru,
        offerAmount: 2_500_000,
        playerName: 'Darius Olaru',
      });
      assert.equal(offerRes.data.ok, true);
      assert.equal(offerRes.data.clauseTriggered, false);
      assert.equal(offerRes.data.offer.amount, 2_500_000);

      // Documentul public `transfer_market` NU expune oferta lui B
      const publicListingAfterBid = await getDoc(doc(clientDb, 'transfer_market', listingIdOlaru));
      assert.equal(publicListingAfterBid.data()?.currentBid, 2_000_000);
      assert.equal(publicListingAfterBid.data()?.highestBidderId, 'superliga_lpf');

      // B isi vede propria oferta secreta in `market_bids`, iar C primeste permission-denied
      const secretBidRef = doc(clientDb, 'market_bids', `${listingIdOlaru}_${uidB}`);
      const bSecretSnap = await getDoc(secretBidRef);
      assert.equal(bSecretSnap.exists(), true);
      assert.equal(bSecretSnap.data()?.amount, 2_500_000);

      await signInWithEmailAndPassword(clientAuth, emailC, pass);
      await assert.rejects(() => getDoc(secretBidRef));
      await signInWithEmailAndPassword(clientAuth, emailB, pass);

      // POZITIV: Utilizatorul B isi retrage oferta
      const withdrawRes = await withdrawOffer({ itemId: listingIdOlaru });
      assert.equal(withdrawRes.data.ok, true);
      assert.equal(withdrawRes.data.withdrawnAmount, 2_500_000);
      assert.equal(withdrawRes.data.listing.currentBid, 2_000_000);
      const bBidsAfterWithdraw = await getDocs(
        query(collection(clientDb, 'market_bids'), where('bidderId', '==', uidB))
      );
      assert.equal(bBidsAfterWithdraw.docs.some((d) => d.id === `${listingIdOlaru}_${uidB}`), false);

      // POZITIV: Utilizatorul B plaseaza oferta 2.8M, iar vanzatorul A o vede si o refuza
      const offerRes2 = await placeOffer({
        itemId: listingIdOlaru,
        offerAmount: 2_800_000,
      });
      const offerIdToRefuse = offerRes2.data.offer.id;

      await signInWithEmailAndPassword(clientAuth, emailA, pass);
      const sellerBidSnap = await getDoc(secretBidRef);
      assert.equal(sellerBidSnap.exists(), true);
      assert.equal(sellerBidSnap.data()?.amount, 2_800_000);

      const refuseRes = await refuseOffer({
        itemId: listingIdOlaru,
        offerId: offerIdToRefuse,
      });
      assert.equal(refuseRes.data.ok, true);
      assert.equal(refuseRes.data.listing.currentBid, 2_000_000);
      const sellerBidsAfterRefuse = await getDocs(
        query(collection(clientDb, 'market_bids'), where('sellerId', '==', uidA))
      );
      assert.equal(sellerBidsAfterRefuse.docs.some((d) => d.id === `${listingIdOlaru}_${uidB}`), false);
    });

    it('POZITIV & NEGATIV: acceptMarketOffer executa atomic transferul intre A si B', async () => {
      const placeOffer = httpsCallable<any, any>(clientFunctions, 'placeMarketOffer');
      const acceptOffer = httpsCallable<any, any>(clientFunctions, 'acceptMarketOffer');

      // B plaseaza oferta de 3.0M
      await signInWithEmailAndPassword(clientAuth, emailB, pass);
      const offerRes = await placeOffer({
        itemId: listingIdOlaru,
        offerAmount: 3_000_000,
        playerName: 'Darius Olaru',
      });
      const offerId = offerRes.data.offer.id;

      // NEGATIV: Utilizatorul C (strain) nu poate accepta oferta pe listarea lui A
      await signInWithEmailAndPassword(clientAuth, emailC, pass);
      await assert.rejects(
        () => acceptOffer({ itemId: listingIdOlaru, offerId }),
        (err: any) => err?.code === 'functions/permission-denied'
      );

      // POZITIV: Vanzatorul A accepta oferta de 3.0M a lui B
      await signInWithEmailAndPassword(clientAuth, emailA, pass);
      const acceptRes = await acceptOffer({
        itemId: listingIdOlaru,
        offerId,
        playerName: 'Darius Olaru',
      });

      assert.equal(acceptRes.data.ok, true);
      assert.equal(acceptRes.data.saleAmount, 3_000_000);
      assert.equal(acceptRes.data.newBudget, 5_000_000 + 3_000_000);
      assert.equal(acceptRes.data.buyerId, uidB);

      // Listarea a fost stearsa din transfer_market
      const deletedSnap = await getDoc(doc(clientDb, 'transfer_market', listingIdOlaru));
      assert.equal(deletedSnap.exists(), false);

      // Verificam bugetul si lotul cumparatorului B
      await signInWithEmailAndPassword(clientAuth, emailB, pass);
      const userBSnap = await getDoc(doc(clientDb, 'users', uidB));
      assert.equal(userBSnap.data()?.budget, 5_000_000 - 3_000_000);

      const squadBSnap = await getDoc(doc(clientDb, 'squads', uidB));
      assert.equal(squadBSnap.data()?.benchPlayerIds.includes('p_olaru'), true);
    });

    it('POZITIV: declansare clauza de reziliere (clauseTriggered: true) si delistMarketListing', async () => {
      const createListing = httpsCallable<any, { ok: boolean; listing: any }>(
        clientFunctions,
        'createMarketListing'
      );
      const delistListing = httpsCallable<any, any>(clientFunctions, 'delistMarketListing');
      const placeOffer = httpsCallable<any, any>(clientFunctions, 'placeMarketOffer');

      // A listeaza p_birligea si apoi il delisteaza
      await signInWithEmailAndPassword(clientAuth, emailA, pass);
      const list1 = await createListing({
        playerId: 'p_birligea',
        minAskingPrice: 3_000_000,
      });
      const delistRes = await delistListing({ itemId: list1.data.listing.id });
      assert.equal(delistRes.data.ok, true);

      // A listeaza din nou p_birligea cu clauza 3.5M, iar C achita clauza instant
      const list2 = await createListing({
        playerId: 'p_birligea',
        minAskingPrice: 3_500_000,
      });

      await signInWithEmailAndPassword(clientAuth, emailC, pass);
      const clauseRes = await placeOffer({
        itemId: list2.data.listing.id,
        offerAmount: 3_500_000,
      });

      assert.equal(clauseRes.data.ok, true);
      assert.equal(clauseRes.data.clauseTriggered, true);
      assert.equal(clauseRes.data.newBudget, 5_000_000 - 3_500_000);
    });

    it('POZITIV & NEGATIV: sellPlayerInstantToLeague si claimBudgetReward dezactivat in Beta', async () => {
      await signInWithEmailAndPassword(clientAuth, emailC, pass);
      const sellInstant = httpsCallable<any, any>(clientFunctions, 'sellPlayerInstantToLeague');
      const claimReward = httpsCallable<any, any>(clientFunctions, 'claimBudgetReward');

      // C vinde instant p_birligea catre Liga pentru 2.0M (cota din all_players)
      const sellRes = await sellInstant({
        playerId: 'p_birligea',
      });
      assert.equal(sellRes.data.ok, true);
      assert.equal(sellRes.data.newBudget, 5_000_000 - 3_500_000 + 2_000_000);

      const userBeforeSnap = await getDoc(doc(clientDb, 'users', uidC));
      const squadBeforeSnap = await getDoc(doc(clientDb, 'squads', uidC));
      const txBeforeSnap = await getDocs(
        query(collection(clientDb, 'transactions'), where('userId', '==', uidC))
      );

      // NEGATIV: invalid-argument pentru tip necunoscut
      await assert.rejects(
        () => claimReward({ rewardType: 'invalid_reward_type' }),
        (err: any) => err?.code === 'functions/invalid-argument'
      );

      // NEGATIV: toate cele 3 recompense sunt dezactivate in Beta -> failed-precondition
      await assert.rejects(
        () => claimReward({ rewardType: 'prediction_win', fixtureId: 'fix_1' }),
        (err: any) => err?.code === 'functions/failed-precondition'
      );
      await assert.rejects(
        () => claimReward({ rewardType: 'fan_checkin_tv' }),
        (err: any) => err?.code === 'functions/failed-precondition'
      );
      await assert.rejects(
        () => claimReward({ rewardType: 'fan_checkin_stadium' }),
        (err: any) => err?.code === 'functions/failed-precondition'
      );

      const userAfterSnap = await getDoc(doc(clientDb, 'users', uidC));
      const squadAfterSnap = await getDoc(doc(clientDb, 'squads', uidC));
      const txAfterSnap = await getDocs(
        query(collection(clientDb, 'transactions'), where('userId', '==', uidC))
      );

      assert.equal(userAfterSnap.data()?.budget, userBeforeSnap.data()?.budget);
      assert.equal(userAfterSnap.data()?.fanCoins, userBeforeSnap.data()?.fanCoins);
      assert.equal(userAfterSnap.data()?.checkinsCount, userBeforeSnap.data()?.checkinsCount);
      assert.equal(squadAfterSnap.data()?.boosterActive, squadBeforeSnap.data()?.boosterActive);
      assert.equal(txAfterSnap.size, txBeforeSnap.size);
    });
  });

  describe('Proxy Sportmonks & Finalizare Scoruri Etape (Cloud Functions liveScoring.ts)', () => {
    it('NEGATIV: respinge refreshLiveMatches pentru utilizator neautentificat', async () => {
      await signOut(clientAuth);
      const refreshLive = httpsCallable<any, any>(clientFunctions, 'refreshLiveMatches');
      await assert.rejects(
        () => refreshLive({}),
        (err: any) => err?.code === 'functions/unauthenticated'
      );
    });

    it('NEGATIV & POZITIV: refreshLiveMatches refuza mockMatches de la non-admin, dar permite adminului si apelul fara mock', async () => {
      const emailLive = `live_tester_${Date.now()}@supermanager.ro`;
      const pass = 'Parola123!';
      const cred = await createUserWithEmailAndPassword(clientAuth, emailLive, pass);

      const refreshLive = httpsCallable<any, any>(clientFunctions, 'refreshLiveMatches');
      const statusFn = httpsCallable<any, any>(clientFunctions, 'getLiveServiceStatus');

      const mockMatches = [
        {
          id: 19729649,
          league_id: 474,
          status: 'INPLAY',
          homeTeamId: 101,
          scores: [
            { description: 'CURRENT', score: { participant: 'home', goals: 1 } },
            { description: 'CURRENT', score: { participant: 'away', goals: 0 } },
          ],
          lineups: [
            {
              player_id: 9001,
              team_id: 101,
              position: 'FWD',
              isStarter: true,
              minutesPlayed: 65,
              player_name: 'Andrej Fabry',
              details: [
                { type_id: 52, value: 1 }, // Gol (+50p)
                { type_id: 86, value: 2 }, // 2 suturi pe poarta (+20p)
                { type_id: 117, value: 1 }, // 1 pasa cheie (+5p)
              ],
            },
          ],
        },
      ];

      // User normal cu mockMatches -> permission-denied
      await assert.rejects(
        () =>
          refreshLive({
            mockMatches,
            source: 'emulator_unit_test_non_admin',
          }),
        (err: any) => err?.code === 'functions/permission-denied'
      );

      // User normal FARA mockMatches -> succes
      const normalNoMockRes = await refreshLive({});
      assert.equal(normalNoMockRes.data.success, true);

      // Acordam rol admin si apelam cu mockMatches -> succes
      await grantAdminRole(cred.user.uid, emailLive);

      const res = await refreshLive({
        mockMatches,
        source: 'emulator_unit_test',
      });

      assert.equal(res.data.success, true);
      assert.equal(res.data.matchesCount, 1);
      assert.equal(res.data.scoredPlayersCount, 1);
      // Action: 50 + 20 + 5 = 75p; Contextual inplay: Titular (+5p) + 1 gol marcat de echipa (+5p) = +10p -> Total 85p
      assert.equal(res.data.scores['9001'], 85);

      const liveSnap = await getDoc(doc(clientDb, 'live_matches', 'current'));
      assert.equal(liveSnap.exists(), true);
      assert.equal(liveSnap.data()?.scores?.['9001'], 85);
      assert.equal(liveSnap.data()?.status, 'INPLAY');

      const statusRes = await statusFn({});
      assert.equal(statusRes.data.status, 'ok');
      assert.equal(statusRes.data.isPollingActive, true);
      assert.equal(statusRes.data.activeMatchesCount, 1);
    });

    it('NEGATIV & POZITIV: syncSportmonksPlayerIds permite doar administratorilor sincronizarea', async () => {
      const syncFn = httpsCallable<any, any>(clientFunctions, 'syncSportmonksPlayerIds');

      // Ne asiguram ca testul incepe cu un user normal proaspat (non-admin)
      await createUserWithEmailAndPassword(
        clientAuth,
        `sync_non_admin_${Date.now()}@supermanager.ro`,
        'Parola123!'
      );

      // Utilizatorul curent nu este admin -> permission-denied
      await assert.rejects(
        () => syncFn({ mappings: { p_fabry: 9001 } }),
        (err: any) => err?.code === 'functions/permission-denied'
      );

      // Acordam rol de admin prin REST API de administrator al emulatorului Firestore
      const adminUid = clientAuth.currentUser!.uid;
      const seedRes = await fetch(
        `http://127.0.0.1:${FIRESTORE_PORT}/v1/projects/${PROJECT_ID}/databases/(default)/documents/admins?documentId=${adminUid}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer owner',
          },
          body: JSON.stringify({
            fields: {
              email: { stringValue: 'admin@supermanager.ro' },
            },
          }),
        }
      );
      assert.equal(seedRes.ok, true);

      const syncRes = await syncFn({
        mappings: { p_fabry: 9001, p_olaru: 9002 },
      });
      assert.equal(syncRes.data.success, true);
      assert.ok(syncRes.data.matchedCount >= 2);
    });

    it('POZITIV & IDEMPOTENTA: finalizeMatchdayScores calculeaza punctele FT, actualizeaza clasamentul ligii (cu bonus 2x capitan) si blocheaza dubla finalizare', async () => {
      // Cream un manager cu liga si lot activ care il are pe p_fabry capitan
      const emailMgr = `mgr_finalize_${Date.now()}@supermanager.ro`;
      const pass = 'Parola123!';
      const cred = await createUserWithEmailAndPassword(clientAuth, emailMgr, pass);
      const mgrUid = cred.user.uid;

      const initUser = httpsCallable<any, any>(clientFunctions, 'initializeUserAccount');
      const createLeagueFn = httpsCallable<any, any>(clientFunctions, 'createLeague');
      const saveStarterFn = httpsCallable<any, any>(clientFunctions, 'saveStarterSquad');
      const finalizeFn = httpsCallable<any, any>(clientFunctions, 'finalizeMatchdayScores');

      await initUser({ name: 'Manager Finalize', teamName: 'FC Finalize' });
      const leagueRes = await createLeagueFn({
        name: 'Liga Finalize FT',
        startingBudget: 50_000_000,
        maxSameClubPlayers: 3,
      });
      const leagueId = leagueRes.data.league.id;

      await seedManagerSquadWithOwnershipRest({
        leagueId,
        uid: mgrUid,
        formation: '4-4-2',
        startingSlots: {
          gk: 'p_gk1',
          lb: 'p_d1',
          lcb: 'p_d2',
          rcb: 'p_d3',
          rb: 'p_d4',
          lm: 'p_m1',
          lcm: 'p_m2',
          rcm: 'p_m3',
          rm: 'p_m4',
          ls: 'p_fabry',
          rs: 'p_f2',
        },
        benchPlayerIds: ['p_gk2', 'p_b1', 'p_b2'],
        captainPlayerId: 'p_fabry',
        squadValue: 14_000_000,
      });

      await grantAdminRole(mgrUid, emailMgr);

      const finRes = await finalizeFn({
        fixtureId: 'fix_ft_test_1',
        gameweek: 13,
        homeClubId: 'corvinul',
        awayClubId: 'fcsb',
        homeScore: 2,
        awayScore: 0,
        playersData: [
          {
            id: 'p_fabry',
            name: 'Andrej Fabry',
            clubId: 'corvinul',
            position: 'FWD',
            sportmonksId: 9001,
            minutesPlayed: 90,
            isStarter: true,
            sportmonksDetails: [
              { type_id: 52, value: 1 }, // Gol (+50p)
            ],
          },
        ],
      });

      assert.equal(finRes.data.success, true);
      assert.equal(finRes.data.alreadyFinalized, false);
      // Punctaj p_fabry:
      // Actiuni: +50p (1 gol)
      // Contextual FT (2-0 acasa, 90 min, titular, FWD):
      // Titular (+5p) + 2 goluri echipa (+10p) + 90 min (+9p) + Victorie (+15p) = +39p
      // Total jucator = 89p
      assert.equal(finRes.data.finalizedPlayerPoints['p_fabry'], 89);

      // Verificam ca documentul finalized_matches/fix_ft_test_1 exista
      const finDoc = await getDoc(doc(clientDb, 'finalized_matches', 'fix_ft_test_1'));
      assert.equal(finDoc.exists(), true);
      assert.equal(finDoc.data()?.status, 'FINALIZED');

      // Verificam ca managerul a primit 89 * 2 = 178 puncte (p_fabry este capitan!) in league_members
      const memberDoc = await getDoc(doc(clientDb, 'league_members', `${leagueId}_${mgrUid}`));
      assert.equal(memberDoc.exists(), true);
      assert.equal(memberDoc.data()?.matchdayPoints, 178);
      assert.equal(memberDoc.data()?.totalPoints, 178);
      assert.equal(memberDoc.data()?.matchdayGameweek, 13);
      assert.equal(memberDoc.data()?.pointsTotal, undefined);
      assert.equal(memberDoc.data()?.pointsMatchday, undefined);

      // IDEMPOTENTA: Apelul al doilea pe acelasi fixtureId returneaza alreadyFinalized: true si NU dubleaza punctele
      const finRes2 = await finalizeFn({
        fixtureId: 'fix_ft_test_1',
        gameweek: 13,
        homeClubId: 'corvinul',
        awayClubId: 'fcsb',
        homeScore: 2,
        awayScore: 0,
      });
      assert.equal(finRes2.data.success, true);
      assert.equal(finRes2.data.alreadyFinalized, true);

      const memberDocAfter = await getDoc(doc(clientDb, 'league_members', `${leagueId}_${mgrUid}`));
      assert.equal(memberDocAfter.data()?.totalPoints, 178);
      assert.equal(memberDocAfter.data()?.matchdayPoints, 178);
      assert.equal(memberDocAfter.data()?.pointsTotal, undefined);
    });

    it('POZITIV: izoleaza complet squads/{uid} intre 2 conturi la aprobare si pastreaza titularii la transfer pe piata', async () => {
      const pass = 'Parola123!';
      const initUser = httpsCallable<any, any>(clientFunctions, 'initializeUserAccount');
      const createLeagueFn = httpsCallable<any, any>(clientFunctions, 'createLeague');
      const joinLeagueFn = httpsCallable<any, any>(clientFunctions, 'joinLeagueByCode');
      const respondReqFn = httpsCallable<any, any>(clientFunctions, 'respondLeagueJoinRequest');
      const saveStarterFn = httpsCallable<any, any>(clientFunctions, 'saveStarterSquad');
      const createListingFn = httpsCallable<any, any>(clientFunctions, 'createMarketListing');
      const placeOfferFn = httpsCallable<any, any>(clientFunctions, 'placeMarketOffer');

      // 1. Contul A creeaza liga si isi salveaza propriul lot de 14 jucatori
      const credA = await createUserWithEmailAndPassword(
        clientAuth,
        `cont_a_${Date.now()}@supermanager.ro`,
        pass
      );
      const uidA = credA.user.uid;
      await initUser({ name: 'Manager A', teamName: 'Club A FC' });
      const leagueRes = await createLeagueFn({
        name: 'Liga Izolare Loturi',
        startingBudget: 50_000_000,
        maxSameClubPlayers: 3,
        requireApproval: true,
      });
      const isoLeagueId = leagueRes.data.league.id;
      const leagueCode = leagueRes.data.league.code;

      // Populam jucatorii dedicati ai lui A DUPA createLeague -> ensureFreeAgentListings nu ii poate selecta
      const isoTag = `p_iso_${Date.now()}`;
      const isoStarId = `${isoTag}_star`;
      await seedMasterPlayersRest([
        ...buildStandard14Players(`${isoTag}_`).map((p) =>
          p.id === `${isoTag}_b2` ? { ...p, id: isoStarId, marketValue: 1_000_000 } : p
        ),
      ]);

      await seedManagerSquadWithOwnershipRest({
        leagueId: isoLeagueId,
        uid: uidA,
        clearLeagueOwnershipFirst: true,
        formation: '4-4-2',
        startingSlots: {
          gk: `${isoTag}_gk1`,
          lb: `${isoTag}_d1`,
          lcb: `${isoTag}_d2`,
          rcb: `${isoTag}_d3`,
          rb: `${isoTag}_d4`,
          lm: `${isoTag}_m1`,
          lcm: `${isoTag}_m2`,
          rcm: `${isoTag}_m3`,
          rm: `${isoTag}_m4`,
          ls: `${isoTag}_f1`,
          rs: `${isoTag}_f2`,
        },
        benchPlayerIds: [`${isoTag}_gk2`, `${isoTag}_b1`, isoStarId],
        captainPlayerId: `${isoTag}_f1`,
        squadValue: 15_000_000,
      });

      // Contul A listeaza un jucator pe piata
      const listRes = await createListingFn({
        playerId: isoStarId,
        minAskingPrice: 1_500_000,
      });
      const listingId = listRes.data.listing.id;
      assert.equal(listRes.data.listing.sellerId, uidA);

      // 2. Contul B trimite cerere de inscriere in liga
      const credB = await createUserWithEmailAndPassword(
        clientAuth,
        `cont_b_${Date.now()}@supermanager.ro`,
        pass
      );
      const uidB = credB.user.uid;
      await initUser({ name: 'Manager B', teamName: 'Club B FC' });
      const joinRes = await joinLeagueFn({ code: leagueCode });
      const requestId = joinRes.data.requestId;
      assert.ok(requestId);

      // 3. Contul A se reconecteaza si aproba cererea lui B (lot generat automat pe server, fara suprapunere cu A)
      await signInWithEmailAndPassword(clientAuth, credA.user.email!, pass);
      await respondReqFn({
        requestId,
        decision: 'accepted',
      });

      // 4. Contul B se conecteaza, citeste squads/{uidB} (izolat de squads/{uidA}) si cumpara jucatorul listat de A
      await signInWithEmailAndPassword(clientAuth, credB.user.email!, pass);
      const squadBSnapBefore = await getDoc(doc(clientDb, 'squads', uidB));
      assert.equal(squadBSnapBefore.exists(), true);
      const bIdsBefore = Object.values(squadBSnapBefore.data()?.startingSlots || {}).filter(Boolean) as string[];
      assert.equal(bIdsBefore.length, 11);
      assert.equal(bIdsBefore.includes(`${isoTag}_f1`), false);
      assert.equal(bIdsBefore.includes(isoStarId), false);

      const buyRes = await placeOfferFn({
        itemId: listingId,
        offerAmount: 1_500_000,
      });
      assert.equal(buyRes.data.clauseTriggered, true);

      const squadBSnapAfter = await getDoc(doc(clientDb, 'squads', uidB));
      const bStartersAfter = Object.values(squadBSnapAfter.data()?.startingSlots || {}).filter(Boolean) as string[];
      assert.deepEqual(bStartersAfter.sort(), [...bIdsBefore].sort());
      assert.equal(squadBSnapAfter.data()?.benchPlayerIds?.includes(isoStarId), true);
      assert.equal(squadBSnapAfter.data()?.benchPlayerIds?.length, 1);
    });

    it('POZITIV & NEGATIV: updateUserProfileServer actualizeaza avatar, name si teamName in users/{uid} si league_members/{leagueId}_{uid}', async () => {
      const pass = 'Parola123!';
      const initUser = httpsCallable<any, any>(clientFunctions, 'initializeUserAccount');
      const createLeagueFn = httpsCallable<any, any>(clientFunctions, 'createLeague');
      const updateProfileFn = httpsCallable<any, any>(clientFunctions, 'updateUserProfileServer');

      const cred = await createUserWithEmailAndPassword(
        clientAuth,
        `avatar_mgr_${Date.now()}@supermanager.ro`,
        pass
      );
      const uid = cred.user.uid;
      await initUser({ name: 'Manager Avatar', teamName: 'Avatar Initial FC' });
      const leagueRes = await createLeagueFn({
        name: 'Liga Avatar Test',
        startingBudget: 5_000_000,
        maxSameClubPlayers: 3,
      });
      const leagueId = leagueRes.data.league.id;

      const sampleDataUrl = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAA==';
      const updateRes = await updateProfileFn({
        avatar: sampleDataUrl,
        name: 'Manager Actualizat',
        teamName: 'Avatar Actualizat FC',
      });
      assert.equal(updateRes.data.ok, true);
      assert.equal(updateRes.data.avatar, sampleDataUrl);
      assert.equal(updateRes.data.name, 'Manager Actualizat');
      assert.equal(updateRes.data.teamName, 'Avatar Actualizat FC');

      const userSnap = await getDoc(doc(clientDb, 'users', uid));
      assert.equal(userSnap.data()?.avatar, sampleDataUrl);
      assert.equal(userSnap.data()?.name, 'Manager Actualizat');
      assert.equal(userSnap.data()?.teamName, 'Avatar Actualizat FC');

      const memberSnap = await getDoc(doc(clientDb, 'league_members', `${leagueId}_${uid}`));
      assert.equal(memberSnap.exists(), true);
      assert.equal(memberSnap.data()?.avatar, sampleDataUrl);
      assert.equal(memberSnap.data()?.name, 'Manager Actualizat');
      assert.equal(memberSnap.data()?.teamName, 'Avatar Actualizat FC');

      await assert.rejects(
        () => updateProfileFn({ avatar: 'javascript:alert(1)' }),
        (err: any) => err?.code === 'functions/invalid-argument'
      );

      await assert.rejects(
        () => updateProfileFn({ name: 'A' }),
        (err: any) => err?.code === 'functions/invalid-argument'
      );
    });

    it('POZITIV & NEGATIV: syncSuperligaOverview refuza mockOverview de la non-admin, dar permite adminului si apelul normal', async () => {
      const pass = 'Parola123!';
      const syncOverviewFn = httpsCallable<any, any>(clientFunctions, 'syncSuperligaOverview');

      const overviewEmail = `overview_mgr_${Date.now()}@supermanager.ro`;
      const credOverview = await createUserWithEmailAndPassword(
        clientAuth,
        overviewEmail,
        pass
      );

      // Fara token configurat (CI) returneaza hasToken=false si liste goale; cu .secret.local populat preia live din Sportmonks
      const emptyRes = await syncOverviewFn({});
      assert.equal(emptyRes.data.ok, true);
      if (!emptyRes.data.hasToken) {
        assert.equal(emptyRes.data.nextMatch, null);
        assert.equal(Array.isArray(emptyRes.data.fixtures), true);
        assert.equal(emptyRes.data.fixtures.length, 0);
      } else {
        assert.equal(typeof emptyRes.data.seasonName, 'string');
        assert.equal(Array.isArray(emptyRes.data.fixtures), true);
        assert.equal(Array.isArray(emptyRes.data.standings), true);
      }

      const futureTs = Date.now() + 3600_000;
      const mockOverviewPayload = {
        seasonId: 23690,
        seasonName: '2026/2027',
        currentRound: 19,
        nextMatch: {
          fixtureId: 'fix_19_1',
          round: 19,
          homeClubId: 'ucluj',
          awayClubId: 'cfr',
          homeClubName: 'Universitatea Cluj',
          awayClubName: 'CFR 1907 Cluj',
          homeClubShort: 'UCL',
          awayClubShort: 'CFR',
          stadium: 'Cluj Arena',
          scheduledTime: 'Astăzi · 20:30',
          kickoffTimestamp: futureTs,
        },
        fixtures: [
          {
            id: 'fix_19_1',
            round: 19,
            homeClubId: 'ucluj',
            awayClubId: 'cfr',
            homeClubName: 'Universitatea Cluj',
            awayClubName: 'CFR 1907 Cluj',
            homeClubShort: 'UCL',
            awayClubShort: 'CFR',
            homeScore: 0,
            awayScore: 0,
            minute: 0,
            isLive: false,
            isFinished: false,
            scheduledTime: 'Astăzi · 20:30',
            kickoffTimestamp: futureTs,
            events: [],
          },
        ],
        standings: [
          {
            clubId: 'ucluj',
            clubName: 'Universitatea Cluj',
            clubShort: 'UCL',
            position: 1,
            played: 18,
            won: 11,
            drawn: 5,
            lost: 2,
            gf: 30,
            ga: 14,
            points: 38,
            form: ['W', 'W', 'D'],
          },
        ],
      };

      // User normal cu mockOverview -> permission-denied
      await assert.rejects(
        () => syncOverviewFn({ mockOverview: mockOverviewPayload }),
        (err: any) => err?.code === 'functions/permission-denied'
      );

      // Admin cu mockOverview -> succes si salvare in live_matches/superliga_overview
      await grantAdminRole(credOverview.user.uid, overviewEmail);
      const mockRes = await syncOverviewFn({
        mockOverview: mockOverviewPayload,
      });
      assert.equal(mockRes.data.ok, true);
      assert.equal(mockRes.data.currentRound, 19);

      const overviewSnap = await getDoc(doc(clientDb, 'live_matches', 'superliga_overview'));
      assert.equal(overviewSnap.exists(), true);
      assert.equal(overviewSnap.data()?.currentRound, 19);
      assert.equal(overviewSnap.data()?.nextMatch?.homeClubId, 'ucluj');
      assert.equal(overviewSnap.data()?.nextMatch?.awayClubId, 'cfr');
      assert.equal(overviewSnap.data()?.standings?.length, 1);
    });

    it('POZITIV & NEGATIV: importSuperligaMasterDatabase curata dublurile/datele vechi, verifica 0 dubluri si pastreaza istoricul la dezactivare/reactivare', async () => {
      const importDbFn = httpsCallable<any, any>(clientFunctions, 'importSuperligaMasterDatabase');

      // Ne asiguram ca testul incepe cu un user normal proaspat (non-admin)
      await createUserWithEmailAndPassword(
        clientAuth,
        `import_non_admin_${Date.now()}@supermanager.ro`,
        'Parola123!'
      );

      // 1. Utilizator non-admin este respins cu permission-denied
      await assert.rejects(
        () => importDbFn({ mockImport: { clubs: [], players: [] } }),
        (err: any) => err?.code === 'functions/permission-denied'
      );

      // 2. Seed club vechi + jucator vechi in Firestore emulator, apoi acordam rol admin utilizatorului curent
      const adminUid = clientAuth.currentUser!.uid;
      const baseDocUrl = `http://127.0.0.1:${FIRESTORE_PORT}/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
      const adminHeaders = {
        'Content-Type': 'application/json',
        Authorization: 'Bearer owner',
      };

      const seedLegacyClub = await fetch(`${baseDocUrl}/clubs?documentId=corvinul_old`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          fields: {
            id: { stringValue: 'corvinul_old' },
            name: { stringValue: 'Corvinul Vechi' },
          },
        }),
      });
      assert.equal(seedLegacyClub.ok, true);

      const seedLegacyPlayer = await fetch(`${baseDocUrl}/all_players?documentId=p_old_duplicate`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          fields: {
            id: { stringValue: 'p_old_duplicate' },
            name: { stringValue: 'Jucator Vechi' },
            clubId: { stringValue: 'corvinul_old' },
            position: { stringValue: 'MID' },
          },
        }),
      });
      assert.equal(seedLegacyPlayer.ok, true);

      const seedAdmin = await fetch(`${baseDocUrl}/admins?documentId=${adminUid}`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          fields: { email: { stringValue: 'master_admin@supermanager.ro' } },
        }),
      });
      assert.equal(seedAdmin.ok, true);

      // 3. Apelam importSuperligaMasterDatabase cu mockImport care contine:
      // - 3 cluburi cu nume + logoUrl
      // - 1 jucator transferat prezent pe ambele echipe cu acelasi sportmonksId (50001)
      // - 1 dublura cu acelasi nume normalizat + clubId (cu diacritice diferite)
      const importRes = await importDbFn({
        mockImport: {
          seasonName: '2026/2027',
          clubs: [
            { id: 'fcsb', name: 'FCSB', shortName: 'FCSB', logoUrl: 'https://cdn.sportmonks.com/fcsb.png' },
            { id: 'ucluj', name: 'Universitatea Cluj', shortName: 'UCL', logoUrl: 'https://cdn.sportmonks.com/ucluj.png' },
            { id: 'cfr', name: 'CFR 1907 Cluj', shortName: 'CFR', logoUrl: 'https://cdn.sportmonks.com/cfr.png' },
          ],
          players: [
            { sportmonksId: 50000, name: 'Ștefan Târnovanu', clubId: 'fcsb', position: 'GK', nationality: 'România', avatar: 'https://cdn.sportmonks.com/tarnovanu.png' },
            // Transferat de la CFR la FCSB -> acelasi sportmonksId 50001: vechiul contract are end, cel nou de la FCSB e activ
            { sportmonksId: 50001, name: 'Darius Olaru', clubId: 'cfr', position: 'MID', nationality: 'România', end: '2025-07-01', start: '2024-01-01' },
            { sportmonksId: 50001, name: 'Darius Olaru', clubId: 'fcsb', position: 'MID', nationality: 'România', start: '2025-08-01', avatar: 'https://cdn.sportmonks.com/olaru.png' },
            // Dublura pe nume+club fara sportmonksId nou (acelasi jucator Stefan Tarnovanu)
            { name: 'Stefan Tarnovanu', clubId: 'fcsb', position: 'GK', nationality: 'România' },
            { sportmonksId: 50002, name: 'Siyabonga Ngezana', clubId: 'fcsb', position: 'DEF', nationality: 'South Africa' },
            { sportmonksId: 50003, name: 'Risto Radunović', clubId: 'fcsb', position: 'DEF', nationality: 'Montenegro' },
            { sportmonksId: 50004, name: 'Iulian Cristea', clubId: 'ucluj', position: 'DEF', nationality: 'România' },
            { sportmonksId: 50005, name: 'Alexandru Chipciu', clubId: 'ucluj', position: 'DEF', nationality: 'România' },
            { sportmonksId: 50006, name: 'Dan Nistor', clubId: 'ucluj', position: 'MID', nationality: 'România' },
            { sportmonksId: 50007, name: 'Adrian Șut', clubId: 'fcsb', position: 'MID', nationality: 'România' },
            { sportmonksId: 50008, name: 'Daniel Bîrligea', clubId: 'fcsb', position: 'FWD', nationality: 'România' },
            { sportmonksId: 50009, name: 'Vladislav Blănuță', clubId: 'ucluj', position: 'FWD', nationality: 'România' },
            { sportmonksId: 50010, name: 'Louis Munteanu', clubId: 'cfr', position: 'FWD', nationality: 'România' },
          ],
        },
      });

      assert.equal(importRes.data.ok, true);
      assert.equal(importRes.data.clubsCount, 3);
      assert.equal(importRes.data.playersCount, 11);
      assert.ok(importRes.data.duplicatesRemoved >= 2);
      assert.equal(importRes.data.postCheckDuplicatesFound, 0);
      assert.equal(importRes.data.duplicateCheckPassed, true);

      // Verificam ca datele vechi au fost sterse
      const oldClubSnap = await getDoc(doc(clientDb, 'clubs', 'corvinul_old'));
      assert.equal(oldClubSnap.exists(), false);
      const oldPlayerSnap = await getDoc(doc(clientDb, 'all_players', 'p_old_duplicate'));
      assert.equal(oldPlayerSnap.exists(), false);

      // Verificam ca clubul curent al jucatorului transferat este FCSB si campurile sunt populate corect
      const transferredSnap = await getDoc(doc(clientDb, 'all_players', 'p_sm_50001'));
      assert.equal(transferredSnap.exists(), true);
      assert.equal(transferredSnap.data()?.clubId, 'fcsb');
      assert.equal(transferredSnap.data()?.nationality, 'România');
      assert.equal(transferredSnap.data()?.position, 'MID');
      assert.equal(transferredSnap.data()?.isActive, true);

      // 4. Dezactivare / Reactivare cu pastrarea punctelor si istoricului real
      const playerRef = doc(clientDb, 'all_players', 'p_sm_50001');
      await setDoc(
        playerRef,
        {
          pointsTotal: 145,
          matchHistory: [{ matchday: 19, opponentClubId: 'cfr', result: '2-1', minutesPlayed: 90, points: 45, goals: 1, assists: 0, rating: 8.5 }],
        },
        { merge: true }
      );

      // Dezactivam jucatorul
      await setDoc(playerRef, { isActive: false }, { merge: true });
      const deactivatedSnap = await getDoc(playerRef);
      assert.equal(deactivatedSnap.data()?.isActive, false);
      assert.equal(deactivatedSnap.data()?.pointsTotal, 145);
      assert.equal(deactivatedSnap.data()?.matchHistory?.length, 1);

      // Reactivam jucatorul
      await setDoc(playerRef, { isActive: true }, { merge: true });
      const reactivatedSnap = await getDoc(playerRef);
      assert.equal(reactivatedSnap.data()?.isActive, true);
      assert.equal(reactivatedSnap.data()?.pointsTotal, 145);
      assert.equal(reactivatedSnap.data()?.matchHistory?.length, 1);
    });

    it('NEGATIV & POZITIV: syncTransfermarktMarketValues actualizeaza cotele Transfermarkt in all_players si recalculeaza squadValue (doar admini)', async () => {
      const tmSyncFn = httpsCallable<any, any>(clientFunctions, 'syncTransfermarktMarketValues');

      // 1. Utilizator non-admin este respins cu permission-denied
      const nonAdminEmail = `non_admin_tm_${Date.now()}@supermanager.ro`;
      await createUserWithEmailAndPassword(clientAuth, nonAdminEmail, 'Parola123!');
      await assert.rejects(
        () => tmSyncFn({ mockPlayers: [] }),
        (err: any) => err?.code === 'functions/permission-denied'
      );

      // 2. Acordam rol de admin si cream un lot in squads/{uid} care include jucatorii importati
      const tmAdminUid = clientAuth.currentUser!.uid;
      const baseDocUrl = `http://127.0.0.1:${FIRESTORE_PORT}/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
      const adminHeaders = {
        'Content-Type': 'application/json',
        Authorization: 'Bearer owner',
      };

      const seedAdminRes = await fetch(`${baseDocUrl}/admins?documentId=${tmAdminUid}`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          fields: { email: { stringValue: nonAdminEmail } },
        }),
      });
      assert.equal(seedAdminRes.ok, true);

      const seedSquadRes = await fetch(`${baseDocUrl}/squads?documentId=${tmAdminUid}`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          fields: {
            userId: { stringValue: tmAdminUid },
            formation: { stringValue: '4-4-2' },
            startingSlots: {
              mapValue: {
                fields: {
                  gk: { stringValue: 'p_sm_50000' },
                  lcm: { stringValue: 'p_sm_50001' },
                },
              },
            },
            benchPlayerIds: {
              arrayValue: {
                values: [{ stringValue: 'p_sm_50008' }],
              },
            },
            squadValue: { integerValue: '0' },
          },
        }),
      });
      assert.equal(seedSquadRes.ok, true);

      // 3. Rulam syncTransfermarktMarketValues cu mockPlayers (potrivire diacritice, tokeni inversati, cota null -> 50k)
      const syncRes = await tmSyncFn({
        mockPlayers: [
          {
            clubId: 'fcsb',
            transfermarktId: 568544,
            displayName: 'Stefan Tarnovanu',
            position: 'GK',
            marketValue: 2_300_000,
          },
          {
            clubId: 'fcsb',
            transfermarktId: 395800,
            displayName: 'Olaru Darius', // tokeni inversati
            position: 'MID',
            marketValue: 6_500_000,
          },
          {
            clubId: 'fcsb',
            transfermarktId: 790200,
            displayName: 'Daniel Birligea',
            position: 'FWD',
            marketValue: null, // jucator fara cota oficiala -> €50.000
          },
        ],
      });

      assert.equal(syncRes.data.ok, true);
      assert.equal(syncRes.data.matchedCount, 3);
      assert.ok(syncRes.data.unvaluedFallbackCount >= 1);

      const gkSnap = await getDoc(doc(clientDb, 'all_players', 'p_sm_50000'));
      assert.equal(gkSnap.data()?.marketValue, 2_300_000);
      assert.equal(gkSnap.data()?.transfermarktId, 568544);

      const midSnap = await getDoc(doc(clientDb, 'all_players', 'p_sm_50001'));
      assert.equal(midSnap.data()?.marketValue, 6_500_000);
      assert.equal(midSnap.data()?.transfermarktId, 395800);

      const fwdSnap = await getDoc(doc(clientDb, 'all_players', 'p_sm_50008'));
      assert.equal(fwdSnap.data()?.marketValue, 50_000);

      // Verificam recalcularea squadValue: 2.300.000 + 6.500.000 + 50.000 = 8.850.000
      const squadSnap = await getDoc(doc(clientDb, 'squads', tmAdminUid));
      assert.equal(squadSnap.data()?.squadValue, 8_850_000);
    });

    it('NEGATIV & POZITIV: recalculateDynamicMarketValues recalculeaza cotele pe server determinist din tranzactiile reale (fara random) si este idempotent', async () => {
      const recalcFn = httpsCallable<any, any>(clientFunctions, 'recalculateDynamicMarketValues');
      const placeOfferFn = httpsCallable<any, any>(clientFunctions, 'placeMarketOffer');
      const sellInstantFn = httpsCallable<any, any>(clientFunctions, 'sellPlayerInstantToLeague');
      const initUserFn = httpsCallable<any, any>(clientFunctions, 'initializeUserAccount');
      const createLeagueFn = httpsCallable<any, any>(clientFunctions, 'createLeague');

      // 1. Utilizator non-admin este respins cu permission-denied
      const nonAdminEmail = `non_admin_dyn_${Date.now()}@supermanager.ro`;
      const dynCred = await createUserWithEmailAndPassword(clientAuth, nonAdminEmail, 'Parola123!');
      const dynUid = dynCred.user.uid;
      await initUserFn({ name: 'Buyer Dynamic', teamName: 'Dynamic FC' });
      await assert.rejects(
        () => recalcFn({}),
        (err: any) => err?.code === 'functions/permission-denied'
      );

      // 2. Seed 3 jucatori curati in all_players (A = €1.000.000, B = €800.000, C tineret = €80.000)
      const baseDocUrl = `http://127.0.0.1:${FIRESTORE_PORT}/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
      const adminHeaders = {
        'Content-Type': 'application/json',
        Authorization: 'Bearer owner',
      };

      const seedPlayer = async (id: string, name: string, pos: string, value: number) => {
        const res = await fetch(`${baseDocUrl}/all_players?documentId=${id}`, {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({
            fields: {
              id: { stringValue: id },
              name: { stringValue: name },
              clubId: { stringValue: 'fcsb' },
              position: { stringValue: pos },
              marketValue: { integerValue: String(value) },
              previousMarketValue: { integerValue: String(value) },
              isActive: { booleanValue: true },
            },
          }),
        });
        assert.equal(res.ok, true);
      };

      await seedPlayer('p_dyn_a', 'Dinamic Cumparat', 'FWD', 1_000_000);
      await seedPlayer('p_dyn_b', 'Dinamic Vandut', 'MID', 800_000);
      await seedPlayer('p_dyn_c', 'Junior Netranzacționat', 'DEF', 80_000);

      const dynLeagueRes = await createLeagueFn({
        name: 'Liga Dyn Valuation',
        startingBudget: 50_000_000,
        maxSameClubPlayers: 3,
      });
      const dynLeagueId = dynLeagueRes.data.league.id;

      // Seed lot de 12 jucatori pentru dynUid (include p_dyn_b, dar NU p_dyn_a)
      await seedManagerSquadWithOwnershipRest({
        leagueId: dynLeagueId,
        uid: dynUid,
        clearLeagueOwnershipFirst: true,
        formation: '4-4-2',
        startingSlots: {
          gk: 'p_gk1',
          lb: 'p_d1',
          lcb: 'p_d2',
          rcb: 'p_d3',
          rb: 'p_d4',
          lm: 'p_m1',
          lcm: 'p_m2',
          rcm: 'p_m3',
          rm: 'p_dyn_b',
          ls: 'p_fabry',
          rs: 'p_f2',
        },
        benchPlayerIds: ['p_b1'],
        captainPlayerId: 'p_fabry',
        squadValue: 12_000_000,
      });

      // Seed listare de membru (isLeagueListing: false) pentru p_dyn_a + lot minimal de 12 jucatori pentru vanzator
      await Promise.all([
        seedPlayer('p_dynsel_gk', 'Dyn Seller GK', 'GK', 500_000),
        ...Array.from({ length: 10 }, (_, idx) =>
          seedPlayer(
            `p_dynsel_${idx}`,
            `Dyn Seller ${idx}`,
            idx < 4 ? 'DEF' : idx < 8 ? 'MID' : 'FWD',
            500_000
          )
        ),
        fetch(`${baseDocUrl}/users/u_dyn_seller`, {
          method: 'PATCH',
          headers: adminHeaders,
          body: JSON.stringify({
            fields: {
              id: { stringValue: 'u_dyn_seller' },
              name: { stringValue: 'Dyn Seller' },
              teamName: { stringValue: 'Dyn Seller FC' },
              budget: { integerValue: '5000000' },
              leagueId: { stringValue: dynLeagueId },
              leagueStatus: { stringValue: 'active' },
              starterPackClaimed: { booleanValue: true },
            },
          }),
        }),
      ]);

      await seedManagerSquadWithOwnershipRest({
        leagueId: dynLeagueId,
        uid: 'u_dyn_seller',
        clearLeagueOwnershipFirst: false,
        formation: '4-4-2',
        startingSlots: {
          gk: 'p_dynsel_gk',
          lb: 'p_dynsel_0',
          lcb: 'p_dynsel_1',
          rcb: 'p_dynsel_2',
          rb: 'p_dynsel_3',
          lm: 'p_dynsel_4',
          lcm: 'p_dynsel_5',
          rcm: 'p_dynsel_6',
          rm: 'p_dynsel_7',
          ls: 'p_dynsel_8',
          rs: 'p_dynsel_9',
        },
        benchPlayerIds: ['p_dyn_a'],
        captainPlayerId: 'p_dynsel_8',
        squadValue: 6_500_000,
      });

      const dynListingId = `${dynLeagueId}_p_dyn_a`;
      const seedListingRes = await fetch(`${baseDocUrl}/transfer_market/${dynListingId}`, {
        method: 'PATCH',
        headers: adminHeaders,
        body: JSON.stringify({
          fields: {
            id: { stringValue: dynListingId },
            leagueId: { stringValue: dynLeagueId },
            playerId: { stringValue: 'p_dyn_a' },
            isLeagueListing: { booleanValue: false },
            sellerId: { stringValue: 'u_dyn_seller' },
            sellerName: { stringValue: 'Dyn Seller FC' },
            currentBid: { integerValue: '1000000' },
            highestBidderId: { nullValue: null },
            highestBidderName: { nullValue: null },
            minAskingPrice: { integerValue: '1300000' },
            leagueBaseOffer: { integerValue: '1000000' },
            expiresAt: { nullValue: null },
            bidHistory: { arrayValue: { values: [] } },
            receivedOffers: { arrayValue: { values: [] } },
            createdAt: { stringValue: new Date().toISOString() },
            updatedAt: { stringValue: new Date().toISOString() },
          },
        }),
      });
      assert.equal(seedListingRes.ok, true);

      // 3. Cumparatorul achizitioneaza p_dyn_a de la manager la €1.300.000 (declanseaza clauza) si vinde instant p_dyn_b catre Liga la €800.000
      const buyRes = await placeOfferFn({
        itemId: dynListingId,
        offerAmount: 1_300_000,
      });
      assert.equal(buyRes.data.clauseTriggered, true);

      const sellRes = await sellInstantFn({
        playerId: 'p_dyn_b',
      });
      assert.equal(sellRes.data.ok, true);

      // 4. Acordam rol admin si rulam recalculateDynamicMarketValues
      const adminUid = clientAuth.currentUser!.uid;
      const grantRes = await fetch(`${baseDocUrl}/admins?documentId=${adminUid}`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ fields: { email: { stringValue: nonAdminEmail } } }),
      });
      assert.equal(grantRes.ok, true);

      const recalc1 = await recalcFn({});
      assert.equal(recalc1.data.ok, true);
      assert.ok(recalc1.data.processedBuysCount >= 1);
      assert.ok(recalc1.data.processedLeagueSellsCount >= 1);

      const snapA1 = await getDoc(doc(clientDb, 'all_players', 'p_dyn_a'));
      const snapB1 = await getDoc(doc(clientDb, 'all_players', 'p_dyn_b'));
      const snapC1 = await getDoc(doc(clientDb, 'all_players', 'p_dyn_c'));

      // p_dyn_a: +300k * 0.20 + 20k = +80k -> 1.080.000 rotunjit la multiplu de 25k = 1.075.000
      assert.equal(snapA1.data()?.marketValue, 1_075_000);
      assert.equal(snapA1.data()?.previousMarketValue, 1_000_000);

      // p_dyn_b: -3% * 800.000 = -24.000 -> 776.000 rotunjit la multiplu de 10k = 780.000
      assert.equal(snapB1.data()?.marketValue, 780_000);
      assert.equal(snapB1.data()?.previousMarketValue, 800_000);

      // p_dyn_c: netranzacționat -> ramane exact €80.000 (fara prag fals de €400.000 sau random)
      assert.equal(snapC1.data()?.marketValue, 80_000);

      // 5. Idempotenta: a doua rulare imediat fara tranzactii noi nu mai modifica nicio cota
      const recalc2 = await recalcFn({});
      assert.equal(recalc2.data.ok, true);
      assert.equal(recalc2.data.updatedCount, 0);
      assert.equal(recalc2.data.processedBuysCount, 0);
      assert.equal(recalc2.data.processedLeagueSellsCount, 0);

      const snapA2 = await getDoc(doc(clientDb, 'all_players', 'p_dyn_a'));
      const snapB2 = await getDoc(doc(clientDb, 'all_players', 'p_dyn_b'));
      const snapC2 = await getDoc(doc(clientDb, 'all_players', 'p_dyn_c'));
      assert.equal(snapA2.data()?.marketValue, 1_075_000);
      assert.equal(snapB2.data()?.marketValue, 780_000);
      assert.equal(snapC2.data()?.marketValue, 80_000);
    });

    it('NEGATIV: user normal nu poate apela finalizeMatchdayScores (permission-denied, zero modificari)', async () => {
      await seedMasterPlayersRest(buildStandard14Players('p_'));
      const emailNorm = `norm_fin_${Date.now()}@supermanager.ro`;
      const cred = await createUserWithEmailAndPassword(clientAuth, emailNorm, 'Parola123!');
      const normUid = cred.user.uid;

      const initUser = httpsCallable<any, any>(clientFunctions, 'initializeUserAccount');
      const createLeagueFn = httpsCallable<any, any>(clientFunctions, 'createLeague');
      const saveStarterFn = httpsCallable<any, any>(clientFunctions, 'saveStarterSquad');
      const finalizeFn = httpsCallable<any, any>(clientFunctions, 'finalizeMatchdayScores');

      await initUser({ name: 'User Normal', teamName: 'Normal FC' });
      const leagueRes = await createLeagueFn({
        name: 'Liga NonAdmin Test',
        startingBudget: 50_000_000,
        maxSameClubPlayers: 3,
      });
      const leagueId = leagueRes.data.league.id;

      await seedManagerSquadWithOwnershipRest({
        leagueId,
        uid: normUid,
        formation: '4-4-2',
        startingSlots: {
          gk: 'p_gk1',
          lb: 'p_d1',
          lcb: 'p_d2',
          rcb: 'p_d3',
          rb: 'p_d4',
          lm: 'p_m1',
          lcm: 'p_m2',
          rcm: 'p_m3',
          rm: 'p_m4',
          ls: 'p_fabry',
          rs: 'p_f2',
        },
        benchPlayerIds: ['p_gk2', 'p_b1', 'p_b2'],
        captainPlayerId: 'p_fabry',
        squadValue: 14_000_000,
      });

      const memberBeforeSnap = await getDoc(doc(clientDb, 'league_members', `${leagueId}_${normUid}`));
      assert.equal(memberBeforeSnap.exists(), true);

      const fixId = `fix_non_admin_${Date.now()}`;
      await assert.rejects(
        () =>
          finalizeFn({
            fixtureId: fixId,
            gameweek: 5,
            homeClubId: 'corvinul',
            awayClubId: 'fcsb',
            homeScore: 1,
            awayScore: 0,
            playersData: [
              {
                id: 'p_fabry',
                name: 'Andrej Fabry',
                clubId: 'corvinul',
                position: 'FWD',
                minutesPlayed: 90,
                isStarter: true,
              },
            ],
          }),
        (err: any) => err?.code === 'functions/permission-denied'
      );

      const memberAfterSnap = await getDoc(doc(clientDb, 'league_members', `${leagueId}_${normUid}`));
      assert.deepEqual(memberAfterSnap.data(), memberBeforeSnap.data());
      assert.equal(memberAfterSnap.data()?.totalPoints, 0);
      assert.equal(memberAfterSnap.data()?.matchdayPoints, 0);
      assert.equal(memberAfterSnap.data()?.pointsTotal, undefined);

      const finSnap = await getDoc(doc(clientDb, 'finalized_matches', fixId));
      assert.equal(finSnap.exists(), false);
    });

    it('CONCURENTA: Promise.all cu 2 apeluri finalizeMatchdayScores pe acelasi fixtureId acorda punctele o singura data', async () => {
      await seedMasterPlayersRest(buildStandard14Players('p_'));
      const emailConc = `conc_fin_${Date.now()}@supermanager.ro`;
      const cred = await createUserWithEmailAndPassword(clientAuth, emailConc, 'Parola123!');
      const mgrUid = cred.user.uid;

      const initUser = httpsCallable<any, any>(clientFunctions, 'initializeUserAccount');
      const createLeagueFn = httpsCallable<any, any>(clientFunctions, 'createLeague');
      const saveStarterFn = httpsCallable<any, any>(clientFunctions, 'saveStarterSquad');
      const finalizeFn = httpsCallable<any, any>(clientFunctions, 'finalizeMatchdayScores');

      await initUser({ name: 'Manager Concurenta', teamName: 'FC Concurenta' });
      const leagueRes = await createLeagueFn({
        name: 'Liga Concurenta FT',
        startingBudget: 50_000_000,
        maxSameClubPlayers: 3,
      });
      const leagueId = leagueRes.data.league.id;

      await seedManagerSquadWithOwnershipRest({
        leagueId,
        uid: mgrUid,
        formation: '4-4-2',
        startingSlots: {
          gk: 'p_gk1',
          lb: 'p_d1',
          lcb: 'p_d2',
          rcb: 'p_d3',
          rb: 'p_d4',
          lm: 'p_m1',
          lcm: 'p_m2',
          rcm: 'p_m3',
          rm: 'p_m4',
          ls: 'p_fabry',
          rs: 'p_f2',
        },
        benchPlayerIds: ['p_gk2', 'p_b1', 'p_b2'],
        captainPlayerId: 'p_fabry',
        squadValue: 14_000_000,
      });

      await grantAdminRole(mgrUid, emailConc);

      const concFixId = `fix_conc_${Date.now()}`;
      const payload = {
        fixtureId: concFixId,
        gameweek: 7,
        homeClubId: 'corvinul',
        awayClubId: 'fcsb',
        homeScore: 2,
        awayScore: 0,
        playersData: [
          {
            id: 'p_fabry',
            name: 'Andrej Fabry',
            clubId: 'corvinul',
            position: 'FWD',
            sportmonksId: 9001,
            minutesPlayed: 90,
            isStarter: true,
            sportmonksDetails: [{ type_id: 52, value: 1 }],
          },
        ],
      };

      const [r1, r2] = await Promise.all([finalizeFn(payload), finalizeFn(payload)]);
      assert.equal(r1.data.success, true);
      assert.equal(r2.data.success, true);

      const alreadyFlags = [r1.data.alreadyFinalized, r2.data.alreadyFinalized].sort();
      assert.deepEqual(alreadyFlags, [false, true]);

      const memberSnap = await getDoc(doc(clientDb, 'league_members', `${leagueId}_${mgrUid}`));
      assert.equal(memberSnap.data()?.totalPoints, 178);
      assert.equal(memberSnap.data()?.matchdayPoints, 178);
      assert.equal(memberSnap.data()?.matchdayGameweek, 7);
      assert.equal(memberSnap.data()?.pointsTotal, undefined);
      assert.equal(memberSnap.data()?.pointsMatchday, undefined);

      const gwScoreSnap = await getDoc(
        doc(clientDb, 'gameweek_results', 'gw_7', 'scores', mgrUid)
      );
      assert.equal(gwScoreSnap.exists(), true);
      assert.equal(gwScoreSnap.data()?.pointsMatchday, 178);
    });

    it('NEGATIV & ETAPA & RECOVERY: valideaza argumente, citeste app_settings/season si permite refinalizarea din status FAILED', async () => {
      await seedMasterPlayersRest(buildStandard14Players('p_'));
      const emailCfg = `cfg_fin_${Date.now()}@supermanager.ro`;
      const cred = await createUserWithEmailAndPassword(clientAuth, emailCfg, 'Parola123!');
      const mgrUid = cred.user.uid;

      const initUser = httpsCallable<any, any>(clientFunctions, 'initializeUserAccount');
      const createLeagueFn = httpsCallable<any, any>(clientFunctions, 'createLeague');
      const saveStarterFn = httpsCallable<any, any>(clientFunctions, 'saveStarterSquad');
      const finalizeFn = httpsCallable<any, any>(clientFunctions, 'finalizeMatchdayScores');

      await initUser({ name: 'Manager Config', teamName: 'FC Config' });
      const leagueRes = await createLeagueFn({
        name: 'Liga Config FT',
        startingBudget: 50_000_000,
        maxSameClubPlayers: 3,
      });
      const leagueId = leagueRes.data.league.id;

      await seedManagerSquadWithOwnershipRest({
        leagueId,
        uid: mgrUid,
        formation: '4-4-2',
        startingSlots: {
          gk: 'p_gk1',
          lb: 'p_d1',
          lcb: 'p_d2',
          rcb: 'p_d3',
          rb: 'p_d4',
          lm: 'p_m1',
          lcm: 'p_m2',
          rcm: 'p_m3',
          rm: 'p_m4',
          ls: 'p_fabry',
          rs: 'p_f2',
        },
        benchPlayerIds: ['p_gk2', 'p_b1', 'p_b2'],
        captainPlayerId: 'p_fabry',
        squadValue: 14_000_000,
      });

      await grantAdminRole(mgrUid, emailCfg);

      // 1. NEGATIV: lipsa homeClubId sau scor invalid -> invalid-argument
      await assert.rejects(
        () =>
          finalizeFn({
            fixtureId: 'fix_bad_args_1',
            gameweek: 5,
            homeClubId: '',
            awayClubId: 'fcsb',
            homeScore: 1,
            awayScore: 0,
          }),
        (err: any) => err?.code === 'functions/invalid-argument'
      );

      await assert.rejects(
        () =>
          finalizeFn({
            fixtureId: 'fix_bad_args_2',
            gameweek: 5,
            homeClubId: 'corvinul',
            awayClubId: 'fcsb',
            homeScore: -1,
            awayScore: 0,
          }),
        (err: any) => err?.code === 'functions/invalid-argument'
      );

      await assert.rejects(
        () =>
          finalizeFn({
            fixtureId: 'fix_bad_args_3',
            gameweek: 5,
            homeClubId: 'corvinul',
            awayClubId: 'fcsb',
            homeScore: 1.5,
            awayScore: 0,
          }),
        (err: any) => err?.code === 'functions/invalid-argument'
      );

      // 2. ETAPA: fara gameweek in request si fara app_settings/season -> failed-precondition
      await seedSeasonGameweek(null);
      await assert.rejects(
        () =>
          finalizeFn({
            fixtureId: `fix_no_gw_${Date.now()}`,
            homeClubId: 'corvinul',
            awayClubId: 'fcsb',
            homeScore: 2,
            awayScore: 0,
          }),
        (err: any) => err?.code === 'functions/failed-precondition'
      );

      // 3. ETAPA: cu app_settings/season.currentGameweek = 5 si fara gameweek in request -> scrie in gameweek_results/gw_5/...
      await seedSeasonGameweek(5);
      const gw5FixId = `fix_gw5_${Date.now()}`;
      const gw5Res = await finalizeFn({
        fixtureId: gw5FixId,
        homeClubId: 'corvinul',
        awayClubId: 'fcsb',
        homeScore: 2,
        awayScore: 0,
        playersData: [
          {
            id: 'p_fabry',
            name: 'Andrej Fabry',
            clubId: 'corvinul',
            position: 'FWD',
            sportmonksId: 9001,
            minutesPlayed: 90,
            isStarter: true,
            sportmonksDetails: [{ type_id: 52, value: 1 }],
          },
        ],
      });
      assert.equal(gw5Res.data.success, true);
      assert.equal(gw5Res.data.alreadyFinalized, false);
      assert.equal(gw5Res.data.gameweek, 5);

      const gw5MgrSnap = await getDoc(
        doc(clientDb, 'gameweek_results', 'gw_5', 'scores', mgrUid)
      );
      assert.equal(gw5MgrSnap.exists(), true);
      assert.equal(gw5MgrSnap.data()?.pointsMatchday, 178);

      const gw5PlayerSnap = await getDoc(
        doc(clientDb, 'gameweek_results', 'gw_5', 'player_scores', 'p_fabry')
      );
      assert.equal(gw5PlayerSnap.exists(), true);
      assert.equal(gw5PlayerSnap.data()?.points, 89);

      const leagueMemSnap = await getDoc(doc(clientDb, 'league_members', `${leagueId}_${mgrUid}`));
      assert.equal(leagueMemSnap.data()?.totalPoints, 178);
      assert.equal(leagueMemSnap.data()?.matchdayPoints, 178);
      assert.equal(leagueMemSnap.data()?.matchdayGameweek, 5);
      assert.equal(leagueMemSnap.data()?.pointsTotal, undefined);
      assert.equal(leagueMemSnap.data()?.pointsMatchday, undefined);

      // 4. RECOVERY FAILED: un meci esuat dupa rezervare devine status: 'FAILED' si poate fi refinalizat de admin
      const failedFixId = `fix_failed_retry_${Date.now()}`;
      const seedFailedStatsRes = await fetch(
        `http://127.0.0.1:${FIRESTORE_PORT}/v1/projects/${PROJECT_ID}/databases/(default)/documents/fixture_player_stats/${failedFixId}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer owner',
          },
          body: JSON.stringify({
            fields: {
              fixtureId: { stringValue: failedFixId },
              isFT: { booleanValue: true },
              players: {
                mapValue: {
                  fields: {
                    '9999': {
                      mapValue: {
                        fields: {
                          minutes: { integerValue: '90' },
                          isStarter: { booleanValue: true },
                        },
                      },
                    },
                  },
                },
              },
            },
          }),
        }
      );
      assert.equal(seedFailedStatsRes.ok, true);

      await assert.rejects(
        () =>
          finalizeFn({
            fixtureId: failedFixId,
            homeClubId: 'club_gol_inexistent_1',
            awayClubId: 'club_gol_inexistent_2',
            homeScore: 0,
            awayScore: 0,
          }),
        (err: any) => err?.code === 'functions/failed-precondition'
      );

      const failedDocSnap = await getDoc(doc(clientDb, 'finalized_matches', failedFixId));
      assert.equal(failedDocSnap.exists(), true);
      assert.equal(failedDocSnap.data()?.status, 'FAILED');

      const retryRes = await finalizeFn({
        fixtureId: failedFixId,
        homeClubId: 'corvinul',
        awayClubId: 'fcsb',
        homeScore: 2,
        awayScore: 0,
        playersData: [
          {
            id: 'p_fabry',
            name: 'Andrej Fabry',
            clubId: 'corvinul',
            position: 'FWD',
            sportmonksId: 9001,
            minutesPlayed: 90,
            isStarter: true,
            sportmonksDetails: [{ type_id: 52, value: 1 }],
          },
        ],
      });
      assert.equal(retryRes.data.success, true);
      assert.equal(retryRes.data.alreadyFinalized, false);

      const recoveredDocSnap = await getDoc(doc(clientDb, 'finalized_matches', failedFixId));
      assert.equal(recoveredDocSnap.data()?.status, 'FINALIZED');
    });

    it('PARTICIPARE CORECTA: rezervele neintrate iau 0p, rezervele intrate iau +3p, lipsa formation_position cu type_id=12 nu e titular si custom_players nu se creeaza inutil', async () => {
      const emailPart = `part_test_${Date.now()}@supermanager.ro`;
      const cred = await createUserWithEmailAndPassword(clientAuth, emailPart, 'Parola123!');
      await grantAdminRole(cred.user.uid, emailPart);

      const baseDocUrl = `http://127.0.0.1:${FIRESTORE_PORT}/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
      const ownerHeaders = {
        'Content-Type': 'application/json',
        Authorization: 'Bearer owner',
      };

      const seedPlayer = async (
        id: string,
        clubId: string,
        position: string,
        smId: number,
        extraFields: Record<string, any> = {}
      ) => {
        const res = await fetch(`${baseDocUrl}/all_players/${id}`, {
          method: 'PATCH',
          headers: ownerHeaders,
          body: JSON.stringify({
            fields: {
              id: { stringValue: id },
              name: { stringValue: `Jucator ${id}` },
              clubId: { stringValue: clubId },
              position: { stringValue: position },
              sportmonksId: { integerValue: String(smId) },
              pointsTotal: { integerValue: '0' },
              pointsMatchday: { integerValue: '0' },
              ...extraFields,
            },
          }),
        });
        assert.equal(res.ok, true);
      };

      await seedPlayer('p_part_starter', 'uta', 'FWD', 91001);
      await seedPlayer('p_part_sub_in', 'uta', 'MID', 91002);
      await seedPlayer('p_part_unused', 'uta', 'DEF', 91003, {
        lastMatchDetails: {
          mapValue: {
            fields: {
              fixtureId: { stringValue: 'prev_fixture_keep' },
              gameweek: { integerValue: '4' },
              points: { integerValue: '33' },
              minutesPlayed: { integerValue: '90' },
            },
          },
        },
      });
      await seedPlayer('p_part_no_form', 'otelul', 'MID', 91004);
      // Jucator cu pointsMatchday vechi = 50, fara actiuni in meciul curent
      await seedPlayer('p_part_stale_pts', 'uta', 'MID', 91005, {
        pointsMatchday: { integerValue: '50' },
      });

      const refreshLive = httpsCallable<any, any>(clientFunctions, 'refreshLiveMatches');
      const finalizeFn = httpsCallable<any, any>(clientFunctions, 'finalizeMatchdayScores');
      const fixId = `991001${Date.now() % 10000}`;

      const liveRes = await refreshLive({
        mockMatches: [
          {
            id: Number(fixId),
            league_id: 474,
            status: 'FT',
            homeTeamId: 201,
            scores: [
              { description: 'CURRENT', score: { participant: 'home', goals: 1 } },
              { description: 'CURRENT', score: { participant: 'away', goals: 0 } },
            ],
            lineups: [
              {
                player_id: 91001,
                team_id: 201,
                type_id: 11, // Titular
                formation_position: 9,
                position: 'FWD',
                details: [{ type_id: 119, value: 90 }],
              },
              {
                player_id: 91002,
                team_id: 201,
                type_id: 12, // Rezerva intrata
                formation_position: 14,
                position: 'MID',
                details: [{ type_id: 119, value: 30 }],
              },
              {
                player_id: 91003,
                team_id: 201,
                type_id: 12, // Rezerva NEINTRATA (fara 119)
                formation_position: null,
                position: 'DEF',
                details: [],
              },
              {
                player_id: 91004,
                team_id: 202,
                type_id: 12, // Rezerva intrata 20', FARA formation_position
                position: 'MID',
                details: [{ type_id: 119, value: 20 }],
              },
              {
                player_id: 91005,
                team_id: 201,
                type_id: 11, // Titular 90', 0 actiuni (are pointsMatchday=50 vechi in all_players)
                formation_position: 8,
                position: 'MID',
                details: [{ type_id: 119, value: 90 }],
              },
            ],
          },
        ],
      });
      assert.equal(liveRes.data.success, true);

      // Verificam snapshot-ul per meci din fixture_player_stats/{fixId}
      const statsSnap = await getDoc(doc(clientDb, 'fixture_player_stats', fixId));
      assert.equal(statsSnap.exists(), true);
      assert.equal(statsSnap.data()?.players?.['91003']?.minutes, 0);
      assert.equal(statsSnap.data()?.players?.['91003']?.isStarter, false);
      assert.equal(statsSnap.data()?.players?.['91004']?.isStarter, false);

      // Finalizam FARA playersData (serverul preia tot din fixture_player_stats)
      await seedSeasonGameweek(8);
      const finRes = await finalizeFn({
        fixtureId: fixId,
        homeClubId: 'uta',
        awayClubId: 'otelul',
        homeScore: 1,
        awayScore: 0,
      });
      assert.equal(finRes.data.success, true);

      // Rezerva neintrata: 0p si 0 min in player_scores; lastMatchDetails NU a fost suprascris; custom_players NU a fost creat
      assert.equal(finRes.data.finalizedPlayerPoints['p_part_unused'], 0);
      const unusedGwSnap = await getDoc(
        doc(clientDb, 'gameweek_results', 'gw_8', 'player_scores', 'p_part_unused')
      );
      assert.equal(unusedGwSnap.data()?.points, 0);
      assert.equal(unusedGwSnap.data()?.minutesPlayed, 0);

      const unusedPlayerSnap = await getDoc(doc(clientDb, 'all_players', 'p_part_unused'));
      assert.equal(unusedPlayerSnap.data()?.lastMatchDetails?.fixtureId, 'prev_fixture_keep');
      assert.equal(unusedPlayerSnap.data()?.lastMatchDetails?.points, 33);

      const unusedCustomSnap = await getDoc(doc(clientDb, 'custom_players', 'p_part_unused'));
      assert.equal(unusedCustomSnap.exists(), false);
      const starterCustomSnap = await getDoc(doc(clientDb, 'custom_players', 'p_part_starter'));
      assert.equal(starterCustomSnap.exists(), false);

      // Rezerva intrata 30': +1p rezerva +3p minute +15p victorie +5p gol echipa = 24p
      assert.equal(finRes.data.finalizedPlayerPoints['p_part_sub_in'], 24);
      const subInSnap = await getDoc(doc(clientDb, 'all_players', 'p_part_sub_in'));
      assert.equal(subInSnap.data()?.lastMatchDetails?.contextualPoints?.starter, 1);
      assert.deepEqual(subInSnap.data()?.lastMatchDetails?.detailedStats, {
        goals: 0,
        assists: 0,
        ownGoals: 0,
      });

      // Jucatorul fara formation_position + type_id=12 intrat 20': NU e titular (+1p, NU +5p)
      // +1p rezerva +2p (20 min) -15p infrangere -5p gol primit = -17p
      assert.equal(finRes.data.finalizedPlayerPoints['p_part_no_form'], -17);
      const noFormSnap = await getDoc(doc(clientDb, 'all_players', 'p_part_no_form'));
      assert.equal(noFormSnap.data()?.lastMatchDetails?.isStarter, false);
      assert.equal(noFormSnap.data()?.lastMatchDetails?.contextualPoints?.starter, 1);

      // Jucatorul cu pointsMatchday=50 vechi si 0 actiuni in acest meci NU ia cele 50p:
      // +5p titular +9p (90 min) +15p victorie +5p gol echipa = 34p
      assert.equal(finRes.data.finalizedPlayerPoints['p_part_stale_pts'], 34);
    });

    it('IZOLARE MECIURI & VALIDARE: datele vechi din live_matches/current nu contamineaza alt meci; playersData incomplet da invalid-argument', async () => {
      const emailIso = `iso_test_${Date.now()}@supermanager.ro`;
      const cred = await createUserWithEmailAndPassword(clientAuth, emailIso, 'Parola123!');
      await grantAdminRole(cred.user.uid, emailIso);

      const baseDocUrl = `http://127.0.0.1:${FIRESTORE_PORT}/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
      const ownerHeaders = {
        'Content-Type': 'application/json',
        Authorization: 'Bearer owner',
      };

      const seedPl = async (id: string, clubId: string, smId: number) => {
        const res = await fetch(`${baseDocUrl}/all_players/${id}`, {
          method: 'PATCH',
          headers: ownerHeaders,
          body: JSON.stringify({
            fields: {
              id: { stringValue: id },
              name: { stringValue: `Iso ${id}` },
              clubId: { stringValue: clubId },
              position: { stringValue: 'MID' },
              sportmonksId: { integerValue: String(smId) },
            },
          }),
        });
        assert.equal(res.ok, true);
      };

      await seedPl('p_iso_a', 'petrolul', 92001);
      await seedPl('p_iso_b', 'iasi', 92002);

      const refreshLive = httpsCallable<any, any>(clientFunctions, 'refreshLiveMatches');
      const finalizeFn = httpsCallable<any, any>(clientFunctions, 'finalizeMatchdayScores');

      // 1. Meci vechi pune p_iso_a (92001) cu gol in live_matches/current
      await refreshLive({
        mockMatches: [
          {
            id: 880001,
            league_id: 474,
            status: 'FT',
            homeTeamId: 301,
            scores: [
              { description: 'CURRENT', score: { participant: 'home', goals: 1 } },
              { description: 'CURRENT', score: { participant: 'away', goals: 0 } },
            ],
            lineups: [
              {
                player_id: 92001,
                team_id: 301,
                type_id: 11,
                details: [
                  { type_id: 119, value: 90 },
                  { type_id: 52, value: 1 },
                ],
              },
            ],
          },
        ],
      });

      // 2. Meci nou (880002) il are doar pe 92002, NU si pe 92001
      await refreshLive({
        mockMatches: [
          {
            id: 880002,
            league_id: 474,
            status: 'FT',
            homeTeamId: 301,
            scores: [
              { description: 'CURRENT', score: { participant: 'home', goals: 0 } },
              { description: 'CURRENT', score: { participant: 'away', goals: 0 } },
            ],
            lineups: [
              {
                player_id: 92002,
                team_id: 302,
                type_id: 11,
                details: [{ type_id: 119, value: 90 }],
              },
            ],
          },
        ],
      });

      const finNew = await finalizeFn({
        fixtureId: '880002',
        gameweek: 9,
        homeClubId: 'petrolul',
        awayClubId: 'iasi',
        homeScore: 0,
        awayScore: 0,
      });
      assert.equal(finNew.data.success, true);
      // Datele vechi din 880001 NU se aplica la 880002
      assert.equal(finNew.data.finalizedPlayerPoints['p_iso_a'], 0);
      assert.ok(finNew.data.finalizedPlayerPoints['p_iso_b'] > 0);

      // 3. Fara Sportmonks si fara playersData -> failed-precondition si NU lasa document in finalized_matches
      const fixNoData = `fix_no_participation_${Date.now()}`;
      await assert.rejects(
        () =>
          finalizeFn({
            fixtureId: fixNoData,
            gameweek: 9,
            homeClubId: 'petrolul',
            awayClubId: 'iasi',
            homeScore: 1,
            awayScore: 1,
          }),
        (err: any) => err?.code === 'functions/failed-precondition'
      );
      const noDataDoc = await getDoc(doc(clientDb, 'finalized_matches', fixNoData));
      assert.equal(noDataDoc.exists(), false);

      // 4. playersData incomplet (lipseste isStarter) -> invalid-argument cu ID-ul jucatorului
      await assert.rejects(
        () =>
          finalizeFn({
            fixtureId: `fix_bad_pd_${Date.now()}`,
            gameweek: 9,
            homeClubId: 'petrolul',
            awayClubId: 'iasi',
            homeScore: 1,
            awayScore: 1,
            playersData: [
              {
                id: 'p_missing_is_starter',
                name: 'Incomplet',
                clubId: 'petrolul',
                position: 'MID',
                minutesPlayed: 60,
              },
            ],
          }),
        (err: any) =>
          err?.code === 'functions/invalid-argument' &&
          String(err?.message || '').includes('p_missing_is_starter')
      );
    });

    it('CLASAMENT DE LA 0 & RESETARE ETAPA: ligile incep de la 0, iar matchdayPoints se reseteaza automat in etapa noua', async () => {
      const pass = 'Parola123!';
      const initUser = httpsCallable<any, any>(clientFunctions, 'initializeUserAccount');
      const createLeagueFn = httpsCallable<any, any>(clientFunctions, 'createLeague');
      const joinLeagueFn = httpsCallable<any, any>(clientFunctions, 'joinLeagueByCode');
      const respondReqFn = httpsCallable<any, any>(clientFunctions, 'respondLeagueJoinRequest');
      const saveStarterFn = httpsCallable<any, any>(clientFunctions, 'saveStarterSquad');
      const finalizeFn = httpsCallable<any, any>(clientFunctions, 'finalizeMatchdayScores');

      // Creator
      const emailCr = `cr_zero_${Date.now()}@supermanager.ro`;
      const credCr = await createUserWithEmailAndPassword(clientAuth, emailCr, pass);
      const crUid = credCr.user.uid;
      await initUser({ name: 'Creator Zero', teamName: 'Zero FC' });
      const lgRes = await createLeagueFn({
        name: 'Liga Zero & Etape',
        startingBudget: 50_000_000,
        maxSameClubPlayers: 3,
      });
      assert.equal(lgRes.data.member.totalPoints, 0);
      assert.equal(lgRes.data.member.matchdayPoints, 0);
      const lgId = lgRes.data.league.id;
      const lgCode = lgRes.data.league.code;

      await seedMasterPlayersRest([
        { id: 'p_fabry', position: 'FWD', clubId: 'corvinul', name: 'Andrej Fabry' },
        { id: 'p_gw_two', position: 'MID', clubId: 'sepsi', name: 'Player Two' },
      ]);

      await seedManagerSquadWithOwnershipRest({
        leagueId: lgId,
        uid: crUid,
        formation: '4-4-2',
        startingSlots: {
          ls: 'p_fabry',
          lm: 'p_gw_two',
        },
        benchPlayerIds: [],
        captainPlayerId: null,
        squadValue: 5_000_000,
      });

      // Joiner direct (fara aprobare)
      const credJoinDirect = await createUserWithEmailAndPassword(
        clientAuth,
        `join_dir_${Date.now()}@supermanager.ro`,
        pass
      );
      await initUser({ name: 'Direct Joiner', teamName: 'Direct FC' });
      const directRes = await joinLeagueFn({ code: lgCode });
      assert.equal(directRes.data.member.totalPoints, 0);
      assert.equal(directRes.data.member.matchdayPoints, 0);

      // Joiner cu aprobare (activam requireApproval: true pe liga din Creator)
      await signInWithEmailAndPassword(clientAuth, emailCr, pass);
      const updateLeagueSettingsFn = httpsCallable<any, any>(
        clientFunctions,
        'updateLeagueSettingsServer'
      );
      await updateLeagueSettingsFn({ leagueId: lgId, requireApproval: true });

      const credJoinReq = await createUserWithEmailAndPassword(
        clientAuth,
        `join_req_${Date.now()}@supermanager.ro`,
        pass
      );
      const reqUid = credJoinReq.user.uid;
      await initUser({ name: 'Req Joiner', teamName: 'Req FC' });
      const reqJoinRes = await joinLeagueFn({ code: lgCode });

      // Ne intoarcem pe creator si aprobam cererea + acordam admin pentru finalizare
      await signInWithEmailAndPassword(clientAuth, emailCr, pass);
      const approveRes = await respondReqFn({
        requestId: reqJoinRes.data.requestId,
        decision: 'accepted',
      });
      assert.equal(approveRes.data.member.totalPoints, 0);
      assert.equal(approveRes.data.member.matchdayPoints, 0);

      const reqMemberSnap = await getDoc(doc(clientDb, 'league_members', `${lgId}_${reqUid}`));
      assert.equal(reqMemberSnap.data()?.totalPoints, 0);
      assert.equal(reqMemberSnap.data()?.matchdayPoints, 0);

      await grantAdminRole(crUid, emailCr);

      // Etapa 5, Meci 1 (p_fabry joaca 90 min, titular, fara actiuni -> 39p in victoria 2-0)
      await finalizeFn({
        fixtureId: `fix_gw5_m1_${Date.now()}`,
        gameweek: 5,
        homeClubId: 'corvinul',
        awayClubId: 'fcsb',
        homeScore: 2,
        awayScore: 0,
        playersData: [
          {
            id: 'p_fabry',
            name: 'Andrej Fabry',
            clubId: 'corvinul',
            position: 'FWD',
            minutesPlayed: 90,
            isStarter: true,
          },
        ],
      });

      const afterM1 = await getDoc(doc(clientDb, 'league_members', `${lgId}_${crUid}`));
      assert.equal(afterM1.data()?.matchdayPoints, 39);
      assert.equal(afterM1.data()?.totalPoints, 39);
      assert.equal(afterM1.data()?.matchdayGameweek, 5);
      assert.equal('pointsTotal' in (afterM1.data() || {}), false);
      assert.equal('pointsMatchday' in (afterM1.data() || {}), false);

      // Etapa 5, Meci 2 (p_gw_two joaca 90 min, titular, 0-0 -> 5+9+0 = 14p) -> matchdayPoints = 39 + 14 = 53
      await finalizeFn({
        fixtureId: `fix_gw5_m2_${Date.now()}`,
        gameweek: 5,
        homeClubId: 'sepsi',
        awayClubId: 'farul',
        homeScore: 0,
        awayScore: 0,
        playersData: [
          {
            id: 'p_gw_two',
            name: 'Player Two',
            clubId: 'sepsi',
            position: 'MID',
            minutesPlayed: 90,
            isStarter: true,
          },
        ],
      });

      const afterM2 = await getDoc(doc(clientDb, 'league_members', `${lgId}_${crUid}`));
      assert.equal(afterM2.data()?.matchdayPoints, 53);
      assert.equal(afterM2.data()?.totalPoints, 53);
      assert.equal(afterM2.data()?.matchdayGameweek, 5);

      // Etapa 6, Meci 3 (p_fabry, 0-0, 90 min, titular -> 5+9+0 = 14p) -> matchdayPoints RESETAT la 14, totalPoints = 53 + 14 = 67
      await finalizeFn({
        fixtureId: `fix_gw6_m3_${Date.now()}`,
        gameweek: 6,
        homeClubId: 'corvinul',
        awayClubId: 'farul',
        homeScore: 0,
        awayScore: 0,
        playersData: [
          {
            id: 'p_fabry',
            name: 'Andrej Fabry',
            clubId: 'corvinul',
            position: 'FWD',
            minutesPlayed: 90,
            isStarter: true,
          },
        ],
      });

      const afterM3 = await getDoc(doc(clientDb, 'league_members', `${lgId}_${crUid}`));
      assert.equal(afterM3.data()?.matchdayPoints, 14);
      assert.equal(afterM3.data()?.matchdayGameweek, 6);
      assert.equal(afterM3.data()?.totalPoints, 67);
      assert.equal(directRes.data.member.userId, credJoinDirect.user.uid);
    });

    it('RECOVERY STALE FINALIZING & LIMITA 500 OP: preia FINALIZING > 10 min, ignora < 10 min si respinge > 500 operatii fara scrieri', async () => {
      const emailAtomic = `atomic_test_${Date.now()}@supermanager.ro`;
      const cred = await createUserWithEmailAndPassword(clientAuth, emailAtomic, 'Parola123!');
      const mgrUid = cred.user.uid;

      const initUser = httpsCallable<any, any>(clientFunctions, 'initializeUserAccount');
      const createLeagueFn = httpsCallable<any, any>(clientFunctions, 'createLeague');
      const saveStarterFn = httpsCallable<any, any>(clientFunctions, 'saveStarterSquad');
      const finalizeFn = httpsCallable<any, any>(clientFunctions, 'finalizeMatchdayScores');

      await initUser({ name: 'Manager Atomic', teamName: 'Atomic FC' });
      const lgRes = await createLeagueFn({
        name: 'Liga Atomic Test',
        startingBudget: 50_000_000,
        maxSameClubPlayers: 3,
      });
      const lgId = lgRes.data.league.id;

      await seedMasterPlayersRest([
        { id: 'p_bulk_check_0', position: 'MID', clubId: 'club_bulk_a', name: 'Bulk Player 0' },
      ]);

      await saveStarterFn({
        formation: '4-4-2',
        startingSlots: { lcm: 'p_bulk_check_0' },
        benchPlayerIds: [],
        captainPlayerId: null,
        squadValue: 1_000_000,
      });

      await grantAdminRole(mgrUid, emailAtomic);

      const baseDocUrl = `http://127.0.0.1:${FIRESTORE_PORT}/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
      const ownerHeaders = {
        'Content-Type': 'application/json',
        Authorization: 'Bearer owner',
      };

      const seedFinalizingDoc = async (fixId: string, minutesAgo: number) => {
        const startedAt = new Date(Date.now() - minutesAgo * 60 * 1000).toISOString();
        const res = await fetch(`${baseDocUrl}/finalized_matches/${fixId}`, {
          method: 'PATCH',
          headers: ownerHeaders,
          body: JSON.stringify({
            fields: {
              fixtureId: { stringValue: fixId },
              status: { stringValue: 'FINALIZING' },
              startedAt: { stringValue: startedAt },
            },
          }),
        });
        assert.equal(res.ok, true);
      };

      // 1. FINALIZING pornit acum 11 minute -> se poate relua
      const staleFixId = `fix_stale_11m_${Date.now()}`;
      await seedFinalizingDoc(staleFixId, 11);
      const staleRes = await finalizeFn({
        fixtureId: staleFixId,
        gameweek: 10,
        homeClubId: 'corvinul',
        awayClubId: 'fcsb',
        homeScore: 1,
        awayScore: 0,
        playersData: [
          {
            id: 'p_stale_ok',
            name: 'Stale Ok',
            clubId: 'corvinul',
            position: 'MID',
            minutesPlayed: 90,
            isStarter: true,
          },
        ],
      });
      assert.equal(staleRes.data.success, true);
      assert.equal(staleRes.data.alreadyFinalized, false);
      const staleDoc = await getDoc(doc(clientDb, 'finalized_matches', staleFixId));
      assert.equal(staleDoc.data()?.status, 'FINALIZED');

      // 2. FINALIZING pornit acum 2 minute -> returneaza alreadyFinalized: true
      const freshFixId = `fix_fresh_2m_${Date.now()}`;
      await seedFinalizingDoc(freshFixId, 2);
      const freshRes = await finalizeFn({
        fixtureId: freshFixId,
        gameweek: 10,
        homeClubId: 'corvinul',
        awayClubId: 'fcsb',
        homeScore: 1,
        awayScore: 0,
        playersData: [
          {
            id: 'p_fresh_skip',
            name: 'Fresh Skip',
            clubId: 'corvinul',
            position: 'MID',
            minutesPlayed: 90,
            isStarter: true,
          },
        ],
      });
      assert.equal(freshRes.data.success, true);
      assert.equal(freshRes.data.alreadyFinalized, true);

      // 3. Peste 500 de operatii -> failed-precondition si NICIO scriere in league_members / all_players
      const bigPlayersData = Array.from({ length: 260 }, (_, idx) => ({
        id: `p_bulk_check_${idx}`,
        name: `Bulk Player ${idx}`,
        clubId: idx % 2 === 0 ? 'club_bulk_a' : 'club_bulk_b',
        position: 'MID',
        minutesPlayed: 90,
        isStarter: true,
      }));
      const overLimitFixId = `fix_over_500_${Date.now()}`;
      await assert.rejects(
        () =>
          finalizeFn({
            fixtureId: overLimitFixId,
            gameweek: 10,
            homeClubId: 'club_bulk_a',
            awayClubId: 'club_bulk_b',
            homeScore: 1,
            awayScore: 1,
            playersData: bigPlayersData,
          }),
        (err: any) => err?.code === 'functions/failed-precondition'
      );

      const bulkMemberSnap = await getDoc(doc(clientDb, 'league_members', `${lgId}_${mgrUid}`));
      assert.equal(bulkMemberSnap.data()?.totalPoints, 0);
      assert.equal(bulkMemberSnap.data()?.matchdayPoints, 0);

      const bulkPlayerSnap0 = await getDoc(doc(clientDb, 'all_players', 'p_bulk_check_0'));
      assert.equal(bulkPlayerSnap0.data()?.pointsTotal, 0);
      assert.equal(bulkPlayerSnap0.data()?.lastMatchDetails, undefined);

      const bulkPlayerSnap1 = await getDoc(doc(clientDb, 'all_players', 'p_bulk_check_1'));
      assert.equal(bulkPlayerSnap1.exists(), false);
    });

    it('TASK 2B (mockFixture FT): inlocuieste isFT=false, corecteaza scorul din Sportmonks si nu modifica live_matches/current', async () => {
      const email2b = `task2b_ft_${Date.now()}@supermanager.ro`;
      const cred = await createUserWithEmailAndPassword(clientAuth, email2b, 'Parola123!');
      await grantAdminRole(cred.user.uid, email2b);

      const baseDocUrl = `http://127.0.0.1:${FIRESTORE_PORT}/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
      const ownerHeaders = {
        'Content-Type': 'application/json',
        Authorization: 'Bearer owner',
      };

      const seedPlayer = async (id: string, clubId: string, smId: number) => {
        const res = await fetch(`${baseDocUrl}/all_players/${id}`, {
          method: 'PATCH',
          headers: ownerHeaders,
          body: JSON.stringify({
            fields: {
              id: { stringValue: id },
              name: { stringValue: `Jucator ${id}` },
              clubId: { stringValue: clubId },
              position: { stringValue: 'FWD' },
              sportmonksId: { integerValue: String(smId) },
            },
          }),
        });
        assert.equal(res.ok, true);
      };

      await seedPlayer('p_2b_home', 'craiova', 93001);
      await seedPlayer('p_2b_away', 'rapid', 93002);

      // Snapshot anterior in live_matches/current pentru alt meci in desfasurare
      const sentinelRes = await fetch(`${baseDocUrl}/live_matches/current`, {
        method: 'PATCH',
        headers: ownerHeaders,
        body: JSON.stringify({
          fields: {
            status: { stringValue: 'INPLAY' },
            sentinel: { stringValue: 'do_not_touch_me' },
            updatedAt: { stringValue: '2026-12-08T10:00:00.000Z' },
          },
        }),
      });
      assert.equal(sentinelRes.ok, true);
      const liveBeforeSnap = await getDoc(doc(clientDb, 'live_matches', 'current'));

      // fixture_player_stats vechi cu isFT: false si titular cu 0 minute
      const fixId = `777001${Date.now() % 10000}`;
      const staleStatsRes = await fetch(`${baseDocUrl}/fixture_player_stats/${fixId}`, {
        method: 'PATCH',
        headers: ownerHeaders,
        body: JSON.stringify({
          fields: {
            fixtureId: { stringValue: fixId },
            isFT: { booleanValue: false },
            players: {
              mapValue: {
                fields: {
                  '93001': {
                    mapValue: {
                      fields: {
                        minutes: { integerValue: '0' },
                        isStarter: { booleanValue: true },
                      },
                    },
                  },
                },
              },
            },
          },
        }),
      });
      assert.equal(staleStatsRes.ok, true);

      const finalizeFn = httpsCallable<any, any>(clientFunctions, 'finalizeMatchdayScores');

      // Request trimite 1-1, dar mockFixture FT din Sportmonks are 2-1, titular 90' si gol in min 90+3
      const finRes = await finalizeFn({
        fixtureId: fixId,
        gameweek: 11,
        homeClubId: 'craiova',
        awayClubId: 'rapid',
        homeScore: 1,
        awayScore: 1,
        mockFixture: {
          id: Number(fixId),
          league_id: 474,
          state: { state: 'FT', short_name: 'FT', developer_name: 'FT' },
          participants: [
            { id: 501, name: 'Universitatea Craiova', meta: { location: 'home' } },
            { id: 502, name: 'FC Rapid 1923', meta: { location: 'away' } },
          ],
          scores: [
            { description: 'CURRENT', score: { participant: 'home', goals: 2 } },
            { description: 'CURRENT', score: { participant: 'away', goals: 1 } },
          ],
          lineups: [
            {
              player_id: 93001,
              team_id: 501,
              type_id: 11,
              position: 'FWD',
              details: [
                { type_id: 119, value: 90 },
                { type_id: 52, value: 1 }, // Gol (+50p)
              ],
            },
          ],
        },
      });

      assert.equal(finRes.data.success, true);
      assert.deepEqual(finRes.data.scoreCorrected, { from: [1, 1], to: [2, 1] });

      // Punctaj p_2b_home pentru 2-1:
      // 50 (gol) + 5 (titular) + 9 (90') + 15 (victorie, nu 5 egal) + 10 (2 goluri) - 5 (1 gol primit) = 84p
      assert.equal(finRes.data.finalizedPlayerPoints['p_2b_home'], 84);

      const statsAfterSnap = await getDoc(doc(clientDb, 'fixture_player_stats', fixId));
      assert.equal(statsAfterSnap.data()?.isFT, true);
      assert.equal(statsAfterSnap.data()?.source, 'sportmonks_fixture');
      assert.equal(typeof statsAfterSnap.data()?.fetchedAt, 'string');
      assert.equal(statsAfterSnap.data()?.players?.['93001']?.minutes, 90);

      // finalized_matches salveaza scorul corectat 2-1
      const finMatchSnap = await getDoc(doc(clientDb, 'finalized_matches', fixId));
      assert.equal(finMatchSnap.data()?.homeScore, 2);
      assert.equal(finMatchSnap.data()?.awayScore, 1);

      // live_matches/current NU a fost modificat deloc de finalizare
      const liveAfterSnap = await getDoc(doc(clientDb, 'live_matches', 'current'));
      assert.deepEqual(liveAfterSnap.data(), liveBeforeSnap.data());
    });

    it('TASK 2B (validari, fallback & securitate): respinge inplay / non-FT fara token / cluburi gresite, permite fallback isFT=true si playersData', async () => {
      const nonAdminEmail = `non_admin_2b_${Date.now()}@supermanager.ro`;
      await createUserWithEmailAndPassword(clientAuth, nonAdminEmail, 'Parola123!');
      const finalizeFn = httpsCallable<any, any>(clientFunctions, 'finalizeMatchdayScores');

      // Non-admin cu mockFixture -> permission-denied
      await assert.rejects(
        () =>
          finalizeFn({
            fixtureId: `fix_nonadmin_mock_${Date.now()}`,
            gameweek: 11,
            homeClubId: 'craiova',
            awayClubId: 'rapid',
            homeScore: 1,
            awayScore: 0,
            mockFixture: { id: 1, league_id: 474 },
          }),
        (err: any) => err?.code === 'functions/permission-denied'
      );

      // Admin pentru testele urmatoare
      const adminEmail2b = `admin_2b_val_${Date.now()}@supermanager.ro`;
      const adminCred = await createUserWithEmailAndPassword(clientAuth, adminEmail2b, 'Parola123!');
      await grantAdminRole(adminCred.user.uid, adminEmail2b);

      const baseDocUrl = `http://127.0.0.1:${FIRESTORE_PORT}/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
      const ownerHeaders = {
        'Content-Type': 'application/json',
        Authorization: 'Bearer owner',
      };

      const seedStatsDoc = async (id: string, isFT: boolean, smId: number) => {
        const res = await fetch(`${baseDocUrl}/fixture_player_stats/${id}`, {
          method: 'PATCH',
          headers: ownerHeaders,
          body: JSON.stringify({
            fields: {
              fixtureId: { stringValue: id },
              isFT: { booleanValue: isFT },
              players: {
                mapValue: {
                  fields: {
                    [String(smId)]: {
                      mapValue: {
                        fields: {
                          minutes: { integerValue: '90' },
                          isStarter: { booleanValue: true },
                        },
                      },
                    },
                  },
                },
              },
            },
          }),
        });
        assert.equal(res.ok, true);
      };

      // 1. mockFixture INPLAY_2ND_HALF -> failed-precondition, fara document in finalized_matches
      const inplayFixId = `fix_inplay_2b_${Date.now()}`;
      await assert.rejects(
        () =>
          finalizeFn({
            fixtureId: inplayFixId,
            gameweek: 11,
            homeClubId: 'craiova',
            awayClubId: 'rapid',
            homeScore: 1,
            awayScore: 0,
            mockFixture: {
              id: 777101,
              league_id: 474,
              state: {
                state: 'INPLAY_2ND_HALF',
                short_name: '2ND',
                developer_name: 'INPLAY_2ND_HALF',
              },
              participants: [
                { id: 501, name: 'Universitatea Craiova', meta: { location: 'home' } },
                { id: 502, name: 'FC Rapid 1923', meta: { location: 'away' } },
              ],
              lineups: [],
            },
          }),
        (err: any) => err?.code === 'functions/failed-precondition'
      );
      const inplayFinDoc = await getDoc(doc(clientDb, 'finalized_matches', inplayFixId));
      assert.equal(inplayFinDoc.exists(), false);

      // 2. Fara mockFixture si fara token, fixture_player_stats cu isFT: false -> failed-precondition & fara finalized_matches
      const nonFtFixId = `fix_non_ft_2b_${Date.now()}`;
      await seedStatsDoc(nonFtFixId, false, 93001);
      await assert.rejects(
        () =>
          finalizeFn({
            fixtureId: nonFtFixId,
            gameweek: 11,
            homeClubId: 'craiova',
            awayClubId: 'rapid',
            homeScore: 1,
            awayScore: 0,
          }),
        (err: any) => err?.code === 'functions/failed-precondition'
      );
      const nonFtFinDoc = await getDoc(doc(clientDb, 'finalized_matches', nonFtFixId));
      assert.equal(nonFtFinDoc.exists(), false);

      // 3. Fara mockFixture si fara token, fixture_player_stats cu isFT: true -> fallback reusit
      const ftFallbackFixId = `fix_ft_fb_2b_${Date.now()}`;
      await seedStatsDoc(ftFallbackFixId, true, 93001);
      const ftFbRes = await finalizeFn({
        fixtureId: ftFallbackFixId,
        gameweek: 11,
        homeClubId: 'craiova',
        awayClubId: 'rapid',
        homeScore: 1,
        awayScore: 0,
      });
      assert.equal(ftFbRes.data.success, true);
      assert.ok(ftFbRes.data.finalizedPlayerPoints['p_2b_home'] > 0);

      // 4. playersData de la admin -> finalizare reusita fara a atinge fixture_player_stats
      const manualFixId = `fix_manual_2b_${Date.now()}`;
      const manualRes = await finalizeFn({
        fixtureId: manualFixId,
        gameweek: 11,
        homeClubId: 'craiova',
        awayClubId: 'rapid',
        homeScore: 0,
        awayScore: 0,
        playersData: [
          {
            id: 'p_2b_home',
            name: 'Manual Home',
            clubId: 'craiova',
            position: 'FWD',
            minutesPlayed: 90,
            isStarter: true,
          },
        ],
      });
      assert.equal(manualRes.data.success, true);
      const manualStatsDoc = await getDoc(doc(clientDb, 'fixture_player_stats', manualFixId));
      assert.equal(manualStatsDoc.exists(), false);

      // 5. mockFixture cu alte cluburi decat homeClubId/awayClubId -> invalid-argument & fara finalized_matches
      const mismatchFixId = `fix_mismatch_clubs_${Date.now()}`;
      await assert.rejects(
        () =>
          finalizeFn({
            fixtureId: mismatchFixId,
            gameweek: 11,
            homeClubId: 'craiova',
            awayClubId: 'rapid',
            homeScore: 1,
            awayScore: 0,
            mockFixture: {
              id: 777102,
              league_id: 474,
              state: { developer_name: 'FT', short_name: 'FT' },
              participants: [
                { id: 601, name: 'FCSB', meta: { location: 'home' } },
                { id: 602, name: 'Dinamo București', meta: { location: 'away' } },
              ],
              lineups: [{ player_id: 93001, team_id: 601, type_id: 11, details: [{ type_id: 119, value: 90 }] }],
            },
          }),
        (err: any) => err?.code === 'functions/invalid-argument'
      );
      const mismatchFinDoc = await getDoc(doc(clientDb, 'finalized_matches', mismatchFixId));
      assert.equal(mismatchFinDoc.exists(), false);

      // 6. mockFixture din alta competitie (league_id != 474) -> invalid-argument
      await assert.rejects(
        () =>
          finalizeFn({
            fixtureId: `fix_wrong_league_${Date.now()}`,
            gameweek: 11,
            homeClubId: 'craiova',
            awayClubId: 'rapid',
            homeScore: 1,
            awayScore: 0,
            mockFixture: {
              id: 777103,
              league_id: 999,
              state: { developer_name: 'FT', short_name: 'FT' },
              participants: [
                { id: 501, name: 'Universitatea Craiova', meta: { location: 'home' } },
                { id: 502, name: 'FC Rapid 1923', meta: { location: 'away' } },
              ],
              lineups: [],
            },
          }),
        (err: any) => err?.code === 'functions/invalid-argument'
      );
    });
  });

  describe('Task 3: Validare saveLineup, Blocare Etapa & Snapshot-uri Inghetate', () => {
    const clearLockSettings = async (extraFields: Record<string, any> = {}) => {
      const url = `http://127.0.0.1:${FIRESTORE_PORT}/v1/projects/${PROJECT_ID}/databases/(default)/documents/app_settings/season`;
      const res = await fetch(url, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer owner',
        },
        body: JSON.stringify({
          fields: {
            lineupLockAt: { nullValue: null },
            lockMode: { stringValue: 'auto' },
            gameweekMode: { stringValue: 'auto' },
            lineupsFrozenForGameweek: { nullValue: null },
            ...extraFields,
          },
        }),
      });
      assert.equal(res.ok, true);
    };

    const seedSquadPlayers = async (uidPrefix: string) => {
      const list = [
        { id: `${uidPrefix}_gk1`, position: 'GK' as const, marketValue: 2_000_000 },
        { id: `${uidPrefix}_d1`, position: 'DEF' as const, marketValue: 1_500_000 },
        { id: `${uidPrefix}_d2`, position: 'DEF' as const, marketValue: 1_500_000 },
        { id: `${uidPrefix}_d3`, position: 'DEF' as const, marketValue: 1_500_000 },
        { id: `${uidPrefix}_d4`, position: 'DEF' as const, marketValue: 1_500_000 },
        { id: `${uidPrefix}_m1`, position: 'MID' as const, marketValue: 2_000_000 },
        { id: `${uidPrefix}_m2`, position: 'MID' as const, marketValue: 2_000_000 },
        { id: `${uidPrefix}_m3`, position: 'MID' as const, marketValue: 2_000_000 },
        { id: `${uidPrefix}_m4`, position: 'MID' as const, marketValue: 2_000_000 },
        { id: `${uidPrefix}_f1`, position: 'FWD' as const, marketValue: 3_000_000, clubId: 'fcsb' },
        { id: `${uidPrefix}_f2`, position: 'FWD' as const, marketValue: 2_500_000, clubId: 'cfr' },
        { id: `${uidPrefix}_custom_f3`, position: 'FWD' as const, marketValue: 1_800_000, collectionName: 'custom_players' as const },
        { id: `${uidPrefix}_m_bench`, position: 'MID' as const, marketValue: 1_200_000 },
        { id: `${uidPrefix}_unowned`, position: 'FWD' as const, marketValue: 4_000_000 },
      ];
      await seedMasterPlayersRest(list);
      return list;
    };

    it('SCENARII 1-5 & 7: saveStarterSquad onboarding-only + squadValue server + saveLineup validari & derivare banca', async () => {
      await clearLockSettings({ currentGameweek: { integerValue: '5' } });
      const tag = `t3v_${Date.now()}`;
      await seedSquadPlayers(tag);

      const email = `${tag}@supermanager.ro`;
      const pass = 'Parola123!';
      const cred = await createUserWithEmailAndPassword(clientAuth, email, pass);
      const uid = cred.user.uid;

      const initUser = httpsCallable<any, any>(clientFunctions, 'initializeUserAccount');
      const createLeagueFn = httpsCallable<any, any>(clientFunctions, 'createLeague');
      const saveStarterFn = httpsCallable<any, any>(clientFunctions, 'saveStarterSquad');
      const saveLineupFn = httpsCallable<any, any>(clientFunctions, 'saveLineup');

      await initUser({ name: 'T3 Validare', teamName: 'T3 FC' });
      const lgRes = await createLeagueFn({
        name: 'Liga T3 Validari',
        startingBudget: 50_000_000,
        maxSameClubPlayers: 3,
      });
      const lgId = lgRes.data.league.id;

      // 7b & 7c. saveStarterSquad genereaza lotul pe server, ignora payload-ul clientului si nu permite al doilea apel
      const starterRes = await saveStarterFn({
        formation: '4-4-2',
        startingSlots: { gk: 'player_does_not_exist_xyz' },
        benchPlayerIds: [`${tag}_custom_f3`],
        squadValue: 999_999_999,
      });
      assert.equal(starterRes.data.ok, true);
      const serverStarterIds = Object.values(starterRes.data.startingSlots || {}).filter(Boolean) as string[];
      assert.equal(serverStarterIds.length, 11);
      assert.notEqual(starterRes.data.squadValue, 999_999_999);

      // 7a. Al doilea apel saveStarterSquad pe lot existent -> failed-precondition
      await assert.rejects(
        () => saveStarterFn({}),
        (err: any) => err?.code === 'functions/failed-precondition'
      );

      // Populam lotul determinist de 13 jucatori (inclusiv custom_f3) pentru validarile detaliate saveLineup
      await seedManagerSquadWithOwnershipRest({
        leagueId: lgId,
        uid,
        clearLeagueOwnershipFirst: true,
        formation: '4-4-2',
        startingSlots: {
          gk: `${tag}_gk1`,
          lb: `${tag}_d1`,
          lcb: `${tag}_d2`,
          rcb: `${tag}_d3`,
          rb: `${tag}_d4`,
          lm: `${tag}_m1`,
          lcm: `${tag}_m2`,
          rcm: `${tag}_m3`,
          rm: `${tag}_m4`,
          ls: `${tag}_f1`,
          rs: `${tag}_f2`,
        },
        benchPlayerIds: [`${tag}_custom_f3`, `${tag}_m_bench`],
        captainPlayerId: `${tag}_f1`,
        squadValue: 24_500_000,
      });

      const squadAfterInit = await getDoc(doc(clientDb, 'squads', uid));
      assert.equal(squadAfterInit.data()?.squadValue, 24_500_000);

      // 1. saveLineup valid (schimba formatia in 4-3-3 si capitanul pe un custom_player FWD introdus titular), fara benchPlayerIds
      const lineupRes = await saveLineupFn({
        formation: '4-3-3',
        startingSlots: {
          gk: `${tag}_gk1`,
          lb: `${tag}_d1`,
          lcb: `${tag}_d2`,
          rcb: `${tag}_d3`,
          rb: `${tag}_d4`,
          lcm: `${tag}_m1`,
          cm: `${tag}_m2`,
          rcm: `${tag}_m3`,
          lw: `${tag}_f1`,
          st: `${tag}_custom_f3`,
          rw: `${tag}_f2`,
        },
        captainPlayerId: `${tag}_custom_f3`,
      });
      assert.equal(lineupRes.data.ok, true);
      assert.equal(lineupRes.data.formation, '4-3-3');
      // _m4 scos pe banca + _m_bench ramas pe banca (pastrand _m_bench primul)
      assert.deepEqual(lineupRes.data.benchPlayerIds, [`${tag}_m_bench`, `${tag}_m4`]);

      const squadDoc = await getDoc(doc(clientDb, 'squads', uid));
      assert.equal(squadDoc.data()?.formation, '4-3-3');
      assert.equal(squadDoc.data()?.captainPlayerId, `${tag}_custom_f3`);
      assert.deepEqual(squadDoc.data()?.benchPlayerIds, [`${tag}_m_bench`, `${tag}_m4`]);
      assert.equal(squadDoc.data()?.squadValue, 24_500_000);

      const memberDoc = await getDoc(doc(clientDb, 'league_members', `${lgId}_${uid}`));
      assert.equal(memberDoc.data()?.formation, '4-3-3');
      assert.equal(memberDoc.data()?.startingLineup?.length, 11);

      const snapshotBeforeErrors = squadDoc.data();

      // 2. Jucator nedetinut in startingSlots -> invalid-argument cu ID-ul in mesaj, lot neschimbat
      await assert.rejects(
        () =>
          saveLineupFn({
            formation: '4-3-3',
            startingSlots: {
              ...snapshotBeforeErrors!.startingSlots,
              st: `${tag}_unowned`,
            },
            captainPlayerId: `${tag}_f1`,
          }),
        (err: any) =>
          err?.code === 'functions/invalid-argument' &&
          String(err?.message || '').includes(`${tag}_unowned`)
      );

      // 3. Acelasi jucator in doua sloturi -> invalid-argument
      await assert.rejects(
        () =>
          saveLineupFn({
            formation: '4-3-3',
            startingSlots: {
              ...snapshotBeforeErrors!.startingSlots,
              lw: `${tag}_f2`,
              rw: `${tag}_f2`,
            },
            captainPlayerId: `${tag}_f2`,
          }),
        (err: any) => err?.code === 'functions/invalid-argument'
      );

      // 4. Fundas pus pe slot de portar (gk) -> invalid-argument
      await assert.rejects(
        () =>
          saveLineupFn({
            formation: '4-3-3',
            startingSlots: {
              ...snapshotBeforeErrors!.startingSlots,
              gk: `${tag}_d1`,
              lb: null,
            },
            captainPlayerId: `${tag}_f2`,
          }),
        (err: any) => err?.code === 'functions/invalid-argument'
      );

      // 5a. Capitan care nu e titular -> invalid-argument
      await assert.rejects(
        () =>
          saveLineupFn({
            formation: '4-3-3',
            startingSlots: snapshotBeforeErrors!.startingSlots,
            captainPlayerId: `${tag}_m4`,
          }),
        (err: any) => err?.code === 'functions/invalid-argument'
      );

      // 5b. Formatie inexistenta -> invalid-argument
      await assert.rejects(
        () =>
          saveLineupFn({
            formation: '2-3-5',
            startingSlots: snapshotBeforeErrors!.startingSlots,
            captainPlayerId: `${tag}_f2`,
          }),
        (err: any) => err?.code === 'functions/invalid-argument'
      );

      // 5c. Cheie de slot straina -> invalid-argument
      await assert.rejects(
        () =>
          saveLineupFn({
            formation: '4-3-3',
            startingSlots: {
              gk: `${tag}_gk1`,
              foreign_slot_xyz: `${tag}_d1`,
            },
            captainPlayerId: `${tag}_gk1`,
          }),
        (err: any) => err?.code === 'functions/invalid-argument'
      );

      const squadAfterErrors = await getDoc(doc(clientDb, 'squads', uid));
      assert.deepEqual(squadAfterErrors.data(), snapshotBeforeErrors);
    });

    it('SCENARIUL 6 (CURSA TRANSFER VS LINEUP): A vinde P lui B, apel vechi al lui A cu P esueaza, apel valid ulterior pastreaza P la B', async () => {
      await clearLockSettings({ currentGameweek: { integerValue: '5' } });
      const tag = `t3race_${Date.now()}`;
      await seedSquadPlayers(`${tag}_a`);
      await seedSquadPlayers(`${tag}_b`);

      const pass = 'Parola123!';
      const initUser = httpsCallable<any, any>(clientFunctions, 'initializeUserAccount');
      const createLeagueFn = httpsCallable<any, any>(clientFunctions, 'createLeague');
      const joinLeagueFn = httpsCallable<any, any>(clientFunctions, 'joinLeagueByCode');
      const saveStarterFn = httpsCallable<any, any>(clientFunctions, 'saveStarterSquad');
      const saveLineupFn = httpsCallable<any, any>(clientFunctions, 'saveLineup');
      const createListingFn = httpsCallable<any, any>(clientFunctions, 'createMarketListing');
      const placeOfferFn = httpsCallable<any, any>(clientFunctions, 'placeMarketOffer');

      const credA = await createUserWithEmailAndPassword(clientAuth, `${tag}_a@supermanager.ro`, pass);
      const uidA = credA.user.uid;
      await initUser({ name: 'Manager Race A', teamName: 'Race A FC' });
      const lgRes = await createLeagueFn({
        name: 'Liga Race',
        startingBudget: 50_000_000,
        maxSameClubPlayers: 3,
      });
      const raceLgId = lgRes.data.league.id;
      const lgCode = lgRes.data.league.code;

      const staleSlotsA = {
        gk: `${tag}_a_gk1`,
        lb: `${tag}_a_d1`,
        lcb: `${tag}_a_d2`,
        rcb: `${tag}_a_d3`,
        rb: `${tag}_a_d4`,
        lm: `${tag}_a_m1`,
        lcm: `${tag}_a_m2`,
        rcm: `${tag}_a_m3`,
        rm: `${tag}_a_m4`,
        ls: `${tag}_a_f1`,
        rs: `${tag}_a_f2`,
      };
      await seedManagerSquadWithOwnershipRest({
        leagueId: raceLgId,
        uid: uidA,
        clearLeagueOwnershipFirst: true,
        formation: '4-4-2',
        startingSlots: staleSlotsA,
        benchPlayerIds: [`${tag}_a_m_bench`],
        captainPlayerId: `${tag}_a_f1`,
      });

      const listRes = await createListingFn({
        playerId: `${tag}_a_f2`,
        minAskingPrice: 3_000_000,
      });
      const itemId = listRes.data.listing.id;

      // Cont B intra in liga, primeste lot de 12 cu ownership, apoi cumpara pe P cu clauza
      const credB = await createUserWithEmailAndPassword(clientAuth, `${tag}_b@supermanager.ro`, pass);
      const uidB = credB.user.uid;
      await initUser({ name: 'Manager Race B', teamName: 'Race B FC' });
      await joinLeagueFn({ code: lgCode });
      await seedManagerSquadWithOwnershipRest({
        leagueId: raceLgId,
        uid: uidB,
        formation: '4-4-2',
        startingSlots: {
          gk: `${tag}_b_gk1`,
          lb: `${tag}_b_d1`,
          lcb: `${tag}_b_d2`,
          rcb: `${tag}_b_d3`,
          rb: `${tag}_b_d4`,
          lm: `${tag}_b_m1`,
          lcm: `${tag}_b_m2`,
          rcm: `${tag}_b_m3`,
          rm: `${tag}_b_m4`,
          ls: `${tag}_b_f1`,
          rs: `${tag}_b_f2`,
        },
        benchPlayerIds: [`${tag}_b_m_bench`],
        captainPlayerId: `${tag}_b_f1`,
      });

      const buyRes = await placeOfferFn({
        itemId,
        offerAmount: 3_000_000,
      });
      assert.equal(buyRes.data.clauseTriggered, true);

      // A trimite stare veche cu jucatorul vandut (_a_f2) -> invalid-argument
      await signInWithEmailAndPassword(clientAuth, `${tag}_a@supermanager.ro`, pass);
      await assert.rejects(
        () =>
          saveLineupFn({
            formation: '4-4-2',
            startingSlots: staleSlotsA,
            captainPlayerId: `${tag}_a_f1`,
          }),
        (err: any) =>
          err?.code === 'functions/invalid-argument' &&
          String(err?.message || '').includes(`${tag}_a_f2`)
      );

      // Apel valid ulterior al lui A (cu postul rs gol) reuseste, nu il readuce pe P si nu modifica lotul lui B
      const validAfterRes = await saveLineupFn({
        formation: '4-5-1',
        startingSlots: {
          gk: `${tag}_a_gk1`,
          lb: `${tag}_a_d1`,
          lcb: `${tag}_a_d2`,
          rcb: `${tag}_a_d3`,
          rb: `${tag}_a_d4`,
          lm: `${tag}_a_m1`,
          lcm: `${tag}_a_m2`,
          cm: `${tag}_a_m_bench`,
          rcm: `${tag}_a_m3`,
          rm: `${tag}_a_m4`,
          st: `${tag}_a_f1`,
        },
        captainPlayerId: `${tag}_a_f1`,
      });
      assert.equal(validAfterRes.data.ok, true);
      assert.deepEqual(validAfterRes.data.benchPlayerIds, []);

      const snapA = await getDoc(doc(clientDb, 'squads', uidA));
      assert.equal(JSON.stringify(snapA.data()).includes(`${tag}_a_f2`), false);
      const snapB = await getDoc(doc(clientDb, 'squads', uidB));
      assert.equal(snapB.data()?.benchPlayerIds.includes(`${tag}_a_f2`), true);
    });

    it('SCENARII 8-10: blocare saveLineup, snapshot la transfer in timpul blocarii & finalizare pe copia inghetata', async () => {
      const tag = `t3lock_${Date.now()}`;
      const fStarId = `${tag}_star_x`;
      await seedMasterPlayersRest([
        ...(await seedSquadPlayers(`${tag}_a`)),
        ...(await seedSquadPlayers(`${tag}_b`)),
        { id: fStarId, position: 'FWD', clubId: 'club_starx_home', marketValue: 3_000_000, name: 'Star X' },
      ]);

      const pass = 'Parola123!';
      const initUser = httpsCallable<any, any>(clientFunctions, 'initializeUserAccount');
      const createLeagueFn = httpsCallable<any, any>(clientFunctions, 'createLeague');
      const joinLeagueFn = httpsCallable<any, any>(clientFunctions, 'joinLeagueByCode');
      const saveStarterFn = httpsCallable<any, any>(clientFunctions, 'saveStarterSquad');
      const saveLineupFn = httpsCallable<any, any>(clientFunctions, 'saveLineup');
      const createListingFn = httpsCallable<any, any>(clientFunctions, 'createMarketListing');
      const placeOfferFn = httpsCallable<any, any>(clientFunctions, 'placeMarketOffer');
      const finalizeFn = httpsCallable<any, any>(clientFunctions, 'finalizeMatchdayScores');

      const credA = await createUserWithEmailAndPassword(clientAuth, `${tag}_a@supermanager.ro`, pass);
      const uidA = credA.user.uid;
      await initUser({ name: 'Lock Mgr A', teamName: 'Lock A FC' });
      const lgRes = await createLeagueFn({
        name: 'Liga Lock Transfer Score',
        startingBudget: 50_000_000,
        maxSameClubPlayers: 3,
      });
      const lgId = lgRes.data.league.id;
      const lgCode = lgRes.data.league.code;

      await seedManagerSquadWithOwnershipRest({
        leagueId: lgId,
        uid: uidA,
        clearLeagueOwnershipFirst: true,
        formation: '4-4-2',
        startingSlots: {
          gk: `${tag}_a_gk1`,
          lb: `${tag}_a_d1`,
          lcb: `${tag}_a_d2`,
          rcb: `${tag}_a_d3`,
          rb: `${tag}_a_d4`,
          lm: `${tag}_a_m1`,
          lcm: `${tag}_a_m2`,
          rcm: `${tag}_a_m3`,
          rm: `${tag}_a_m4`,
          ls: fStarId,
          rs: `${tag}_a_f2`,
        },
        benchPlayerIds: [`${tag}_a_m_bench`],
        captainPlayerId: fStarId,
      });

      const listRes = await createListingFn({
        playerId: fStarId,
        minAskingPrice: 3_500_000,
      });
      const itemId = listRes.data.listing.id;

      const credB = await createUserWithEmailAndPassword(clientAuth, `${tag}_b@supermanager.ro`, pass);
      const uidB = credB.user.uid;
      await initUser({ name: 'Lock Mgr B', teamName: 'Lock B FC' });
      await joinLeagueFn({ code: lgCode });
      await seedManagerSquadWithOwnershipRest({
        leagueId: lgId,
        uid: uidB,
        formation: '4-4-2',
        startingSlots: {
          gk: `${tag}_b_gk1`,
          lb: `${tag}_b_d1`,
          lcb: `${tag}_b_d2`,
          rcb: `${tag}_b_d3`,
          rb: `${tag}_b_d4`,
          lm: `${tag}_b_m1`,
          lcm: `${tag}_b_m2`,
          rcm: `${tag}_b_m3`,
          rm: `${tag}_b_m4`,
          ls: `${tag}_b_f1`,
          rs: `${tag}_b_f2`,
        },
        benchPlayerIds: [`${tag}_b_m_bench`],
        captainPlayerId: `${tag}_b_f1`,
      });

      // 8a. lineupLockAt in viitor -> saveLineup reuseste
      const futureIso = new Date(Date.now() + 600_000).toISOString();
      await clearLockSettings({
        currentGameweek: { integerValue: '15' },
        lineupLockGameweek: { integerValue: '15' },
        lineupLockAt: { stringValue: futureIso },
      });
      const unlockedRes = await saveLineupFn({
        formation: '4-4-2',
        startingSlots: {
          gk: `${tag}_b_gk1`,
          lb: `${tag}_b_d1`,
          lcb: `${tag}_b_d2`,
          rcb: `${tag}_b_d3`,
          rb: `${tag}_b_d4`,
          lm: `${tag}_b_m1`,
          lcm: `${tag}_b_m2`,
          rcm: `${tag}_b_m3`,
          rm: `${tag}_b_m4`,
          ls: `${tag}_b_f1`,
          rs: `${tag}_b_f2`,
        },
        captainPlayerId: `${tag}_b_f2`,
      });
      assert.equal(unlockedRes.data.ok, true);

      // 8b. lineupLockAt in trecut -> saveLineup respins cu failed-precondition
      const pastIso = new Date(Date.now() - 60_000).toISOString();
      await clearLockSettings({
        currentGameweek: { integerValue: '15' },
        lineupLockGameweek: { integerValue: '15' },
        lineupLockAt: { stringValue: pastIso },
      });
      await assert.rejects(
        () =>
          saveLineupFn({
            formation: '4-4-2',
            startingSlots: { gk: `${tag}_b_gk1` },
            captainPlayerId: `${tag}_b_gk1`,
          }),
        (err: any) =>
          err?.code === 'functions/failed-precondition' &&
          String(err?.message || '').includes('blocată')
      );

      // 9. Transfer in timpul blocarii (snapshot-ul nu exista inca): B cumpara fStarId de la A
      const buyLockedRes = await placeOfferFn({
        itemId,
        offerAmount: 3_500_000,
      });
      assert.equal(buyLockedRes.data.clauseTriggered, true);

      // Verifica snapshot-ul lui A (il are INCA pe Star X titular & capitan) si al lui B (NU il are inca)
      const frozenASnap = await getDoc(doc(clientDb, 'gameweek_lineups', 'gw_15', 'lineups', uidA));
      const frozenBSnap = await getDoc(doc(clientDb, 'gameweek_lineups', 'gw_15', 'lineups', uidB));
      assert.equal(frozenASnap.exists(), true);
      assert.equal(frozenBSnap.exists(), true);
      assert.equal(frozenASnap.data()?.startingSlots?.ls, fStarId);
      assert.equal(frozenASnap.data()?.captainPlayerId, fStarId);
      assert.notEqual(frozenBSnap.data()?.startingSlots?.ls, fStarId);

      // Intre timp, squads/A NU mai are Star X, iar squads/B il are pe banca
      const liveASnap = await getDoc(doc(clientDb, 'squads', uidA));
      const liveBSnap = await getDoc(doc(clientDb, 'squads', uidB));
      assert.equal(liveASnap.data()?.startingSlots?.ls, null);
      assert.equal(liveBSnap.data()?.benchPlayerIds.includes(fStarId), true);

      // Deblocam momentan si il punem pe B sa il bage titular pe Star X in squads/B ca sa testam clar scenariul 10!
      await clearLockSettings({ currentGameweek: { integerValue: '15' } });
      await saveLineupFn({
        formation: '4-4-2',
        startingSlots: {
          gk: `${tag}_b_gk1`,
          lb: `${tag}_b_d1`,
          lcb: `${tag}_b_d2`,
          rcb: `${tag}_b_d3`,
          rb: `${tag}_b_d4`,
          lm: `${tag}_b_m1`,
          lcm: `${tag}_b_m2`,
          rcm: `${tag}_b_m3`,
          rm: `${tag}_b_m4`,
          ls: fStarId,
          rs: `${tag}_b_f2`,
        },
        captainPlayerId: `${tag}_b_f2`,
      });

      // 10. Finalizarea meciului lui Star X foloseste snapshot-ul gw_15 -> A primeste 89*2=178p, B primeste 0p!
      await grantAdminRole(uidB, `${tag}_b@supermanager.ro`);
      const finRes = await finalizeFn({
        fixtureId: `fix_t3_snap_${Date.now()}`,
        gameweek: 15,
        homeClubId: 'club_starx_home',
        awayClubId: 'club_starx_away',
        homeScore: 2,
        awayScore: 0,
        playersData: [
          {
            id: fStarId,
            name: 'Star X',
            clubId: 'club_starx_home',
            position: 'FWD',
            minutesPlayed: 90,
            isStarter: true,
            sportmonksDetails: [{ type_id: 52, value: 1 }],
          },
        ],
      });
      assert.equal(finRes.data.success, true);
      assert.equal(finRes.data.finalizedPlayerPoints[fStarId], 89);

      const gwA = await getDoc(doc(clientDb, 'gameweek_results', 'gw_15', 'scores', uidA));
      const gwB = await getDoc(doc(clientDb, 'gameweek_results', 'gw_15', 'scores', uidB));
      assert.equal(gwA.data()?.pointsMatchday, 178);
      assert.equal(gwB.exists(), false);

      const memA = await getDoc(doc(clientDb, 'league_members', `${lgId}_${uidA}`));
      const memB = await getDoc(doc(clientDb, 'league_members', `${lgId}_${uidB}`));
      assert.equal(memA.data()?.matchdayPoints, 178);
      assert.equal(memB.data()?.matchdayPoints, 0);

      await clearLockSettings();
    });

    it('SCENARIUL 11: snapshot creat la prima finalizare protejeaza punctele meciului 2 dupa un transfer ulterior', async () => {
      await clearLockSettings({ currentGameweek: { integerValue: '16' } });
      const tag = `t3gw16_${Date.now()}`;
      const pFirstId = `${tag}_y1`;
      const pSecondId = `${tag}_y2`;
      await seedMasterPlayersRest([
        ...(await seedSquadPlayers(`${tag}_a`)),
        { id: pFirstId, position: 'MID', clubId: 'uta', marketValue: 2_000_000 },
        { id: pSecondId, position: 'MID', clubId: 'farul', marketValue: 2_000_000 },
      ]);

      const pass = 'Parola123!';
      const cred = await createUserWithEmailAndPassword(clientAuth, `${tag}@supermanager.ro`, pass);
      const uid = cred.user.uid;
      await grantAdminRole(uid, `${tag}@supermanager.ro`);

      const initUser = httpsCallable<any, any>(clientFunctions, 'initializeUserAccount');
      const createLeagueFn = httpsCallable<any, any>(clientFunctions, 'createLeague');
      const saveStarterFn = httpsCallable<any, any>(clientFunctions, 'saveStarterSquad');
      const sellInstantFn = httpsCallable<any, any>(clientFunctions, 'sellPlayerInstantToLeague');
      const finalizeFn = httpsCallable<any, any>(clientFunctions, 'finalizeMatchdayScores');

      await initUser({ name: 'GW16 Fallback', teamName: 'GW16 FC' });
      const lgRes = await createLeagueFn({
        name: 'Liga GW16 Snap',
        startingBudget: 50_000_000,
        maxSameClubPlayers: 3,
      });
      const lgId = lgRes.data.league.id;

      await seedManagerSquadWithOwnershipRest({
        leagueId: lgId,
        uid,
        clearLeagueOwnershipFirst: true,
        formation: '4-4-2',
        startingSlots: {
          gk: `${tag}_a_gk1`,
          lb: `${tag}_a_d1`,
          lcb: `${tag}_a_d2`,
          rcb: `${tag}_a_d3`,
          rb: `${tag}_a_d4`,
          lm: pFirstId,
          lcm: pSecondId,
          rcm: `${tag}_a_m3`,
          rm: `${tag}_a_m4`,
          ls: `${tag}_a_f1`,
          rs: `${tag}_a_f2`,
        },
        benchPlayerIds: [`${tag}_a_m_bench`],
        captainPlayerId: `${tag}_a_f1`,
      });

      // Meci 1 din etapa 16 (fara snapshot preexistent) -> creeaza snapshot-ul din squads/{uid}
      await finalizeFn({
        fixtureId: `fix_gw16_m1_${Date.now()}`,
        gameweek: 16,
        homeClubId: 'uta',
        awayClubId: 'otelul',
        homeScore: 0,
        awayScore: 0,
        playersData: [
          { id: pFirstId, name: 'Y1', clubId: 'uta', position: 'MID', minutesPlayed: 90, isStarter: true },
        ],
      });

      const snapCreated = await getDoc(doc(clientDb, 'gameweek_lineups', 'gw_16', 'lineups', uid));
      assert.equal(snapCreated.exists(), true);
      assert.equal(snapCreated.data()?.startingSlots?.lcm, pSecondId);

      // Managerul il vinde pe pSecondId catre liga -> dispare din squads/{uid}
      await sellInstantFn({
        playerId: pSecondId,
      });
      const liveAfterSell = await getDoc(doc(clientDb, 'squads', uid));
      assert.equal(liveAfterSell.data()?.startingSlots?.lcm, null);

      // Meci 2 din etapa 16 -> trebuie sa ii acorde totusi punctele lui pSecondId (0-0 = 14p)
      await finalizeFn({
        fixtureId: `fix_gw16_m2_${Date.now()}`,
        gameweek: 16,
        homeClubId: 'farul',
        awayClubId: 'iasi',
        homeScore: 0,
        awayScore: 0,
        playersData: [
          { id: pSecondId, name: 'Y2', clubId: 'farul', position: 'MID', minutesPlayed: 90, isStarter: true },
        ],
      });

      const memDoc = await getDoc(doc(clientDb, 'league_members', `${lgId}_${uid}`));
      // 14p (Y1) + 14p (Y2 din snapshot!) = 28p
      assert.equal(memDoc.data()?.matchdayPoints, 28);
    });

    it('SCENARII 12 & 14-18: idempotenta ensureLineupSnapshot, job programat, syncSeasonLockFromOverview & finalizare runda trecuta', async () => {
      process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${FIRESTORE_PORT}`;
      process.env.GCLOUD_PROJECT = PROJECT_ID;

      const indexMod: any = await import(new URL('../../functions/lib/index.js', import.meta.url).href);
      const lineupMod: any = await import(new URL('../../functions/lib/lineup.js', import.meta.url).href);
      const liveScoringMod: any = await import(
        new URL('../../functions/lib/liveScoring.js', import.meta.url).href
      );

      const adminDb = indexMod.adminDb;
      const { ensureLineupSnapshot, runScheduledLineupLockSnapshot } = lineupMod;
      const { syncSeasonLockFromOverview } = liveScoringMod;

      const tag = `t3adv_${Date.now()}`;
      const pAdvId = `${tag}_fwd`;
      await seedSquadPlayers(tag);
      await seedMasterPlayersRest([
        { id: pAdvId, position: 'FWD', clubId: 'dinamo', marketValue: 3_000_000, sportmonksId: 99117 },
      ]);

      const pass = 'Parola123!';
      const cred = await createUserWithEmailAndPassword(clientAuth, `${tag}@supermanager.ro`, pass);
      const uid = cred.user.uid;
      await grantAdminRole(uid, `${tag}@supermanager.ro`);

      const initUser = httpsCallable<any, any>(clientFunctions, 'initializeUserAccount');
      const createLeagueFn = httpsCallable<any, any>(clientFunctions, 'createLeague');
      const saveStarterFn = httpsCallable<any, any>(clientFunctions, 'saveStarterSquad');
      const saveLineupFn = httpsCallable<any, any>(clientFunctions, 'saveLineup');
      const finalizeFn = httpsCallable<any, any>(clientFunctions, 'finalizeMatchdayScores');

      await initUser({ name: 'Adv Manager', teamName: 'Adv FC' });
      const lgRes = await createLeagueFn({
        name: 'Liga Adv Lock',
        startingBudget: 50_000_000,
        maxSameClubPlayers: 3,
      });
      const lgId = lgRes.data.league.id;

      await seedManagerSquadWithOwnershipRest({
        leagueId: lgId,
        uid,
        clearLeagueOwnershipFirst: true,
        formation: '4-4-2',
        startingSlots: {
          gk: `${tag}_gk1`,
          lb: `${tag}_d1`,
          lcb: `${tag}_d2`,
          rcb: `${tag}_d3`,
          rb: `${tag}_d4`,
          lm: `${tag}_m1`,
          lcm: `${tag}_m2`,
          rcm: `${tag}_m3`,
          rm: `${tag}_m4`,
          ls: pAdvId,
          rs: `${tag}_f2`,
        },
        benchPlayerIds: [`${tag}_m_bench`],
        captainPlayerId: pAdvId,
      });

      // 14. Overview mock cu currentRound: 7, 3 meciuri active (18:00, 20:30, a doua zi) + 1 amanat la 15:00
      const baseMs = Date.UTC(2026, 9, 10, 12, 0, 0); // 12:00 UTC inainte de start
      const t15 = Date.UTC(2026, 9, 10, 15, 0, 0);
      const t18 = Date.UTC(2026, 9, 10, 18, 0, 0);
      const t2030 = Date.UTC(2026, 9, 10, 20, 30, 0);
      const tNextDay = Date.UTC(2026, 9, 11, 17, 0, 0);

      await clearLockSettings();
      await syncSeasonLockFromOverview(
        {
          currentRound: 7,
          fixtures: [
            { id: 'fix_postp', round: 7, kickoffTimestamp: t15, isPostponed: true },
            { id: 'fix_1', round: 7, kickoffTimestamp: t18, isPostponed: false },
            { id: 'fix_2', round: 7, kickoffTimestamp: t2030, isPostponed: false },
            { id: 'fix_3', round: 7, kickoffTimestamp: tNextDay, isPostponed: false },
          ],
        },
        baseMs,
        adminDb
      );

      let seasonDoc = (await adminDb.collection('app_settings').doc('season').get()).data();
      assert.equal(seasonDoc?.currentGameweek, 7);
      assert.equal(seasonDoc?.lineupLockAt, new Date(t18).toISOString());
      assert.equal(seasonDoc?.lineupLockGameweek, 7);
      assert.equal(seasonDoc?.lineupLockSource, 'sportmonks');

      // 15a. Inainte de start, reprogramare la 19:00 -> lineupLockAt devine 19:00
      const t19 = Date.UTC(2026, 9, 10, 19, 0, 0);
      await syncSeasonLockFromOverview(
        {
          currentRound: 7,
          fixtures: [{ id: 'fix_1', round: 7, kickoffTimestamp: t19, isPostponed: false }],
        },
        baseMs + 60_000,
        adminDb
      );
      seasonDoc = (await adminDb.collection('app_settings').doc('season').get()).data();
      assert.equal(seasonDoc?.lineupLockAt, new Date(t19).toISOString());

      // 15b. Dupa ce t19 a trecut, un overview nou pentru etapa 7 NU schimba lineupLockAt
      const t21 = Date.UTC(2026, 9, 10, 21, 0, 0);
      await syncSeasonLockFromOverview(
        {
          currentRound: 7,
          fixtures: [{ id: 'fix_1', round: 7, kickoffTimestamp: t21, isPostponed: false }],
        },
        t19 + 5 * 60_000,
        adminDb
      );
      seasonDoc = (await adminDb.collection('app_settings').doc('season').get()).data();
      assert.equal(seasonDoc?.lineupLockAt, new Date(t19).toISOString());

      // 12a. Jobul programat ingheata loturile pentru etapa 7
      const cronRes = await runScheduledLineupLockSnapshot(t19 + 5 * 60_000, adminDb);
      assert.equal(cronRes.skipped, false);
      assert.equal(cronRes.gameweek, 7);
      assert.ok(cronRes.frozenCount >= 1);

      const frozenGw7Before = await getDoc(doc(clientDb, 'gameweek_lineups', 'gw_7', 'lineups', uid));
      assert.equal(frozenGw7Before.exists(), true);
      assert.equal(frozenGw7Before.data()?.startingSlots?.ls, pAdvId);

      // 12b. ensureLineupSnapshot NU suprascrie snapshot-ul existent chiar daca schimbam squads/{uid}
      await adminDb.collection('squads').doc(uid).update({ formation: '3-4-3' });
      await ensureLineupSnapshot(adminDb, uid, 7, { source: 'test_no_overwrite' });
      const frozenGw7Check = await getDoc(doc(clientDb, 'gameweek_lineups', 'gw_7', 'lineups', uid));
      assert.equal(frozenGw7Check.data()?.formation, '4-4-2');

      // 16. Overview-ul trece la etapa 8 cu primul meci in viitor -> deblocat, saveLineup merge din nou
      const futureRound8Ts = Date.now() + 3_600_000;
      await syncSeasonLockFromOverview(
        {
          currentRound: 8,
          fixtures: [{ id: 'fix_8_1', round: 8, kickoffTimestamp: futureRound8Ts, isPostponed: false }],
        },
        Date.now(),
        adminDb
      );
      seasonDoc = (await adminDb.collection('app_settings').doc('season').get()).data();
      assert.equal(seasonDoc?.currentGameweek, 8);
      assert.equal(seasonDoc?.lineupLockAt, new Date(futureRound8Ts).toISOString());

      // Schimbam squads/{uid} in etapa 8 si il scoatem pe pAdvId pe banca in etapa 8 (in gw_7 a ramas titular!)
      const lineup8Res = await saveLineupFn({
        formation: '4-4-2',
        startingSlots: {
          gk: `${tag}_gk1`,
          lb: `${tag}_d1`,
          lcb: `${tag}_d2`,
          rcb: `${tag}_d3`,
          rb: `${tag}_d4`,
          lm: `${tag}_m1`,
          lcm: `${tag}_m2`,
          rcm: `${tag}_m3`,
          rm: `${tag}_m4`,
          ls: null,
          rs: `${tag}_f2`,
        },
        captainPlayerId: `${tag}_f2`,
      });
      assert.equal(lineup8Res.data.ok, true);

      // 17. lockMode: 'manual' & gameweekMode: 'manual' nu sunt suprascrise de overview
      const manualLockIso = new Date(Date.now() + 7_200_000).toISOString();
      await adminDb.collection('app_settings').doc('season').set(
        {
          currentGameweek: 8,
          gameweekMode: 'manual',
          lockMode: 'manual',
          lineupLockAt: manualLockIso,
        },
        { merge: true }
      );
      await syncSeasonLockFromOverview(
        {
          currentRound: 9,
          fixtures: [{ id: 'fix_9_1', round: 9, kickoffTimestamp: Date.now() + 9_000_000 }],
        },
        Date.now(),
        adminDb
      );
      seasonDoc = (await adminDb.collection('app_settings').doc('season').get()).data();
      assert.equal(seasonDoc?.currentGameweek, 8);
      assert.equal(seasonDoc?.lineupLockAt, manualLockIso);

      // 18. Finalizare meci din etapa 7 (mockFixture cu round.name = '7') FARA gameweek in request cand currentGameweek = 8:
      // punctele merg in gw_7 si folosesc snapshot-ul din gw_7 (unde pAdvId era titular + capitan!)
      const finGw7Res = await finalizeFn({
        fixtureId: `fix_delayed_gw7_${Date.now()}`,
        homeClubId: 'dinamo',
        awayClubId: 'petrolul',
        homeScore: 2,
        awayScore: 0,
        mockFixture: {
          id: 991170,
          league_id: 474,
          round: { id: 707, name: '7' },
          state: { short_name: 'FT', developer_name: 'FT' },
          participants: [
            { id: 801, name: 'Dinamo București', meta: { location: 'home' } },
            { id: 802, name: 'FC Petrolul Ploiești', meta: { location: 'away' } },
          ],
          scores: [
            { description: 'CURRENT', score: { participant: 'home', goals: 2 } },
            { description: 'CURRENT', score: { participant: 'away', goals: 0 } },
          ],
          lineups: [
            {
              player_id: 99117,
              team_id: 801,
              type_id: 11,
              details: [
                { type_id: 119, value: 90 },
                { type_id: 52, value: 1 },
              ],
            },
          ],
        },
      });
      assert.equal(finGw7Res.data.success, true);
      assert.equal(finGw7Res.data.gameweek, 7);

      const gw7MgrScore = await getDoc(doc(clientDb, 'gameweek_results', 'gw_7', 'scores', uid));
      assert.equal(gw7MgrScore.exists(), true);
      assert.equal(gw7MgrScore.data()?.pointsMatchday, 178);

      const memAfterGw7 = await getDoc(doc(clientDb, 'league_members', `${lgId}_${uid}`));
      assert.equal(memAfterGw7.data()?.matchdayGameweek, 7);
      assert.equal(memAfterGw7.data()?.matchdayPoints, 178);

      await clearLockSettings();
    });
  });

  describe('Task 4: Piata per liga, owned_players, validari server & Pasul 0', () => {
    const t4Tag = `t4_${Date.now()}`;

    const seedRichCatalogForTask4 = async () => {
      const clubs = ['fcsb', 'cfr', 'rapid', 'ucv', 'dinamo', 'uta'];
      const list: Array<{
        id: string;
        position: 'GK' | 'DEF' | 'MID' | 'FWD';
        clubId: string;
        marketValue: number;
        name: string;
      }> = [];
      for (let i = 1; i <= 6; i++) {
        list.push({
          id: `${t4Tag}_gk_${i}`,
          position: 'GK',
          clubId: clubs[i % clubs.length],
          marketValue: 700_000 + i * 50_000,
          name: `T4 Portar ${i}`,
        });
      }
      for (let i = 1; i <= 18; i++) {
        list.push({
          id: `${t4Tag}_def_${i}`,
          position: 'DEF',
          clubId: clubs[i % clubs.length],
          marketValue: 800_000 + (i % 5) * 100_000,
          name: `T4 Fundas ${i}`,
        });
      }
      for (let i = 1; i <= 18; i++) {
        list.push({
          id: `${t4Tag}_mid_${i}`,
          position: 'MID',
          clubId: clubs[(i + 1) % clubs.length],
          marketValue: 900_000 + (i % 5) * 100_000,
          name: `T4 Mijlocas ${i}`,
        });
      }
      for (let i = 1; i <= 12; i++) {
        list.push({
          id: `${t4Tag}_fwd_${i}`,
          position: 'FWD',
          clubId: clubs[(i + 2) % clubs.length],
          marketValue: 1_000_000 + (i % 5) * 100_000,
          name: `T4 Atacant ${i}`,
        });
      }
      await seedMasterPlayersRest(list);
      return list;
    };

    it('1. PASUL 0: finalizarea unui meci amanat (gameweek < matchdayGameweek) nu suprascrie matchdayPoints sau matchdayGameweek', async () => {
      await seedMasterPlayersRest([
        { id: `${t4Tag}_p0_star`, position: 'FWD', clubId: 'corvinul', marketValue: 2_000_000, name: 'Pas0 Star' },
        { id: `${t4Tag}_p0_gk`, position: 'GK', clubId: 'uta', marketValue: 1_000_000 },
      ]);

      const pass = 'Parola123!';
      const cred = await createUserWithEmailAndPassword(clientAuth, `${t4Tag}_p0@supermanager.ro`, pass);
      const uid = cred.user.uid;
      await grantAdminRole(uid, `${t4Tag}_p0@supermanager.ro`);

      const initUser = httpsCallable<any, any>(clientFunctions, 'initializeUserAccount');
      const createLeagueFn = httpsCallable<any, any>(clientFunctions, 'createLeague');
      const finalizeFn = httpsCallable<any, any>(clientFunctions, 'finalizeMatchdayScores');

      await initUser({ name: 'Pasul0 Mgr', teamName: 'Pasul0 FC' });
      const lgRes = await createLeagueFn({
        name: 'Liga Pasul 0',
        startingBudget: 50_000_000,
        maxSameClubPlayers: 3,
      });
      const lgId = lgRes.data.league.id;

      await seedManagerSquadWithOwnershipRest({
        leagueId: lgId,
        uid,
        formation: '4-4-2',
        startingSlots: {
          gk: `${t4Tag}_p0_gk`,
          ls: `${t4Tag}_p0_star`,
        },
        benchPlayerIds: [],
        captainPlayerId: null,
        squadValue: 3_000_000,
      });

      // Setam membrul ca avand deja punctaj din etapa 9: matchdayGameweek = 9, matchdayPoints = 40, totalPoints = 100
      const baseDocUrl = `http://127.0.0.1:${FIRESTORE_PORT}/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
      const patchMem = await fetch(
        `${baseDocUrl}/league_members/${lgId}_${uid}?updateMask.fieldPaths=matchdayGameweek&updateMask.fieldPaths=matchdayPoints&updateMask.fieldPaths=totalPoints`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
          body: JSON.stringify({
            fields: {
              matchdayGameweek: { integerValue: '9' },
              matchdayPoints: { integerValue: '40' },
              totalPoints: { integerValue: '100' },
            },
          }),
        }
      );
      assert.equal(patchMem.ok, true);

      // Finalizam un meci amanat din etapa 7 (gameweek 7 < matchdayGameweek 9)
      const finRes = await finalizeFn({
        fixtureId: `fix_pas0_gw7_${Date.now()}`,
        gameweek: 7,
        homeClubId: 'corvinul',
        awayClubId: 'fcsb',
        homeScore: 2,
        awayScore: 0,
        playersData: [
          {
            id: `${t4Tag}_p0_star`,
            name: 'Pas0 Star',
            clubId: 'corvinul',
            position: 'FWD',
            minutesPlayed: 90,
            isStarter: true,
            sportmonksDetails: [{ type_id: 52, value: 1 }],
          },
        ],
      });
      assert.equal(finRes.data.success, true);
      // 50 + 39 = 89p
      assert.equal(finRes.data.finalizedPlayerPoints[`${t4Tag}_p0_star`], 89);

      const memSnap = await getDoc(doc(clientDb, 'league_members', `${lgId}_${uid}`));
      assert.equal(memSnap.data()?.matchdayGameweek, 9);
      assert.equal(memSnap.data()?.matchdayPoints, 40);
      assert.equal(memSnap.data()?.totalPoints, 189);
    });

    it('2, 3 & 10. APROBARE, ONBOARDING, FREE AGENTS & DUBLU ACCEPT: loturi fara dubluri in owned_players, ligi independente', async () => {
      await seedRichCatalogForTask4();
      const pass = 'Parola123!';
      const initUser = httpsCallable<any, any>(clientFunctions, 'initializeUserAccount');
      const createLeagueFn = httpsCallable<any, any>(clientFunctions, 'createLeague');
      const joinLeagueFn = httpsCallable<any, any>(clientFunctions, 'joinLeagueByCode');
      const respondReqFn = httpsCallable<any, any>(clientFunctions, 'respondLeagueJoinRequest');
      const saveStarterFn = httpsCallable<any, any>(clientFunctions, 'saveStarterSquad');

      // 10a. Liga noua primeste automat free agents per pozitie (GK, DEF, MID, FWD)
      const credCr = await createUserWithEmailAndPassword(clientAuth, `${t4Tag}_cr@supermanager.ro`, pass);
      const uidCr = credCr.user.uid;
      await initUser({ name: 'Creator T4', teamName: 'Creator T4 FC' });
      const lgRes1 = await createLeagueFn({
        name: 'Liga T4 Unica',
        startingBudget: 50_000_000,
        maxSameClubPlayers: 3,
        requireApproval: true,
      });
      const lg1Id = lgRes1.data.league.id;
      const lg1Code = lgRes1.data.league.code;

      const mktLg1 = await getDocs(
        query(collection(clientDb, 'transfer_market'), where('leagueId', '==', lg1Id))
      );
      assert.ok(mktLg1.size >= 4);
      const posSet = new Set<string>();
      for (const d of mktLg1.docs) {
        const pId = d.data().playerId;
        const pSnap = await getDoc(doc(clientDb, 'all_players', pId));
        posSet.add(String(pSnap.data()?.position || ''));
        // Niciun jucator listat nu este detinut in owned_players
        const ownSnap = await getDoc(doc(clientDb, 'leagues', lg1Id, 'owned_players', pId));
        assert.equal(ownSnap.exists(), false);
      }
      assert.deepEqual(Array.from(posSet).sort(), ['DEF', 'FWD', 'GK', 'MID']);

      // 2. Doi candidati cer aprobare in lg1
      const credM1 = await createUserWithEmailAndPassword(clientAuth, `${t4Tag}_m1@supermanager.ro`, pass);
      const uidM1 = credM1.user.uid;
      await initUser({ name: 'Membru 1', teamName: 'Membru 1 FC' });
      const j1 = await joinLeagueFn({ code: lg1Code });

      const credM2 = await createUserWithEmailAndPassword(clientAuth, `${t4Tag}_m2@supermanager.ro`, pass);
      const uidM2 = credM2.user.uid;
      await initUser({ name: 'Membru 2', teamName: 'Membru 2 FC' });
      const j2 = await joinLeagueFn({ code: lg1Code });

      // Creatorul aproba M1 cu un starterSquad fals (care e ignorat) si apoi pe M2
      await signInWithEmailAndPassword(clientAuth, `${t4Tag}_cr@supermanager.ro`, pass);
      await respondReqFn({
        requestId: j1.data.requestId,
        decision: 'accepted',
        starterSquad: {
          formation: '4-4-2',
          startingSlots: { gk: 'p_tarnovanu' },
          captainPlayerId: 'p_tarnovanu',
        },
      });
      await respondReqFn({
        requestId: j2.data.requestId,
        decision: 'accepted',
      });

      // A doua aprobare pe aceeasi cerere -> failed-precondition, fara al doilea lot
      await assert.rejects(
        () => respondReqFn({ requestId: j1.data.requestId, decision: 'accepted' }),
        (err: any) => err?.code === 'functions/failed-precondition'
      );

      const sq1Ids = Object.values((await getDoc(doc(clientDb, 'squads', uidM1))).data()?.startingSlots || {}).filter(Boolean) as string[];
      const sq2Ids = Object.values((await getDoc(doc(clientDb, 'squads', uidM2))).data()?.startingSlots || {}).filter(Boolean) as string[];
      assert.equal(sq1Ids.length, 11);
      assert.equal(sq2Ids.length, 11);
      assert.equal(sq1Ids.includes('p_tarnovanu'), false);
      for (const id of sq1Ids) {
        assert.equal(sq2Ids.includes(id), false, 'Niciun jucator comun intre M1 si M2');
        const ownDoc = await getDoc(doc(clientDb, 'leagues', lg1Id, 'owned_players', id));
        assert.equal(ownDoc.data()?.ownerId, uidM1);
      }
      for (const id of sq2Ids) {
        const ownDoc = await getDoc(doc(clientDb, 'leagues', lg1Id, 'owned_players', id));
        assert.equal(ownDoc.data()?.ownerId, uidM2);
      }

      // 3. Creatorul apeleaza saveStarterSquad cu jucator deja detinut de M1 -> serverul il ignora si alege altii neocupati
      const onboardingRes = await saveStarterFn({
        formation: '4-4-2',
        startingSlots: { ls: sq1Ids[0] },
      });
      assert.equal(onboardingRes.data.ok, true);
      const crIds = Object.values(onboardingRes.data.startingSlots || {}).filter(Boolean) as string[];
      assert.equal(crIds.length, 11);
      const m1AndM2 = new Set([...sq1Ids, ...sq2Ids]);
      for (const id of crIds) {
        assert.equal(m1AndM2.has(id), false);
        const ownDoc = await getDoc(doc(clientDb, 'leagues', lg1Id, 'owned_players', id));
        assert.equal(ownDoc.data()?.ownerId, uidCr);
      }

      // 10b. O a doua liga independenta poate lista acelasi jucator ca in prima liga
      const credCr2 = await createUserWithEmailAndPassword(clientAuth, `${t4Tag}_cr2@supermanager.ro`, pass);
      await initUser({ name: 'Creator 2', teamName: 'Creator 2 FC' });
      const lgRes2 = await createLeagueFn({
        name: 'Liga T4 A Doua',
        startingBudget: 50_000_000,
        maxSameClubPlayers: 3,
      });
      const lg2Id = lgRes2.data.league.id;
      const mktLg2 = await getDocs(
        query(collection(clientDb, 'transfer_market'), where('leagueId', '==', lg2Id))
      );
      assert.ok(mktLg2.size >= 4);
      // Putem lista independent acelasi jucator pId in doua ligi diferite (ID-uri deterministe diferite)
      const sharedPlayerId = crIds.find((id) => !id.includes('_gk_'))!;
      assert.ok(sharedPlayerId);
      const baseDocUrl = `http://127.0.0.1:${FIRESTORE_PORT}/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
      const adminHeaders = { 'Content-Type': 'application/json', Authorization: 'Bearer owner' };
      await fetch(`${baseDocUrl}/transfer_market/${lg2Id}_${sharedPlayerId}`, {
        method: 'PATCH',
        headers: adminHeaders,
        body: JSON.stringify({
          fields: {
            id: { stringValue: `${lg2Id}_${sharedPlayerId}` },
            leagueId: { stringValue: lg2Id },
            playerId: { stringValue: sharedPlayerId },
            isLeagueListing: { booleanValue: true },
            sellerId: { stringValue: 'superliga_lpf' },
            sellerName: { stringValue: 'Superliga României' },
            currentBid: { integerValue: '900000' },
            minAskingPrice: { integerValue: '1200000' },
            leagueBaseOffer: { integerValue: '900000' },
            expiresAt: { integerValue: String(Date.now() + 3600_000) },
          },
        }),
      });
      const dualSnap = await getDoc(doc(clientDb, 'transfer_market', `${lg2Id}_${sharedPlayerId}`));
      assert.equal(dualSnap.exists(), true);
      assert.equal(credCr2.user.uid.length > 0, true);
    });

    it('4-13. LISTARE, OFERTE, CLAUZA, ACCEPTARE BROKE, SETTLE, SELL INSTANT, NON-ADMIN & INVARIANT', async () => {
      const pass = 'Parola123!';
      const initUser = httpsCallable<any, any>(clientFunctions, 'initializeUserAccount');
      const createLeagueFn = httpsCallable<any, any>(clientFunctions, 'createLeague');
      const joinLeagueFn = httpsCallable<any, any>(clientFunctions, 'joinLeagueByCode');
      const createListingFn = httpsCallable<any, any>(clientFunctions, 'createMarketListing');
      const placeOfferFn = httpsCallable<any, any>(clientFunctions, 'placeMarketOffer');
      const acceptOfferFn = httpsCallable<any, any>(clientFunctions, 'acceptMarketOffer');
      const sellInstantFn = httpsCallable<any, any>(clientFunctions, 'sellPlayerInstantToLeague');
      const settleAdminFn = httpsCallable<any, any>(clientFunctions, 'settleExpiredMarketListings');

      // Seed jucatori dedicati testelor 4-13
      const pSet: Array<{ id: string; position: 'GK' | 'DEF' | 'MID' | 'FWD'; marketValue: number }> = [
        { id: `${t4Tag}_m_gk`, position: 'GK', marketValue: 1_000_000 },
        { id: `${t4Tag}_m_sell1`, position: 'MID', marketValue: 1_500_000 },
        { id: `${t4Tag}_m_sell2`, position: 'MID', marketValue: 1_200_000 },
        { id: `${t4Tag}_m_clause`, position: 'FWD', marketValue: 1_000_000 },
        { id: `${t4Tag}_m_inst`, position: 'DEF', marketValue: 850_000 },
        { id: `${t4Tag}_m_settle_p`, position: 'FWD', marketValue: 1_000_000 },
        { id: `${t4Tag}_m_unowned`, position: 'MID', marketValue: 2_000_000 },
        ...Array.from({ length: 12 }, (_, idx) => ({
          id: `${t4Tag}_a_f_${idx}`,
          position: (idx % 3 === 0 ? 'DEF' : idx % 3 === 1 ? 'MID' : 'FWD') as 'DEF' | 'MID' | 'FWD',
          marketValue: 500_000,
        })),
        ...Array.from({ length: 15 }, (_, idx) => ({
          id: `${t4Tag}_full_${idx}`,
          position: (idx % 3 === 0 ? 'DEF' : idx % 3 === 1 ? 'MID' : 'FWD') as 'DEF' | 'MID' | 'FWD',
          marketValue: 500_000,
        })),
        { id: `${t4Tag}_full_gk`, position: 'GK', marketValue: 500_000 },
        ...Array.from({ length: 12 }, (_, idx) => ({
          id: `${t4Tag}_b2_${idx}`,
          position: (idx % 3 === 0 ? 'DEF' : idx % 3 === 1 ? 'MID' : 'FWD') as 'DEF' | 'MID' | 'FWD',
          marketValue: 500_000,
        })),
        { id: `${t4Tag}_b2_gk`, position: 'GK', marketValue: 500_000 },
      ];
      await seedMasterPlayersRest(pSet);

      // Cream Liga principala + 3 membri (Seller, BuyerValid, BuyerFullBroke) si Liga straina
      const cSeller = await createUserWithEmailAndPassword(clientAuth, `${t4Tag}_seller@supermanager.ro`, pass);
      const uSeller = cSeller.user.uid;
      await initUser({ name: 'Seller T4', teamName: 'Seller T4 FC' });
      const lgRes = await createLeagueFn({
        name: 'Liga T4 Piata Completa',
        startingBudget: 50_000_000,
        maxSameClubPlayers: 5,
      });
      const lgId = lgRes.data.league.id;
      const lgCode = lgRes.data.league.code;

      const cBuyer = await createUserWithEmailAndPassword(clientAuth, `${t4Tag}_buyer@supermanager.ro`, pass);
      const uBuyer = cBuyer.user.uid;
      await initUser({ name: 'Buyer Valid', teamName: 'Buyer Valid FC' });
      await joinLeagueFn({ code: lgCode });

      const cBroke = await createUserWithEmailAndPassword(clientAuth, `${t4Tag}_broke@supermanager.ro`, pass);
      const uBroke = cBroke.user.uid;
      await initUser({ name: 'Buyer Broke', teamName: 'Buyer Broke FC' });
      await joinLeagueFn({ code: lgCode });

      const cOther = await createUserWithEmailAndPassword(clientAuth, `${t4Tag}_other@supermanager.ro`, pass);
      const uOther = cOther.user.uid;
      await initUser({ name: 'Other League', teamName: 'Other FC' });
      const lgOtherRes = await createLeagueFn({
        name: 'Liga Straina T4',
        startingBudget: 50_000_000,
        maxSameClubPlayers: 5,
      });
      const lgOtherId = lgOtherRes.data.league.id;

      // 13. Non-admin nu poate apela settleExpiredMarketListings
      await assert.rejects(
        () => settleAdminFn({}),
        (err: any) => err?.code === 'functions/permission-denied'
      );

      // 4. Seller cu 11 jucatori -> failed-precondition; jucator nedetinut -> permission-denied; singurul GK -> failed-precondition
      await seedManagerSquadWithOwnershipRest({
        leagueId: lgId,
        uid: uSeller,
        clearLeagueOwnershipFirst: true,
        formation: '4-4-2',
        startingSlots: {
          gk: `${t4Tag}_m_gk`,
          lb: `${t4Tag}_a_f_0`,
          lcb: `${t4Tag}_a_f_1`,
          rcb: `${t4Tag}_a_f_2`,
          rb: `${t4Tag}_a_f_3`,
          lm: `${t4Tag}_m_sell1`,
          lcm: `${t4Tag}_a_f_4`,
          rcm: `${t4Tag}_a_f_5`,
          rm: `${t4Tag}_a_f_6`,
          ls: `${t4Tag}_m_clause`,
          rs: `${t4Tag}_a_f_7`,
        },
        benchPlayerIds: [],
        captainPlayerId: `${t4Tag}_m_sell1`,
      });

      await signInWithEmailAndPassword(clientAuth, `${t4Tag}_seller@supermanager.ro`, pass);
      await assert.rejects(
        () => createListingFn({ playerId: `${t4Tag}_m_unowned`, minAskingPrice: 2_500_000 }),
        (err: any) => err?.code === 'functions/permission-denied'
      );
      await assert.rejects(
        () => createListingFn({ playerId: `${t4Tag}_m_sell1`, minAskingPrice: 2_000_000 }),
        (err: any) => err?.code === 'functions/failed-precondition'
      );

      // Adaugam jucatori lui Seller (15 jucatori, dar tot 1 singur GK) -> listare singurul GK = failed-precondition
      await seedManagerSquadWithOwnershipRest({
        leagueId: lgId,
        uid: uSeller,
        formation: '4-4-2',
        startingSlots: {
          gk: `${t4Tag}_m_gk`,
          lb: `${t4Tag}_a_f_0`,
          lcb: `${t4Tag}_a_f_1`,
          rcb: `${t4Tag}_a_f_2`,
          rb: `${t4Tag}_a_f_3`,
          lm: `${t4Tag}_m_sell1`,
          lcm: `${t4Tag}_a_f_4`,
          rcm: `${t4Tag}_a_f_5`,
          rm: `${t4Tag}_a_f_6`,
          ls: `${t4Tag}_m_clause`,
          rs: `${t4Tag}_a_f_7`,
        },
        benchPlayerIds: [`${t4Tag}_m_sell2`, `${t4Tag}_m_inst`, `${t4Tag}_a_f_8`],
        captainPlayerId: `${t4Tag}_m_sell1`,
      });
      await assert.rejects(
        () => createListingFn({ playerId: `${t4Tag}_m_gk`, minAskingPrice: 1_500_000 }),
        (err: any) => err?.code === 'functions/failed-precondition'
      );

      // Seller listeaza _m_sell1 cu marketValue: 1 trimis de client -> serverul foloseste 1_500_000 din all_players
      const lSell1 = await createListingFn({
        playerId: `${t4Tag}_m_sell1`,
        marketValue: 1,
        minAskingPrice: 2_500_000,
      });
      assert.equal(lSell1.data.listing.id, `${lgId}_${t4Tag}_m_sell1`);
      assert.equal(lSell1.data.listing.currentBid, 1_500_000);
      await assert.rejects(
        () => createListingFn({ playerId: `${t4Tag}_m_sell1`, minAskingPrice: 2_500_000 }),
        (err: any) => err?.code === 'functions/already-exists'
      );

      // Seller listeaza si _m_sell2 + _m_clause
      const lSell2 = await createListingFn({ playerId: `${t4Tag}_m_sell2`, minAskingPrice: 2_000_000 });
      const lClause = await createListingFn({ playerId: `${t4Tag}_m_clause`, minAskingPrice: 2_000_000 });

      // 5. placeMarketOffer pe itemId inexistent (inclusiv cu seedListing!) -> not-found, nimic creat
      await signInWithEmailAndPassword(clientAuth, `${t4Tag}_buyer@supermanager.ro`, pass);
      const phantomId = `phantom_${Date.now()}`;
      await assert.rejects(
        () =>
          placeOfferFn({
            itemId: phantomId,
            offerAmount: 1_500_000,
            seedListing: {
              playerId: `${t4Tag}_m_unowned`,
              isLeagueListing: true,
              sellerId: 'superliga_lpf',
              sellerName: 'Superliga',
              currentBid: 1_000_000,
              minAskingPrice: 1_300_000,
              leagueBaseOffer: 1_000_000,
              expiresAt: Date.now() + 3600_000,
            },
          }),
        (err: any) => err?.code === 'functions/not-found'
      );
      assert.equal((await getDoc(doc(clientDb, 'transfer_market', phantomId))).exists(), false);

      // 6. Oferta din alta liga -> permission-denied
      await signInWithEmailAndPassword(clientAuth, `${t4Tag}_other@supermanager.ro`, pass);
      await seedManagerSquadWithOwnershipRest({
        leagueId: lgOtherId,
        uid: uOther,
        formation: '4-4-2',
        startingSlots: { gk: `${t4Tag}_full_gk` },
        benchPlayerIds: [],
      });
      await assert.rejects(
        () => placeOfferFn({ itemId: lSell1.data.listing.id, offerAmount: 1_800_000 }),
        (err: any) => err?.code === 'functions/permission-denied'
      );

      // 7. Lot plin (16 jucatori, chiar cu squadCount: 3 in request) -> failed-precondition la clauza
      await seedManagerSquadWithOwnershipRest({
        leagueId: lgId,
        uid: uBroke,
        formation: '4-4-2',
        startingSlots: {
          gk: `${t4Tag}_full_gk`,
          lb: `${t4Tag}_full_0`,
          lcb: `${t4Tag}_full_1`,
          rcb: `${t4Tag}_full_2`,
          rb: `${t4Tag}_full_3`,
          lm: `${t4Tag}_full_4`,
          lcm: `${t4Tag}_full_5`,
          rcm: `${t4Tag}_full_6`,
          rm: `${t4Tag}_full_7`,
          ls: `${t4Tag}_full_8`,
          rs: `${t4Tag}_full_9`,
        },
        benchPlayerIds: [`${t4Tag}_full_10`, `${t4Tag}_full_11`, `${t4Tag}_full_12`, `${t4Tag}_full_13`, `${t4Tag}_full_14`],
      });
      await signInWithEmailAndPassword(clientAuth, `${t4Tag}_broke@supermanager.ro`, pass);
      await assert.rejects(
        () => placeOfferFn({ itemId: lClause.data.listing.id, offerAmount: 2_000_000, squadCount: 3 }),
        (err: any) => err?.code === 'functions/failed-precondition'
      );

      // Reducem lotul lui uBroke la 12 jucatori (valoare reala 6M => overdraft max 1.8M, buget 5M => limita min -1.8M)
      // Si testam clauza cu oferta peste buget+overdraft, chiar daca trimite squadTotalValue mare
      await seedManagerSquadWithOwnershipRest({
        leagueId: lgId,
        uid: uBroke,
        clearLeagueOwnershipFirst: true,
        formation: '4-4-2',
        startingSlots: {
          gk: `${t4Tag}_full_gk`,
          lb: `${t4Tag}_full_0`,
          lcb: `${t4Tag}_full_1`,
          rcb: `${t4Tag}_full_2`,
          rb: `${t4Tag}_full_3`,
          lm: `${t4Tag}_full_4`,
          lcm: `${t4Tag}_full_5`,
          rcm: `${t4Tag}_full_6`,
          rm: `${t4Tag}_full_7`,
          ls: `${t4Tag}_full_8`,
          rs: `${t4Tag}_full_9`,
        },
        benchPlayerIds: [`${t4Tag}_full_10`],
      });
      // Re-scriem ownership pentru Seller (intrucat am curatat mai sus) si pregatim lot BuyerValid (12 jucatori)
      await seedManagerSquadWithOwnershipRest({
        leagueId: lgId,
        uid: uSeller,
        formation: '4-4-2',
        startingSlots: {
          gk: `${t4Tag}_m_gk`,
          lb: `${t4Tag}_a_f_0`,
          lcb: `${t4Tag}_a_f_1`,
          rcb: `${t4Tag}_a_f_2`,
          rb: `${t4Tag}_a_f_3`,
          lm: `${t4Tag}_m_sell1`,
          lcm: `${t4Tag}_a_f_4`,
          rcm: `${t4Tag}_a_f_5`,
          rm: `${t4Tag}_a_f_6`,
          ls: `${t4Tag}_m_clause`,
          rs: `${t4Tag}_a_f_7`,
        },
        benchPlayerIds: [`${t4Tag}_m_sell2`, `${t4Tag}_m_inst`, `${t4Tag}_a_f_8`],
      });
      await seedManagerSquadWithOwnershipRest({
        leagueId: lgId,
        uid: uBuyer,
        formation: '4-4-2',
        startingSlots: {
          gk: `${t4Tag}_b2_gk`,
          lb: `${t4Tag}_b2_0`,
          lcb: `${t4Tag}_b2_1`,
          rcb: `${t4Tag}_b2_2`,
          rb: `${t4Tag}_b2_3`,
          lm: `${t4Tag}_b2_4`,
          lcm: `${t4Tag}_b2_5`,
          rcm: `${t4Tag}_b2_6`,
          rm: `${t4Tag}_b2_7`,
          ls: `${t4Tag}_b2_8`,
          rs: `${t4Tag}_b2_9`,
        },
        benchPlayerIds: [`${t4Tag}_b2_10`],
      });

      await assert.rejects(
        () =>
          placeOfferFn({
            itemId: lClause.data.listing.id,
            offerAmount: 10_000_000,
            squadTotalValue: 999_000_000,
          }),
        (err: any) => err?.code === 'functions/failed-precondition'
      );

      // 8a. acceptMarketOffer: BuyerBroke plaseaza o oferta de 1.8M, apoi bugetul ii scade la 0 (cheltuie banii), apoi Seller incearca accept -> failed-precondition si oferta e scoasa!
      const brokeOfferRes = await placeOfferFn({ itemId: lSell2.data.listing.id, offerAmount: 1_800_000 });
      const brokeOfferId = brokeOfferRes.data.offer.id;

      // Scadem bugetul lui uBroke la -1_800_000 (limita exacta) ca oferta de 1.8M sa il bage la -3.6M (< -1.8M overdraft)
      const baseDocUrl = `http://127.0.0.1:${FIRESTORE_PORT}/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
      await fetch(`${baseDocUrl}/users/${uBroke}?updateMask.fieldPaths=budget`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
        body: JSON.stringify({ fields: { budget: { integerValue: '-1800000' } } }),
      });

      await signInWithEmailAndPassword(clientAuth, `${t4Tag}_seller@supermanager.ro`, pass);
      await assert.rejects(
        () => acceptOfferFn({ itemId: lSell2.data.listing.id, offerId: brokeOfferId }),
        (err: any) => err?.code === 'functions/failed-precondition'
      );
      const lSell2AfterReject = await getDoc(doc(clientDb, 'transfer_market', lSell2.data.listing.id));
      assert.equal(lSell2AfterReject.exists(), true);
      const sellerBidsAfterReject = await getDocs(
        query(collection(clientDb, 'market_bids'), where('sellerId', '==', uSeller))
      );
      assert.equal(sellerBidsAfterReject.docs.some((d) => d.id === brokeOfferId), false);
      assert.equal((await getDoc(doc(clientDb, 'leagues', lgId, 'owned_players', `${t4Tag}_m_sell2`))).data()?.ownerId, uSeller);

      // 8b. acceptMarketOffer VALID: BuyerValid ofera 1.9M pe lSell1, Seller accepta -> owned_players + squadValue recalculat la ambii
      await signInWithEmailAndPassword(clientAuth, `${t4Tag}_buyer@supermanager.ro`, pass);
      const validOfferRes = await placeOfferFn({ itemId: lSell1.data.listing.id, offerAmount: 1_900_000 });
      await signInWithEmailAndPassword(clientAuth, `${t4Tag}_seller@supermanager.ro`, pass);
      const acceptOkRes = await acceptOfferFn({
        itemId: lSell1.data.listing.id,
        offerId: validOfferRes.data.offer.id,
      });
      assert.equal(acceptOkRes.data.ok, true);
      assert.equal((await getDoc(doc(clientDb, 'leagues', lgId, 'owned_players', `${t4Tag}_m_sell1`))).data()?.ownerId, uBuyer);
      const sqBuyerAfterAccept = await getDoc(doc(clientDb, 'squads', uBuyer));
      assert.equal(sqBuyerAfterAccept.data()?.squadValue, 6_000_000 + 1_500_000);

      // 7b + Clauza valida pe lClause
      await signInWithEmailAndPassword(clientAuth, `${t4Tag}_buyer@supermanager.ro`, pass);
      const clauseOk = await placeOfferFn({ itemId: lClause.data.listing.id, offerAmount: 2_000_000 });
      assert.equal(clauseOk.data.clauseTriggered, true);
      assert.equal((await getDoc(doc(clientDb, 'leagues', lgId, 'owned_players', `${t4Tag}_m_clause`))).data()?.ownerId, uBuyer);

      // 11. sellPlayerInstantToLeague: jucator nedetinut -> permission-denied; marketValue: 100M ignorat -> plateste 850k; eliberat din owned_players
      await signInWithEmailAndPassword(clientAuth, `${t4Tag}_seller@supermanager.ro`, pass);
      await assert.rejects(
        () => sellInstantFn({ playerId: `${t4Tag}_m_unowned` }),
        (err: any) => err?.code === 'functions/permission-denied'
      );
      const budgetBeforeSell = (await getDoc(doc(clientDb, 'users', uSeller))).data()?.budget;
      const sellInstRes = await sellInstantFn({
        playerId: `${t4Tag}_m_inst`,
        marketValue: 100_000_000,
      });
      assert.equal(sellInstRes.data.ok, true);
      assert.equal(sellInstRes.data.newBudget, budgetBeforeSell + 850_000);
      assert.equal((await getDoc(doc(clientDb, 'leagues', lgId, 'owned_players', `${t4Tag}_m_inst`))).exists(), false);

      // 9. settleExpiredMarketAuctions:
      // 9a. Licitatie expirata cu 2 oferte: #1 (uBroke, fara bani) 2.5M si #2 (uBuyer, valid) 1.5M -> castiga uBuyer
      const settleItem1 = `${lgId}_${t4Tag}_m_settle_p`;
      const settleItemEmpty = `${lgId}_${t4Tag}_m_unowned`;
      await Promise.all([
        fetch(`${baseDocUrl}/transfer_market/${settleItem1}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
          body: JSON.stringify({
            fields: {
              id: { stringValue: settleItem1 },
              leagueId: { stringValue: lgId },
              playerId: { stringValue: `${t4Tag}_m_settle_p` },
              isLeagueListing: { booleanValue: true },
              sellerId: { stringValue: 'superliga_lpf' },
              sellerName: { stringValue: 'Superliga' },
              currentBid: { integerValue: '2500000' },
              highestBidderId: { stringValue: uBroke },
              highestBidderName: { stringValue: 'Buyer Broke' },
              leagueBaseOffer: { integerValue: '1000000' },
              minAskingPrice: { integerValue: '3000000' },
              expiresAt: { integerValue: String(Date.now() - 5000) },
              receivedOffers: {
                arrayValue: {
                  values: [
                    {
                      mapValue: {
                        fields: {
                          id: { stringValue: 'off_broke' },
                          bidderId: { stringValue: uBroke },
                          bidderName: { stringValue: 'Broke FC' },
                          amount: { integerValue: '2500000' },
                          time: { stringValue: '' },
                          status: { stringValue: 'pending' },
                        },
                      },
                    },
                    {
                      mapValue: {
                        fields: {
                          id: { stringValue: 'off_valid' },
                          bidderId: { stringValue: uBuyer },
                          bidderName: { stringValue: 'Valid FC' },
                          amount: { integerValue: '1500000' },
                          time: { stringValue: '' },
                          status: { stringValue: 'pending' },
                        },
                      },
                    },
                  ],
                },
              },
            },
          }),
        }),
        // 9b. Listare a ligii expirata fara nicio oferta valida -> se sterge si jucatorul ramane liber
        fetch(`${baseDocUrl}/transfer_market/${settleItemEmpty}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
          body: JSON.stringify({
            fields: {
              id: { stringValue: settleItemEmpty },
              leagueId: { stringValue: lgId },
              playerId: { stringValue: `${t4Tag}_m_unowned` },
              isLeagueListing: { booleanValue: true },
              sellerId: { stringValue: 'superliga_lpf' },
              sellerName: { stringValue: 'Superliga' },
              currentBid: { integerValue: '2000000' },
              highestBidderId: { nullValue: null },
              leagueBaseOffer: { integerValue: '2000000' },
              expiresAt: { integerValue: String(Date.now() - 5000) },
              receivedOffers: { arrayValue: { values: [] } },
            },
          }),
        }),
      ]);

      await grantAdminRole(uSeller, `${t4Tag}_seller@supermanager.ro`);
      const settleAdminRes = await settleAdminFn({});
      assert.equal(settleAdminRes.data.ok, true);
      assert.ok(settleAdminRes.data.settledCount >= 1);

      assert.equal((await getDoc(doc(clientDb, 'transfer_market', settleItem1))).exists(), false);
      assert.equal((await getDoc(doc(clientDb, 'transfer_market', settleItemEmpty))).exists(), false);
      assert.equal((await getDoc(doc(clientDb, 'leagues', lgId, 'owned_players', `${t4Tag}_m_settle_p`))).data()?.ownerId, uBuyer);
      assert.equal((await getDoc(doc(clientDb, 'leagues', lgId, 'owned_players', `${t4Tag}_m_unowned`))).exists(), false);

      // 12. INVARIANT FINAL: owned_players al ligii == reuniunea disjuncta a loturilor membrilor ligii
      const allOwnedSnap = await getDocs(collection(clientDb, 'leagues', lgId, 'owned_players'));
      const ownedMap = new Map<string, string>();
      allOwnedSnap.forEach((d) => ownedMap.set(d.id, String(d.data().ownerId || '')));

      const unionMap = new Map<string, string>();
      for (const memberUid of [uSeller, uBuyer, uBroke]) {
        const sSnap = await getDoc(doc(clientDb, 'squads', memberUid));
        const sData = sSnap.data() || {};
        const ids = Array.from(
          new Set([
            ...(Object.values(sData.startingSlots || {}).filter(Boolean) as string[]),
            ...((Array.isArray(sData.benchPlayerIds) ? sData.benchPlayerIds : []) as string[]),
          ])
        );
        for (const pId of ids) {
          assert.equal(unionMap.has(pId), false, `Jucatorul ${pId} apare la doi manageri!`);
          unionMap.set(pId, memberUid);
        }
      }

      assert.equal(ownedMap.size, unionMap.size);
      for (const [pId, expectedOwner] of unionMap.entries()) {
        assert.equal(ownedMap.get(pId), expectedOwner, `Ownership neconcordant pentru ${pId}`);
      }
    });

    it('14 & 15. RNG DETERMINIST & PROTECTIE LICITATIE CU OFERTA: random injectabil reproductibil si pastrare licitatie cu bid activ', async () => {
      process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${FIRESTORE_PORT}`;
      process.env.GCLOUD_PROJECT = PROJECT_ID;

      const indexMod: any = await import(new URL('../../functions/lib/index.js', import.meta.url).href);
      const marketMod: any = await import(new URL('../../functions/lib/market.js', import.meta.url).href);
      const starterMod: any = await import(
        new URL('../../functions/lib/starterSquad.js', import.meta.url).href
      );

      const adminDb = indexMod.adminDb;
      const { ensureFreeAgentListings } = marketMod;
      const {
        createSeededRandom,
        prepareStarterCatalogBeforeTx,
        generateStarterSquadForLeagueInTx,
      } = starterMod;

      // 14a. Doua ligi goale primesc aceiasi jucatori liberi si aceleasi expiresAt cu acelasi seed & nowMs
      const lgDet1 = `lg_det_1_${Date.now()}`;
      const lgDet2 = `lg_det_2_${Date.now()}`;
      await adminDb.collection('leagues').doc(lgDet1).set({
        id: lgDet1,
        name: 'Det 1',
        code: 'DET-1',
        creatorId: 'det_u1',
        maxSameClubPlayers: 3,
      });
      await adminDb.collection('leagues').doc(lgDet2).set({
        id: lgDet2,
        name: 'Det 2',
        code: 'DET-2',
        creatorId: 'det_u2',
        maxSameClubPlayers: 3,
      });

      const fixedNow = Date.UTC(2026, 10, 1, 12, 0, 0);
      const fa1 = await ensureFreeAgentListings(lgDet1, adminDb, {
        rng: createSeededRandom(424242),
        nowMs: fixedNow,
      });
      const fa2 = await ensureFreeAgentListings(lgDet2, adminDb, {
        rng: createSeededRandom(424242),
        nowMs: fixedNow,
      });

      assert.deepEqual(fa1.createdPlayerIds, fa2.createdPlayerIds);
      assert.equal(fa1.createdCount, 14);

      const mktSnap1 = await adminDb
        .collection('transfer_market')
        .where('leagueId', '==', lgDet1)
        .get();
      mktSnap1.docs.forEach((d: any) => {
        assert.equal(d.data().minAskingPrice, null);
      });
      const mktSnap2 = await adminDb
        .collection('transfer_market')
        .where('leagueId', '==', lgDet2)
        .get();
      const mapMkt1 = new Map<string, number | null>(
        mktSnap1.docs.map((d: any) => [d.data().playerId, d.data().expiresAt])
      );
      const mapMkt2 = new Map<string, number | null>(
        mktSnap2.docs.map((d: any) => [d.data().playerId, d.data().expiresAt])
      );
      assert.deepEqual(Array.from(mapMkt1.entries()).sort(), Array.from(mapMkt2.entries()).sort());

      // 14b. Doua loturi de start generate cu acelasi seed sunt 100% identice
      const [cat1, cat2] = await Promise.all([
        prepareStarterCatalogBeforeTx(adminDb, lgDet1),
        prepareStarterCatalogBeforeTx(adminDb, lgDet2),
      ]);
      const sqDet1 = await adminDb.runTransaction(async (tx: any) => {
        const g = await generateStarterSquadForLeagueInTx(tx, adminDb, {
          leagueId: lgDet1,
          uid: 'det_u1',
          maxSameClubPlayers: 3,
          source: 'starter_squad',
          catalog: cat1,
          rng: createSeededRandom(987654),
        });
        g.commitWrites();
        return g.result;
      });
      const sqDet2 = await adminDb.runTransaction(async (tx: any) => {
        const g = await generateStarterSquadForLeagueInTx(tx, adminDb, {
          leagueId: lgDet2,
          uid: 'det_u2',
          maxSameClubPlayers: 3,
          source: 'starter_squad',
          catalog: cat2,
          rng: createSeededRandom(987654),
        });
        g.commitWrites();
        return g.result;
      });

      assert.equal(sqDet1.formation, sqDet2.formation);
      assert.deepEqual(sqDet1.startingSlots, sqDet2.startingSlots);
      assert.equal(sqDet1.squadValue, sqDet2.squadValue);

      // 15. Licitatie isLeagueListing care are deja o oferta secreta in `market_bids` NU poate fi preluata/stearsa la onboarding
      const hotListingDoc = mktSnap1.docs.find((d: any) => {
        const pid = d.data().playerId;
        return !sqDet1.playerIds.includes(pid);
      });
      assert.ok(hotListingDoc);
      const hotPlayerId = hotListingDoc.data().playerId;
      const hotBidId = `${hotListingDoc.id}_det_u1`;
      await adminDb.collection('market_bids').doc(hotBidId).set({
        id: hotBidId,
        itemId: hotListingDoc.id,
        leagueId: lgDet1,
        playerId: hotPlayerId,
        sellerId: 'superliga_lpf',
        bidderId: 'det_u1',
        bidderName: 'Bidder Det 1',
        amount: Number(hotListingDoc.data().currentBid) + 50_000,
        time: 'chiar acum',
        status: 'pending',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });

      const catHot = await prepareStarterCatalogBeforeTx(adminDb, lgDet1);
      const sqHot = await adminDb.runTransaction(async (tx: any) => {
        const g = await generateStarterSquadForLeagueInTx(tx, adminDb, {
          leagueId: lgDet1,
          uid: 'det_u3',
          maxSameClubPlayers: 3,
          source: 'starter_squad',
          catalog: catHot,
          rng: createSeededRandom(112233),
        });
        g.commitWrites();
        return g.result;
      });

      assert.equal(sqHot.playerIds.includes(hotPlayerId), false);
      const hotAfter = await hotListingDoc.ref.get();
      assert.equal(hotAfter.exists, true);
      assert.equal(hotAfter.data()?.highestBidderId, null);
      assert.equal((await adminDb.collection('market_bids').doc(hotBidId).get()).exists, true);
    });

    it('16. REIMPORT MASTER DB: runSuperligaMasterDatabaseImport repara loturile, elimina listari conflictuale si reconstruieste owned_players', async () => {
      process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${FIRESTORE_PORT}`;
      process.env.GCLOUD_PROJECT = PROJECT_ID;

      const indexMod: any = await import(new URL('../../functions/lib/index.js', import.meta.url).href);
      const liveMod: any = await import(new URL('../../functions/lib/liveScoring.js', import.meta.url).href);
      const adminDb = indexMod.adminDb;
      const { runSuperligaMasterDatabaseImport } = liveMod;

      const pass = 'Parola123!';
      const initUser = httpsCallable<any, any>(clientFunctions, 'initializeUserAccount');
      const createLeagueFn = httpsCallable<any, any>(clientFunctions, 'createLeague');
      const joinLeagueFn = httpsCallable<any, any>(clientFunctions, 'joinLeagueByCode');

      const cImp1 = await createUserWithEmailAndPassword(clientAuth, `${t4Tag}_imp1@supermanager.ro`, pass);
      const uImp1 = cImp1.user.uid;
      await initUser({ name: 'Reimport 1', teamName: 'Reimport 1 FC' });
      const lgImpRes = await createLeagueFn({
        name: 'Liga Reimport Ownership',
        startingBudget: 50_000_000,
        maxSameClubPlayers: 5,
      });
      const lgImpId = lgImpRes.data.league.id;
      const lgImpCode = lgImpRes.data.league.code;

      const cImp2 = await createUserWithEmailAndPassword(clientAuth, `${t4Tag}_imp2@supermanager.ro`, pass);
      const uImp2 = cImp2.user.uid;
      await initUser({ name: 'Reimport 2', teamName: 'Reimport 2 FC' });
      await joinLeagueFn({ code: lgImpCode });

      // Seed ambii membri cu ID-uri vechi care vor disparea la reimport
      await seedManagerSquadWithOwnershipRest({
        leagueId: lgImpId,
        uid: uImp1,
        clearLeagueOwnershipFirst: true,
        formation: '4-4-2',
        startingSlots: { gk: 'old_vanished_1', lb: 'old_vanished_2' },
        benchPlayerIds: ['old_vanished_3'],
      });
      await seedManagerSquadWithOwnershipRest({
        leagueId: lgImpId,
        uid: uImp2,
        formation: '4-4-2',
        startingSlots: { gk: 'old_vanished_4', lb: 'old_vanished_5' },
        benchPlayerIds: ['old_vanished_6'],
      });

      // Pregatim un mockImport curat cu 26 de jucatori (destui pentru 2 loturi disjuncte x 11 + free agents)
      const clubsList = [
        { id: 'fcsb', name: 'FCSB', shortName: 'FCSB' },
        { id: 'cfr', name: 'CFR Cluj', shortName: 'CFR' },
        { id: 'rapid', name: 'FC Rapid 1923', shortName: 'RAP' },
        { id: 'ucv', name: 'Universitatea Craiova', shortName: 'UCV' },
        { id: 'dinamo', name: 'Dinamo', shortName: 'DIN' },
      ];
      const importedPlayers: any[] = [];
      let smCounter = 700_000;
      const pushPos = (pos: 'GK' | 'DEF' | 'MID' | 'FWD', count: number) => {
        for (let i = 1; i <= count; i++) {
          smCounter++;
          importedPlayers.push({
            sportmonksId: smCounter,
            name: `Reimport ${pos} ${i}`,
            clubId: clubsList[i % clubsList.length].id,
            position: pos,
            nationality: 'România',
          });
        }
      };
      pushPos('GK', 4);
      pushPos('DEF', 10);
      pushPos('MID', 8);
      pushPos('FWD', 8);

      // Adaugam in transfer_market o listare a ligii pe un jucator care tocmai va fi repartizat la reparare (`p_sm_700001`)
      await adminDb.collection('transfer_market').doc(`${lgImpId}_p_sm_700001`).set({
        id: `${lgImpId}_p_sm_700001`,
        leagueId: lgImpId,
        playerId: 'p_sm_700001',
        isLeagueListing: true,
        sellerId: 'superliga_lpf',
        currentBid: 500_000,
        expiresAt: Date.now() + 3600_000,
      });

      const report = await runSuperligaMasterDatabaseImport(adminDb, {
        mockImport: {
          seasonName: '2026/2027',
          clubs: clubsList,
          players: importedPlayers,
        },
      });
      assert.equal(report.ok, true);
      assert.ok(report.repairedSquadsCount >= 2);

      // Verificam invariantul in liga lgImpId: 2 loturi complete disjuncte si exact aceleasi 22 de intrari in owned_players
      const ownedSnap = await adminDb
        .collection('leagues')
        .doc(lgImpId)
        .collection('owned_players')
        .get();
      const ownedByReimport = new Map<string, string>();
      ownedSnap.forEach((d: any) => ownedByReimport.set(d.id, String(d.data().ownerId || '')));

      const unionExpected = new Map<string, string>();
      for (const mUid of [uImp1, uImp2]) {
        const sSnap = await adminDb.collection('squads').doc(mUid).get();
        const sData = sSnap.data() || {};
        const pIds = Object.values(sData.startingSlots || {}).filter(Boolean) as string[];
        assert.equal(pIds.length, 11, `Lotul reparat pentru ${mUid} trebuie sa aiba 11 titulari`);
        for (const pId of pIds) {
          assert.equal(pId.startsWith('old_vanished_'), false);
          assert.equal(unionExpected.has(pId), false, `Dublura detectata dupa reimport pe ${pId}`);
          unionExpected.set(pId, mUid);
        }
      }

      assert.equal(ownedByReimport.size, 22);
      assert.equal(ownedByReimport.size, unionExpected.size);
      for (const [pId, expectedOwner] of unionExpected.entries()) {
        assert.equal(ownedByReimport.get(pId), expectedOwner);
      }

      // Listarea conflictuala p_sm_700001 a fost stearsa din transfer_market
      const mktPostSnap = await adminDb
        .collection('transfer_market')
        .where('leagueId', '==', lgImpId)
        .get();
      mktPostSnap.forEach((d: any) => {
        const m = d.data();
        if (m.isLeagueListing) {
          assert.equal(ownedByReimport.has(m.playerId), false);
        }
      });
    });
  });

  describe('Task 6: Blindare createLeague & joinLeagueByCode (anti-bypass, anti-reset buget, fara SUPER2026)', () => {
    it('NEGATIV & IDEMPOTENT: anti-bypass requireApproval, anti-reset buget, schimbare liga blocata, pending->active si fara auto-creare SUPER2026', async () => {
      const pass = 'Parola123!';
      const t6Tag = `t6_${Date.now()}`;
      const initUserFn = httpsCallable<any, any>(clientFunctions, 'initializeUserAccount');
      const createLeagueFn = httpsCallable<any, any>(clientFunctions, 'createLeague');
      const joinLeagueFn = httpsCallable<any, any>(clientFunctions, 'joinLeagueByCode');

      // 1. Creator 1 creeaza Liga 1 cu requireApproval: true, Creator 2 creeaza Liga 2 deschisa (requireApproval: false)
      const emailCr1 = `${t6Tag}_cr1@supermanager.ro`;
      await createUserWithEmailAndPassword(clientAuth, emailCr1, pass);
      await initUserFn({ name: 'Creator T6-1', teamName: 'T6 Liga 1 FC' });
      const lg1Res = await createLeagueFn({
        name: 'Liga T6 Cu Aprobare',
        startingBudget: 5_000_000,
        maxSameClubPlayers: 3,
        requireApproval: true,
      });
      const lg1Id = lg1Res.data.league.id;
      const lg1Code = lg1Res.data.league.code;
      assert.equal(lg1Res.data.league.requireApproval, true);

      const emailCr2 = `${t6Tag}_cr2@supermanager.ro`;
      await createUserWithEmailAndPassword(clientAuth, emailCr2, pass);
      await initUserFn({ name: 'Creator T6-2', teamName: 'T6 Liga 2 FC' });
      const lg2Res = await createLeagueFn({
        name: 'Liga T6 Deschisa',
        startingBudget: 5_000_000,
        maxSameClubPlayers: 3,
        requireApproval: false,
      });
      const lg2Id = lg2Res.data.league.id;
      const lg2Code = lg2Res.data.league.code;
      assert.equal(lg2Res.data.league.requireApproval, false);

      // 2. NEGATIV bypass aprobare: candidat trimite requireApproval: false in request spre Liga 1 -> ramane pending_approval!
      const emailCand = `${t6Tag}_cand@supermanager.ro`;
      const credCand = await createUserWithEmailAndPassword(clientAuth, emailCand, pass);
      const uidCand = credCand.user.uid;
      await initUserFn({ name: 'Candidat T6', teamName: 'Candidat FC' });

      const bypassAttempt = await joinLeagueFn({
        code: lg1Code,
        requireApproval: false,
      });
      assert.equal(bypassAttempt.data.isPending, true);
      assert.equal(bypassAttempt.data.status, 'pending_approval');

      const memberInLg1Snap = await getDoc(doc(clientDb, 'league_members', `${lg1Id}_${uidCand}`));
      assert.equal(memberInLg1Snap.exists(), false);

      // 3. POZITIV schimbare cod din pending_approval -> candidatul intra cu codul Ligii 2 deschise
      const switchRes = await joinLeagueFn({ code: lg2Code });
      assert.equal(switchRes.data.ok, true);
      assert.equal(switchRes.data.isPending, false);
      assert.equal(switchRes.data.status, 'active');
      assert.equal(switchRes.data.league.id, lg2Id);

      const memberInLg2Snap = await getDoc(doc(clientDb, 'league_members', `${lg2Id}_${uidCand}`));
      assert.equal(memberInLg2Snap.exists(), true);

      // 4. IDEMPOTENT anti-reset buget: reducem bugetul candidatului activ in Liga 2 la 1_200_000 si apelam re-join pe Liga 2
      const baseDocUrl = `http://127.0.0.1:${FIRESTORE_PORT}/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
      await fetch(`${baseDocUrl}/users/${uidCand}?updateMask.fieldPaths=budget`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
        body: JSON.stringify({ fields: { budget: { integerValue: '1200000' } } }),
      });

      const rejoinSame = await joinLeagueFn({ code: lg2Code });
      assert.equal(rejoinSame.data.ok, true);
      assert.equal(rejoinSame.data.status, 'active');
      assert.equal(rejoinSame.data.user.budget, 1_200_000);

      const userPostRejoinSnap = await getDoc(doc(clientDb, 'users', uidCand));
      assert.equal(userPostRejoinSnap.data()?.budget, 1_200_000);

      // 5. NEGATIV schimbare liga activa: candidatul activ in Liga 2 NU poate apela createLeague sau joinLeagueByCode pe Liga 1
      await assert.rejects(
        () =>
          createLeagueFn({
            name: 'Liga Ilegala Reset',
            startingBudget: 5_000_000,
            maxSameClubPlayers: 3,
          }),
        (err: any) => err?.code === 'functions/failed-precondition'
      );

      await assert.rejects(
        () => joinLeagueFn({ code: lg1Code }),
        (err: any) => err?.code === 'functions/failed-precondition'
      );

      const userAfterBlockedSwitch = await getDoc(doc(clientDb, 'users', uidCand));
      assert.equal(userAfterBlockedSwitch.data()?.leagueId, lg2Id);
      assert.equal(userAfterBlockedSwitch.data()?.budget, 1_200_000);

      // 6. NEGATIV SUPER2026: cand nu exista o liga cu acest cod in Firestore, joinLeagueByCode -> not-found si nu o auto-creeaza
      const emailFresh = `${t6Tag}_fresh@supermanager.ro`;
      await createUserWithEmailAndPassword(clientAuth, emailFresh, pass);
      await initUserFn({ name: 'Fresh T6', teamName: 'Fresh FC' });

      await assert.rejects(
        () => joinLeagueFn({ code: 'SUPER2026' }),
        (err: any) => err?.code === 'functions/not-found'
      );

      const autoLeagueSnap = await getDoc(doc(clientDb, 'leagues', 'lg_superliga_official_2026'));
      assert.equal(autoLeagueSnap.exists(), false);
    });

    it('POZITIV: prepareStarterCatalogBeforeTx, saveStarterSquad si ensureFreeAgentListings exclud jucatorii din deleted_players si cluburile cu isActive: false', async () => {
      process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${FIRESTORE_PORT}`;
      process.env.GCLOUD_PROJECT = PROJECT_ID;

      const indexMod: any = await import(new URL('../../functions/lib/index.js', import.meta.url).href);
      const marketMod: any = await import(new URL('../../functions/lib/market.js', import.meta.url).href);
      const starterMod: any = await import(new URL('../../functions/lib/starterSquad.js', import.meta.url).href);

      const adminDb = indexMod.adminDb;
      const { ensureFreeAgentListings } = marketMod;
      const { prepareStarterCatalogBeforeTx, createSeededRandom } = starterMod;

      const tag = `hid_${Date.now()}`;
      const inactiveClubId = `cl_inactive_${tag}`;
      const activeClubId = `cl_active_${tag}`;
      const delDocPlayerId = `p_del_doc_${tag}`;
      const delSettingPlayerId = `p_del_set_${tag}`;
      const inactiveClubPlayerId = `p_inact_cl_${tag}`;
      const activePlayerId = `p_act_ok_${tag}`;

      try {
        await adminDb.collection('clubs').doc(inactiveClubId).set({
          id: inactiveClubId,
          name: 'Club Inactiv Test',
          shortName: 'INA',
          isActive: false,
        });
        await adminDb.collection('clubs').doc(activeClubId).set({
          id: activeClubId,
          name: 'Club Activ Test',
          shortName: 'ACT',
          isActive: true,
        });

        await Promise.all([
          adminDb.collection('all_players').doc(delDocPlayerId).set({
            id: delDocPlayerId,
            name: 'Deleted Doc Player',
            clubId: activeClubId,
            position: 'MID',
            marketValue: 900_000,
            isActive: true,
          }),
          adminDb.collection('all_players').doc(delSettingPlayerId).set({
            id: delSettingPlayerId,
            name: 'Deleted Setting Player',
            clubId: activeClubId,
            position: 'FWD',
            marketValue: 950_000,
            isActive: true,
          }),
          adminDb.collection('all_players').doc(inactiveClubPlayerId).set({
            id: inactiveClubPlayerId,
            name: 'Inactive Club Player',
            clubId: inactiveClubId,
            position: 'DEF',
            marketValue: 850_000,
            isActive: true,
          }),
          adminDb.collection('all_players').doc(activePlayerId).set({
            id: activePlayerId,
            name: 'Active Valid Player',
            clubId: activeClubId,
            position: 'GK',
            marketValue: 800_000,
            isActive: true,
          }),
        ]);

        await adminDb.collection('deleted_players').doc(delDocPlayerId).set({
          id: delDocPlayerId,
          deletedAt: new Date().toISOString(),
        });
        await adminDb.collection('app_settings').doc('deleted_players').set({
          ids: [delSettingPlayerId],
          updatedAt: new Date().toISOString(),
        });

        const catalog = await prepareStarterCatalogBeforeTx(adminDb);
        assert.equal(catalog.allActivePlayerIds.has(delDocPlayerId), false);
        assert.equal(catalog.allActivePlayerIds.has(delSettingPlayerId), false);
        assert.equal(catalog.allActivePlayerIds.has(inactiveClubPlayerId), false);
        assert.equal(catalog.allActivePlayerIds.has(activePlayerId), true);

        const hiddenIds = new Set([delDocPlayerId, delSettingPlayerId, inactiveClubPlayerId]);
        assert.equal(catalog.candidates.some((c: any) => hiddenIds.has(c.id)), false);

        // End-to-end: creaza liga + salveaza lotul + verifica transfer_market
        const pass = 'Parola123!';
        const initUserFn = httpsCallable<any, any>(clientFunctions, 'initializeUserAccount');
        const createLeagueFn = httpsCallable<any, any>(clientFunctions, 'createLeague');
        const saveStarterFn = httpsCallable<any, any>(clientFunctions, 'saveStarterSquad');

        const cred = await createUserWithEmailAndPassword(clientAuth, `${tag}@supermanager.ro`, pass);
        await initUserFn({ name: 'Parity User', teamName: 'Parity FC' });
        const lgRes = await createLeagueFn({
          name: 'Liga Paritate Catalog',
          startingBudget: 5_000_000,
          maxSameClubPlayers: 3,
        });
        const lgId = lgRes.data.league.id;

        const starterRes = await saveStarterFn({});
        assert.equal(starterRes.data.ok, true);
        const ownedIds = [
          ...Object.values(starterRes.data.startingSlots || {}).filter(Boolean),
          ...(starterRes.data.benchPlayerIds || []),
        ] as string[];
        assert.equal(ownedIds.length, 11);
        for (const pId of ownedIds) {
          assert.equal(hiddenIds.has(pId), false, `Jucatorul ascuns ${pId} nu trebuie alocat in lot`);
        }

        await ensureFreeAgentListings(lgId, adminDb, { rng: createSeededRandom(777) });
        const marketSnap = await adminDb
          .collection('transfer_market')
          .where('leagueId', '==', lgId)
          .get();
        marketSnap.forEach((docSnap: any) => {
          const pId = String(docSnap.data()?.playerId || '');
          assert.equal(hiddenIds.has(pId), false, `Jucatorul ascuns ${pId} nu trebuie listat ca liber`);
        });

        await signOut(clientAuth);
        void cred;
      } finally {
        await Promise.allSettled([
          adminDb.collection('deleted_players').doc(delDocPlayerId).delete(),
          adminDb.collection('app_settings').doc('deleted_players').delete(),
          adminDb.collection('clubs').doc(inactiveClubId).delete(),
          adminDb.collection('clubs').doc(activeClubId).delete(),
          adminDb.collection('all_players').doc(delDocPlayerId).delete(),
          adminDb.collection('all_players').doc(delSettingPlayerId).delete(),
          adminDb.collection('all_players').doc(inactiveClubPlayerId).delete(),
          adminDb.collection('all_players').doc(activePlayerId).delete(),
        ]);
      }
    });
  });

  describe('Piata: 14 jucatori liberi doar prin licitatie + clauza doar la manageri', () => {
    it('POZITIV & NEGATIV: 14 free agents (2/4/4/4) cu minAskingPrice: null, reumplere liga existenta, oferta mare pe liga NU declanseaza clauza, clauza manager OK', async () => {
      process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${FIRESTORE_PORT}`;
      process.env.GCLOUD_PROJECT = PROJECT_ID;

      const indexMod: any = await import(new URL('../../functions/lib/index.js', import.meta.url).href);
      const adminDb = indexMod.adminDb;

      const pass = 'Parola123!';
      const tag = `m14_${Date.now()}`;
      const initUserFn = httpsCallable<any, any>(clientFunctions, 'initializeUserAccount');
      const createLeagueFn = httpsCallable<any, any>(clientFunctions, 'createLeague');
      const joinLeagueFn = httpsCallable<any, any>(clientFunctions, 'joinLeagueByCode');
      const saveStarterFn = httpsCallable<any, any>(clientFunctions, 'saveStarterSquad');
      const createListingFn = httpsCallable<any, any>(clientFunctions, 'createMarketListing');
      const placeOfferFn = httpsCallable<any, any>(clientFunctions, 'placeMarketOffer');
      const settleAdminFn = httpsCallable<any, any>(clientFunctions, 'settleExpiredMarketListings');

      // Seed suplimentar de jucatori activi pe toate cele 4 pozitii pentru 14 free agents + 2 loturi
      const seedBatch = adminDb.batch();
      const posTargets: Array<{ pos: 'GK' | 'DEF' | 'MID' | 'FWD'; count: number }> = [
        { pos: 'GK', count: 4 },
        { pos: 'DEF', count: 8 },
        { pos: 'MID', count: 8 },
        { pos: 'FWD', count: 8 },
      ];
      for (const entry of posTargets) {
        for (let i = 0; i < entry.count; i++) {
          const pId = `${tag}_${entry.pos.toLowerCase()}_${i}`;
          seedBatch.set(adminDb.collection('all_players').doc(pId), {
            id: pId,
            name: `Free ${entry.pos} ${i}`,
            clubId: ['fcsb', 'cfr', 'rapid', 'dinamo', 'craiova'][i % 5],
            position: entry.pos,
            marketValue: 900_000,
            isActive: true,
          });
        }
      }
      await seedBatch.commit();

      // 1. Manager A creeaza o liga -> primeste automat 14 listari ale ligii (2 GK, 4 DEF, 4 MID, 4 FWD), toate cu minAskingPrice: null
      const emailA = `${tag}_a@supermanager.ro`;
      const credA = await createUserWithEmailAndPassword(clientAuth, emailA, pass);
      const uidA = credA.user.uid;
      await initUserFn({ name: 'Manager A14', teamName: 'Team A14 FC' });
      const lgRes = await createLeagueFn({
        name: 'Liga 14 Free Agents',
        startingBudget: 50_000_000,
        maxSameClubPlayers: 5,
      });
      const lgId = lgRes.data.league.id;
      const lgCode = lgRes.data.league.code;

      const initialMarketSnap = await adminDb
        .collection('transfer_market')
        .where('leagueId', '==', lgId)
        .get();
      assert.equal(initialMarketSnap.size, 14);

      const posCounts: Record<string, number> = { GK: 0, DEF: 0, MID: 0, FWD: 0 };
      for (const docSnap of initialMarketSnap.docs) {
        const d = docSnap.data();
        assert.equal(d.isLeagueListing, true);
        assert.equal(d.minAskingPrice, null);
        const pSnap = await adminDb.collection('all_players').doc(d.playerId).get();
        const pos = String(pSnap.data()?.position || '');
        posCounts[pos] = (posCounts[pos] || 0) + 1;
      }
      assert.deepEqual(posCounts, { GK: 2, DEF: 4, MID: 4, FWD: 4 });

      await saveStarterFn({});

      // Manager B intra in aceeasi liga si isi primeste lotul de start
      const emailB = `${tag}_b@supermanager.ro`;
      const credB = await createUserWithEmailAndPassword(clientAuth, emailB, pass);
      const uidB = credB.user.uid;
      await initUserFn({ name: 'Manager B14', teamName: 'Team B14 FC' });
      await joinLeagueFn({ code: lgCode });
      await saveStarterFn({});

      // Acordam buget generos (50M) ambilor manageri pentru test
      await Promise.all([
        adminDb.collection('users').doc(uidA).set({ budget: 50_000_000 }, { merge: true }),
        adminDb.collection('users').doc(uidB).set({ budget: 50_000_000 }, { merge: true }),
        adminDb.collection('admins').doc(uidA).set({ email: emailA }),
      ]);

      // Simulăm o ligă veche cu doar 7 listări și o listare veche a ligii care avea încă minAskingPrice setat
      const postStarterMarket = await adminDb
        .collection('transfer_market')
        .where('leagueId', '==', lgId)
        .where('isLeagueListing', '==', true)
        .get();
      const sortedDocs = postStarterMarket.docs;
      assert.ok(sortedDocs.length >= 8);
      for (const extraDoc of sortedDocs.slice(7)) {
        await extraDoc.ref.delete();
      }
      const targetListingRef = sortedDocs[0].ref;
      const targetListingId = sortedDocs[0].id;
      const targetPlayerId = String(sortedDocs[0].data().playerId);
      const targetBaseMv = Number(sortedDocs[0].data().currentBid || 900_000);

      // Adminul ruleaza settleExpiredMarketListings (fara nicio licitatie expirata): liga urca din nou la 14 si dispare minAskingPrice
      await targetListingRef.set({ minAskingPrice: Math.round(targetBaseMv * 1.3) }, { merge: true });
      await signInWithEmailAndPassword(clientAuth, emailA, pass);
      await settleAdminFn({});

      const replenishedSnap = await adminDb
        .collection('transfer_market')
        .where('leagueId', '==', lgId)
        .where('isLeagueListing', '==', true)
        .get();
      assert.equal(replenishedSnap.size, 14);
      replenishedSnap.docs.forEach((docSnap: any) => {
        assert.equal(docSnap.data().minAskingPrice, null);
      });

      // 2. NEGATIV CLAUZĂ PE LISTARE LIGĂ (inclusiv dacă doc-ul avea un legacy minAskingPrice):
      // A ofertează 2x și B ofertează 2.5x -> clauseTriggered === false, nimic nu se transferă instant
      await targetListingRef.set({ minAskingPrice: Math.round(targetBaseMv * 1.3) }, { merge: true });

      const offerA = targetBaseMv * 2;
      const bidARes = await placeOfferFn({ itemId: targetListingId, offerAmount: offerA });
      assert.equal(bidARes.data.ok, true);
      assert.equal(bidARes.data.clauseTriggered, false);

      await signInWithEmailAndPassword(clientAuth, emailB, pass);
      const offerB = Math.round(targetBaseMv * 2.5);
      const bidBRes = await placeOfferFn({ itemId: targetListingId, offerAmount: offerB });
      assert.equal(bidBRes.data.ok, true);
      assert.equal(bidBRes.data.clauseTriggered, false);

      const liveListingAfterBids = await targetListingRef.get();
      assert.equal(liveListingAfterBids.exists, true);
      assert.equal(liveListingAfterBids.data()?.highestBidderId, null);
      assert.equal(liveListingAfterBids.data()?.currentBid, targetBaseMv);
      assert.deepEqual(liveListingAfterBids.data()?.receivedOffers, []);
      assert.equal(
        (await adminDb.collection('market_bids').doc(`${targetListingId}_${uidA}`).get()).data()?.amount,
        offerA
      );
      assert.equal(
        (await adminDb.collection('market_bids').doc(`${targetListingId}_${uidB}`).get()).data()?.amount,
        offerB
      );
      assert.equal((await adminDb.collection('users').doc(uidB).get()).data()?.budget, 50_000_000);
      assert.equal(
        (await adminDb.collection('leagues').doc(lgId).collection('owned_players').doc(targetPlayerId).get()).exists,
        false
      );

      // Expiram licitatia -> Manager B câștigă la settleExpiredMarketListings, toate `market_bids` se șterg și liga este reumplută la 14
      await targetListingRef.set({ expiresAt: Date.now() - 5_000 }, { merge: true });
      await signInWithEmailAndPassword(clientAuth, emailA, pass);
      const settleAfterAuction = await settleAdminFn({});
      assert.equal(settleAfterAuction.data.ok, true);
      assert.ok(settleAfterAuction.data.settledCount >= 1);

      assert.equal((await targetListingRef.get()).exists, false);
      assert.equal(
        (await adminDb.collection('market_bids').doc(`${targetListingId}_${uidA}`).get()).exists,
        false
      );
      assert.equal(
        (await adminDb.collection('market_bids').doc(`${targetListingId}_${uidB}`).get()).exists,
        false
      );
      assert.equal(
        (await adminDb.collection('leagues').doc(lgId).collection('owned_players').doc(targetPlayerId).get()).data()?.ownerId,
        uidB
      );
      assert.equal(
        (await adminDb.collection('users').doc(uidB).get()).data()?.budget,
        50_000_000 - offerB
      );

      const snapPostWinMarket = await adminDb
        .collection('transfer_market')
        .where('leagueId', '==', lgId)
        .where('isLeagueListing', '==', true)
        .get();
      assert.equal(snapPostWinMarket.size, 14);

      // 3. POZITIV CLAUZĂ PE LISTARE MANAGER:
      // Manager B listeaza un jucător de câmp (are acum 12 jucători > 11) cu clauză, iar Manager A o declanșează instant
      await signInWithEmailAndPassword(clientAuth, emailB, pass);
      const squadBSnap = await adminDb.collection('squads').doc(uidB).get();
      const bSlots = squadBSnap.data()?.startingSlots || {};
      const candidateBenchOrStarter =
        (Array.isArray(squadBSnap.data()?.benchPlayerIds) && squadBSnap.data()?.benchPlayerIds[0]) ||
        String(Object.entries(bSlots).find(([slotId, pId]) => slotId !== 'gk' && Boolean(pId))?.[1] || '');
      assert.ok(candidateBenchOrStarter);

      const candPlayerSnap = await adminDb.collection('all_players').doc(candidateBenchOrStarter).get();
      const candMv = Math.max(25_000, Math.round(Number(candPlayerSnap.data()?.marketValue) || 900_000));
      const clausePrice = Math.round(candMv * 1.4);

      const memberListRes = await createListingFn({
        playerId: candidateBenchOrStarter,
        minAskingPrice: clausePrice,
      });
      assert.equal(memberListRes.data.ok, true);
      assert.equal(memberListRes.data.listing.isLeagueListing, false);
      assert.equal(memberListRes.data.listing.minAskingPrice, clausePrice);

      await signInWithEmailAndPassword(clientAuth, emailA, pass);
      const buyerBeforeBudget = Number((await adminDb.collection('users').doc(uidA).get()).data()?.budget || 0);
      const sellerBeforeBudget = Number((await adminDb.collection('users').doc(uidB).get()).data()?.budget || 0);

      const instantRes = await placeOfferFn({
        itemId: memberListRes.data.listing.id,
        offerAmount: clausePrice,
      });
      assert.equal(instantRes.data.ok, true);
      assert.equal(instantRes.data.clauseTriggered, true);

      assert.equal(
        (await adminDb.collection('transfer_market').doc(memberListRes.data.listing.id).get()).exists,
        false
      );
      assert.equal(
        (await adminDb.collection('leagues').doc(lgId).collection('owned_players').doc(candidateBenchOrStarter).get()).data()?.ownerId,
        uidA
      );
      assert.equal((await adminDb.collection('users').doc(uidA).get()).data()?.budget, buyerBeforeBudget - clausePrice);
      assert.equal((await adminDb.collection('users').doc(uidB).get()).data()?.budget, sellerBeforeBudget + clausePrice);
    });

    it('SEALED-BID: oferta mai mica dupa o oferta mai mare reuseste, este invizibila altor manageri si castiga suma maxima la expirare + migrare legacy', async () => {
      process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${FIRESTORE_PORT}`;
      process.env.GCLOUD_PROJECT = PROJECT_ID;

      const indexMod: any = await import(new URL('../../functions/lib/index.js', import.meta.url).href);
      const adminDb = indexMod.adminDb;

      const pass = 'Parola123!';
      const tag = `sb_${Date.now()}`;
      const initUserFn = httpsCallable<any, any>(clientFunctions, 'initializeUserAccount');
      const createLeagueFn = httpsCallable<any, any>(clientFunctions, 'createLeague');
      const joinLeagueFn = httpsCallable<any, any>(clientFunctions, 'joinLeagueByCode');
      const saveStarterFn = httpsCallable<any, any>(clientFunctions, 'saveStarterSquad');
      const placeOfferFn = httpsCallable<any, any>(clientFunctions, 'placeMarketOffer');
      const settleAdminFn = httpsCallable<any, any>(clientFunctions, 'settleExpiredMarketListings');

      // Seed jucatori pentru 2 loturi (popularea jucatorilor tinta se face DUPA generarea loturilor de start, ca sa ramana garantat liberi)
      const seedBatch = adminDb.batch();
      for (const entry of [
        { pos: 'GK', count: 4 },
        { pos: 'DEF', count: 8 },
        { pos: 'MID', count: 8 },
        { pos: 'FWD', count: 8 },
      ] as const) {
        for (let i = 0; i < entry.count; i++) {
          const pId = `${tag}_${entry.pos.toLowerCase()}_${i}`;
          seedBatch.set(adminDb.collection('all_players').doc(pId), {
            id: pId,
            name: `SB ${entry.pos} ${i}`,
            clubId: ['fcsb', 'cfr', 'rapid', 'dinamo', 'craiova'][i % 5],
            position: entry.pos,
            marketValue: 900_000,
            isActive: true,
          });
        }
      }
      await seedBatch.commit();

      const emailA = `${tag}_a@supermanager.ro`;
      const credA = await createUserWithEmailAndPassword(clientAuth, emailA, pass);
      const uidA = credA.user.uid;
      await initUserFn({ name: 'Sealed A', teamName: 'Sealed A FC' });
      const lgRes = await createLeagueFn({
        name: 'Liga Sealed Bid',
        startingBudget: 20_000_000,
        maxSameClubPlayers: 5,
      });
      const lgId = lgRes.data.league.id;
      const lgCode = lgRes.data.league.code;
      await saveStarterFn({});

      const emailB = `${tag}_b@supermanager.ro`;
      const credB = await createUserWithEmailAndPassword(clientAuth, emailB, pass);
      const uidB = credB.user.uid;
      await initUserFn({ name: 'Sealed B', teamName: 'Sealed B FC' });
      await joinLeagueFn({ code: lgCode });
      await saveStarterFn({});

      const sealedPlayerId = `${tag}_sealed_star`;
      const legacyPlayerId = `${tag}_legacy_mig`;
      const targetSeedBatch = adminDb.batch();
      targetSeedBatch.set(adminDb.collection('all_players').doc(sealedPlayerId), {
        id: sealedPlayerId,
        name: 'Sealed Bid Star',
        clubId: 'fcsb',
        position: 'MID',
        marketValue: 1_000_000,
        isActive: true,
      });
      targetSeedBatch.set(adminDb.collection('all_players').doc(legacyPlayerId), {
        id: legacyPlayerId,
        name: 'Legacy Migrate Star',
        clubId: 'cfr',
        position: 'FWD',
        marketValue: 1_000_000,
        isActive: true,
      });
      await targetSeedBatch.commit();

      await Promise.all([
        adminDb.collection('users').doc(uidA).set({ budget: 20_000_000 }, { merge: true }),
        adminDb.collection('users').doc(uidB).set({ budget: 20_000_000 }, { merge: true }),
        adminDb.collection('admins').doc(uidA).set({ email: emailA }),
      ]);

      const sealedItemId = `${lgId}_${sealedPlayerId}`;
      const legacyItemId = `${lgId}_${legacyPlayerId}`;
      const nowIso = new Date().toISOString();

      await Promise.all([
        adminDb.collection('transfer_market').doc(sealedItemId).set({
          id: sealedItemId,
          leagueId: lgId,
          playerId: sealedPlayerId,
          isLeagueListing: true,
          sellerId: 'superliga_lpf',
          sellerName: 'Superliga României',
          currentBid: 1_000_000,
          highestBidderId: null,
          highestBidderName: null,
          minAskingPrice: null,
          leagueBaseOffer: 1_000_000,
          expiresAt: Date.now() + 3600_000,
          bidHistory: [],
          receivedOffers: [],
          createdAt: nowIso,
          updatedAt: nowIso,
        }),
        adminDb.collection('transfer_market').doc(legacyItemId).set({
          id: legacyItemId,
          leagueId: lgId,
          playerId: legacyPlayerId,
          isLeagueListing: true,
          sellerId: 'superliga_lpf',
          sellerName: 'Superliga României',
          currentBid: 1_300_000,
          highestBidderId: uidB,
          highestBidderName: 'Sealed B FC',
          minAskingPrice: null,
          leagueBaseOffer: 1_000_000,
          expiresAt: Date.now() + 3600_000,
          bidHistory: [{ bidderId: uidB, bidderName: 'Sealed B FC', amount: 1_300_000, time: 'vechi' }],
          receivedOffers: [
            {
              id: 'off_legacy_b',
              bidderId: uidB,
              bidderName: 'Sealed B FC',
              amount: 1_300_000,
              time: 'vechi',
              status: 'pending',
            },
          ],
          createdAt: nowIso,
          updatedAt: nowIso,
        }),
      ]);

      // 1. Manager A ofertează 1.400.000 €
      await signInWithEmailAndPassword(clientAuth, emailA, pass);
      const bidARes = await placeOfferFn({ itemId: sealedItemId, offerAmount: 1_400_000 });
      assert.equal(bidARes.data.ok, true);
      assert.equal(bidARes.data.clauseTriggered, false);

      // 2. Manager B ofertează 1.100.000 € (mai puțin decât A, dar >= cota de pornire 1.000.000 €) -> SUCCES!
      await signInWithEmailAndPassword(clientAuth, emailB, pass);
      const bidBRes = await placeOfferFn({ itemId: sealedItemId, offerAmount: 1_100_000 });
      assert.equal(bidBRes.data.ok, true);
      assert.equal(bidBRes.data.clauseTriggered, false);

      // 3. B NU poate citi oferta lui A din `market_bids`, dar își poate citi propria ofertă
      await assert.rejects(
        () => getDoc(doc(clientDb, 'market_bids', `${sealedItemId}_${uidA}`)),
        (err: any) => err?.code === 'permission-denied'
      );
      const bOwnBidSnap = await getDoc(doc(clientDb, 'market_bids', `${sealedItemId}_${uidB}`));
      assert.equal(bOwnBidSnap.exists(), true);
      assert.equal(bOwnBidSnap.data()?.amount, 1_100_000);

      // 4. Documentul public `transfer_market/{sealedItemId}` nu divulgă niciun ofertant și nicio sumă
      const publicSealedSnap = await getDoc(doc(clientDb, 'transfer_market', sealedItemId));
      assert.equal(publicSealedSnap.data()?.currentBid, 1_000_000);
      assert.equal(publicSealedSnap.data()?.highestBidderId, null);
      assert.deepEqual(publicSealedSnap.data()?.receivedOffers, []);
      assert.deepEqual(publicSealedSnap.data()?.bidHistory, []);

      // 5. Rulăm settleExpiredMarketListings înainte de expirare -> migrarea curăță listarea neexpirată `legacyItemId`
      await signInWithEmailAndPassword(clientAuth, emailA, pass);
      await settleAdminFn({});
      const migratedLegacyListing = await adminDb.collection('transfer_market').doc(legacyItemId).get();
      assert.equal(migratedLegacyListing.exists, true);
      assert.equal(migratedLegacyListing.data()?.currentBid, 1_000_000);
      assert.equal(migratedLegacyListing.data()?.highestBidderId, null);
      assert.deepEqual(migratedLegacyListing.data()?.receivedOffers, []);
      const migratedLegacyBid = await adminDb.collection('market_bids').doc(`${legacyItemId}_${uidB}`).get();
      assert.equal(migratedLegacyBid.exists, true);
      assert.equal(migratedLegacyBid.data()?.amount, 1_300_000);

      // 6. Expirăm licitația `sealedItemId` -> Manager A câștigă cu 1.400.000 € și ambele oferte secrete sunt șterse
      await adminDb.collection('transfer_market').doc(sealedItemId).set(
        { expiresAt: Date.now() - 5_000 },
        { merge: true }
      );
      const finalSettle = await settleAdminFn({});
      assert.equal(finalSettle.data.ok, true);
      assert.ok(finalSettle.data.settledCount >= 1);

      assert.equal((await adminDb.collection('transfer_market').doc(sealedItemId).get()).exists, false);
      assert.equal(
        (await adminDb.collection('leagues').doc(lgId).collection('owned_players').doc(sealedPlayerId).get()).data()?.ownerId,
        uidA
      );
      assert.equal((await adminDb.collection('users').doc(uidA).get()).data()?.budget, 20_000_000 - 1_400_000);
      assert.equal((await adminDb.collection('users').doc(uidB).get()).data()?.budget, 20_000_000);
      assert.equal(
        (await adminDb.collection('market_bids').doc(`${sealedItemId}_${uidA}`).get()).exists,
        false
      );
      assert.equal(
        (await adminDb.collection('market_bids').doc(`${sealedItemId}_${uidB}`).get()).exists,
        false
      );
    });

    it('LIVE !isFT fara type_id 119: titularul cu gol primeste puncte live, rezerva neintrata ramane 0', async () => {
      process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${FIRESTORE_PORT}`;
      process.env.GCLOUD_PROJECT = PROJECT_ID;

      const indexMod: any = await import(new URL('../../functions/lib/index.js', import.meta.url).href);
      const adminDb = indexMod.adminDb;

      const tag = `live119_${Date.now()}`;
      const admEmail = `${tag}_adm@supermanager.ro`;
      const admCred = await createUserWithEmailAndPassword(clientAuth, admEmail, 'Parola123!');
      await grantAdminRole(admCred.user.uid, admEmail);
      await signInWithEmailAndPassword(clientAuth, admEmail, 'Parola123!');

      const refreshFn = httpsCallable<any, any>(clientFunctions, 'refreshLiveMatches');
      const liveFixId = 880001;
      const starterSmId = 880101;
      const benchSmId = 880102;

      const preMatchRes = await refreshFn({
        source: 'emulator_prematch_ns_test',
        mockMatches: [
          {
            id: liveFixId,
            league_id: 474,
            minute: 0,
            state: { developer_name: 'NS', state: 'NS', short_name: 'NS' },
            participants: [
              { id: 501, name: 'FCSB', meta: { location: 'home' } },
              { id: 502, name: 'CFR 1907 Cluj', meta: { location: 'away' } },
            ],
            scores: [
              { description: 'CURRENT', score: { participant: 'home', goals: 0 } },
              { description: 'CURRENT', score: { participant: 'away', goals: 0 } },
            ],
            lineups: [
              {
                player_id: starterSmId,
                team_id: 501,
                type_id: 11, // Titular confirmat înainte de start
                position: 'FWD',
                details: [],
              },
              {
                player_id: benchSmId,
                team_id: 501,
                type_id: 12,
                position: 'MID',
                details: [],
              },
            ],
          },
        ],
      });

      assert.equal(preMatchRes.data.success, true);
      assert.equal(preMatchRes.data.scores[String(starterSmId)], 0);
      assert.equal(preMatchRes.data.scores[String(benchSmId)], 0);

      const preMatchSnap = await adminDb.collection('fixture_player_stats').doc(String(liveFixId)).get();
      assert.equal(preMatchSnap.exists, true);
      assert.equal(preMatchSnap.data()?.players?.[String(starterSmId)]?.minutes, 0);

      const res = await refreshFn({
        source: 'emulator_live_minutes_test',
        mockMatches: [
          {
            id: liveFixId,
            league_id: 474,
            minute: 34,
            state: { state: 'INPLAY_1ST_HALF', short_name: '1ST' },
            participants: [
              { id: 501, name: 'FCSB', meta: { location: 'home' } },
              { id: 502, name: 'CFR 1907 Cluj', meta: { location: 'away' } },
            ],
            scores: [
              { description: 'CURRENT', score: { participant: 'home', goals: 1 } },
              { description: 'CURRENT', score: { participant: 'away', goals: 0 } },
            ],
            lineups: [
              {
                player_id: starterSmId,
                team_id: 501,
                type_id: 11, // Titular, FARA 119
                position: 'FWD',
                details: [{ type_id: 52, value: 1 }], // Gol (+50p)
              },
              {
                player_id: benchSmId,
                team_id: 501,
                type_id: 12, // Rezerva neintrata, FARA 119 si fara details
                position: 'MID',
                details: [],
              },
            ],
          },
        ],
      });

      assert.equal(res.data.success, true);
      // Titular live: +50 (gol) + 5 (titular) + 5 (gol echipa) = 60p (NU 0p!)
      assert.equal(res.data.scores[String(starterSmId)], 60);
      assert.equal(res.data.scores[String(benchSmId)], 0);

      const statsSnap = await adminDb.collection('fixture_player_stats').doc(String(liveFixId)).get();
      assert.equal(statsSnap.exists, true);
      assert.equal(statsSnap.data()?.isFT, false);
      assert.equal(statsSnap.data()?.liveScores?.[String(starterSmId)], 60);
      assert.equal(statsSnap.data()?.players?.[String(starterSmId)]?.minutes, 34);
      assert.equal(statsSnap.data()?.players?.[String(benchSmId)]?.minutes, 0);
    });

    it('extractSportmonksLiveMinute foloseste periods (ticking/minutes) si elimina fallback-ul 45', async () => {
      process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${FIRESTORE_PORT}`;
      process.env.GCLOUD_PROJECT = PROJECT_ID;

      const indexMod: any = await import(new URL('../../functions/lib/index.js', import.meta.url).href);
      const liveScoringMod: any = await import(new URL('../../functions/lib/liveScoring.js', import.meta.url).href);
      const extractSportmonksLiveMinute = liveScoringMod.extractSportmonksLiveMinute;
      const adminDb = indexMod.adminDb;

      // 1. Sportmonks v3 periods cu ticking: true -> minutul real (7), NU 45
      assert.equal(
        extractSportmonksLiveMinute(
          {
            state: { developer_name: 'INPLAY_1ST_HALF', short_name: '1ST' },
            periods: [{ ticking: true, minutes: 7 }],
          },
          true,
          false
        ),
        7
      );

      // 2. Pauză HT -> 45 (cu sau fără periods)
      assert.equal(
        extractSportmonksLiveMinute(
          {
            state: { short_name: 'HT' },
            periods: [{ ticking: false, minutes: 47 }],
          },
          true,
          false
        ),
        45
      );
      assert.equal(
        extractSportmonksLiveMinute({ state: { developer_name: 'HT' } }, true, false),
        45
      );

      // 3. Fallback din kickoffTimestamp când lipsesc periods și smFix.minute
      const nowMs = Date.UTC(2026, 11, 11, 18, 25, 0);
      assert.equal(
        extractSportmonksLiveMinute(
          { state: { developer_name: 'INPLAY_1ST_HALF' } },
          true,
          false,
          nowMs - 12 * 60_000,
          nowMs
        ),
        13
      );
      assert.equal(
        extractSportmonksLiveMinute(
          { state: { developer_name: 'INPLAY_2ND_HALF' } },
          true,
          false,
          nowMs - 70 * 60_000,
          nowMs
        ),
        56
      );

      // 4. Fără periods / minute / kickoffTimestamp și fără HT -> 0 (niciodată 45)
      assert.equal(
        extractSportmonksLiveMinute({ state: { developer_name: 'INPLAY_1ST_HALF' } }, true, false),
        0
      );

      // 5. refreshLiveMatches atașează minutul rezolvat din periods pe live_matches/current.matches
      const tag = `periods_${Date.now()}`;
      const admEmail = `${tag}_adm@supermanager.ro`;
      const admCred = await createUserWithEmailAndPassword(clientAuth, admEmail, 'Parola123!');
      await grantAdminRole(admCred.user.uid, admEmail);
      await signInWithEmailAndPassword(clientAuth, admEmail, 'Parola123!');

      const refreshFn = httpsCallable<any, any>(clientFunctions, 'refreshLiveMatches');
      const fixId = 880777;
      const smPlayerId = 887701;

      const res = await refreshFn({
        source: 'emulator_periods_minute_test',
        mockMatches: [
          {
            id: fixId,
            league_id: 474,
            state: { developer_name: 'INPLAY_1ST_HALF', short_name: '1ST' },
            periods: [{ ticking: true, minutes: 7 }],
            participants: [
              { id: 501, name: 'FCSB', meta: { location: 'home' } },
              { id: 502, name: 'CFR 1907 Cluj', meta: { location: 'away' } },
            ],
            scores: [
              { description: 'CURRENT', score: { participant: 'home', goals: 0 } },
              { description: 'CURRENT', score: { participant: 'away', goals: 0 } },
            ],
            lineups: [
              {
                player_id: smPlayerId,
                team_id: 501,
                type_id: 11,
                position: 'MID',
                details: [],
              },
            ],
          },
        ],
      });

      assert.equal(res.data.success, true);
      const liveCurrentSnap = await adminDb.collection('live_matches').doc('current').get();
      assert.equal(liveCurrentSnap.exists, true);
      assert.equal(liveCurrentSnap.data()?.matches?.[0]?.minute, 7);

      const fixStatsSnap = await adminDb.collection('fixture_player_stats').doc(String(fixId)).get();
      assert.equal(fixStatsSnap.exists, true);
      assert.equal(fixStatsSnap.data()?.players?.[String(smPlayerId)]?.minutes, 7);

      // 6. Cooldown 45s pe refreshLiveMatches pentru non-admin vs admin neafectat
      const adminNoMockRes = await refreshFn({});
      assert.equal(adminNoMockRes.data.success, true);
      assert.equal(adminNoMockRes.data.cached, undefined);

      const nonAdminEmail = `${tag}_user@supermanager.ro`;
      await createUserWithEmailAndPassword(clientAuth, nonAdminEmail, 'Parola123!');
      await signInWithEmailAndPassword(clientAuth, nonAdminEmail, 'Parola123!');

      const nonAdminCachedRes = await refreshFn({});
      assert.equal(nonAdminCachedRes.data.success, true);
      assert.equal(nonAdminCachedRes.data.cached, true);
      assert.equal(nonAdminCachedRes.data.matchesCount, 1);
    });

    it('AUTO-FINALIZE la 5 min dupa FT + Autogol (-25p) + Capitan 1x in player_scores vs 2x in clasament', async () => {
      process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${FIRESTORE_PORT}`;
      process.env.GCLOUD_PROJECT = PROJECT_ID;

      const indexMod: any = await import(new URL('../../functions/lib/index.js', import.meta.url).href);
      const liveScoringMod: any = await import(new URL('../../functions/lib/liveScoring.js', import.meta.url).href);
      const adminDb = indexMod.adminDb;
      const runAutoFinalizeEligibleMatches = liveScoringMod.runAutoFinalizeEligibleMatches;

      const tag = `autofin_${Date.now()}`;
      const gw = 21;
      const fixNumId = 995501;
      const fixKey = `fix_${fixNumId}`;
      const captainPlayerId = `${tag}_cap_fwd`;
      const ownGoalPlayerId = `${tag}_og_def`;
      const capSmId = 995101;
      const ogSmId = 995102;
      const mgrUid = `${tag}_mgr`;
      const lgId = `${tag}_league`;

      await adminDb.collection('app_settings').doc('season').set({ currentGameweek: gw }, { merge: true });
      await adminDb.collection('all_players').doc(captainPlayerId).set({
        id: captainPlayerId,
        name: 'Capitan Gol',
        clubId: 'fcsb',
        position: 'FWD',
        sportmonksId: capSmId,
        pointsTotal: 0,
        pointsMatchday: 0,
        marketValue: 1_500_000,
      });
      await adminDb.collection('all_players').doc(ownGoalPlayerId).set({
        id: ownGoalPlayerId,
        name: 'Fundas Autogol',
        clubId: 'rapid',
        position: 'DEF',
        sportmonksId: ogSmId,
        pointsTotal: 0,
        pointsMatchday: 0,
        marketValue: 1_000_000,
      });

      await adminDb.collection('users').doc(mgrUid).set({
        id: mgrUid,
        name: 'AutoFin Manager',
        teamName: 'AutoFin FC',
        budget: 5_000_000,
        leagueId: lgId,
        leagueStatus: 'active',
      });
      await adminDb.collection('league_members').doc(`${lgId}_${mgrUid}`).set({
        leagueId: lgId,
        userId: mgrUid,
        userName: 'AutoFin Manager',
        teamName: 'AutoFin FC',
        totalPoints: 0,
        matchdayPoints: 0,
        matchdayGameweek: gw,
      });
      await adminDb.collection('squads').doc(mgrUid).set({
        userId: mgrUid,
        leagueId: lgId,
        formation: '4-4-2',
        startingSlots: {
          ls: captainPlayerId,
          lcb: ownGoalPlayerId,
        },
        benchPlayerIds: [],
        captainPlayerId,
        squadValue: 2_500_000,
      });
      await adminDb
        .collection('gameweek_lineups')
        .doc(`gw_${gw}`)
        .collection('lineups')
        .doc(mgrUid)
        .set({
          userId: mgrUid,
          leagueId: lgId,
          formation: '4-4-2',
          startingSlots: {
            ls: captainPlayerId,
            lcb: ownGoalPlayerId,
          },
          captainPlayerId,
        });

      await adminDb.collection('live_matches').doc('superliga_overview').set({
        currentRound: gw,
        fixtures: [
          {
            id: fixKey,
            round: gw,
            homeClubId: 'fcsb',
            awayClubId: 'rapid',
            homeScore: 1,
            awayScore: 1,
            isFinished: true,
            stateShort: 'FT',
          },
        ],
        updatedAt: new Date().toISOString(),
      });

      const mockFixtureFT = {
        id: fixNumId,
        league_id: 474,
        round: { name: String(gw) },
        state: { state: 'FT', short_name: 'FT', developer_name: 'FT' },
        participants: [
          { id: 501, name: 'FCSB', meta: { location: 'home' } },
          { id: 502, name: 'FC Rapid 1923', meta: { location: 'away' } },
        ],
        scores: [
          { description: 'CURRENT', score: { participant: 'home', goals: 1 } },
          { description: 'CURRENT', score: { participant: 'away', goals: 1 } },
        ],
        events: [
          {
            id: 77001,
            type_id: 15, // Autogol oficial Sportmonks
            minute: 62,
            player_id: ogSmId,
            participant_id: 502,
          },
        ],
        lineups: [
          {
            player_id: capSmId,
            team_id: 501,
            type_id: 11,
            position: 'FWD',
            details: [
              { type_id: 119, value: 90 },
              { type_id: 52, value: 1 }, // Gol (+50p)
            ],
          },
          {
            player_id: ogSmId,
            team_id: 502,
            type_id: 11,
            position: 'DEF',
            details: [{ type_id: 119, value: 90 }],
          },
        ],
      };

      const t0 = Date.now();
      // 1. Prima detectare FT -> seteaza ftDetectedAt si NU finalizeaza inca
      const r1 = await runAutoFinalizeEligibleMatches({
        nowMs: t0,
        mockFixturesById: { [String(fixNumId)]: mockFixtureFT },
        firestore: adminDb,
      });
      assert.equal(r1.detectedCount, 1);
      assert.equal(r1.finalizedCount, 0);
      assert.equal((await adminDb.collection('finalized_matches').doc(fixKey).get()).exists, false);
      const statsAfterT0 = await adminDb.collection('fixture_player_stats').doc(String(fixNumId)).get();
      assert.equal(statsAfterT0.data()?.ftDetectedAt, new Date(t0).toISOString());

      // 2. La +3 minute -> inca NU finalizeaza
      const r2 = await runAutoFinalizeEligibleMatches({
        nowMs: t0 + 3 * 60 * 1000,
        mockFixturesById: { [String(fixNumId)]: mockFixtureFT },
        firestore: adminDb,
      });
      assert.equal(r2.finalizedCount, 0);
      assert.equal((await adminDb.collection('finalized_matches').doc(fixKey).get()).exists, false);

      // 3. Dupa >= 5 minute -> auto-finalizeaza atomic cu finalizedBy: 'system_auto_finalize'
      const r3 = await runAutoFinalizeEligibleMatches({
        nowMs: t0 + 5 * 60 * 1000 + 1000,
        mockFixturesById: { [String(fixNumId)]: mockFixtureFT },
        firestore: adminDb,
      });
      assert.equal(r3.finalizedCount, 1);

      const finalizedDoc = await adminDb.collection('finalized_matches').doc(fixKey).get();
      assert.equal(finalizedDoc.exists, true);
      assert.equal(finalizedDoc.data()?.status, 'FINALIZED');
      assert.equal(finalizedDoc.data()?.finalizedBy, 'system_auto_finalize');

      // Capitanul are 1x = 50 (gol) + 5 (titular) + 9 (90') + 0 (egal 1-1) + 5 (1 gol echipa) - 5 (1 gol primit) = 64p
      const expectedCap1x = 64;
      // Fundasul cu autogol: -25 (autogol) + 5 (titular) + 9 (90') + 0 (egal 1-1) + 5 (1 gol echipa) - 5 (1 gol primit) = -11p
      const expectedOgPts = -11;

      const capDoc = await adminDb.collection('all_players').doc(captainPlayerId).get();
      const ogDoc = await adminDb.collection('all_players').doc(ownGoalPlayerId).get();
      assert.equal(capDoc.data()?.pointsMatchday, expectedCap1x);
      assert.equal(ogDoc.data()?.pointsMatchday, expectedOgPts);

      const gwCapScore = await adminDb
        .collection('gameweek_results')
        .doc(`gw_${gw}`)
        .collection('player_scores')
        .doc(captainPlayerId)
        .get();
      assert.equal(gwCapScore.data()?.points, expectedCap1x);

      // In clasament / league_members: capitanul e x2 -> 64 * 2 + (-11) = 117p
      const expectedManagerTotal = expectedCap1x * 2 + expectedOgPts;
      const memberDoc = await adminDb.collection('league_members').doc(`${lgId}_${mgrUid}`).get();
      assert.equal(memberDoc.data()?.matchdayPoints, expectedManagerTotal);
      assert.equal(memberDoc.data()?.totalPoints, expectedManagerTotal);

      const gwMgrScore = await adminDb
        .collection('gameweek_results')
        .doc(`gw_${gw}`)
        .collection('scores')
        .doc(mgrUid)
        .get();
      assert.equal(gwMgrScore.data()?.pointsMatchday, expectedManagerTotal);

      // 4. Re-rularea cron-ului este idempotenta
      const r4 = await runAutoFinalizeEligibleMatches({
        nowMs: t0 + 10 * 60 * 1000,
        mockFixturesById: { [String(fixNumId)]: mockFixtureFT },
        firestore: adminDb,
      });
      assert.equal(r4.finalizedCount, 0);
      assert.equal(r4.alreadyFinalizedCount >= 1, true);
      assert.equal(
        (await adminDb.collection('league_members').doc(`${lgId}_${mgrUid}`).get()).data()?.totalPoints,
        expectedManagerTotal
      );
    });

    it('POZITIV: refreshLiveMatches calculeaza si salveaza actionTimeline cu minutul real intre doua tick-uri', async () => {
      process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${FIRESTORE_PORT}`;
      process.env.GCLOUD_PROJECT = PROJECT_ID;

      const indexMod: any = await import(new URL('../../functions/lib/index.js', import.meta.url).href);
      const adminDb = indexMod.adminDb;

      const pass = 'Parola123!';
      const adminTag = `tl_admin_${Date.now()}`;
      const adminCred = await createUserWithEmailAndPassword(
        clientAuth,
        `${adminTag}@supermanager.ro`,
        pass
      );
      await adminDb.collection('admins').doc(adminCred.user.uid).set({
        role: 'admin',
        createdAt: new Date().toISOString(),
      });

      const fixIdNum = 998877;
      const fixDocId = String(fixIdNum);
      const smPlayerId = 445566;
      const smIdKey = String(smPlayerId);

      // Curatam orice document anterior pentru fixtureId-ul de test
      await adminDb.collection('fixture_player_stats').doc(fixDocId).delete();

      const refreshFn = httpsCallable<any, any>(clientFunctions, 'refreshLiveMatches');

      // Tick 1: minut 24 -> un sut ratat (type_id: 41, -3p)
      await refreshFn({
        source: 'emulator_test_tick1',
        mockMatches: [
          {
            id: fixIdNum,
            league_id: 474,
            state: { developer_name: 'INPLAY_1ST_HALF', short_name: '1H' },
            periods: [{ ticking: true, minutes: 24 }],
            participants: [
              { id: 601, name: 'FCSB', meta: { location: 'home' } },
              { id: 602, name: 'CFR Cluj', meta: { location: 'away' } },
            ],
            scores: [
              { description: 'CURRENT', score: { participant: 'home', goals: 0 } },
              { description: 'CURRENT', score: { participant: 'away', goals: 0 } },
            ],
            lineups: [
              {
                player_id: smPlayerId,
                team_id: 601,
                type_id: 11,
                position: 'MID',
                details: [
                  { type_id: 119, value: 24 },
                  { type_id: 41, value: 1 },
                ],
              },
            ],
          },
        ],
      });

      // Tick 2: minut 26 -> 41 ramane 1, se adauga 116: 2 si 27269: 1 (116 deduplicat -> 1x +1p si 1x +2p)
      await refreshFn({
        source: 'emulator_test_tick2',
        mockMatches: [
          {
            id: fixIdNum,
            league_id: 474,
            state: { developer_name: 'INPLAY_1ST_HALF', short_name: '1H' },
            periods: [{ ticking: true, minutes: 26 }],
            participants: [
              { id: 601, name: 'FCSB', meta: { location: 'home' } },
              { id: 602, name: 'CFR Cluj', meta: { location: 'away' } },
            ],
            scores: [
              { description: 'CURRENT', score: { participant: 'home', goals: 0 } },
              { description: 'CURRENT', score: { participant: 'away', goals: 0 } },
            ],
            lineups: [
              {
                player_id: smPlayerId,
                team_id: 601,
                type_id: 11,
                position: 'MID',
                details: [
                  { type_id: 119, value: 26 },
                  { type_id: 41, value: 1 },
                  { type_id: 116, value: 2 },
                  { type_id: 27269, value: 1 },
                ],
              },
            ],
          },
        ],
      });

      const expectedTimeline = [
        { minute: 24, typeId: 41, pts: -3 },
        { minute: 26, typeId: 116, pts: 1 },
        { minute: 26, typeId: 27269, pts: 2 },
      ];

      const statsSnap = await adminDb.collection('fixture_player_stats').doc(fixDocId).get();
      assert.equal(statsSnap.exists, true);
      assert.deepEqual(statsSnap.data()?.players?.[smIdKey]?.actionTimeline, expectedTimeline);

      const liveCurrentSnap = await adminDb.collection('live_matches').doc('current').get();
      assert.equal(liveCurrentSnap.exists, true);
      assert.deepEqual(
        liveCurrentSnap.data()?.playerDetails?.[smIdKey]?.actionTimeline,
        expectedTimeline
      );
    });

    it('POZITIV: schimbari +1p intrat de pe banca si -1p titular schimbat (live + finalizare FT)', async () => {
      process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${FIRESTORE_PORT}`;
      process.env.GCLOUD_PROJECT = PROJECT_ID;

      const indexMod: any = await import(new URL('../../functions/lib/index.js', import.meta.url).href);
      const adminDb = indexMod.adminDb;

      const pass = 'Parola123!';
      const adminTag = `sub_rules_${Date.now()}`;
      const adminCred = await createUserWithEmailAndPassword(
        clientAuth,
        `${adminTag}@supermanager.ro`,
        pass
      );
      await adminDb.collection('admins').doc(adminCred.user.uid).set({
        role: 'admin',
        createdAt: new Date().toISOString(),
      });

      const subFixNumId = 997788;
      const subFixId = String(subFixNumId);
      const starterSm = 771001;
      const reserveSm = 771002;
      const starterPlayerId = `${adminTag}_sub_out_starter`;
      const reservePlayerId = `${adminTag}_sub_in_reserve`;
      const gw = 22;

      await adminDb.collection('app_settings').doc('season').set({ currentGameweek: gw }, { merge: true });
      await adminDb.collection('fixture_player_stats').doc(subFixId).delete();

      await adminDb.collection('all_players').doc(starterPlayerId).set({
        id: starterPlayerId,
        name: 'Titular Schimbat',
        clubId: 'fcsb',
        position: 'MID',
        sportmonksId: starterSm,
        pointsTotal: 0,
        pointsMatchday: 0,
      });
      await adminDb.collection('all_players').doc(reservePlayerId).set({
        id: reservePlayerId,
        name: 'Rezerva Intrata',
        clubId: 'fcsb',
        position: 'FWD',
        sportmonksId: reserveSm,
        pointsTotal: 0,
        pointsMatchday: 0,
      });

      const goalEvent = {
        id: 8800,
        type_id: 14,
        minute: 75,
        player_id: starterSm,
        participant_id: 501,
      };
      const subEvent = {
        id: 8801,
        type_id: 18,
        minute: 70,
        player_id: reserveSm,
        related_player_id: starterSm,
      };

      const refreshFn = httpsCallable<any, any>(clientFunctions, 'refreshLiveMatches');
      const liveRes = await refreshFn({
        source: 'emulator_sub_rules_live',
        mockMatches: [
          {
            id: subFixNumId,
            league_id: 474,
            state: { developer_name: 'INPLAY_2ND_HALF', short_name: '2H' },
            periods: [{ ticking: true, minutes: 76 }],
            participants: [
              { id: 501, name: 'FCSB', meta: { location: 'home' } },
              { id: 502, name: 'CFR 1907 Cluj', meta: { location: 'away' } },
            ],
            scores: [
              { description: 'CURRENT', score: { participant: 'home', goals: 1 } },
              { description: 'CURRENT', score: { participant: 'away', goals: 0 } },
            ],
            events: [
              {
                id: 8799,
                type_id: 14,
                minute: 20,
                player_id: starterSm,
                participant_id: 501,
              },
              subEvent,
            ],
            lineups: [
              {
                player_id: starterSm,
                team_id: 501,
                type_id: 11,
                position: 'MID',
                details: [{ type_id: 119, value: 70 }],
              },
              {
                player_id: reserveSm,
                team_id: 501,
                type_id: 12,
                position: 'FWD',
                details: [{ type_id: 119, value: 6 }],
              },
            ],
          },
        ],
      });
      assert.equal(liveRes.data.success, true);

      // Live (golul a fost în min 20, înainte ca rezerva să intre în min 70):
      // Titular schimbat: +5 (titular) - 1 (schimbat) + 5 (gol echipa min 20) = 9p
      // Rezerva intrata min 70: +1 (sub in) + 0 (golul din min 20 nu era pe teren) = 1p
      assert.equal(liveRes.data.scores[String(starterSm)], 9);
      assert.equal(liveRes.data.scores[String(reserveSm)], 1);

      const statsSnap = await adminDb.collection('fixture_player_stats').doc(subFixId).get();
      assert.equal(statsSnap.exists, true);
      assert.equal(statsSnap.data()?.players?.[String(starterSm)]?.wasSubstitutedOut, true);
      assert.equal(statsSnap.data()?.players?.[String(starterSm)]?.subOutMinute, 70);
      assert.equal(statsSnap.data()?.players?.[String(reserveSm)]?.wasSubstitutedOut, false);
      assert.equal(statsSnap.data()?.players?.[String(reserveSm)]?.subInMinute, 70);

      const liveCurrentSnap = await adminDb.collection('live_matches').doc('current').get();
      assert.equal(
        liveCurrentSnap.data()?.playerDetails?.[String(starterSm)]?.contextual?.subOutPenalty,
        -1
      );
      assert.equal(liveCurrentSnap.data()?.playerDetails?.[String(starterSm)]?.subOutMinute, 70);
      assert.equal(
        liveCurrentSnap.data()?.playerDetails?.[String(reserveSm)]?.contextual?.starterBonus,
        1
      );
      assert.equal(liveCurrentSnap.data()?.playerDetails?.[String(reserveSm)]?.subInMinute, 70);

      // Finalizare FT pe baza aceluiasi meci cu gol în min 75 (când titularul ieșise la 70' și rezerva era pe teren!)
      const finalizeFn = httpsCallable<any, any>(clientFunctions, 'finalizeMatchdayScores');
      const finRes = await finalizeFn({
        fixtureId: subFixId,
        gameweek: gw,
        homeClubId: 'fcsb',
        awayClubId: 'cfr',
        homeScore: 1,
        awayScore: 0,
        mockFixture: {
          id: subFixNumId,
          league_id: 474,
          state: { state: 'FT', short_name: 'FT', developer_name: 'FT' },
          participants: [
            { id: 501, name: 'FCSB', meta: { location: 'home' } },
            { id: 502, name: 'CFR 1907 Cluj', meta: { location: 'away' } },
          ],
          scores: [
            { description: 'CURRENT', score: { participant: 'home', goals: 1 } },
            { description: 'CURRENT', score: { participant: 'away', goals: 0 } },
          ],
          events: [subEvent, goalEvent],
          lineups: [
            {
              player_id: starterSm,
              team_id: 501,
              type_id: 11,
              position: 'MID',
              details: [{ type_id: 119, value: 70 }],
            },
            {
              player_id: reserveSm,
              team_id: 501,
              type_id: 12,
              position: 'FWD',
              details: [{ type_id: 119, value: 20 }],
            },
          ],
        },
      });
      assert.equal(finRes.data.success, true);

      // Titular schimbat la 70', gol la 75': +5 (titular) - 1 (schimbat) + 7 (70') + 15 (victorie) + 0 (gol la 75' după ieșire) = 26p
      // Rezerva intrata la 70', gol la 75': +1 (sub in) + 2 (20') + 15 (victorie) + 5 (gol echipa la 75') = 23p
      assert.equal(finRes.data.finalizedPlayerPoints[starterPlayerId], 26);
      assert.equal(finRes.data.finalizedPlayerPoints[reservePlayerId], 23);

      const starterDoc = await adminDb.collection('all_players').doc(starterPlayerId).get();
      assert.equal(starterDoc.data()?.lastMatchDetails?.wasSubstitutedOut, true);
      assert.equal(starterDoc.data()?.lastMatchDetails?.contextualPoints?.subOut, -1);
      assert.equal(starterDoc.data()?.lastMatchDetails?.points, 26);

      const reserveDoc = await adminDb.collection('all_players').doc(reservePlayerId).get();
      assert.equal(reserveDoc.data()?.lastMatchDetails?.contextualPoints?.starter, 1);
      assert.equal(reserveDoc.data()?.lastMatchDetails?.points, 23);
    });

    it('POZITIV: rezerva intrata la pauza (min 46) dupa 3 goluri in repriza 1 NU primeste +15p (live + finalizare FT)', async () => {
      process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${FIRESTORE_PORT}`;
      process.env.GCLOUD_PROJECT = PROJECT_ID;

      const indexMod: any = await import(new URL('../../functions/lib/index.js', import.meta.url).href);
      const adminDb = indexMod.adminDb;

      const pass = 'Parola123!';
      const tag = `ht_sub_${Date.now()}`;
      const adminCred = await createUserWithEmailAndPassword(
        clientAuth,
        `${tag}_admin@supermanager.ro`,
        pass
      );
      await adminDb.collection('admins').doc(adminCred.user.uid).set({
        role: 'admin',
        createdAt: new Date().toISOString(),
      });

      const fixNumId = 997899;
      const fixId = String(fixNumId);
      const subSm = 772002;
      const subPlayerId = `${tag}_arad_mid`;
      const gw = 23;

      await adminDb.collection('app_settings').doc('season').set({ currentGameweek: gw }, { merge: true });
      await adminDb.collection('fixture_player_stats').doc(fixId).delete();
      await adminDb.collection('all_players').doc(subPlayerId).set({
        id: subPlayerId,
        name: 'Ofri Arad Test',
        clubId: 'fcsb',
        position: 'MID',
        sportmonksId: subSm,
        pointsTotal: 0,
        pointsMatchday: 0,
      });

      const firstHalfGoalsAndSub = [
        { id: 9101, type_id: 14, minute: 10, participant_id: 501 },
        { id: 9102, type_id: 14, minute: 25, participant_id: 501 },
        { id: 9103, type_id: 14, minute: 40, participant_id: 501 },
        { id: 9104, type_id: 18, minute: 46, player_id: subSm, related_player_id: 772001 },
      ];

      const refreshFn = httpsCallable<any, any>(clientFunctions, 'refreshLiveMatches');
      const liveRes = await refreshFn({
        source: 'emulator_ht_sub_test',
        mockMatches: [
          {
            id: fixNumId,
            league_id: 474,
            state: { developer_name: 'INPLAY_2ND_HALF', short_name: '2H' },
            periods: [{ ticking: true, minutes: 50 }],
            participants: [
              { id: 501, name: 'FCSB', meta: { location: 'home' } },
              { id: 502, name: 'Sepsi OSK', meta: { location: 'away' } },
            ],
            scores: [
              { description: 'CURRENT', score: { participant: 'home', goals: 3 } },
              { description: 'CURRENT', score: { participant: 'away', goals: 0 } },
            ],
            events: firstHalfGoalsAndSub,
            lineups: [
              {
                player_id: subSm,
                team_id: 501,
                type_id: 12,
                position: 'MID',
                details: [
                  { type_id: 119, value: 4 },
                  { type_id: 116, value: 2 }, // 2 pase corecte (+2p)
                ],
              },
            ],
          },
        ],
      });
      assert.equal(liveRes.data.success, true);
      // +1p sub-in + 2p (2 pase) + 0p goluri repriza 1 = 3p (NU 18p!)
      assert.equal(liveRes.data.scores[String(subSm)], 3);

      const finalizeFn = httpsCallable<any, any>(clientFunctions, 'finalizeMatchdayScores');
      const finRes = await finalizeFn({
        fixtureId: fixId,
        gameweek: gw,
        homeClubId: 'fcsb',
        awayClubId: 'sepsi',
        homeScore: 3,
        awayScore: 0,
        mockFixture: {
          id: fixNumId,
          league_id: 474,
          state: { state: 'FT', short_name: 'FT', developer_name: 'FT' },
          participants: [
            { id: 501, name: 'FCSB', meta: { location: 'home' } },
            { id: 502, name: 'Sepsi OSK', meta: { location: 'away' } },
          ],
          scores: [
            { description: 'CURRENT', score: { participant: 'home', goals: 3 } },
            { description: 'CURRENT', score: { participant: 'away', goals: 0 } },
          ],
          events: firstHalfGoalsAndSub,
          lineups: [
            {
              player_id: subSm,
              team_id: 501,
              type_id: 12,
              position: 'MID',
              details: [
                { type_id: 119, value: 45 },
                { type_id: 116, value: 2 },
              ],
            },
          ],
        },
      });
      assert.equal(finRes.data.success, true);
      // La FT: +1p (sub-in) + 2p (2 pase) + 4p (45') + 15p (victorie) + 0p (fără +15p din R1) = 22p
      assert.equal(finRes.data.finalizedPlayerPoints[subPlayerId], 22);
    });

    it('deleteUserAccountAdmin: blocheaza non-admin / auto-stergere si curata complet contul tintit', async () => {
      process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${FIRESTORE_PORT}`;
      process.env.GCLOUD_PROJECT = PROJECT_ID;

      const indexMod: any = await import(new URL('../../functions/lib/index.js', import.meta.url).href);
      const adminDb = indexMod.adminDb;

      const pass = 'Parola123!';
      const tag = `del_usr_${Date.now()}`;
      const deleteFn = httpsCallable<any, any>(clientFunctions, 'deleteUserAccountAdmin');
      const initUserFn = httpsCallable<any, any>(clientFunctions, 'initializeUserAccount');

      // 1. Cream cont tinta
      const targetCred = await createUserWithEmailAndPassword(
        clientAuth,
        `${tag}_target@supermanager.ro`,
        pass
      );
      const targetUid = targetCred.user.uid;
      await initUserFn({ name: 'Target Manager', teamName: 'Target FC' });

      // Non-admin NU poate apela deleteUserAccountAdmin -> permission-denied
      await assert.rejects(
        () => deleteFn({ targetUserId: targetUid }),
        (err: any) => err?.code === 'functions/permission-denied'
      );

      // 2. Cream admin si populam date legate de targetUid
      const adminCred = await createUserWithEmailAndPassword(
        clientAuth,
        `${tag}_admin@supermanager.ro`,
        pass
      );
      const adminUid = adminCred.user.uid;
      await initUserFn({ name: 'Admin Delete', teamName: 'Admin Delete FC' });
      await adminDb.collection('admins').doc(adminUid).set({
        role: 'admin',
        createdAt: new Date().toISOString(),
      });

      const lgId = `${tag}_lg`;
      await adminDb.collection('users').doc(targetUid).set({ leagueId: lgId }, { merge: true });
      await adminDb.collection('league_members').doc(`${lgId}_${targetUid}`).set({
        id: `${lgId}_${targetUid}`,
        leagueId: lgId,
        userId: targetUid,
      });
      await adminDb.collection('squads').doc(targetUid).set({
        userId: targetUid,
        leagueId: lgId,
        startingSlots: { gk: 'p_del_1' },
        benchPlayerIds: ['p_del_2'],
      });
      await adminDb
        .collection('leagues')
        .doc(lgId)
        .collection('owned_players')
        .doc('p_del_1')
        .set({ playerId: 'p_del_1', ownerId: targetUid });
      await adminDb
        .collection('leagues')
        .doc(lgId)
        .collection('owned_players')
        .doc('p_other_keep')
        .set({ playerId: 'p_other_keep', ownerId: adminUid });
      await adminDb.collection('transfer_market').doc(`${lgId}_p_del_1`).set({
        leagueId: lgId,
        playerId: 'p_del_1',
        sellerId: targetUid,
      });
      await adminDb.collection('market_bids').doc('item1_' + targetUid).set({
        itemId: 'item1',
        bidderId: targetUid,
        sellerId: 'superliga_lpf',
        amount: 500_000,
      });
      await adminDb.collection('league_requests').doc(`${lgId}_${targetUid}`).set({
        leagueId: lgId,
        userId: targetUid,
        status: 'pending',
      });

      // Auto-stergerea adminului e blocata -> failed-precondition
      await assert.rejects(
        () => deleteFn({ targetUserId: adminUid }),
        (err: any) => err?.code === 'functions/failed-precondition'
      );

      // Adminul sterge contul tinta
      const res = await deleteFn({ targetUserId: targetUid });
      assert.equal(res.data.success, true);
      assert.equal(res.data.deletedUserId, targetUid);

      assert.equal((await adminDb.collection('users').doc(targetUid).get()).exists, false);
      assert.equal((await adminDb.collection('squads').doc(targetUid).get()).exists, false);
      assert.equal(
        (await adminDb.collection('league_members').doc(`${lgId}_${targetUid}`).get()).exists,
        false
      );
      assert.equal(
        (await adminDb.collection('leagues').doc(lgId).collection('owned_players').doc('p_del_1').get()).exists,
        false
      );
      assert.equal(
        (await adminDb.collection('leagues').doc(lgId).collection('owned_players').doc('p_other_keep').get()).exists,
        true
      );
      assert.equal(
        (await adminDb.collection('transfer_market').doc(`${lgId}_p_del_1`).get()).exists,
        false
      );
      assert.equal(
        (await adminDb.collection('market_bids').doc('item1_' + targetUid).get()).exists,
        false
      );
      assert.equal(
        (await adminDb.collection('league_requests').doc(`${lgId}_${targetUid}`).get()).exists,
        false
      );
    });
  });

  describe('Sistem Rewards (Daily Streak, Final de Etapă, Milestone Transferuri, Profit Vânzare)', () => {
    it('Daily Login Streak (Europe/Bucharest): 1k->10k cap, reset la zi sarita, idempotent la apel dublu & claim atomic', async () => {
      process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${FIRESTORE_PORT}`;
      process.env.GCLOUD_PROJECT = PROJECT_ID;

      const indexMod: any = await import(new URL('../../functions/lib/index.js', import.meta.url).href);
      const rewardsMod: any = await import(new URL('../../functions/lib/rewards.js', import.meta.url).href);
      const adminDb = indexMod.adminDb;
      const { runCheckDailyLoginReward } = rewardsMod;

      const emailRw = `rw_daily_${Date.now()}@supermanager.ro`;
      const cred = await createUserWithEmailAndPassword(clientAuth, emailRw, 'Parola123!');
      const rwUid = cred.user.uid;
      const initUserFn = httpsCallable<any, any>(clientFunctions, 'initializeUserAccount');
      await initUserFn({ name: 'Daily Mgr', teamName: 'Daily FC' });

      // Simulam 10 zile consecutive + ziua 11 + pauza (ziua 13) in ora Romaniei (12:00 UTC = 14:00/15:00 RO)
      const day0Ms = Date.UTC(2026, 4, 1, 12, 0, 0);
      const DAY_MS = 24 * 60 * 60 * 1000;

      // Ziua 1 -> 1.000€
      const d1 = await runCheckDailyLoginReward(rwUid, { nowMs: day0Ms, firestore: adminDb });
      assert.equal(d1.dailyStreakCount, 1);
      assert.equal(d1.pendingRewards.length, 1);
      assert.equal(d1.pendingRewards[0].amount, 1000);

      // Dublu apel in aceeasi zi -> fara duplicat
      const d1Again = await runCheckDailyLoginReward(rwUid, {
        nowMs: day0Ms + 2 * 60 * 60 * 1000,
        firestore: adminDb,
      });
      assert.equal(d1Again.dailyStreakCount, 1);
      assert.equal(d1Again.pendingRewards.length, 1);

      // Ziua 2 -> 2.000€ ... Ziua 10 -> 10.000€
      for (let day = 2; day <= 10; day++) {
        const res = await runCheckDailyLoginReward(rwUid, {
          nowMs: day0Ms + (day - 1) * DAY_MS,
          firestore: adminDb,
        });
        assert.equal(res.dailyStreakCount, day);
        const latest = res.pendingRewards[res.pendingRewards.length - 1];
        assert.equal(latest.amount, day * 1000);
      }

      // Ziua 11 -> tot 10.000€ (plafon 10k)
      const d11 = await runCheckDailyLoginReward(rwUid, {
        nowMs: day0Ms + 10 * DAY_MS,
        firestore: adminDb,
      });
      assert.equal(d11.dailyStreakCount, 11);
      assert.equal(d11.pendingRewards[d11.pendingRewards.length - 1].amount, 10_000);

      // Ziua 12 sarita -> Ziua 13 reset la Ziua 1 (1.000€)
      const d13 = await runCheckDailyLoginReward(rwUid, {
        nowMs: day0Ms + 12 * DAY_MS,
        firestore: adminDb,
      });
      assert.equal(d13.dailyStreakCount, 1);
      assert.equal(d13.pendingRewards[d13.pendingRewards.length - 1].amount, 1000);

      // Verificam claimUserReward atomic prin callable HTTP + idempotenta + getPendingUserRewards
      const getPendingFn = httpsCallable<any, any>(clientFunctions, 'getPendingUserRewards');
      const claimFn = httpsCallable<any, any>(clientFunctions, 'claimUserReward');

      const pendingRes = await getPendingFn({});
      assert.equal(pendingRes.data.pendingRewards.length, 12);

      const userBefore = (await adminDb.collection('users').doc(rwUid).get()).data();
      const budgetBefore = Number(userBefore?.budget ?? 5_000_000);
      const rewardToClaim = d11.pendingRewards[d11.pendingRewards.length - 1]; // 10.000€

      const c1 = await claimFn({ rewardId: rewardToClaim.id });
      assert.equal(c1.data.alreadyClaimed, false);
      assert.equal(c1.data.amount, 10_000);
      assert.equal(c1.data.newBudget, budgetBefore + 10_000);

      // A doua revendicare pe acelasi rewardId -> idempotenta, nu mai da banii
      const c2 = await claimFn({ rewardId: rewardToClaim.id });
      assert.equal(c2.data.alreadyClaimed, true);
      assert.equal(c2.data.amount, 0);
      assert.equal(c2.data.newBudget, budgetBefore + 10_000);

      // Alt utilizator nu poate revendica reward-ul lui rwUid
      const emailIntruder = `rw_intruder_${Date.now()}@supermanager.ro`;
      await createUserWithEmailAndPassword(clientAuth, emailIntruder, 'Parola123!');
      await initUserFn({ name: 'Intruder', teamName: 'Intruder FC' });
      const otherReward = d13.pendingRewards[d13.pendingRewards.length - 1];
      await assert.rejects(
        () => claimFn({ rewardId: otherReward.id }),
        (err: any) => err?.code === 'functions/permission-denied'
      );
    });

    it('Final de etapa: gw_winner (+100k) si gw_mvp (+25k doar daca e titular in liga, 1x global SuperLiga)', async () => {
      process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${FIRESTORE_PORT}`;
      process.env.GCLOUD_PROJECT = PROJECT_ID;

      const indexMod: any = await import(new URL('../../functions/lib/index.js', import.meta.url).href);
      const rewardsMod: any = await import(new URL('../../functions/lib/rewards.js', import.meta.url).href);
      const adminDb = indexMod.adminDb;
      const { awardGameweekRewardsIfComplete } = rewardsMod;

      const gw = 39;
      const tag = `gwrew_${Date.now()}`;
      const lg1 = `${tag}_lg1`;
      const lg2 = `${tag}_lg2`;
      const uWin1 = `${tag}_u1`;
      const uMvp2 = `${tag}_u2`;
      const uWinLg2 = `${tag}_u3`;
      const mvpPlayerId = `${tag}_p_mvp`;
      const otherPlayerId = `${tag}_p_other`;

      await adminDb.collection('gameweek_rewards_awarded').doc(`gw_${gw}`).delete();
      await adminDb.collection('live_matches').doc('superliga_overview').set({
        currentRound: gw,
        fixtures: [
          { id: `${tag}_f1`, round: gw, isPostponed: false },
          { id: `${tag}_f2`, round: gw, isPostponed: false },
          { id: `${tag}_f_postp`, round: gw, isPostponed: true },
        ],
      });

      // Doar 1 din 2 meciuri ne-amanate este FINALIZED -> NU acorda inca
      await adminDb.collection('finalized_matches').doc(`${tag}_f1`).set({
        fixtureId: `${tag}_f1`,
        gameweek: gw,
        status: 'FINALIZED',
      });
      await adminDb.collection('finalized_matches').doc(`${tag}_f2`).delete();

      await adminDb
        .collection('gameweek_results')
        .doc(`gw_${gw}`)
        .collection('scores')
        .doc(uWin1)
        .set({ userId: uWin1, leagueId: lg1, gameweek: gw, pointsMatchday: 120, isOverdraftPenalized: false });
      await adminDb
        .collection('gameweek_results')
        .doc(`gw_${gw}`)
        .collection('scores')
        .doc(uMvp2)
        .set({ userId: uMvp2, leagueId: lg1, gameweek: gw, pointsMatchday: 98, isOverdraftPenalized: false });
      await adminDb
        .collection('gameweek_results')
        .doc(`gw_${gw}`)
        .collection('scores')
        .doc(uWinLg2)
        .set({ userId: uWinLg2, leagueId: lg2, gameweek: gw, pointsMatchday: 75, isOverdraftPenalized: false });

      await adminDb
        .collection('gameweek_results')
        .doc(`gw_${gw}`)
        .collection('player_scores')
        .doc(mvpPlayerId)
        .set({ playerId: mvpPlayerId, playerName: 'Alin Fică', points: 94 });
      await adminDb
        .collection('gameweek_results')
        .doc(`gw_${gw}`)
        .collection('player_scores')
        .doc(otherPlayerId)
        .set({ playerId: otherPlayerId, playerName: 'Alt Jucator', points: 42 });

      await adminDb
        .collection('gameweek_lineups')
        .doc(`gw_${gw}`)
        .collection('lineups')
        .doc(uWin1)
        .set({ userId: uWin1, leagueId: lg1, startingSlots: { lcm: otherPlayerId } });
      await adminDb
        .collection('gameweek_lineups')
        .doc(`gw_${gw}`)
        .collection('lineups')
        .doc(uMvp2)
        .set({ userId: uMvp2, leagueId: lg1, startingSlots: { lcm: mvpPlayerId } });
      await adminDb
        .collection('gameweek_lineups')
        .doc(`gw_${gw}`)
        .collection('lineups')
        .doc(uWinLg2)
        .set({ userId: uWinLg2, leagueId: lg2, startingSlots: { lcm: otherPlayerId } });

      const earlyCheck = await awardGameweekRewardsIfComplete({ gameweek: gw, firestore: adminDb });
      assert.equal(earlyCheck.awarded, false);
      assert.equal(earlyCheck.reason, 'round-incomplete');

      // Finalizam si al 2-lea meci ne-amanat (al 3-lea e amanat si trebuie ignorat)
      await adminDb.collection('finalized_matches').doc(`${tag}_f2`).set({
        fixtureId: `${tag}_f2`,
        gameweek: gw,
        status: 'FINALIZED',
      });

      const doneCheck = await awardGameweekRewardsIfComplete({ gameweek: gw, firestore: adminDb });
      assert.equal(doneCheck.awarded, true);
      assert.equal(doneCheck.createdCount, 3);

      // Verificam exact cele 3 reward-uri create
      const win1Snap = await adminDb.collection('user_rewards').doc(`gw_winner_${lg1}_gw_${gw}_${uWin1}`).get();
      assert.equal(win1Snap.exists, true);
      assert.equal(win1Snap.data()?.amount, 100_000);
      assert.equal(win1Snap.data()?.type, 'gw_winner');

      const mvp2Snap = await adminDb.collection('user_rewards').doc(`gw_mvp_${lg1}_gw_${gw}_${uMvp2}`).get();
      assert.equal(mvp2Snap.exists, true);
      assert.equal(mvp2Snap.data()?.amount, 25_000);
      assert.equal(mvp2Snap.data()?.type, 'gw_mvp');

      const winLg2Snap = await adminDb.collection('user_rewards').doc(`gw_winner_${lg2}_gw_${gw}_${uWinLg2}`).get();
      assert.equal(winLg2Snap.exists, true);
      assert.equal(winLg2Snap.data()?.amount, 100_000);

      // In Liga 2 nimeni nu il are pe Alin Fică titular -> NU se acorda gw_mvp
      assert.equal(
        (await adminDb.collection('user_rewards').doc(`gw_mvp_${lg2}_gw_${gw}_${uWinLg2}`).get()).exists,
        false
      );

      // Apel dublu -> idempotent (alreadyAwarded)
      const secondCall = await awardGameweekRewardsIfComplete({ gameweek: gw, firestore: adminDb });
      assert.equal(secondCall.awarded, false);
      assert.equal(secondCall.alreadyAwarded, true);
    });

    it('Final de etapa 05:00 RO: la 04:55 EET NU acorda si NU pune lock, la 05:05 EET acorda o singura data', async () => {
      process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${FIRESTORE_PORT}`;
      process.env.GCLOUD_PROJECT = PROJECT_ID;

      const indexMod: any = await import(new URL('../../functions/lib/index.js', import.meta.url).href);
      const rewardsMod: any = await import(new URL('../../functions/lib/rewards.js', import.meta.url).href);
      const adminDb = indexMod.adminDb;
      const { awardGameweekRewardsIfComplete } = rewardsMod;

      const gw = 40;
      const tag = `gw0500_${Date.now()}`;
      const lg1 = `${tag}_lg1`;
      const uWin = `${tag}_uWin`;
      const uMvp = `${tag}_uMvp`;
      const mvpPid = `${tag}_mvp`;

      const monday2000Eet = Date.UTC(2026, 11, 14, 18, 0, 0); // Luni 20:00 EET
      const tuesday0455Eet = Date.UTC(2026, 11, 15, 2, 55, 0); // Marti 04:55 EET
      const tuesday0505Eet = Date.UTC(2026, 11, 15, 3, 5, 0); // Marti 05:05 EET

      await adminDb.collection('gameweek_rewards_awarded').doc(`gw_${gw}`).delete();
      await adminDb.collection('live_matches').doc('superliga_overview').set({
        currentRound: gw,
        fixtures: [
          {
            id: `${tag}_f1`,
            round: gw,
            isFinished: true,
            isPostponed: false,
            kickoffTimestamp: monday2000Eet,
          },
        ],
      });
      await adminDb.collection('finalized_matches').doc(`${tag}_f1`).set({
        fixtureId: `${tag}_f1`,
        gameweek: gw,
        status: 'FINALIZED',
      });
      await adminDb
        .collection('gameweek_results')
        .doc(`gw_${gw}`)
        .collection('scores')
        .doc(uWin)
        .set({ userId: uWin, leagueId: lg1, gameweek: gw, pointsMatchday: 110, isOverdraftPenalized: false });
      await adminDb
        .collection('gameweek_results')
        .doc(`gw_${gw}`)
        .collection('scores')
        .doc(uMvp)
        .set({ userId: uMvp, leagueId: lg1, gameweek: gw, pointsMatchday: 90, isOverdraftPenalized: false });
      await adminDb
        .collection('gameweek_results')
        .doc(`gw_${gw}`)
        .collection('player_scores')
        .doc(mvpPid)
        .set({ playerId: mvpPid, playerName: 'MVP 05:00', points: 88 });
      await adminDb
        .collection('gameweek_lineups')
        .doc(`gw_${gw}`)
        .collection('lineups')
        .doc(uMvp)
        .set({ userId: uMvp, leagueId: lg1, startingSlots: { st: mvpPid } });

      // La 04:55 EET -> blocat de fereastra 05:00 RO (fara lock si fara reward-uri)
      const before0500 = await awardGameweekRewardsIfComplete({
        gameweek: gw,
        firestore: adminDb,
        nowMs: tuesday0455Eet,
      });
      assert.equal(before0500.awarded, false);
      assert.equal(before0500.reason, 'waiting_for_0500_ro');
      assert.equal((await adminDb.collection('gameweek_rewards_awarded').doc(`gw_${gw}`).get()).exists, false);
      assert.equal(
        (await adminDb.collection('user_rewards').doc(`gw_winner_${lg1}_gw_${gw}_${uWin}`).get()).exists,
        false
      );

      // La 05:05 EET -> acorda ambele reward-uri si pune lock-ul o singura data
      const after0500 = await awardGameweekRewardsIfComplete({
        gameweek: gw,
        firestore: adminDb,
        nowMs: tuesday0505Eet,
      });
      assert.equal(after0500.awarded, true);
      assert.equal(after0500.createdCount, 2);
      assert.equal((await adminDb.collection('gameweek_rewards_awarded').doc(`gw_${gw}`).get()).exists, true);
      assert.equal(
        (await adminDb.collection('user_rewards').doc(`gw_winner_${lg1}_gw_${gw}_${uWin}`).get()).data()?.amount,
        100_000
      );
      assert.equal(
        (await adminDb.collection('user_rewards').doc(`gw_mvp_${lg1}_gw_${gw}_${uMvp}`).get()).data()?.amount,
        25_000
      );

      // Apel dublu la 05:10 -> idempotent
      const repeatAfter = await awardGameweekRewardsIfComplete({
        gameweek: gw,
        firestore: adminDb,
        nowMs: tuesday0505Eet + 5 * 60_000,
      });
      assert.equal(repeatAfter.awarded, false);
      assert.equal(repeatAfter.alreadyAwarded, true);
    });

    it('Etapa 19 real scenario: meci NS reprogramat pe 2027-01-28 cu isPostponed:false NU blocheaza reward-urile pe 2026-12-15 05:05 EET', async () => {
      process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${FIRESTORE_PORT}`;
      process.env.GCLOUD_PROJECT = PROJECT_ID;

      const indexMod: any = await import(new URL('../../functions/lib/index.js', import.meta.url).href);
      const rewardsMod: any = await import(new URL('../../functions/lib/rewards.js', import.meta.url).href);
      const adminDb = indexMod.adminDb;
      const { awardGameweekRewardsIfComplete } = rewardsMod;

      const gw = 41;
      const tag = `gwresch_${Date.now()}`;
      const lg1 = `${tag}_lg1`;
      const uWin = `${tag}_uWin`;
      const uMvp = `${tag}_uMvp`;
      const mvpPid = `${tag}_mvp`;

      const dec11Kickoff = Date.UTC(2026, 11, 11, 18, 0, 0);
      const dec14Kickoff = Date.UTC(2026, 11, 14, 17, 30, 0);
      const jan28Rescheduled = Date.UTC(2027, 0, 28, 0, 0, 0);
      const dec15At0505Eet = Date.UTC(2026, 11, 15, 3, 5, 0);

      await adminDb.collection('gameweek_rewards_awarded').doc(`gw_${gw}`).delete();
      await adminDb.collection('live_matches').doc('superliga_overview').set({
        currentRound: gw,
        fixtures: [
          {
            id: `${tag}_f1`,
            round: gw,
            isFinished: true,
            isLive: false,
            isPostponed: false,
            kickoffTimestamp: dec11Kickoff,
          },
          {
            id: `${tag}_f2`,
            round: gw,
            isFinished: true,
            isLive: false,
            isPostponed: false,
            kickoffTimestamp: dec14Kickoff,
          },
          {
            id: `${tag}_resched`,
            round: gw,
            isFinished: false,
            isLive: false,
            isPostponed: false, // Sportmonks trimite NS cu data 2027-01-28, NU POSTP
            kickoffTimestamp: jan28Rescheduled,
          },
        ],
      });

      // Doar cele 2 meciuri FT din fereastra etapei sunt FINALIZED (cel din 2027-01-28 NU este finalizat)
      await Promise.all([
        adminDb.collection('finalized_matches').doc(`${tag}_f1`).set({
          fixtureId: `${tag}_f1`,
          gameweek: gw,
          status: 'FINALIZED',
        }),
        adminDb.collection('finalized_matches').doc(`${tag}_f2`).set({
          fixtureId: `${tag}_f2`,
          gameweek: gw,
          status: 'FINALIZED',
        }),
        adminDb.collection('finalized_matches').doc(`${tag}_resched`).delete(),
        adminDb
          .collection('gameweek_results')
          .doc(`gw_${gw}`)
          .collection('scores')
          .doc(uWin)
          .set({ userId: uWin, leagueId: lg1, gameweek: gw, pointsMatchday: 130, isOverdraftPenalized: false }),
        adminDb
          .collection('gameweek_results')
          .doc(`gw_${gw}`)
          .collection('scores')
          .doc(uMvp)
          .set({ userId: uMvp, leagueId: lg1, gameweek: gw, pointsMatchday: 95, isOverdraftPenalized: false }),
        adminDb
          .collection('gameweek_results')
          .doc(`gw_${gw}`)
          .collection('player_scores')
          .doc(mvpPid)
          .set({ playerId: mvpPid, playerName: 'MVP Reprogramat', points: 92 }),
        adminDb
          .collection('gameweek_lineups')
          .doc(`gw_${gw}`)
          .collection('lineups')
          .doc(uMvp)
          .set({ userId: uMvp, leagueId: lg1, startingSlots: { st: mvpPid } }),
      ]);

      const res = await awardGameweekRewardsIfComplete({
        gameweek: gw,
        firestore: adminDb,
        nowMs: dec15At0505Eet,
      });
      assert.equal(res.awarded, true);
      assert.equal(res.createdCount, 2);
      assert.equal((await adminDb.collection('gameweek_rewards_awarded').doc(`gw_${gw}`).get()).exists, true);
      assert.equal(
        (await adminDb.collection('user_rewards').doc(`gw_winner_${lg1}_gw_${gw}_${uWin}`).get()).data()?.amount,
        100_000
      );
      assert.equal(
        (await adminDb.collection('user_rewards').doc(`gw_mvp_${lg1}_gw_${gw}_${uMvp}`).get()).data()?.amount,
        25_000
      );
    });

    it('Milestone Transferuri (25 -> 100k) si Profit Vanzare (100/200/300/500/1000%, o singura data per prag)', async () => {
      process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${FIRESTORE_PORT}`;
      process.env.GCLOUD_PROJECT = PROJECT_ID;

      const indexMod: any = await import(new URL('../../functions/lib/index.js', import.meta.url).href);
      const adminDb = indexMod.adminDb;

      const tag = `rwmkt_${Date.now()}`;
      const emailSeller = `${tag}@supermanager.ro`;
      const cred = await createUserWithEmailAndPassword(clientAuth, emailSeller, 'Parola123!');
      const sellerUid = cred.user.uid;

      const initUserFn = httpsCallable<any, any>(clientFunctions, 'initializeUserAccount');
      const createLeagueFn = httpsCallable<any, any>(clientFunctions, 'createLeague');
      const sellInstantFn = httpsCallable<any, any>(clientFunctions, 'sellPlayerInstantToLeague');
      const getPendingFn = httpsCallable<any, any>(clientFunctions, 'getPendingUserRewards');
      const claimFn = httpsCallable<any, any>(clientFunctions, 'claimUserReward');

      await initUserFn({ name: 'Trader Pro', teamName: 'Trader FC' });
      const lgRes = await createLeagueFn({
        name: `Liga Rewards ${tag}`,
        startingBudget: 10_000_000,
        maxSameClubPlayers: 5,
      });
      const lgId = lgRes.data.league.id;

      // Pregatim lot de 13 jucatori (peste minimul de 11) + 24 transferuri anterioare
      const pProfit1 = `${tag}_p_1100`;
      const pProfit2 = `${tag}_p_300`;
      await adminDb.collection('all_players').doc(pProfit1).set({
        id: pProfit1,
        name: 'Jucator Exploziv',
        clubId: 'corvinul',
        position: 'FWD',
        marketValue: 1_200_000, // cumparat cu 100.000 -> +1100% profit!
        isActive: true,
      });
      await adminDb.collection('all_players').doc(pProfit2).set({
        id: pProfit2,
        name: 'Jucator Dublu',
        clubId: 'fcsb',
        position: 'MID',
        marketValue: 400_000, // cumparat cu 100.000 -> +300% profit
        isActive: true,
      });

      const squadPlayers: Array<{ id: string; position: 'GK' | 'DEF' | 'MID' | 'FWD'; marketValue: number }> = [
        { id: `${tag}_gk`, position: 'GK', marketValue: 500_000 },
        { id: `${tag}_d1`, position: 'DEF', marketValue: 500_000 },
        { id: `${tag}_d2`, position: 'DEF', marketValue: 500_000 },
        { id: `${tag}_d3`, position: 'DEF', marketValue: 500_000 },
        { id: `${tag}_d4`, position: 'DEF', marketValue: 500_000 },
        { id: `${tag}_m1`, position: 'MID', marketValue: 500_000 },
        { id: `${tag}_m2`, position: 'MID', marketValue: 500_000 },
        { id: `${tag}_m3`, position: 'MID', marketValue: 500_000 },
        { id: `${tag}_f1`, position: 'FWD', marketValue: 500_000 },
        { id: `${tag}_f2`, position: 'FWD', marketValue: 500_000 },
        { id: `${tag}_f3`, position: 'FWD', marketValue: 500_000 },
      ];
      for (const sp of squadPlayers) {
        await adminDb.collection('all_players').doc(sp.id).set({
          id: sp.id,
          name: sp.id,
          clubId: 'cfr',
          position: sp.position,
          marketValue: sp.marketValue,
          isActive: true,
        });
      }

      await seedManagerSquadWithOwnershipRest({
        leagueId: lgId,
        uid: sellerUid,
        clearLeagueOwnershipFirst: true,
        formation: '4-3-3',
        startingSlots: {
          gk: `${tag}_gk`,
          lb: `${tag}_d1`,
          lcb: `${tag}_d2`,
          rcb: `${tag}_d3`,
          rb: `${tag}_d4`,
          lcm: `${tag}_m1`,
          cm: `${tag}_m2`,
          rcm: `${tag}_m3`,
          lw: `${tag}_f1`,
          st: `${tag}_f2`,
          rw: `${tag}_f3`,
        },
        benchPlayerIds: [pProfit1, pProfit2],
        captainPlayerId: `${tag}_f2`,
      });

      // Setam purchasePrice: 100.000 pe cei 2 jucatori de pe banca + completedTransfersCount: 24
      await adminDb
        .collection('leagues')
        .doc(lgId)
        .collection('owned_players')
        .doc(pProfit1)
        .set({ playerId: pProfit1, ownerId: sellerUid, purchasePrice: 100_000, source: 'market_clause' });
      await adminDb
        .collection('leagues')
        .doc(lgId)
        .collection('owned_players')
        .doc(pProfit2)
        .set({ playerId: pProfit2, ownerId: sellerUid, purchasePrice: 100_000, source: 'market_clause' });
      await adminDb.collection('users').doc(sellerUid).set({ completedTransfersCount: 24 }, { merge: true });

      // Vanzarea #1 (+1100% profit si transferul #25)
      const sell1 = await sellInstantFn({ playerId: pProfit1 });
      assert.equal(sell1.data.ok, true);

      const pending1 = await getPendingFn({});
      const rewardsList1: any[] = pending1.data.pendingRewards;
      const byId = new Map(rewardsList1.map((r) => [r.id, r]));

      assert.equal(byId.get(`milestone_transfers_${sellerUid}_25`)?.amount, 100_000);
      assert.equal(byId.get(`milestone_profit_${sellerUid}_100`)?.amount, 50_000);
      assert.equal(byId.get(`milestone_profit_${sellerUid}_200`)?.amount, 100_000);
      assert.equal(byId.get(`milestone_profit_${sellerUid}_300`)?.amount, 150_000);
      assert.equal(byId.get(`milestone_profit_${sellerUid}_500`)?.amount, 250_000);
      assert.equal(byId.get(`milestone_profit_${sellerUid}_1000`)?.amount, 500_000);

      // Revendicam pragurile 100% si 1000%
      await claimFn({ rewardId: `milestone_profit_${sellerUid}_100` });
      await claimFn({ rewardId: `milestone_profit_${sellerUid}_1000` });

      // A doua vanzare profitabila (+300%) -> NU mai genereaza inca o data pragurile 100/200/300
      const sell2 = await sellInstantFn({ playerId: pProfit2 });
      assert.equal(sell2.data.ok, true);

      const claimed100Snap = await adminDb
        .collection('user_rewards')
        .doc(`milestone_profit_${sellerUid}_100`)
        .get();
      assert.equal(claimed100Snap.data()?.status, 'claimed');

      const allUserRewardsSnap = await adminDb
        .collection('user_rewards')
        .where('userId', '==', sellerUid)
        .get();
      const profitRewards = allUserRewardsSnap.docs.filter((d: any) => d.data().type === 'sale_profit');
      assert.equal(profitRewards.length, 5);
    });
  });

  describe('Eliminare manager din ligă (removeLeagueMember)', () => {
    it('NEGATIV & POZITIV: blocheaza non-creator/creatorul, elibereaza jucatorii si pastreaza contul activ', async () => {
      process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${FIRESTORE_PORT}`;
      process.env.FIREBASE_AUTH_EMULATOR_HOST = `127.0.0.1:${AUTH_PORT}`;
      process.env.GCLOUD_PROJECT = PROJECT_ID;

      const indexMod: any = await import(new URL('../../functions/lib/index.js', import.meta.url).href);
      const adminDb = indexMod.adminDb;

      const tag = `rm_${Date.now()}`;
      const pass = 'SuperTest!2026';

      const initUserFn = httpsCallable<any, any>(clientFunctions, 'initializeUserAccount');
      const createLeagueFn = httpsCallable<any, any>(clientFunctions, 'createLeague');
      const joinLeagueFn = httpsCallable<any, any>(clientFunctions, 'joinLeagueByCode');
      const removeFn = httpsCallable<any, any>(clientFunctions, 'removeLeagueMember');

      // 1. Creatorul creeaza liga
      const creatorEmail = `${tag}_creator@supermanager.ro`;
      const creatorCred = await createUserWithEmailAndPassword(clientAuth, creatorEmail, pass);
      const creatorUid = creatorCred.user.uid;
      await initUserFn({ name: 'Creator Liga', teamName: 'Creator FC' });
      const lgRes = await createLeagueFn({
        name: 'Liga Eliminare Test',
        startingBudget: 5_000_000,
        maxSameClubPlayers: 3,
      });
      const lgId = lgRes.data.league.id;
      const lgCode = lgRes.data.league.code;

      // 2. Manager tinta + alt manager normal intra in liga
      const targetEmail = `${tag}_target@supermanager.ro`;
      const targetCred = await createUserWithEmailAndPassword(clientAuth, targetEmail, pass);
      const targetUid = targetCred.user.uid;
      await initUserFn({ name: 'Manager Tinta', teamName: 'Tinta FC' });
      await joinLeagueFn({ code: lgCode });

      const otherEmail = `${tag}_other@supermanager.ro`;
      const otherCred = await createUserWithEmailAndPassword(clientAuth, otherEmail, pass);
      const otherUid = otherCred.user.uid;
      await initUserFn({ name: 'Alt Manager', teamName: 'Other FC' });
      await joinLeagueFn({ code: lgCode });

      // Seed owned_players, squad, listare, oferte si cerere
      await Promise.all([
        adminDb.collection('squads').doc(targetUid).set({
          userId: targetUid,
          leagueId: lgId,
          startingSlots: { gk: 'p_rm_1' },
          benchPlayerIds: ['p_rm_2'],
        }),
        adminDb
          .collection('leagues')
          .doc(lgId)
          .collection('owned_players')
          .doc('p_rm_1')
          .set({ playerId: 'p_rm_1', ownerId: targetUid }),
        adminDb
          .collection('leagues')
          .doc(lgId)
          .collection('owned_players')
          .doc('p_rm_2')
          .set({ playerId: 'p_rm_2', ownerId: targetUid }),
        adminDb
          .collection('leagues')
          .doc(lgId)
          .collection('owned_players')
          .doc('p_rm_keep')
          .set({ playerId: 'p_rm_keep', ownerId: creatorUid }),
        adminDb.collection('transfer_market').doc(`${lgId}_p_rm_1`).set({
          id: `${lgId}_p_rm_1`,
          leagueId: lgId,
          playerId: 'p_rm_1',
          sellerId: targetUid,
        }),
        adminDb.collection('market_bids').doc(`${lgId}_p_rm_1_${otherUid}`).set({
          id: `${lgId}_p_rm_1_${otherUid}`,
          itemId: `${lgId}_p_rm_1`,
          leagueId: lgId,
          bidderId: otherUid,
          sellerId: targetUid,
          amount: 400_000,
        }),
        adminDb.collection('market_bids').doc(`${lgId}_free_${targetUid}`).set({
          id: `${lgId}_free_${targetUid}`,
          itemId: `${lgId}_free`,
          leagueId: lgId,
          bidderId: targetUid,
          sellerId: 'superliga_lpf',
          amount: 600_000,
        }),
        adminDb.collection('league_requests').doc(`${lgId}_${targetUid}`).set({
          leagueId: lgId,
          userId: targetUid,
          status: 'accepted',
        }),
      ]);

      // User normal (non-creator, non-admin) -> permission-denied
      await signInWithEmailAndPassword(clientAuth, otherEmail, pass);
      await assert.rejects(
        () => removeFn({ leagueId: lgId, targetUserId: targetUid }),
        (err: any) => err?.code === 'functions/permission-denied'
      );

      // Creatorul incearca sa se elimine pe el insusi -> failed-precondition
      await signInWithEmailAndPassword(clientAuth, creatorEmail, pass);
      await assert.rejects(
        () => removeFn({ leagueId: lgId, targetUserId: creatorUid }),
        (err: any) => err?.code === 'functions/failed-precondition'
      );

      // Creatorul elimina managerul tinta
      const res = await removeFn({ leagueId: lgId, targetUserId: targetUid });
      assert.equal(res.data.success, true);
      assert.equal(res.data.removedUserId, targetUid);
      assert.equal(res.data.releasedPlayersCount, 2);

      // Verificari curatare liga + pastrare cont
      assert.equal(
        (await adminDb.collection('league_members').doc(`${lgId}_${targetUid}`).get()).exists,
        false
      );
      assert.equal(
        (await adminDb.collection('league_requests').doc(`${lgId}_${targetUid}`).get()).exists,
        false
      );
      assert.equal(
        (await adminDb.collection('leagues').doc(lgId).collection('owned_players').doc('p_rm_1').get()).exists,
        false
      );
      assert.equal(
        (await adminDb.collection('leagues').doc(lgId).collection('owned_players').doc('p_rm_2').get()).exists,
        false
      );
      assert.equal(
        (await adminDb.collection('leagues').doc(lgId).collection('owned_players').doc('p_rm_keep').get()).exists,
        true
      );
      assert.equal(
        (await adminDb.collection('transfer_market').doc(`${lgId}_p_rm_1`).get()).exists,
        false
      );
      assert.equal(
        (await adminDb.collection('market_bids').doc(`${lgId}_p_rm_1_${otherUid}`).get()).exists,
        false
      );
      assert.equal(
        (await adminDb.collection('market_bids').doc(`${lgId}_free_${targetUid}`).get()).exists,
        false
      );
      assert.equal((await adminDb.collection('squads').doc(targetUid).get()).exists, false);

      // Contul users/{targetUid} si Firebase Auth raman active, dar fara liga
      const updatedUserSnap = await adminDb.collection('users').doc(targetUid).get();
      assert.equal(updatedUserSnap.exists, true);
      assert.equal(updatedUserSnap.data()?.leagueId, '');
      assert.equal(updatedUserSnap.data()?.leagueCode, '');
      assert.equal(updatedUserSnap.data()?.leagueName, '');
      assert.equal(updatedUserSnap.data()?.leagueStatus, 'none');
      assert.equal(updatedUserSnap.data()?.starterPackClaimed, false);
      assert.equal(updatedUserSnap.data()?.email, targetEmail);

      // Managerul eliminat se poate autentifica in continuare in contul lui
      const reloginCred = await signInWithEmailAndPassword(clientAuth, targetEmail, pass);
      assert.equal(reloginCred.user.uid, targetUid);

      // Stire in league_news (pe langa stirea de la join, care are tot tag 'ETAPĂ')
      const newsSnap = await adminDb
        .collection('league_news')
        .where('leagueId', '==', lgId)
        .where('userId', '==', targetUid)
        .get();
      const kickNewsDocs = newsSnap.docs.filter(
        (d: any) =>
          d.data().tag === 'ETAPĂ' &&
          String(d.data().summary || '').includes('a fost eliminat din ligă')
      );
      assert.equal(kickNewsDocs.length, 1);
    });
  });

  describe('Plafonare sumă transfer la clauza instant (placeMarketOffer)', () => {
    it('POZITIV: oferta peste clauză (950.000 € la clauză 700.000 €) se finalizează strict la 700.000 €', async () => {
      process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${FIRESTORE_PORT}`;
      process.env.FIREBASE_AUTH_EMULATOR_HOST = `127.0.0.1:${AUTH_PORT}`;
      process.env.GCLOUD_PROJECT = PROJECT_ID;

      const indexMod: any = await import(new URL('../../functions/lib/index.js', import.meta.url).href);
      const adminDb = indexMod.adminDb;

      const tag = `ccap_${Date.now()}`;
      const pass = 'SuperTest!2026';

      const initUserFn = httpsCallable<any, any>(clientFunctions, 'initializeUserAccount');
      const createLeagueFn = httpsCallable<any, any>(clientFunctions, 'createLeague');
      const joinLeagueFn = httpsCallable<any, any>(clientFunctions, 'joinLeagueByCode');
      const createListingFn = httpsCallable<any, any>(clientFunctions, 'createMarketListing');
      const placeOfferFn = httpsCallable<any, any>(clientFunctions, 'placeMarketOffer');

      const emailSeller = `${tag}_seller@supermanager.ro`;
      const sellerCred = await createUserWithEmailAndPassword(clientAuth, emailSeller, pass);
      const sellerUid = sellerCred.user.uid;
      await initUserFn({ name: 'Seller Cap', teamName: 'Seller Cap FC' });
      const lgRes = await createLeagueFn({
        name: `Liga Clause Cap ${tag}`,
        startingBudget: 5_000_000,
        maxSameClubPlayers: 11,
      });
      const lgId = lgRes.data.league.id;
      const lgCode = lgRes.data.league.code;

      const emailBuyer = `${tag}_buyer@supermanager.ro`;
      const buyerCred = await createUserWithEmailAndPassword(clientAuth, emailBuyer, pass);
      const buyerUid = buyerCred.user.uid;
      await initUserFn({ name: 'Buyer Cap', teamName: 'Buyer Cap FC' });
      await joinLeagueFn({ code: lgCode });

      const buildTeam = (prefix: string) => [
        { id: `${prefix}_gk`, position: 'GK' as const },
        { id: `${prefix}_d1`, position: 'DEF' as const },
        { id: `${prefix}_d2`, position: 'DEF' as const },
        { id: `${prefix}_d3`, position: 'DEF' as const },
        { id: `${prefix}_d4`, position: 'DEF' as const },
        { id: `${prefix}_m1`, position: 'MID' as const },
        { id: `${prefix}_m2`, position: 'MID' as const },
        { id: `${prefix}_m3`, position: 'MID' as const },
        { id: `${prefix}_f1`, position: 'FWD' as const },
        { id: `${prefix}_f2`, position: 'FWD' as const },
        { id: `${prefix}_f3`, position: 'FWD' as const },
      ];

      const sellerTeam = buildTeam(`${tag}_s`);
      const buyerTeam = buildTeam(`${tag}_b`);
      const pClauseId = `${tag}_clause_player`;

      await Promise.all([
        ...sellerTeam.map((p) =>
          adminDb.collection('all_players').doc(p.id).set({
            id: p.id,
            name: p.id,
            clubId: 'fcsb',
            position: p.position,
            marketValue: 500_000,
            isActive: true,
          })
        ),
        ...buyerTeam.map((p) =>
          adminDb.collection('all_players').doc(p.id).set({
            id: p.id,
            name: p.id,
            clubId: 'cfr',
            position: p.position,
            marketValue: 500_000,
            isActive: true,
          })
        ),
        adminDb.collection('all_players').doc(pClauseId).set({
          id: pClauseId,
          name: 'Jucator Clauza Plafon',
          clubId: 'farul',
          position: 'MID',
          marketValue: 500_000,
          isActive: true,
        }),
      ]);

      await seedManagerSquadWithOwnershipRest({
        leagueId: lgId,
        uid: sellerUid,
        clearLeagueOwnershipFirst: true,
        formation: '4-3-3',
        startingSlots: {
          gk: `${tag}_s_gk`,
          lb: `${tag}_s_d1`,
          lcb: `${tag}_s_d2`,
          rcb: `${tag}_s_d3`,
          rb: `${tag}_s_d4`,
          lcm: `${tag}_s_m1`,
          cm: `${tag}_s_m2`,
          rcm: `${tag}_s_m3`,
          lw: `${tag}_s_f1`,
          st: `${tag}_s_f2`,
          rw: `${tag}_s_f3`,
        },
        benchPlayerIds: [pClauseId],
        captainPlayerId: `${tag}_s_f2`,
      });

      await seedManagerSquadWithOwnershipRest({
        leagueId: lgId,
        uid: buyerUid,
        clearLeagueOwnershipFirst: false,
        formation: '4-3-3',
        startingSlots: {
          gk: `${tag}_b_gk`,
          lb: `${tag}_b_d1`,
          lcb: `${tag}_b_d2`,
          rcb: `${tag}_b_d3`,
          rb: `${tag}_b_d4`,
          lcm: `${tag}_b_m1`,
          cm: `${tag}_b_m2`,
          rcm: `${tag}_b_m3`,
          lw: `${tag}_b_f1`,
          st: `${tag}_b_f2`,
          rw: `${tag}_b_f3`,
        },
        benchPlayerIds: [],
        captainPlayerId: `${tag}_b_f2`,
      });

      // Manager A listează cu clauză 700.000 €
      await signInWithEmailAndPassword(clientAuth, emailSeller, pass);
      const listRes = await createListingFn({
        playerId: pClauseId,
        minAskingPrice: 700_000,
      });
      assert.equal(listRes.data.ok, true);

      const sellerBeforeBudget = Number((await adminDb.collection('users').doc(sellerUid).get()).data()?.budget || 0);
      const buyerBeforeBudget = Number((await adminDb.collection('users').doc(buyerUid).get()).data()?.budget || 0);

      // Manager B face ofertă de 950.000 € (peste clauză!) -> se plătește strict 700.000 €
      await signInWithEmailAndPassword(clientAuth, emailBuyer, pass);
      const offerRes = await placeOfferFn({
        itemId: listRes.data.listing.id,
        offerAmount: 950_000,
      });

      assert.equal(offerRes.data.ok, true);
      assert.equal(offerRes.data.clauseTriggered, true);
      assert.equal(offerRes.data.effectiveAmount, 700_000);
      assert.equal(offerRes.data.newBudget, buyerBeforeBudget - 700_000);
      assert.equal(offerRes.data.transaction?.amount, 700_000);

      assert.equal(
        (await adminDb.collection('users').doc(buyerUid).get()).data()?.budget,
        buyerBeforeBudget - 700_000
      );
      assert.equal(
        (await adminDb.collection('users').doc(sellerUid).get()).data()?.budget,
        sellerBeforeBudget + 700_000
      );

      const ownedSnap = await adminDb
        .collection('leagues')
        .doc(lgId)
        .collection('owned_players')
        .doc(pClauseId)
        .get();
      assert.equal(ownedSnap.data()?.ownerId, buyerUid);
      assert.equal(ownedSnap.data()?.purchasePrice, 700_000);

      const txSnap = await adminDb
        .collection('transactions')
        .where('leagueId', '==', lgId)
        .where('playerId', '==', pClauseId)
        .get();
      const buyTx = txSnap.docs.find((d: any) => d.data().userId === buyerUid && d.data().type === 'buy')?.data();
      const sellTx = txSnap.docs.find((d: any) => d.data().userId === sellerUid && d.data().type === 'sell')?.data();
      assert.equal(buyTx?.amount, 700_000);
      assert.equal(sellTx?.amount, 700_000);

      const newsSnap = await adminDb
        .collection('league_news')
        .where('leagueId', '==', lgId)
        .where('tag', '==', 'CLAUZĂ ACTIVATĂ')
        .get();
      assert.equal(newsSnap.size, 1);
      assert.equal(newsSnap.docs[0].data().amount, 700_000);
    });
  });

  describe('Overdraft evaluat strict la blocarea etapei (isOverdraftAtLock)', () => {
    const buildOverdraftTeam = (prefix: string) => [
      { id: `${prefix}_gk`, position: 'GK' as const },
      { id: `${prefix}_d1`, position: 'DEF' as const },
      { id: `${prefix}_d2`, position: 'DEF' as const },
      { id: `${prefix}_d3`, position: 'DEF' as const },
      { id: `${prefix}_d4`, position: 'DEF' as const },
      { id: `${prefix}_m1`, position: 'MID' as const },
      { id: `${prefix}_m2`, position: 'MID' as const },
      { id: `${prefix}_m3`, position: 'MID' as const },
      { id: `${prefix}_f1`, position: 'FWD' as const },
      { id: `${prefix}_f2`, position: 'FWD' as const },
      { id: `${prefix}_f3`, position: 'FWD' as const },
    ];

    it('POZITIV: manager pe + la blocare (lockedBudget: 500.000, isOverdraftAtLock: false) care ajunge pe - (-300.000) primește normal punctele', async () => {
      process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${FIRESTORE_PORT}`;
      process.env.FIREBASE_AUTH_EMULATOR_HOST = `127.0.0.1:${AUTH_PORT}`;
      process.env.GCLOUD_PROJECT = PROJECT_ID;

      const indexMod: any = await import(new URL('../../functions/lib/index.js', import.meta.url).href);
      const adminDb = indexMod.adminDb;

      const tag = `ovf_pos_${Date.now()}`;
      const pass = 'SuperTest!2026';
      const gw = 24;

      const initUserFn = httpsCallable<any, any>(clientFunctions, 'initializeUserAccount');
      const createLeagueFn = httpsCallable<any, any>(clientFunctions, 'createLeague');
      const joinLeagueFn = httpsCallable<any, any>(clientFunctions, 'joinLeagueByCode');
      const createListingFn = httpsCallable<any, any>(clientFunctions, 'createMarketListing');
      const placeOfferFn = httpsCallable<any, any>(clientFunctions, 'placeMarketOffer');
      const finalizeFn = httpsCallable<any, any>(clientFunctions, 'finalizeMatchdayScores');

      // Manager A (admin + cumparator) & Manager Seller (vanzator cu clauza 800.000)
      const emailA = `${tag}_a@supermanager.ro`;
      const credA = await createUserWithEmailAndPassword(clientAuth, emailA, pass);
      const uidA = credA.user.uid;
      await grantAdminRole(uidA, emailA);
      await initUserFn({ name: 'Overdraft Plus A', teamName: 'OvfPlus FC' });
      const lgRes = await createLeagueFn({
        name: `Liga Overdraft Pos ${tag}`,
        startingBudget: 5_000_000,
        maxSameClubPlayers: 11,
      });
      const lgId = lgRes.data.league.id;
      const lgCode = lgRes.data.league.code;

      const emailSeller = `${tag}_s@supermanager.ro`;
      const credSeller = await createUserWithEmailAndPassword(clientAuth, emailSeller, pass);
      const uidSeller = credSeller.user.uid;
      await initUserFn({ name: 'Seller Plus', teamName: 'Seller Plus FC' });
      await joinLeagueFn({ code: lgCode });

      const teamA = buildOverdraftTeam(`${tag}_a`);
      const teamS = buildOverdraftTeam(`${tag}_s`);
      const pTargetId = `${tag}_target_mid`;

      await Promise.all([
        ...teamA.map((p) =>
          adminDb.collection('all_players').doc(p.id).set({
            id: p.id,
            name: p.id,
            clubId: p.id === `${tag}_a_m1` ? 'uta' : 'cfr',
            position: p.position,
            marketValue: 500_000,
            isActive: true,
          })
        ),
        ...teamS.map((p) =>
          adminDb.collection('all_players').doc(p.id).set({
            id: p.id,
            name: p.id,
            clubId: 'fcsb',
            position: p.position,
            marketValue: 500_000,
            isActive: true,
          })
        ),
        adminDb.collection('all_players').doc(pTargetId).set({
          id: pTargetId,
          name: 'Jucator Scump',
          clubId: 'dinamo',
          position: 'MID',
          marketValue: 500_000,
          isActive: true,
        }),
      ]);

      await seedManagerSquadWithOwnershipRest({
        leagueId: lgId,
        uid: uidA,
        clearLeagueOwnershipFirst: true,
        formation: '4-3-3',
        startingSlots: {
          gk: `${tag}_a_gk`,
          lb: `${tag}_a_d1`,
          lcb: `${tag}_a_d2`,
          rcb: `${tag}_a_d3`,
          rb: `${tag}_a_d4`,
          lcm: `${tag}_a_m1`,
          cm: `${tag}_a_m2`,
          rcm: `${tag}_a_m3`,
          lw: `${tag}_a_f1`,
          st: `${tag}_a_f2`,
          rw: `${tag}_a_f3`,
        },
        benchPlayerIds: [],
        captainPlayerId: `${tag}_a_f2`,
      });

      await seedManagerSquadWithOwnershipRest({
        leagueId: lgId,
        uid: uidSeller,
        clearLeagueOwnershipFirst: false,
        formation: '4-3-3',
        startingSlots: {
          gk: `${tag}_s_gk`,
          lb: `${tag}_s_d1`,
          lcb: `${tag}_s_d2`,
          rcb: `${tag}_s_d3`,
          rb: `${tag}_s_d4`,
          lcm: `${tag}_s_m1`,
          cm: `${tag}_s_m2`,
          rcm: `${tag}_s_m3`,
          lw: `${tag}_s_f1`,
          st: `${tag}_s_f2`,
          rw: `${tag}_s_f3`,
        },
        benchPlayerIds: [pTargetId],
        captainPlayerId: `${tag}_s_f2`,
      });

      // Seller listeaza pTargetId cu clauza 800.000 €
      await signInWithEmailAndPassword(clientAuth, emailSeller, pass);
      const listRes = await createListingFn({
        playerId: pTargetId,
        minAskingPrice: 800_000,
      });
      assert.equal(listRes.data.ok, true);

      // Blocam etapa 24 si setam bugetul lui Manager A la +500.000 € INAINTE de transfer
      await adminDb.collection('app_settings').doc('season').set(
        {
          currentGameweek: gw,
          lineupLockGameweek: gw,
          lineupLockAt: new Date(Date.now() - 10 * 60_000).toISOString(),
          lineupsFrozenForGameweek: null,
        },
        { merge: true }
      );
      await adminDb.collection('users').doc(uidA).set({ budget: 500_000 }, { merge: true });

      // Manager A cumpara jucatorul pentru 800.000 € -> bugetul ajunge la -300.000 €,
      // dar snapshot-ul creat de prepareLockedLineupSnapshotsInTx trebuie sa inghete lockedBudget: 500.000!
      await signInWithEmailAndPassword(clientAuth, emailA, pass);
      const offerRes = await placeOfferFn({
        itemId: listRes.data.listing.id,
        offerAmount: 800_000,
      });
      assert.equal(offerRes.data.ok, true);
      assert.equal(offerRes.data.newBudget, -300_000);

      const frozenSnapA = await adminDb
        .collection('gameweek_lineups')
        .doc(`gw_${gw}`)
        .collection('lineups')
        .doc(uidA)
        .get();
      assert.equal(frozenSnapA.exists, true);
      assert.equal(frozenSnapA.data()?.lockedBudget, 500_000);
      assert.equal(frozenSnapA.data()?.isOverdraftAtLock, false);

      // Finalizare meci pentru titularul lui A (uta, 90 min -> 14p)
      const finRes = await finalizeFn({
        fixtureId: `fix_gw${gw}_${Date.now()}`,
        gameweek: gw,
        homeClubId: 'uta',
        awayClubId: 'otelul',
        homeScore: 0,
        awayScore: 0,
        playersData: [
          {
            id: `${tag}_a_m1`,
            name: 'Titular A',
            clubId: 'uta',
            position: 'MID',
            minutesPlayed: 90,
            isStarter: true,
          },
        ],
      });
      assert.equal(finRes.data.success, true);

      const scoreDocA = await adminDb
        .collection('gameweek_results')
        .doc(`gw_${gw}`)
        .collection('scores')
        .doc(uidA)
        .get();
      assert.equal(scoreDocA.data()?.pointsMatchday, 14);
      assert.equal(scoreDocA.data()?.isOverdraftPenalized, false);

      const memberDocA = await adminDb.collection('league_members').doc(`${lgId}_${uidA}`).get();
      assert.equal(memberDocA.data()?.matchdayPoints, 14);
    });

    it('NEGATIV: manager pe - la blocare (lockedBudget: -200.000, isOverdraftAtLock: true) care vinde ulterior (+400.000) rămâne penalizat cu 0p', async () => {
      process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${FIRESTORE_PORT}`;
      process.env.FIREBASE_AUTH_EMULATOR_HOST = `127.0.0.1:${AUTH_PORT}`;
      process.env.GCLOUD_PROJECT = PROJECT_ID;

      const indexMod: any = await import(new URL('../../functions/lib/index.js', import.meta.url).href);
      const lineupMod: any = await import(new URL('../../functions/lib/lineup.js', import.meta.url).href);
      const adminDb = indexMod.adminDb;
      const { runScheduledLineupLockSnapshot } = lineupMod;

      const tag = `ovf_neg_${Date.now()}`;
      const pass = 'SuperTest!2026';
      const gw = 25;

      const initUserFn = httpsCallable<any, any>(clientFunctions, 'initializeUserAccount');
      const createLeagueFn = httpsCallable<any, any>(clientFunctions, 'createLeague');
      const joinLeagueFn = httpsCallable<any, any>(clientFunctions, 'joinLeagueByCode');
      const sellInstantFn = httpsCallable<any, any>(clientFunctions, 'sellPlayerInstantToLeague');
      const finalizeFn = httpsCallable<any, any>(clientFunctions, 'finalizeMatchdayScores');

      const emailAdmin = `${tag}_adm@supermanager.ro`;
      const credAdmin = await createUserWithEmailAndPassword(clientAuth, emailAdmin, pass);
      const uidAdmin = credAdmin.user.uid;
      await grantAdminRole(uidAdmin, emailAdmin);
      await initUserFn({ name: 'Admin Ovf Neg', teamName: 'Admin Ovf FC' });
      const lgRes = await createLeagueFn({
        name: `Liga Overdraft Neg ${tag}`,
        startingBudget: 5_000_000,
        maxSameClubPlayers: 11,
      });
      const lgId = lgRes.data.league.id;
      const lgCode = lgRes.data.league.code;

      const emailB = `${tag}_b@supermanager.ro`;
      const credB = await createUserWithEmailAndPassword(clientAuth, emailB, pass);
      const uidB = credB.user.uid;
      await initUserFn({ name: 'Overdraft Minus B', teamName: 'OvfMinus FC' });
      await joinLeagueFn({ code: lgCode });

      const teamB = buildOverdraftTeam(`${tag}_b`);
      const pSellBId = `${tag}_b_bench_sell`;

      await Promise.all([
        ...teamB.map((p) =>
          adminDb.collection('all_players').doc(p.id).set({
            id: p.id,
            name: p.id,
            clubId: p.id === `${tag}_b_m1` ? 'farul' : 'cfr',
            position: p.position,
            marketValue: 500_000,
            isActive: true,
          })
        ),
        adminDb.collection('all_players').doc(pSellBId).set({
          id: pSellBId,
          name: 'Jucator Vandut B',
          clubId: 'rapid',
          position: 'MID',
          marketValue: 600_000,
          isActive: true,
        }),
      ]);

      await seedManagerSquadWithOwnershipRest({
        leagueId: lgId,
        uid: uidB,
        clearLeagueOwnershipFirst: true,
        formation: '4-3-3',
        startingSlots: {
          gk: `${tag}_b_gk`,
          lb: `${tag}_b_d1`,
          lcb: `${tag}_b_d2`,
          rcb: `${tag}_b_d3`,
          rb: `${tag}_b_d4`,
          lcm: `${tag}_b_m1`,
          cm: `${tag}_b_m2`,
          rcm: `${tag}_b_m3`,
          lw: `${tag}_b_f1`,
          st: `${tag}_b_f2`,
          rw: `${tag}_b_f3`,
        },
        benchPlayerIds: [pSellBId],
        captainPlayerId: `${tag}_b_f2`,
      });

      // Setam bugetul lui B la -200.000 € si blocam etapa 25
      await adminDb.collection('users').doc(uidB).set({ budget: -200_000 }, { merge: true });
      await adminDb.collection('app_settings').doc('season').set(
        {
          currentGameweek: gw,
          lineupLockGameweek: gw,
          lineupLockAt: new Date(Date.now() - 10 * 60_000).toISOString(),
          lineupsFrozenForGameweek: null,
        },
        { merge: true }
      );

      // Jobul programat ingheata loturile cu bugetul curent (-200.000 € -> isOverdraftAtLock: true)
      const lockRes = await runScheduledLineupLockSnapshot(Date.now(), adminDb);
      assert.equal(lockRes.skipped, false);
      assert.equal(lockRes.gameweek, gw);

      const frozenSnapB = await adminDb
        .collection('gameweek_lineups')
        .doc(`gw_${gw}`)
        .collection('lineups')
        .doc(uidB)
        .get();
      assert.equal(frozenSnapB.exists, true);
      assert.equal(frozenSnapB.data()?.lockedBudget, -200_000);
      assert.equal(frozenSnapB.data()?.isOverdraftAtLock, true);

      // Manager B vinde jucatorul de pe banca pentru +600.000 € -> bugetul ajunge la +400.000 €!
      await signInWithEmailAndPassword(clientAuth, emailB, pass);
      const sellRes = await sellInstantFn({ playerId: pSellBId });
      assert.equal(sellRes.data.ok, true);
      assert.equal(sellRes.data.newBudget, 400_000);

      // Admin finalizeaza meciul titularului lui B (farul, 90 min) -> trebuie sa primeasca 0p (penalizat)!
      await signInWithEmailAndPassword(clientAuth, emailAdmin, pass);
      const finRes = await finalizeFn({
        fixtureId: `fix_gw${gw}_${Date.now()}`,
        gameweek: gw,
        homeClubId: 'farul',
        awayClubId: 'iasi',
        homeScore: 0,
        awayScore: 0,
        playersData: [
          {
            id: `${tag}_b_m1`,
            name: 'Titular B',
            clubId: 'farul',
            position: 'MID',
            minutesPlayed: 90,
            isStarter: true,
          },
        ],
      });
      assert.equal(finRes.data.success, true);

      const scoreDocB = await adminDb
        .collection('gameweek_results')
        .doc(`gw_${gw}`)
        .collection('scores')
        .doc(uidB)
        .get();
      assert.equal(scoreDocB.data()?.pointsMatchday, 0);
      assert.equal(scoreDocB.data()?.isOverdraftPenalized, true);

      const memberDocB = await adminDb.collection('league_members').doc(`${lgId}_${uidB}`).get();
      assert.equal(memberDocB.data()?.matchdayPoints, 0);
    });
  });

  describe('Izolare detailedStats între etape (mergeFields în finalizeMatchdayScores)', () => {
    it('POZITIV: golul din Etapa 19 NU se scurge în lastMatchDetails.detailedStats din Etapa 20 (și rămâne în matchHistory)', async () => {
      process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${FIRESTORE_PORT}`;
      process.env.FIREBASE_AUTH_EMULATOR_HOST = `127.0.0.1:${AUTH_PORT}`;
      process.env.GCLOUD_PROJECT = PROJECT_ID;

      const indexMod: any = await import(new URL('../../functions/lib/index.js', import.meta.url).href);
      const adminDb = indexMod.adminDb;

      const tag = `dstats_${Date.now()}`;
      const pass = 'SuperTest!2026';
      const emailAdmin = `${tag}_adm@supermanager.ro`;
      const credAdmin = await createUserWithEmailAndPassword(clientAuth, emailAdmin, pass);
      await grantAdminRole(credAdmin.user.uid, emailAdmin);

      const finalizeFn = httpsCallable<any, any>(clientFunctions, 'finalizeMatchdayScores');
      const clubTag = `club_${tag}`;
      const playerId = `${tag}_scorer`;

      await adminDb.collection('all_players').doc(playerId).set({
        id: playerId,
        name: 'Jucator Fara Scurgeri',
        clubId: clubTag,
        position: 'FWD',
        marketValue: 500_000,
        pointsTotal: 0,
        pointsMatchday: 0,
        isActive: true,
      });

      // Etapa 19: marchează 1 gol (type_id 52) + 1 assist (type_id 79)
      const fin19 = await finalizeFn({
        fixtureId: `fix_19_${tag}`,
        gameweek: 19,
        homeClubId: clubTag,
        awayClubId: `${clubTag}_opp19`,
        homeScore: 2,
        awayScore: 0,
        playersData: [
          {
            id: playerId,
            name: 'Jucator Fara Scurgeri',
            clubId: clubTag,
            position: 'FWD',
            minutesPlayed: 90,
            isStarter: true,
            sportmonksDetails: [
              { type_id: 52, data: { value: 1 } },
              { type_id: 79, data: { value: 1 } },
            ],
          },
        ],
      });
      assert.equal(fin19.data.success, true);

      const after19 = (await adminDb.collection('all_players').doc(playerId).get()).data();
      assert.equal(after19?.lastMatchDetails?.gameweek, 19);
      assert.equal(after19?.lastMatchDetails?.detailedStats?.goals, 1);
      assert.equal(after19?.lastMatchDetails?.detailedStats?.assists, 1);
      assert.equal(after19?.lastMatchDetails?.detailedStats?.ownGoals, 0);

      // Etapa 20: joacă 90 min FĂRĂ gol și FĂRĂ assist (doar pase reușite 116)
      const fin20 = await finalizeFn({
        fixtureId: `fix_20_${tag}`,
        gameweek: 20,
        homeClubId: clubTag,
        awayClubId: `${clubTag}_opp20`,
        homeScore: 0,
        awayScore: 0,
        playersData: [
          {
            id: playerId,
            name: 'Jucator Fara Scurgeri',
            clubId: clubTag,
            position: 'FWD',
            minutesPlayed: 90,
            isStarter: true,
            sportmonksDetails: [
              { type_id: 80, data: { value: 25 } },
              { type_id: 116, data: { value: 20 } },
            ],
          },
        ],
      });
      assert.equal(fin20.data.success, true);

      const after20 = (await adminDb.collection('all_players').doc(playerId).get()).data();
      assert.equal(after20?.lastMatchDetails?.gameweek, 20);
      assert.equal(after20?.lastMatchDetails?.detailedStats?.goals, 0);
      assert.equal(after20?.lastMatchDetails?.detailedStats?.assists, 0);
      assert.equal(after20?.lastMatchDetails?.detailedStats?.ownGoals, 0);
      assert.equal(after20?.lastMatchDetails?.detailedStats?.passesCompleted, 20);

      const hist19 = (after20?.matchHistory || []).find((m: any) => m.matchday === 19);
      assert.ok(hist19);
      assert.equal(hist19.goals, 1);
      assert.equal(hist19.assists, 1);
      assert.equal(hist19.ownGoals, 0);
    });
  });

  describe('Reparare one-shot detailedStats Etapa 20 (runOneShotGw20DetailedStatsRepairIfNeeded)', () => {
    it('POZITIV: repară detailedStats.goals din Etapa 20 fără a modifica pointsTotal sau matchHistory și este 100% idempotent', async () => {
      process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${FIRESTORE_PORT}`;
      process.env.FIREBASE_AUTH_EMULATOR_HOST = `127.0.0.1:${AUTH_PORT}`;
      process.env.GCLOUD_PROJECT = PROJECT_ID;

      const indexMod: any = await import(new URL('../../functions/lib/index.js', import.meta.url).href);
      const liveScoringMod: any = await import(new URL('../../functions/lib/liveScoring.js', import.meta.url).href);
      const adminDb = indexMod.adminDb;

      const tag = `gw20_repair_${Date.now()}`;
      const playerId = `${tag}_player`;
      const smId = 8800201;
      const rawFixtureId = `992001_${tag}`;
      const markerRef = adminDb.collection('migrations').doc('repair_gw20_detailed_stats');

      await markerRef.delete().catch(() => {});

      const initialHistory = [
        {
          matchday: 19,
          opponent: 'OPP',
          points: 100,
          goals: 2,
          assists: 1,
          ownGoals: 0,
        },
      ];

      const playerSeed = {
        id: playerId,
        sportmonksId: smId,
        name: 'Jucator Reparabil GW20',
        clubId: `club_${tag}`,
        position: 'MID',
        marketValue: 400_000,
        pointsTotal: 145,
        pointsMatchday: 45,
        matchesPlayed: 2,
        matchHistory: initialHistory,
        lastMatchDetails: {
          gameweek: 20,
          fixtureId: `sm_${rawFixtureId}`,
          points: 45,
          detailedStats: {
            goals: 2,
            assists: 0,
            ownGoals: 0,
          },
        },
        isActive: true,
      };

      await Promise.all([
        adminDb.collection('all_players').doc(playerId).set(playerSeed),
        adminDb.collection('custom_players').doc(playerId).set(playerSeed),
        adminDb.collection('fixture_player_stats').doc(rawFixtureId).set({
          fixtureId: rawFixtureId,
          players: {
            [String(smId)]: {
              details: [
                { type_id: 80, data: { value: 30 } },
                { type_id: 116, data: { value: 22 } },
              ],
            },
          },
        }),
      ]);

      const firstRun = await liveScoringMod.runOneShotGw20DetailedStatsRepairIfNeeded(adminDb, {
        bypassWarmCache: true,
      });
      assert.equal(firstRun.skipped, false);
      assert.ok(firstRun.checkedCount >= 1);
      assert.ok(firstRun.repairedCount >= 1);

      const [repairedAllSnap, repairedCustomSnap, markerSnap] = await Promise.all([
        adminDb.collection('all_players').doc(playerId).get(),
        adminDb.collection('custom_players').doc(playerId).get(),
        markerRef.get(),
      ]);

      assert.equal(markerSnap.exists, true);
      assert.equal(markerSnap.data()?.targetGameweek, 20);
      assert.equal(typeof markerSnap.data()?.completedAt, 'string');
      assert.ok(markerSnap.data()?.repairedCount >= 1);

      for (const snap of [repairedAllSnap, repairedCustomSnap]) {
        const pData = snap.data();
        assert.equal(pData?.lastMatchDetails?.detailedStats?.goals, 0);
        assert.equal(pData?.lastMatchDetails?.detailedStats?.assists, 0);
        assert.equal(pData?.lastMatchDetails?.detailedStats?.ownGoals, 0);
        assert.equal(pData?.lastMatchDetails?.detailedStats?.passesCompleted, 22);
        assert.equal(pData?.pointsTotal, 145);
        assert.equal(pData?.pointsMatchday, 45);
        assert.equal(pData?.matchesPlayed, 2);
        assert.deepEqual(pData?.matchHistory, initialHistory);
      }

      // Verifică idempotența: chiar dacă modificăm temporar câmpul și ocolim cache-ul din memorie,
      // markerul din Firestore blochează orice re-scriere (no-op complet).
      await adminDb.collection('all_players').doc(playerId).update({
        'lastMatchDetails.detailedStats.goals': 99,
      });

      const secondRunMarker = await liveScoringMod.runOneShotGw20DetailedStatsRepairIfNeeded(adminDb, {
        bypassWarmCache: true,
      });
      assert.deepEqual(secondRunMarker, { skipped: true, checkedCount: 0, repairedCount: 0 });

      const thirdRunWarm = await liveScoringMod.runOneShotGw20DetailedStatsRepairIfNeeded(adminDb);
      assert.deepEqual(thirdRunWarm, { skipped: true, checkedCount: 0, repairedCount: 0 });

      const unchangedSnap = await adminDb.collection('all_players').doc(playerId).get();
      assert.equal(unchangedSnap.data()?.lastMatchDetails?.detailedStats?.goals, 99);

      // Curățare date de test
      await Promise.all([
        adminDb.collection('all_players').doc(playerId).delete(),
        adminDb.collection('custom_players').doc(playerId).delete(),
        adminDb.collection('fixture_player_stats').doc(rawFixtureId).delete(),
        markerRef.delete(),
      ]);
    });
  });
});



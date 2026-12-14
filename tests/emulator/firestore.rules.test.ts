// Teste ale regulilor Firestore, conform docs/firestore-security-spec.md.
// Rulare: `npm run test:emulator` (emulator izolat, nu contacteaza proiectul real).
import { test, describe, before, after, beforeEach } from 'node:test';
import { readFileSync } from 'node:fs';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, addDoc } from 'firebase/firestore';

let env: RulesTestEnvironment;

function hostPort(envValue: string | undefined, fallbackPort: number) {
  const [host, port] = (envValue ?? `127.0.0.1:${fallbackPort}`).split(':');
  return { host, port: Number(port) };
}

const alice = () => env.authenticatedContext('alice').firestore();
const bob = () => env.authenticatedContext('bob').firestore();
const admin = () => env.authenticatedContext('admin1').firestore();
const anon = () => env.unauthenticatedContext().firestore();

const PROFILE = {
  id: 'alice',
  email: 'alice@test.ro',
  name: 'Alice',
  teamName: 'Alice FC',
  avatar: 'a1',
  favoriteClubId: 'cfr',
  createdAt: '2026-01-01T00:00:00.000Z',
};

/** Date de start, scrise cu regulile dezactivate (ca de catre un Cloud Function). */
async function seed() {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'admins', 'admin1'), { createdAt: 'x' });
    await setDoc(doc(db, 'admins', 'admin2'), { createdAt: 'x' });
    // alice: profil complet cu campuri protejate (setate de server)
    await setDoc(doc(db, 'users', 'alice'), { ...PROFILE, budget: 50000000, membership: 'gratuit', starterPackClaimed: true, leagueId: 'lg1', fanCoins: 5 });
    // bob: profil VECHI, fara campuri protejate (camp lipsa), cazul care dadea "evaluation error"
    await setDoc(doc(db, 'users', 'bob'), { id: 'bob', email: 'bob@test.ro', name: 'Bob', teamName: 'Bob FC' });
    await setDoc(doc(db, 'leagues', 'lg1'), { name: 'Liga 1', creatorId: 'alice' });
    await setDoc(doc(db, 'leagues', 'lg1', 'owned_players', 'p1'), {
      playerId: 'p1',
      ownerId: 'alice',
      acquiredAt: '2026-01-01T00:00:00.000Z',
      source: 'starter_squad',
    });
    await setDoc(doc(db, 'league_members', 'lg1_alice'), { leagueId: 'lg1', userId: 'alice' });
    await setDoc(doc(db, 'league_requests', 'r1'), { leagueId: 'lg1', userId: 'bob', status: 'pending' });
    await setDoc(doc(db, 'league_news', 'n1'), { leagueId: 'lg1', title: 'Stire' });
    await setDoc(doc(db, 'transfer_market', 't1'), { sellerId: 'alice', playerId: 'p1' });
    await setDoc(doc(db, 'user_rewards', 'rw_alice'), {
      id: 'rw_alice',
      userId: 'alice',
      type: 'daily_streak',
      amount: 1000,
      status: 'pending',
    });
    await setDoc(doc(db, 'user_rewards', 'rw_bob'), {
      id: 'rw_bob',
      userId: 'bob',
      type: 'daily_streak',
      amount: 1000,
      status: 'pending',
    });
    await setDoc(doc(db, 'market_bids', 't1_bob'), {
      id: 't1_bob',
      itemId: 't1',
      leagueId: 'lg1',
      playerId: 'p1',
      sellerId: 'alice',
      bidderId: 'bob',
      amount: 1200000,
    });
    await setDoc(doc(db, 'market_bids', 't_league_alice'), {
      id: 't_league_alice',
      itemId: 't_league',
      leagueId: 'lg1',
      playerId: 'p2',
      sellerId: 'superliga_lpf',
      bidderId: 'alice',
      amount: 1400000,
    });
    await setDoc(doc(db, 'transactions', 'tx_alice'), { userId: 'alice', amount: 100 });
    await setDoc(doc(db, 'transactions', 'tx_bob'), { userId: 'bob', amount: 50 });
    await setDoc(doc(db, 'squads', 'alice'), { playerIds: ['p1'] });
    await setDoc(doc(db, 'clubs', 'cfr'), { name: 'CFR Cluj' });
    await setDoc(doc(db, 'all_players', 'p1'), { name: 'Jucator' });
    await setDoc(doc(db, 'custom_players', 'p2'), { name: 'Custom' });
    await setDoc(doc(db, 'deleted_players', 'p3'), { name: 'Sters' });
    await setDoc(doc(db, 'app_settings', 'general'), { v: 1 });
    await setDoc(doc(db, 'live_matches', 'current'), { minute: 10 });
    await setDoc(doc(db, 'gameweek_scores', 'gw1'), { points: 1 });
    await setDoc(doc(db, 'finalized_matches', 'm1'), { done: true });
    await setDoc(doc(db, 'fixture_player_stats', 'f1'), { fixtureId: 'f1', players: {} });
    await setDoc(doc(db, 'gameweek_results', 'gw1', 'scores', 'alice'), { points: 5 });
    await setDoc(doc(db, 'gameweek_lineups', 'gw_1', 'lineups', 'alice'), {
      userId: 'alice',
      gameweek: 1,
      formation: '4-4-2',
      startingSlots: {},
      captainPlayerId: null,
    });
  });
}

describe('Reguli Firestore (conform specificatiei)', () => {
  before(async () => {
    const fs = hostPort(process.env.FIRESTORE_EMULATOR_HOST, 8080);
    env = await initializeTestEnvironment({
      projectId: 'demo-supermanager-test',
      firestore: { rules: readFileSync('firestore.rules', 'utf8'), host: fs.host, port: fs.port },
    });
  });
  after(async () => {
    await env.cleanup();
  });
  beforeEach(seed);

  describe('users: creare', () => {
    test('POZITIV: isi creeaza profilul cu campuri de profil', async () => {
      await assertSucceeds(setDoc(doc(env.authenticatedContext('carol').firestore(), 'users', 'carol'), { ...PROFILE, id: 'carol' }));
    });
    test('POZITIV: creare doar cu campurile obligatorii minime', async () => {
      await assertSucceeds(setDoc(doc(env.authenticatedContext('dan').firestore(), 'users', 'dan'), { id: 'dan', email: 'd@t.ro', name: 'Dan', teamName: 'Dan FC' }));
    });
    for (const [label, extra] of [
      ['buget', { budget: 50000000 }],
      ['membership admin', { membership: 'admin' }],
      ['membership gratuit trimis de client', { membership: 'gratuit' }],
      ['isAdmin', { isAdmin: true }],
      ['starterPackClaimed', { starterPackClaimed: true }],
      ['leagueId', { leagueId: 'lg1' }],
      ['fanCoins', { fanCoins: 999 }],
      ['squadPlayerIds', { squadPlayerIds: ['p1'] }],
      ['camp necunoscut', { ceva: 1 }],
    ] as const) {
      test(`NEGATIV: nu poate crea profil cu ${label}`, async () => {
        await assertFails(setDoc(doc(env.authenticatedContext('eve').firestore(), 'users', 'eve'), { ...PROFILE, id: 'eve', ...extra }));
      });
    }
    test('NEGATIV: nu poate crea profilul altui utilizator', async () => {
      await assertFails(setDoc(doc(alice(), 'users', 'zed'), { ...PROFILE, id: 'zed' }));
    });
    test('NEGATIV: neautentificat nu poate crea profil', async () => {
      await assertFails(setDoc(doc(anon(), 'users', 'x'), { ...PROFILE, id: 'x' }));
    });
  });

  describe('users: actualizare', () => {
    for (const field of ['name', 'teamName', 'avatar', 'favoriteClubId'] as const) {
      test(`POZITIV: isi poate actualiza ${field} (profil cu campuri protejate)`, async () => {
        await assertSucceeds(updateDoc(doc(alice(), 'users', 'alice'), { [field]: 'Valoare noua' }));
      });
      test(`POZITIV: isi poate actualiza ${field} (profil vechi, FARA campuri protejate)`, async () => {
        await assertSucceeds(updateDoc(doc(bob(), 'users', 'bob'), { [field]: 'Valoare noua' }));
      });
    }
    test('POZITIV: actualizeaza mai multe campuri de profil odata', async () => {
      await assertSucceeds(updateDoc(doc(alice(), 'users', 'alice'), { name: 'A', teamName: 'A FC', avatar: 'a2' }));
    });
    test('POZITIV: setDoc merge doar pe campuri de profil', async () => {
      await assertSucceeds(setDoc(doc(alice(), 'users', 'alice'), { teamName: 'Nou FC' }, { merge: true }));
    });
    test('POZITIV: re-scrierea acelorasi valori protejate (neschimbate) in merge este acceptata', async () => {
      await assertSucceeds(setDoc(doc(alice(), 'users', 'alice'), { name: 'Alice', budget: 50000000 }, { merge: true }));
    });
    for (const [label, patch] of [
      ['budget', { budget: 999999999 }],
      ['membership', { membership: 'admin' }],
      ['starterPackClaimed', { starterPackClaimed: false }],
      ['leagueId', { leagueId: 'lg_altul' }],
      ['leagueStatus', { leagueStatus: 'active' }],
      ['fanCoins', { fanCoins: 99999 }],
      ['squadPlayerIds', { squadPlayerIds: ['x'] }],
      ['isAdmin', { isAdmin: true }],
      ['email', { email: 'altul@test.ro' }],
      ['id', { id: 'bob' }],
      ['createdAt', { createdAt: 'azi' }],
      ['camp necunoscut', { ceva: 1 }],
    ] as const) {
      test(`NEGATIV: nu isi poate modifica ${label}`, async () => {
        await assertFails(updateDoc(doc(alice(), 'users', 'alice'), patch));
      });
    }
    test('NEGATIV: nu poate adauga camp protejat pe profil vechi (camp lipsa)', async () => {
      await assertFails(updateDoc(doc(bob(), 'users', 'bob'), { budget: 999999999 }));
    });
    test('NEGATIV: nu poate actualiza profilul altuia', async () => {
      await assertFails(updateDoc(doc(bob(), 'users', 'alice'), { name: 'Hacked' }));
    });
    test('NEGATIV: adminul nu poate modifica bugetul din client', async () => {
      await assertFails(updateDoc(doc(admin(), 'users', 'alice'), { budget: 1 }));
    });
    test('POZITIV: proprietarul isi poate actualiza shortlistPlayerIds (<= 100 elemente)', async () => {
      await assertSucceeds(updateDoc(doc(alice(), 'users', 'alice'), { shortlistPlayerIds: ['p1', 'p2'] }));
      const max100 = Array.from({ length: 100 }, (_, i) => `p_${i}`);
      await assertSucceeds(updateDoc(doc(alice(), 'users', 'alice'), { shortlistPlayerIds: max100 }));
    });
    test('NEGATIV: alt utilizator nu poate modifica shortlistPlayerIds', async () => {
      await assertFails(updateDoc(doc(bob(), 'users', 'alice'), { shortlistPlayerIds: ['p1'] }));
    });
    test('NEGATIV: shortlistPlayerIds cu peste 100 elemente sau tip invalid este refuzat', async () => {
      const over100 = Array.from({ length: 101 }, (_, i) => `p_${i}`);
      await assertFails(updateDoc(doc(alice(), 'users', 'alice'), { shortlistPlayerIds: over100 }));
      await assertFails(updateDoc(doc(alice(), 'users', 'alice'), { shortlistPlayerIds: 'p1' as any }));
    });
  });

  describe('users: citire si stergere', () => {
    test('POZITIV: isi citeste propriul profil', async () => {
      await assertSucceeds(getDoc(doc(alice(), 'users', 'alice')));
    });
    test('POZITIV: adminul citeste profilul altuia', async () => {
      await assertSucceeds(getDoc(doc(admin(), 'users', 'alice')));
    });
    test('NEGATIV: nu citeste profilul altuia', async () => {
      await assertFails(getDoc(doc(bob(), 'users', 'alice')));
    });
    test('NEGATIV: neautentificat nu citeste', async () => {
      await assertFails(getDoc(doc(anon(), 'users', 'alice')));
    });
    test('NEGATIV: nu isi poate sterge profilul', async () => {
      await assertFails(deleteDoc(doc(alice(), 'users', 'alice')));
    });
    test('NEGATIV: nici adminul nu sterge din client', async () => {
      await assertFails(deleteDoc(doc(admin(), 'users', 'alice')));
    });
  });

  describe('admins', () => {
    test('POZITIV: isi poate citi propriul document admin', async () => {
      await assertSucceeds(getDoc(doc(admin(), 'admins', 'admin1')));
    });
    test('POZITIV: un utilizator obisnuit poate verifica ca NU e admin (document inexistent)', async () => {
      await assertSucceeds(getDoc(doc(alice(), 'admins', 'alice')));
    });
    test('NEGATIV: nu poate citi documentul admin al altcuiva', async () => {
      await assertFails(getDoc(doc(alice(), 'admins', 'admin1')));
    });
    test('NEGATIV: nu se poate auto-promova admin', async () => {
      await assertFails(setDoc(doc(alice(), 'admins', 'alice'), { createdAt: 'x' }));
    });
    test('NEGATIV: un admin nu poate crea alti admini din client', async () => {
      await assertFails(setDoc(doc(admin(), 'admins', 'alice'), { createdAt: 'x' }));
    });
  });

  // Colectii scrise doar de Cloud Functions: orice scriere de client e refuzata, inclusiv de admin.
  const serverOnly: Array<{ path: [string, string]; read: 'signed' | 'special' }> = [
    { path: ['transfer_market', 't1'], read: 'signed' },
    { path: ['squads', 'alice'], read: 'signed' },
    { path: ['leagues', 'lg1'], read: 'signed' },
    { path: ['league_members', 'lg1_alice'], read: 'signed' },
    { path: ['live_matches', 'current'], read: 'signed' },
    { path: ['gameweek_scores', 'gw1'], read: 'signed' },
    { path: ['finalized_matches', 'm1'], read: 'signed' },
    { path: ['fixture_player_stats', 'f1'], read: 'signed' },
  ];
  for (const { path } of serverOnly) {
    const [col, id] = path;
    describe(`${col} (doar Cloud Functions)`, () => {
      test('POZITIV: utilizator autentificat citeste', async () => {
        await assertSucceeds(getDoc(doc(bob(), col, id)));
      });
      test('NEGATIV: neautentificat nu citeste', async () => {
        await assertFails(getDoc(doc(anon(), col, id)));
      });
      test('NEGATIV: utilizatorul nu creeaza', async () => {
        await assertFails(setDoc(doc(alice(), col, 'nou'), { sellerId: 'alice', creatorId: 'alice', userId: 'alice' }));
      });
      test('NEGATIV: utilizatorul nu actualizeaza (nici propriul)', async () => {
        await assertFails(updateDoc(doc(alice(), col, id), { x: 1 }));
      });
      test('NEGATIV: utilizatorul nu sterge', async () => {
        await assertFails(deleteDoc(doc(alice(), col, id)));
      });
      test('NEGATIV: nici adminul nu scrie din client', async () => {
        await assertFails(setDoc(doc(admin(), col, id), { x: 1 }, { merge: true }));
      });
    });
  }

  describe('gameweek_results (subcolectie, doar Cloud Functions)', () => {
    test('POZITIV: citire autentificata', async () => {
      await assertSucceeds(getDoc(doc(bob(), 'gameweek_results', 'gw1', 'scores', 'alice')));
    });
    test('NEGATIV: scriere de utilizator', async () => {
      await assertFails(setDoc(doc(alice(), 'gameweek_results', 'gw1', 'scores', 'alice'), { points: 9999 }));
    });
    test('NEGATIV: scriere de admin', async () => {
      await assertFails(setDoc(doc(admin(), 'gameweek_results', 'gw1', 'scores', 'alice'), { points: 9999 }));
    });
  });

  describe('leagues/{leagueId}/owned_players (subcolectie, doar Cloud Functions)', () => {
    test('POZITIV: utilizator autentificat citeste', async () => {
      await assertSucceeds(getDoc(doc(bob(), 'leagues', 'lg1', 'owned_players', 'p1')));
    });
    test('NEGATIV: neautentificat nu citeste', async () => {
      await assertFails(getDoc(doc(anon(), 'leagues', 'lg1', 'owned_players', 'p1')));
    });
    test('NEGATIV: utilizatorul nu creeaza/scrie', async () => {
      await assertFails(
        setDoc(doc(alice(), 'leagues', 'lg1', 'owned_players', 'p_hack'), {
          playerId: 'p_hack',
          ownerId: 'alice',
        })
      );
    });
    test('NEGATIV: utilizatorul nu actualizeaza sau sterge', async () => {
      await assertFails(
        updateDoc(doc(alice(), 'leagues', 'lg1', 'owned_players', 'p1'), { ownerId: 'bob' })
      );
      await assertFails(deleteDoc(doc(alice(), 'leagues', 'lg1', 'owned_players', 'p1')));
    });
    test('NEGATIV: nici adminul nu scrie din client', async () => {
      await assertFails(
        setDoc(doc(admin(), 'leagues', 'lg1', 'owned_players', 'p1'), { ownerId: 'admin1' })
      );
    });
  });

  describe('gameweek_lineups (subcolectie, doar Cloud Functions)', () => {
    test('POZITIV: citire autentificata', async () => {
      await assertSucceeds(getDoc(doc(bob(), 'gameweek_lineups', 'gw_1', 'lineups', 'alice')));
    });
    test('NEGATIV: neautentificat nu citeste', async () => {
      await assertFails(getDoc(doc(anon(), 'gameweek_lineups', 'gw_1', 'lineups', 'alice')));
    });
    test('NEGATIV: scriere de utilizator', async () => {
      await assertFails(
        setDoc(doc(alice(), 'gameweek_lineups', 'gw_1', 'lineups', 'alice'), { formation: '4-3-3' })
      );
    });
    test('NEGATIV: scriere de admin din client', async () => {
      await assertFails(
        setDoc(doc(admin(), 'gameweek_lineups', 'gw_1', 'lineups', 'alice'), { formation: '4-3-3' })
      );
    });
  });

  describe('market_bids (oferte secrete, doar Cloud Functions)', () => {
    test('POZITIV: ofertantul isi citeste propria oferta (atat pe listare de manager cat si pe listare a ligii)', async () => {
      await assertSucceeds(getDoc(doc(bob(), 'market_bids', 't1_bob')));
      await assertSucceeds(getDoc(doc(alice(), 'market_bids', 't_league_alice')));
    });
    test('POZITIV: vanzatorul listarii citeste ofertele primite pe jucatorul sau', async () => {
      await assertSucceeds(getDoc(doc(alice(), 'market_bids', 't1_bob')));
    });
    test('POZITIV: adminul citeste orice oferta', async () => {
      await assertSucceeds(getDoc(doc(admin(), 'market_bids', 't_league_alice')));
    });
    test('NEGATIV: alt manager NU poate citi oferta altcuiva pe o listare a ligii', async () => {
      await assertFails(getDoc(doc(bob(), 'market_bids', 't_league_alice')));
    });
    test('NEGATIV: un tert NU poate citi oferta de pe listarea altui manager', async () => {
      await assertFails(
        getDoc(doc(env.authenticatedContext('mallory').firestore(), 'market_bids', 't1_bob'))
      );
    });
    test('NEGATIV: neautentificat nu citeste', async () => {
      await assertFails(getDoc(doc(anon(), 'market_bids', 't1_bob')));
    });
    test('NEGATIV: clientul (ofertant, vanzator sau admin) nu poate scrie/modifica/sterge direct', async () => {
      await assertFails(
        setDoc(doc(bob(), 'market_bids', 't_league_bob'), {
          itemId: 't_league',
          sellerId: 'superliga_lpf',
          bidderId: 'bob',
          amount: 1000000,
        })
      );
      await assertFails(updateDoc(doc(bob(), 'market_bids', 't1_bob'), { amount: 9999999 }));
      await assertFails(deleteDoc(doc(alice(), 'market_bids', 't1_bob')));
      await assertFails(
        setDoc(doc(admin(), 'market_bids', 't1_bob'), { amount: 1 }, { merge: true })
      );
    });
  });

  describe('transactions', () => {
    test('POZITIV: isi citeste propria tranzactie', async () => {
      await assertSucceeds(getDoc(doc(alice(), 'transactions', 'tx_alice')));
    });
    test('POZITIV: adminul citeste orice tranzactie', async () => {
      await assertSucceeds(getDoc(doc(admin(), 'transactions', 'tx_bob')));
    });
    test('NEGATIV: nu citeste tranzactia altcuiva', async () => {
      await assertFails(getDoc(doc(alice(), 'transactions', 'tx_bob')));
    });
    test('NEGATIV: nu scrie o tranzactie proprie', async () => {
      await assertFails(setDoc(doc(alice(), 'transactions', 'nou'), { userId: 'alice', amount: 1 }));
    });
    test('NEGATIV: nu scrie adminul', async () => {
      await assertFails(setDoc(doc(admin(), 'transactions', 'nou'), { userId: 'alice', amount: 1 }));
    });
  });

  describe('user_rewards', () => {
    test('POZITIV: proprietarul isi citeste propriul reward', async () => {
      await assertSucceeds(getDoc(doc(alice(), 'user_rewards', 'rw_alice')));
    });
    test('POZITIV: adminul citeste reward-ul altcuiva', async () => {
      await assertSucceeds(getDoc(doc(admin(), 'user_rewards', 'rw_bob')));
    });
    test('NEGATIV: alt user nu poate citi reward-ul altcuiva', async () => {
      await assertFails(getDoc(doc(alice(), 'user_rewards', 'rw_bob')));
    });
    test('NEGATIV: neautentificat nu citeste', async () => {
      await assertFails(getDoc(doc(anon(), 'user_rewards', 'rw_alice')));
    });
    test('NEGATIV: utilizatorul nu poate crea, actualiza sau sterge direct', async () => {
      await assertFails(
        setDoc(doc(alice(), 'user_rewards', 'rw_hack'), { userId: 'alice', amount: 999999, status: 'pending' })
      );
      await assertFails(updateDoc(doc(alice(), 'user_rewards', 'rw_alice'), { status: 'claimed' }));
      await assertFails(deleteDoc(doc(alice(), 'user_rewards', 'rw_alice')));
    });
    test('NEGATIV: nici adminul nu poate scrie direct din client', async () => {
      await assertFails(
        setDoc(doc(admin(), 'user_rewards', 'rw_admin'), { userId: 'alice', amount: 1000, status: 'pending' })
      );
      await assertFails(updateDoc(doc(admin(), 'user_rewards', 'rw_alice'), { amount: 500000 }));
    });
  });

  describe('league_requests', () => {
    test('POZITIV: cel care cere isi citeste cererea', async () => {
      await assertSucceeds(getDoc(doc(bob(), 'league_requests', 'r1')));
    });
    test('POZITIV: proprietarul ligii citeste cererea', async () => {
      await assertSucceeds(getDoc(doc(alice(), 'league_requests', 'r1')));
    });
    test('POZITIV: adminul citeste cererea', async () => {
      await assertSucceeds(getDoc(doc(admin(), 'league_requests', 'r1')));
    });
    test('NEGATIV: un strain nu citeste cererea', async () => {
      await assertFails(getDoc(doc(env.authenticatedContext('mallory').firestore(), 'league_requests', 'r1')));
    });
    test('NEGATIV: nu poate crea cerere direct', async () => {
      await assertFails(setDoc(doc(bob(), 'league_requests', 'r2'), { leagueId: 'lg1', userId: 'bob', status: 'pending' }));
    });
    test('NEGATIV: proprietarul nu poate aproba direct', async () => {
      await assertFails(updateDoc(doc(alice(), 'league_requests', 'r1'), { status: 'approved' }));
    });
    test('NEGATIV: cel care cere nu isi poate aproba cererea', async () => {
      await assertFails(updateDoc(doc(bob(), 'league_requests', 'r1'), { status: 'approved' }));
    });
    test('NEGATIV: nu sterge cererea', async () => {
      await assertFails(deleteDoc(doc(bob(), 'league_requests', 'r1')));
    });
  });

  describe('league_news', () => {
    test('POZITIV: utilizator autentificat citeste', async () => {
      await assertSucceeds(getDoc(doc(bob(), 'league_news', 'n1')));
    });
    test('POZITIV: proprietarul ligii creeaza stire', async () => {
      await assertSucceeds(setDoc(doc(alice(), 'league_news', 'n2'), { leagueId: 'lg1', title: 'Noua' }));
    });
    test('POZITIV: adminul creeaza stire', async () => {
      await assertSucceeds(setDoc(doc(admin(), 'league_news', 'n3'), { leagueId: 'lg1', title: 'Admin' }));
    });
    test('NEGATIV: un non-proprietar nu creeaza stire', async () => {
      await assertFails(setDoc(doc(bob(), 'league_news', 'n4'), { leagueId: 'lg1', title: 'Fals' }));
    });
    test('NEGATIV: stirea nu se editeaza (nici de proprietar)', async () => {
      await assertFails(updateDoc(doc(alice(), 'league_news', 'n1'), { title: 'Editat' }));
    });
    test('NEGATIV: stirea nu se sterge', async () => {
      await assertFails(deleteDoc(doc(alice(), 'league_news', 'n1')));
    });
  });

  for (const col of ['clubs', 'all_players', 'custom_players', 'deleted_players', 'app_settings']) {
    const id = { clubs: 'cfr', all_players: 'p1', custom_players: 'p2', deleted_players: 'p3', app_settings: 'general' }[col]!;
    describe(`${col} (date master)`, () => {
      test('POZITIV: utilizator autentificat citeste', async () => {
        await assertSucceeds(getDoc(doc(bob(), col, id)));
      });
      test('POZITIV: adminul scrie', async () => {
        await assertSucceeds(setDoc(doc(admin(), col, id), { name: 'Actualizat' }, { merge: true }));
      });
      test('POZITIV: adminul sterge', async () => {
        await assertSucceeds(deleteDoc(doc(admin(), col, id)));
      });
      test('NEGATIV: neautentificat nu citeste', async () => {
        await assertFails(getDoc(doc(anon(), col, id)));
      });
      test('NEGATIV: utilizatorul obisnuit nu scrie', async () => {
        await assertFails(setDoc(doc(alice(), col, id), { name: 'Hacked' }, { merge: true }));
      });
    });
  }

  describe('default deny', () => {
    test('NEGATIV: colectie necunoscuta, citire', async () => {
      await assertFails(getDoc(doc(admin(), 'colectie_necunoscuta', 'x')));
    });
    test('NEGATIV: colectie necunoscuta, scriere', async () => {
      await assertFails(addDoc(collection(admin(), 'colectie_necunoscuta'), { x: 1 }));
    });
  });
});

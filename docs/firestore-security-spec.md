# Specificație securitate Firestore (SuperManager)

Stare: **țintă dorită**. Regulile și testele se scriu după acest document.
Ordinea de lucru: specificație → teste (pozitive + negative) → reguli.

## Principii
1. Clientul scrie **doar în propriul profil** (`users/{uid}`), și doar câmpurile de profil.
2. Datele critice se scriu **exclusiv prin Cloud Functions** (Admin SDK ocolește regulile): buget, membership, loturi, oferte și tranzacții, scoruri, membrii ligilor.
3. Datele master (cluburi, jucători, setări) pot fi scrise de un **admin** din client (`admins/{uid}` există). Pot fi mutate ulterior în funcții.
4. Totul ce nu e menționat este refuzat (default deny).
5. Starea de admin se stabilește doar din documentul `admins/{uid}`, scris din Firebase Console sau de o funcție, niciodată din client.

## Câmpurile din `users/{uid}`
| Grup | Câmpuri | Cine le scrie |
|---|---|---|
| Profil (client) | `id`, `email`, `name`, `teamName`, `avatar`, `favoriteClubId`, `createdAt` | Clientul, la creare. `email` și `createdAt` rămân fixe după creare. |
| Editabile după creare (client) | `name`, `teamName`, `avatar`, `favoriteClubId`, `shortlistPlayerIds` (`list`, max `100` elemente) | Clientul |
| Protejate (server) | `budget`, `membership`, `starterPackClaimed`, `leagueId`, `leagueName`, `leagueCode`, `leagueStatus`, `fanCoins`, `checkinsCount`, `squadPlayerIds`, `dailyStreakCount`, `lastDailyRewardDate`, `completedTransfersCount` | Doar Cloud Functions. La creare, buget inițial (50.000.000), `membership: 'gratuit'` și `starterPackClaimed: false` sunt setate de o funcție, nu de client. |

Orice câmp care nu e în tabel este **refuzat** la creare și actualizare (`hasOnly`).

## Matricea colecție → acces
Legendă: **O** = proprietar, **S** = orice utilizator autentificat, **A** = admin, **F** = doar Cloud Functions (clientul e refuzat, inclusiv adminul), **–** = refuzat.

| Colecție | Citire | Creare | Actualizare | Ștergere | Note |
|---|---|---|---|---|---|
| `users/{uid}` | O, A | O (doar câmpuri de profil) | O (doar `name`, `teamName`, `avatar`, `favoriteClubId`, `shortlistPlayerIds` max 100) | F | Profilurile publice pentru clasamente sunt în `league_members`. |
| `admins/{uid}` | O (doar propriul document) | – | – | – | Se scrie din Console sau de o funcție. |
| `transfer_market/{id}` | S | F | F | F | Listări publice (fără oferte secrete ale managerilor). |
| `market_bids/{bidId}` | O (`bidderId == uid`), vânzător (`sellerId == uid`), A | F | F | F | Oferte secrete (sealed-bid) per ofertant și listare. |
| `transactions/{id}` | O (`userId == uid`), A | F | F | F | |
| `user_rewards/{rewardId}` | O (`userId == uid`), A | F | F | F | Reward-uri zilnice, final de etapă și milestone-uri; revendicare atomică server-side. |
| `gameweek_rewards_awarded/{gwId}` | – | F | F | F | Document intern server-side (lock unic per etapă pentru reward-urile de final de etapă). |
| `squads/{uid}` | S | F | F | F | Loturile. Colecție nouă, înlocuiește `localStorage`. Citirea e publică pentru S, pentru că clasamentul arată loturile. |
| `leagues/{id}` | S | F | F | F | |
| `leagues/{id}/owned_players/{playerId}` | S | F | F | F | Registrul unic de proprietate al jucătorilor per ligă. |
| `league_members/{id}` | S | F | F | F | |
| `league_requests/{id}` | cel care cere (`userId`), proprietarul ligii, A | F | F | F | |
| `league_news/{id}` | S | proprietarul ligii, A | – | – | Știrile nu se editează. |
| `clubs`, `all_players`, `custom_players`, `deleted_players`, `app_settings` | S | A | A | A | Date master. |
| `live_matches`, `gameweek_scores`, `finalized_matches`, `fixture_player_stats`, `gameweek_results/**`, `gameweek_lineups/**` | S | F | F | F | Scorurile și copiile înghețate ale primului 11 per etapă. |
| orice altceva | – | – | – | – | Default deny. |

## Decizii asumate (de confirmat)
1. **Registrarea** devine în două etape: clientul creează profilul de bază, apoi o funcție inițializează bugetul și membership-ul. Până atunci, `users/{uid}` fără buget este normal.
2. **`email`** nu se schimbă din client după creare. Schimbarea de email trece printr-o funcție, pentru că afectează și Authentication.
3. **Ștergerea contului** (`users`) se face doar printr-o funcție.
4. **Citirea `squads`** e publică pentru utilizatori autentificați, ca să se vadă loturile în clasament. Dacă vrei loturi private, citirea se restrânge la liga comună, dar necesită `league_members` la fiecare citire.
5. Colecțiile din matrice care apar în cod, dar nu aveau reguli explicite, rămân refuzate până la o decizie.

## Consecințe pentru clientul actual
Cu aceste reguli, scrierile directe din `src/services/firebase/*` spre `transfer_market`, `leagues`, `league_requests`, `live_matches`, `gameweek_scores`, `finalized_matches` și câmpurile protejate din `users` vor primi `permission-denied`. Lista exactă se obține din smoke test și devine backlog-ul Cloud Functions.

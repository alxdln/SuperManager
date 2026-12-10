// Porneste emulatoarele Firebase (Auth + Firestore + Functions) si aplicatia intr-o singura comanda.
// Datele (utilizatori Auth + Firestore) se salveaza LOCAL in ./emulator-data la oprire (Ctrl+C)
// si se reincarca automat la urmatoarea pornire. Nu se scrie nimic in proiectul Firebase real.
import { existsSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { getJavaEnv } from './lib/java-env.mjs';

const dataDir = 'emulator-data';
const hasSavedData = existsSync(`${dataDir}/firebase-export-metadata.json`);
const env = getJavaEnv('dev:all');

console.info('[dev:all] Se compileaza Cloud Functions (functions/)...');
const buildResult = spawnSync('npm --prefix functions run build', { stdio: 'inherit', shell: true, env });
if (buildResult.status !== 0) {
  console.error('[dev:all] Eroare la compilarea Cloud Functions.');
  process.exit(buildResult.status ?? 1);
}

console.info(
  hasSavedData
    ? `[dev:all] Se incarca datele salvate din ./${dataDir}`
    : `[dev:all] Prima pornire: nu exista date salvate. Se vor salva in ./${dataDir} la oprire.`
);

const importFlag = hasSavedData ? ` --import=${dataDir}` : '';
const command =
  `firebase emulators:exec --only auth,firestore,functions --project dev${importFlag} ` +
  `--export-on-exit=${dataDir} "npm run dev:emulators"`;

const child = spawn(command, { stdio: 'inherit', shell: true, env });
child.on('exit', (code) => process.exit(code ?? 0));

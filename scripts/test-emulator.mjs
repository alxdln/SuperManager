// Ruleaza testele de pe emulator IZOLAT: porturi separate (firebase.test.json), fara persistenta,
// astfel incat sa nu se ciocneasca cu `npm run dev:all` si sa nu murdareasca datele salvate.
import { spawn, spawnSync } from 'node:child_process';
import { getJavaEnv } from './lib/java-env.mjs';

const env = getJavaEnv('test:emulator');

console.info('[test:emulator] Se compileaza Cloud Functions (functions/)...');
const buildResult = spawnSync('npm --prefix functions run build', { stdio: 'inherit', shell: true, env });
if (buildResult.status !== 0) {
  console.error('[test:emulator] Eroare la compilarea Cloud Functions.');
  process.exit(buildResult.status ?? 1);
}

const command =
  'firebase emulators:exec --config firebase.test.json --only auth,firestore,functions --project demo-supermanager-test ' +
  '"node --import tsx --test --test-concurrency=1 tests/emulator/firestore.rules.test.ts tests/emulator/rules.emulator.test.ts tests/emulator/functions.emulator.test.ts"';

const child = spawn(command, { stdio: 'inherit', shell: true, env });
child.on('exit', (code) => process.exit(code ?? 0));

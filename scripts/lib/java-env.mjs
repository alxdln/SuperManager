// Asigura ca Java (necesar emulatorului Firestore) este disponibil. Daca nu e in PATH,
// cauta un JDK instalat pe Windows si intoarce un `env` cu JAVA_HOME si PATH setate.
import { existsSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

function javaInPath() {
  return spawnSync('java -version', { shell: true, stdio: 'ignore' }).status === 0;
}

function findWindowsJdk() {
  const roots = [
    'C:\\Program Files\\Eclipse Adoptium',
    'C:\\Program Files\\Java',
    'C:\\Program Files\\Microsoft',
  ];
  for (const root of roots) {
    if (!existsSync(root)) continue;
    const jdks = readdirSync(root)
      .filter((name) => /jdk/i.test(name) && existsSync(path.join(root, name, 'bin', 'java.exe')))
      .sort()
      .reverse();
    if (jdks.length > 0) return path.join(root, jdks[0]);
  }
  return null;
}

export function getJavaEnv(tag) {
  const env = { ...process.env };
  const currentPath = env.Path ?? env.PATH ?? '';
  delete env.PATH;
  env.Path = currentPath;

  // Pe Windows, daca fnm este instalat cu Node 24 LTS default, il punem primul in PATH
  // pentru ca emulatoarele Firebase (inclusiv Cloud Functions) sa ruleze pe Node 24 LTS.
  if (process.platform === 'win32' && process.env.APPDATA) {
    const fnmDefault = path.join(process.env.APPDATA, 'fnm', 'aliases', 'default');
    if (existsSync(path.join(fnmDefault, 'node.exe'))) {
      env.Path = `${fnmDefault}${path.delimiter}${env.Path}`;
    }
  }
  if (javaInPath()) {
    env.PATH = env.Path;
    return env;
  }

  const jdkHome = process.platform === 'win32' ? findWindowsJdk() : null;
  if (!jdkHome) {
    console.error(
      `[${tag}] EROARE: Java nu a fost gasit. Emulatorul Firestore are nevoie de JDK 21+.\n` +
        '          Instaleaza-l cu: winget install EclipseAdoptium.Temurin.21.JDK\n' +
        '          apoi redeschide terminalul.'
    );
    process.exit(1);
  }
  env.JAVA_HOME = jdkHome;
  env.Path = `${path.join(jdkHome, 'bin')}${path.delimiter}${env.Path}`;
  env.PATH = env.Path;
  console.info(`[${tag}] Java gasit in ${jdkHome} (nu era in PATH).`);
  return env;
}

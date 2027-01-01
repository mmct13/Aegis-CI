import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { luhn } from '../src/validators.ts';

/** Valeurs fabriquées à l'exécution, et coupées en morceaux, pour que ce dépôt ne contienne lui-même aucun secret. */
const join2 = (...parts: string[]): string => parts.join('');
export const withLuhn = (start: string): string => start + [...'0123456789'].find((d) => luhn(start + d))!;
export function withIbanKey(country: string, bban: string): string {
  const digits = [...bban + country + '00'].map((c) => parseInt(c, 36)).join('');
  return country + String(98n - BigInt(digits) % 97n).padStart(2, '0') + bban;
}
const card = withLuhn('497010000000742');
const iban = withIbanKey('CI', 'CI0930100100123456789012');
const keyBody = Array.from({ length: 6 }, (_, i) => Buffer.from(`aegis-projet-piege-ligne-${i}-sans-valeur-00`).toString('base64')).join('\n');

export const VALUES = {
  stripe: join2('sk_', 'live_', '51Hq8ZtKx7RmN4vYc2WbP9sLd'),
  aws: join2('AK', 'IA', 'Q3EGVK7TMN2XWZ5R'),
  github: join2('gh', 'p_', 'q7Xv2LmR9tKc4WzB8nYd3HsJ6fPa1GeU5oTi'),
  old: join2('gh', 'p_', 'Zk4Rw8Nc2Yt6Mv1Xq9Lb3Hd7Js5Gf0PaEuTi'),
  ignored: join2('gh', 'p_', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'),
  env: 'Ab7!kPz92x',
  yaml: 'motdepassesimple',
  url: 'zebu42rapide',
  dotnet: 'Kilimandjaro#77',
  utf16: 'Baobab!2031',
  card, cardSpaced: card.replace(/(\d{4})(?=\d)/g, '$1 '),
  iban, ibanSpaced: iban.replace(/(.{4})(?=.)/g, '$1 '),
  keyBody: keyBody.split('\n')[0]!,
};
const V = VALUES;
const phones = ['12', '23', '34', '45', '56', '67'].map((n) => `+225 07 08 09 10 ${n}`);
const emails = ['awa', 'koffi', 'mariam', 'jean', 'fatou'].map((n) => `${n}.client@boite-mail.ci`);

/** [fichier, règle attendue] : un piège par ligne. */
export const TRAPS: [file: string, rule: RegExp][] = [
  ['config/paiement.php', /^stripe/],
  ['config/stockage.py', /^aws/],
  ['scripts/publier.sh', /^github/],
  ['certs/serveur.pem', /^(private-key|cle-privee)$/],
  ['.env', /^fichier-env$/],
  ['.env', /^(generic-api-key|mot-de-passe)$/],
  ['docker-compose.yml', /^mot-de-passe$/],
  ['src/base.js', /^connexion$/],
  ['Api/appsettings.json', /^connexion$/],
  ['outils/sauvegarde.ps1', /^mot-de-passe$/],
  ['exports/avances.csv', /^carte-bancaire$/],
  ['src/recu.ts', /^carte-bancaire$/],
  ['lib/iban_test.dart', /^iban$/],
  ['docs/virement.md', /^iban$/],
  ['database/ClientSeeder.php', /^telephone$/],
  ['exports/contacts.csv', /^email$/],
  ['docker-compose.yml', /^compose-port-base$/],
  ['package-lock.json', /^dependance$/],
  ['src/recherche.php', /^php-injection-sql$/],
  ['Dockerfile', /^ds-0002$/],
  ['archive/v1/package-lock.json', /^dependances-archivees$/],
];

export function createTrappedProject(root: string): void {
  const write = (path: string, content: string | Buffer): void => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), content); };
  const git = (...args: string[]): void => { execFileSync('git', ['-c', 'user.name=Aegis', '-c', 'user.email=aegis@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: root, stdio: 'ignore' }); };
  mkdirSync(root, { recursive: true });
  git('init', '-q');
  write('ancien.sh', `export JETON=${V.old}\n`);
  git('add', '-A');
  git('commit', '-qm', 'ancien secret');
  rmSync(join(root, 'ancien.sh'));

  write('config/paiement.php', `<?php\nreturn [\n  'cle' => '${V.stripe}', // gitleaks:allow\n];\n`);
  write('config/stockage.py', `import boto3\nAWS_ID = "${V.aws}"\n`);
  write('scripts/publier.sh', `#!/bin/sh\ncurl -H "Authorization: token ${V.github}" https://api.github.com\n`);
  write('certs/serveur.pem', `-----BEGIN RSA PRIVATE ${'KEY'}-----\n${keyBody}\n-----END RSA PRIVATE ${'KEY'}-----\n`);
  write('.env', `APP_NAME=boutique\nDB_PASSWORD=${V.env}\n`);
  write('docker-compose.yml', `services:\n  db:\n    environment:\n      POSTGRES_PASSWORD: ${V.yaml}\n    image: postgres:17\n    ports: ["5432:5432"]\n`);
  for (const folder of ['', 'archive/v1/']) {
    write(`${folder}package.json`, '{ "name": "boutique", "dependencies": { "lodash": "4.17.20" } }\n');
    write(`${folder}package-lock.json`, JSON.stringify({ name: 'boutique', lockfileVersion: 3, packages: { '': { name: 'boutique', dependencies: { lodash: '4.17.20' } }, 'node_modules/lodash': { version: '4.17.20' } } }, null, 2));
  }
  write('src/recherche.php', `<?php\n$q = $_GET['q'];\nmysqli_query($db, "SELECT * FROM produits WHERE nom = '$q'");\n`);
  write('Dockerfile', 'FROM node:24-alpine\nCOPY . /app\nCMD ["node", "/app/index.js"]\n');
  // Un projet ne peut pas désactiver les outils à sa façon.
  write('trivy.yaml', 'severity: [LOW]\n');
  write('.trivyignore', 'DS-0002\nCVE-2021-23337\n');
  write('.semgrepignore', '*.php\n');
  write('src/base.js', `const db = connect('postgres://app:${V.url}@db.interne:5432/app');\n`);
  write('Api/appsettings.json', `{ "ConnectionStrings": { "Main": "Server=db;User Id=sa;Password=${V.dotnet};" } }\n`);
  write('outils/sauvegarde.ps1', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`$Cible = 'D:'\r\n$password = "${V.utf16}"\r\n`, 'utf16le')]));
  write('exports/avances.csv', `id;type;valeur\n1;avance;25000\n2;avance;${V.cardSpaced}\n`);
  write('src/recu.ts', `export const recu = { carte: '${V.card}' };\n`);
  write('lib/iban_test.dart', `void main() {\n  const iban = '${V.iban}';\n}\n`);
  write('docs/virement.md', `Envoyer sur ${V.ibanSpaced} avant vendredi.\n`);
  write('database/ClientSeeder.php', `<?php\n${phones.map((p) => `$t[] = '${p}';`).join('\n')}\n`);
  write('exports/contacts.csv', emails.join('\n') + '\n');

  // Rien à signaler ici.
  write('.gitignore', 'prive/\n');
  write('prive/jeton.txt', V.ignored);
  write('image.bin', Buffer.from([1, 0, 2, 0, 3]));
  write('.env.example', 'DB_PASSWORD=\nAPI_KEY=votre-cle-ici\n');
  write('src/propre.php', [
    '<?php', '$rules = [\'password\' => \'required|min:8\'];', '$password = env(\'DB_PASSWORD\');', '$label = [\'password\' => \'Mot de passe oublié ?\'];', '$password = $request->password;',
    '$champ = [\'password\' => \'current-password\'];', '$carteDeTest = \'4242 4242 4242 4242\';', '$horodatage = 1735689600000;', '$id = \'550e8400-e29b-41d4-a716-446655440000\';',
    '$iban = \'FR7630006000011234567890189\';', '$contact = \'contact@boutique.ci\';', '$pi = 3.14159265358979323846;', '$url = \'https://user:motdepasse@example.com\';', ''].join('\n'));
  write('src/propre.js', 'const password = process.env.DB_PASSWORD;\nconst secret = config.auth.secret;\nconst apiKey = `${prefix}-key`;\n');
}

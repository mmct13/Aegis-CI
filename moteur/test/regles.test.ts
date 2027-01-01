import assert from 'node:assert/strict';
import { test } from 'node:test';
import { maskSecret } from '../src/mask.ts';
import { isPlaceholder, scanFile } from '../src/rules.ts';
import { gradeOf } from '../src/scan.ts';
import { isCard, isIban, luhn } from '../src/validators.ts';
import { withIbanKey, withLuhn } from './projet-piege.ts';

const all = { cartes: true, iban: true, telephones: true, emails: true };
const rules = (text: string, path = 'a.txt'): string[] => scanFile({ path, text }, all, null).map((f) => f.rule);

test('Luhn et cartes', () => {
  assert.ok(luhn('49927398716'));
  assert.ok(!luhn('49927398717'));
  assert.ok(isCard(withLuhn('497010000000742')));
  assert.ok(!isCard('4242424242424242'), 'carte de test publique');
  assert.ok(!isCard(withLuhn('173568960000')), 'horodatage');
});

test('IBAN de la zone UEMOA et d\'Europe', () => {
  for (const [country, bban] of [['CI', 'CI0930100100123456789012'], ['SN', 'SN0100100100123456789012'], ['FR', '20041010050500013M02607']] as const) {
    const iban = withIbanKey(country, bban);
    assert.ok(isIban(iban), iban);
    assert.ok(!isIban(iban.slice(0, -1) + (iban.endsWith('1') ? '2' : '1')));
    assert.deepEqual(rules(`compte ${iban.replace(/(.{4})(?=.)/g, '$1 ')} BIC ABCD`), ['iban']);
  }
});

test('téléphones : formats ivoiriens, et pas n\'importe quelle suite de chiffres', () => {
  for (const ok of ['+225 07 08 09 10 11', '+2250708091011', '00225-05-08-09-10-11', '+33 6 12 34 56 78', '+221 77 123 45 67']) assert.deepEqual(rules(ok), ['telephone'], ok);
  for (const no of ['+225 99 08 09 10 11', '12+2250708091011', '+22507080910111', '0708091011']) assert.deepEqual(rules(no), [], no);
});

test('mots de passe : vrais contre exemples', () => {
  for (const ok of ['password = "Tr0ub4dor"', '"db_password": "azerty123"', "mot_de_passe => 'S3same!'"]) assert.deepEqual(rules(ok), ['mot-de-passe'], ok);
  for (const no of ['password = "${DB}"', 'password: "required"', 'const password = getPassword()', 'password = "<à remplir>"', 'type="password" name="motdepasse"']) assert.deepEqual(rules(no), [], no);
  assert.ok(isPlaceholder('DB_PASSWORD'));
});

test('mots de passe par défaut et de développement', () => {
  const see = (text: string, path: string): string[] => scanFile({ path, text }, all, null).map((f) => `${f.rule} ${f.severity}`);
  assert.deepEqual(see('POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:-baobab}', 'docker-compose.yml'), ['mot-de-passe-par-defaut important']);
  assert.deepEqual(see('POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:?à définir dans .env}', 'docker-compose.yml'), []);
  assert.deepEqual(see('ADMIN_MOT_DE_PASSE: ${ADMIN_MOT_DE_PASSE:-}', 'docker-compose.yml'), []);
  assert.deepEqual(see('POSTGRES_PASSWORD: baobab', 'docker-compose.dev.yml'), ['mot-de-passe mineur']);
  assert.deepEqual(see('POSTGRES_PASSWORD: baobab', 'docker-compose.yml'), ['mot-de-passe important']);
  assert.deepEqual(see('u = "postgres://app:app@127.0.0.1:5433/app"', 'src/db.ts'), ['connexion mineur']);
  assert.deepEqual(see('u = "postgres://app:app@db.interne/app"', 'src/db.ts'), ['connexion important']);
  assert.deepEqual(see('u = "postgres://app:X9k2-vrai@127.0.0.1/app"', 'tests/db.ts'), ['connexion important']);
  assert.deepEqual(see('const MOT_DE_PASSE_DEMO = "demo-2026";', 'src/demo.ts'), ['mot-de-passe mineur']);
  assert.deepEqual(see('const MOT_DE_PASSE_DEMO = "soleil";', 'src/demo.ts'), ['mot-de-passe mineur']);
  assert.deepEqual(see('const ADMIN_PASSWORD = "soleil";', 'src/admin.ts'), ['mot-de-passe important']);
  assert.deepEqual(see('const FORGOT_PASSWORD = "oublie"; const t = { PASSWORD: "Oublié" };', 'src/actions.ts'), [], 'libellé accentué');
  assert.deepEqual(see('const FORGOT_PASSWORD = "oublie"; const t = { PASSWORD: "libelle" };', 'src/actions.ts'), []);
});

test('clé privée : vraie clé, mais pas la simple mention de son en-tête', () => {
  const head = (kind: string): string => `-----BEGIN ${kind}PRIVATE ${'KEY'}-----`;
  for (const kind of ['', 'RSA ', 'OPENSSH ', 'EC ', 'ENCRYPTED ']) assert.deepEqual(rules(`${head(kind)}\n${'QUJD'.repeat(16)}\n`), ['cle-privee'], kind);
  assert.deepEqual(rules(`if (texte.includes("${head('RSA ')}")) {}`), []);
});

test('masquage et note', () => {
  assert.equal(maskSecret('ghp_' + 'abcdef'), 'ghp_••••••••');
  assert.equal(maskSecret('S3same!'), '••••••••');
  const g = (...s: ('urgent' | 'important' | 'mineur')[]): string => gradeOf(s.map((severity) => ({ severity })));
  assert.deepEqual([g(), g('mineur'), g('important', 'important'), g('urgent'), g('urgent', 'urgent', 'urgent')], ['A', 'B', 'C', 'D', 'E']);
});

test('une très longue ligne ne bloque pas l\'analyse', () => {
  const begin = Date.now();
  for (const text of ['a'.repeat(1_000_000), '1 '.repeat(500_000), 'password'.repeat(125_000), 'AB12 '.repeat(200_000), 'a.'.repeat(500_000), 'a://b'.repeat(200_000), 'Server='.repeat(140_000)]) scanFile({ path: 'x.js', text }, all, null);
  assert.ok(Date.now() - begin < 10_000, `${Date.now() - begin} ms`);
});

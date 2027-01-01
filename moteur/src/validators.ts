/** Algorithme de Luhn, utilisé par les numéros de carte. */
export function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = digits.charCodeAt(digits.length - 1 - i) - 48;
    if (i % 2) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}

/** Cartes de test publiées par les prestataires de paiement : elles n'appartiennent à personne. */
const TEST_CARDS = new Set(['4242424242424242', '4000056655665556', '4111111111111111', '4012888888881881', '4222222222222', '5555555555554444', '2223003122003222',
  '5200828282828210', '5105105105105100', '378282246310005', '371449635398431', '6011111111111117', '6011000990139424', '3530111333300000']);

export function isCard(digits: string): boolean {
  const n = digits.length;
  const brand =
    (/^4/.test(digits) && (n === 13 || n === 16 || n === 19)) ||
    (/^(5[1-5]|222[1-9]|22[3-9]|2[3-6]|27[01]|2720)/.test(digits) && n === 16) ||
    (/^3[47]/.test(digits) && n === 15) ||
    (/^(6011|65|64[4-9]|35(2[89]|[3-8]))/.test(digits) && n === 16);
  return brand && !/^(\d)\1+$/.test(digits.slice(1)) && !TEST_CARDS.has(digits) && luhn(digits);
}

/** Longueur officielle d'un IBAN par pays. Inclut les huit pays de l'UEMOA. */
const IBAN_LENGTH: Record<string, number> = {
  BJ: 28, BF: 28, CI: 28, GW: 25, ML: 28, NE: 28, SN: 28, TG: 28, CM: 27, GA: 27, CG: 27, MA: 28, TN: 24, DZ: 26, MR: 27,
  FR: 27, MC: 27, BE: 16, LU: 20, CH: 21, DE: 22, ES: 24, IT: 27, PT: 25, NL: 18, GB: 22, IE: 22, AT: 20, PL: 28, SE: 24, DK: 18, NO: 15, FI: 18, GR: 27, RO: 24,
  CZ: 24, HU: 28, BG: 22, HR: 21, TR: 26, AE: 23, SA: 24, LB: 28, EG: 29,
};
const EXAMPLE_IBANS = new Set(['FR1420041010050500013M02606', 'FR7630006000011234567890189', 'DE89370400440532013000', 'GB29NWBK60161331926819', 'GB82WEST12345698765432', 'BE68539007547034', 'NL91ABNA0417164300', 'ES9121000418450200051332', 'CH9300762011623852957']);

export function isIban(iban: string): boolean {
  if (iban.length !== IBAN_LENGTH[iban.slice(0, 2)] || EXAMPLE_IBANS.has(iban)) return false;
  let rest = 0;
  for (const c of iban.slice(4) + iban.slice(0, 4)) {
    const v = parseInt(c, 36);
    rest = (rest * (v > 9 ? 100 : 10) + v) % 97;
  }
  return rest === 1;
}

export const ibanLength = (country: string): number | undefined => IBAN_LENGTH[country];

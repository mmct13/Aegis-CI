import type { RawFinding } from './types.ts';

const REVOKE = 'S\'il a déjà été envoyé sur GitHub ou partagé, considère-le comme connu : l\'effacer du code ne suffit pas.';
const ADVICE: Record<string, { why: string; fix: string[] }> = {
  'fichier-env': {
    why: 'Le fichier .env contient les réglages privés du projet. Toute personne qui a accès au dépôt peut les lire.',
    fix: ['Ajoute .env au fichier .gitignore.', 'S\'il est déjà suivi, lance : git rm --cached <fichier>.', 'Change les mots de passe et les clés qu\'il contient.'],
  },
  'cle-privee': {
    why: `Une clé privée permet de se faire passer pour toi ou pour ton serveur. ${REVOKE}`,
    fix: ['Crée une nouvelle paire de clés et retire l\'ancienne de tes serveurs.', 'Sors le fichier du projet et ajoute-le à .gitignore.'],
  },
  'mot-de-passe-par-defaut': {
    why: 'Si le réglage est oublié au moment de l\'installation, le service démarre quand même avec ce mot de passe, lisible dans le code.',
    fix: ['Remplace la valeur par défaut par un message d\'erreur : ${NOM:?à définir dans .env}.', 'Écris un vrai mot de passe dans .env.', 'Attention : changer ce réglage ne change pas le mot de passe d\'une base déjà créée, il faut aussi le modifier dans la base.'],
  },
  'carte-bancaire': {
    why: 'Ce numéro passe le contrôle utilisé par les cartes bancaires. Un vrai numéro de carte ne doit jamais se trouver dans du code.',
    fix: ['Retire le numéro, ou remplace-le par une carte de test de ton prestataire de paiement.', 'Nettoie l\'historique Git si le fichier a déjà été enregistré.', 'Si la carte est réelle, préviens son propriétaire.'],
  },
  iban: {
    why: 'Ce numéro passe le contrôle officiel des IBAN. Il peut donc appartenir à un vrai compte.',
    fix: ['Vérifie d\'où vient ce numéro.', 'Remplace-le par un IBAN d\'exemple volontairement invalide.'],
  },
  telephone: {
    why: 'Un numéro de téléphone est une donnée personnelle. S\'il est réel, il est visible par tous ceux qui ont accès au code.',
    fix: ['Vérifie d\'où vient ce numéro.', 'Remplace-le par un numéro inventé.', 'S\'il est public ou déjà inventé, ignore ce problème en donnant la raison.'],
  },
  email: {
    why: 'Plusieurs adresses e-mail réunies dans un fichier ressemblent à une liste de contacts, donc à des données personnelles.',
    fix: ['Vérifie si ces adresses sont réelles.', 'Remplace-les par des adresses en @example.com.'],
  },
};
const SECRET = {
  why: `Toute personne qui voit ce code peut utiliser cet accès. ${REVOKE}`,
  fix: ['Désactive cet accès chez le service concerné et crée-en un nouveau.', 'Place la nouvelle valeur dans un fichier .env, listé dans .gitignore.', 'Dans le code, lis cette valeur depuis l\'environnement.'],
};

export function advise(finding: RawFinding): { why: string; fix: string[] } {
  if (finding.why && finding.fix) return { why: finding.why, fix: finding.fix };
  const advice = ADVICE[finding.rule] ?? SECRET;
  return finding.commit
    ? { why: `Ce secret n'est plus dans les fichiers actuels, mais l'historique Git le contient toujours. ${SECRET.why}`, fix: [SECRET.fix[0]!, 'Une fois l\'accès désactivé, nettoyer l\'historique est facultatif.'] }
    : advice;
}

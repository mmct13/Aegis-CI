# Application d'Aegis

Montre la sécurité de tous tes projets, avec ce qu'il faut corriger en premier. Elle utilise le moteur du dossier `moteur/`.

Il faut Node.js 24 ou plus récent, et Git.

```bash
(cd ../moteur && npm install)
npm install
npm start          # construit puis ouvre l'application
npm run build && npm test
```

- Le tout premier lancement télécharge Electron. Les outils d'analyse s'installent ensuite depuis l'accueil.
- La liste des projets et les derniers résultats sont gardés dans `~/.aegis/application/projets.json`. Les valeurs sensibles y sont masquées.
- Ton code n'est jamais modifié. Aegis écrit dans un projet seulement quand tu le demandes : ta raison d'ignorer un problème dans `aegis.yaml`, la protection dans `.git/hooks/pre-commit`, et le contrôle GitHub dans `.github/workflows/aegis.yml`.
- La protection des commits utilise une copie du moteur, dans `~/.aegis/garde`. Elle marche même quand l'application est fermée, mais demande Node.js.
- « Ajouter à GitHub » reste grisé tant que le dernier commit du moteur n'est pas sur GitHub.
- La fenêtre n'a aucun accès à Internet. Seuls les outils et la liste des failles sont téléchargés, quand tu le demandes.

| Fichier | Rôle |
|---|---|
| `src/main.ts` | Ouvre la fenêtre, garde la liste des projets, lance les analyses une par une |
| `src/worker.ts` | Fait tourner le moteur à part, pour que la fenêtre ne se fige pas |
| `src/store.ts` | Enregistre les résultats et repère ce qui a été corrigé |
| `src/ui/` | Les écrans |

`npm test` pilote la vraie application avec les vrais outils. Pour garder des photos des écrans, donne un dossier dans `AEGIS_PHOTOS`.

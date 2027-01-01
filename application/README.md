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
- Tes projets sont seulement lus. Une exception : « Ignorer ce problème » écrit ta raison dans le fichier `aegis.yaml` du projet.
- La fenêtre n'a aucun accès à Internet. Seuls les outils et la liste des failles sont téléchargés, quand tu le demandes.

| Fichier | Rôle |
|---|---|
| `src/main.ts` | Ouvre la fenêtre, garde la liste des projets, lance les analyses une par une |
| `src/worker.ts` | Fait tourner le moteur à part, pour que la fenêtre ne se fige pas |
| `src/store.ts` | Enregistre les résultats et repère ce qui a été corrigé |
| `src/ui/` | Les écrans |

`npm test` pilote la vraie application avec les vrais outils. Pour garder des photos des écrans, donne un dossier dans `AEGIS_PHOTOS`.

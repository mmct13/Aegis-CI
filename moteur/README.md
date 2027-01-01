# Moteur d'Aegis

Trouve ce qui est dangereux dans un projet et explique comment le corriger. Ton code reste sur ton ordinateur. L'application de bureau (dossier `application/`) utilise ce même moteur.

Il faut Node.js 24 ou plus récent, et Git.

```bash
npm install
npm run aegis -- outils installer   # une seule fois : 265 Mo à télécharger sous Windows, 2,3 Go sur le disque
npm run aegis -- outils actualiser  # met à jour la liste des failles connues (160 Mo)
npm run aegis -- scan ../mon-projet --details
npm run demo                        # analyse un projet piégé exprès
npm test
```

## Ce qui est vérifié

| Vérification | Contenu |
|---|---|
| Secrets | Règles de Gitleaks, mots de passe écrits en clair, connexions aux bases, clés privées, fichiers `.env` mal protégés. Avec `--historique`, les anciens commits aussi. |
| Données sensibles | Cartes bancaires (Luhn), IBAN (clé officielle, UEMOA comprise), téléphones avec indicatif, listes d'e-mails. |
| Dépendances | Failles publiques des bibliothèques, avec la version à installer (Trivy). Il faut un fichier de versions exactes, comme `package-lock.json` ou `composer.lock`. |
| Code | Injections SQL, commandes, pages piégées, fichiers choisis par le visiteur, mots de passe mal protégés… en JavaScript, TypeScript, PHP et Python. Les règles sont dans `regles/`, le moteur est Opengrep. |
| Docker | Droits trop larges, secrets dans l'image, base ouverte au réseau. `Dockerfile` et fichiers compose. |

- Les outils ont une version et une empreinte fixées. Un téléchargement coupé reprend où il s'est arrêté.
- Seuls les outils et la liste des failles sont téléchargés. Rien sur tes projets n'est envoyé.

- Les valeurs trouvées sont toujours masquées, y compris en JSON.
- Une vérification qui n'a pas pu se faire est « incomplète », et la commande renvoie 2, jamais 0.
- Dans un dépôt Git, les fichiers listés dans `.gitignore` ne sont pas analysés.

Limites connues : les bibliothèques qui servent seulement au développement ne sont pas vérifiées. Le code écrit dans un autre langage (Dart, Java, Vue…) est annoncé comme non vérifié. Les règles de code suivent une donnée à l'intérieur d'un même fichier seulement : un résultat vide ne prouve pas que le code est sans faille. Dans un dossier `archive`, les problèmes de dépendances, de code et de Docker sont « mineurs ».

Les numéros de téléphone sans indicatif (`07 08 …`) ne sont pas signalés, car ils ressemblent trop à d'autres nombres. Les e-mails ne le sont qu'à partir de trois dans un fichier. Les cartes de test et les IBAN d'exemple publics sont ignorés. Le contenu des fichiers binaires (Excel, PDF, archives) n'est pas lu.

## Protéger les commits

```bash
npm run aegis -- proteger ../mon-projet            # ou la page Protection de l'application
npm run aegis -- proteger ../mon-projet --retirer
```

- Seuls les problèmes **ajoutés** par le commit le bloquent, à partir du seuil choisi. Les anciens ne gênent pas.
- C'est le contenu préparé avec `git add` qui est vérifié. Compte 2 à 3 secondes par commit.
- Si Aegis tombe en panne, le commit passe et un message dit qu'il n'a **pas** été vérifié. `git commit --no-verify` saute aussi la vérification : le contrôle GitHub sert de second filet.
- Un hook `pre-commit` déjà présent continue de tourner avant Aegis. Avec husky ou un autre gestionnaire, il faut ajouter la commande soi-même.

## Contrôle GitHub

L'action se trouve dans `action.yml`, à la racine du dépôt. Elle analyse tout le projet, montre les problèmes à côté du code et échoue à partir du seuil. Une vérification faite en partie seulement donne un avertissement ; une vérification qui n'a pas pu tourner fait échouer le contrôle.

```yaml
- uses: mmct13/Aegis-CI@<empreinte du commit>   # l'application l'écrit pour toi
```

## Réglages : `aegis.yaml`, à la racine du projet analysé

```yaml
seuil: urgent            # urgent, important ou mineur : ce qui fait échouer la commande
donnees:
  emails: false          # cartes, iban, telephones, emails
exclure:
  - "docs/**"
ignorer:
  - id: 3fa9c1d2e4       # affiché à côté de chaque problème
    raison: numéro inventé
```

Une même valeur présente à plusieurs endroits forme un seul problème. Un mot de passe banal dans un test ou pour une base locale est « mineur ». L'ignorer ne le cache pas s'il apparaît ensuite dans un endroit plus grave.

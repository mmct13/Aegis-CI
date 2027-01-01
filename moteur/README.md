# Moteur d'Aegis

Trouve les secrets et les données sensibles oubliés dans un projet, sans rien envoyer en ligne. L'interface graphique utilisera ce même moteur.

Il faut Node.js 24 ou plus récent, et Git.

```bash
npm install
npm run aegis -- outils installer   # télécharge Gitleaks (8 Mo, version et empreinte fixées)
npm run aegis -- scan ../mon-projet --details
npm run demo                        # analyse un projet piégé exprès
npm test
```

## Ce qui est vérifié

| Vérification | Contenu |
|---|---|
| Secrets | Règles de Gitleaks, mots de passe écrits en clair, connexions aux bases, clés privées, fichiers `.env` mal protégés. Avec `--historique`, les anciens commits aussi. |
| Données sensibles | Cartes bancaires (Luhn), IBAN (clé officielle, UEMOA comprise), téléphones avec indicatif, listes d'e-mails. |

Les dépendances, le code et Docker ne sont **pas encore** vérifiés.

- Les valeurs trouvées sont toujours masquées, y compris en JSON.
- Une vérification qui n'a pas pu se faire est « incomplète », et la commande renvoie 2, jamais 0.
- Dans un dépôt Git, les fichiers listés dans `.gitignore` ne sont pas analysés.

Limites connues : les numéros de téléphone sans indicatif (`07 08 …`) ne sont pas signalés, car ils ressemblent trop à d'autres nombres. Les e-mails ne le sont qu'à partir de trois dans un fichier. Les cartes de test et les IBAN d'exemple publics sont ignorés. Le contenu des fichiers binaires (Excel, PDF, archives) n'est pas lu.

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

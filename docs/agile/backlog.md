# Backlog d'Aegis

Chaque sprint livre une version utilisable. Une étiquette Git (`sprint-1`, `sprint-2`…) marque sa fin, et les dates sont celles des commits.

## Objectif du produit

Montrer la sécurité de tous ses projets en français simple, avec les priorités et la façon de corriger, sans envoyer de code en ligne.

## Sprint 1 : moteur et ligne de commande (terminé)

| Besoin | Critères d'acceptation | Branche |
|---|---|---|
| En tant que développeur, je veux trouver les secrets et les données sensibles de mon projet. | Les valeurs sont toujours masquées. Une vérification qui n'a pas tourné n'est jamais annoncée comme réussie. | `feature/moteur-analyse` |
| En tant que développeur, je veux lancer l'analyse depuis un terminal. | `aegis scan` donne une note, les priorités et les corrections. Le code de sortie suit le seuil choisi. | `feature/commande-scan` |

## Sprint 2 : dépendances, code et Docker (terminé)

| Besoin | Critères d'acceptation | Branche |
|---|---|---|
| Je veux que les outils externes soient sûrs. | Chaque outil a une version fixée et son empreinte SHA-256 est vérifiée. | `feature/outils-verifies` |
| Je veux repérer les failles écrites dans mon code. | Règles pour JavaScript, PHP et Python, avec des exemples dangereux et sûrs. | `feature/regles-code` |
| Je veux connaître les failles de mes bibliothèques et de mes images Docker. | Le fichier, la version touchée et la version corrigée sont indiqués. | `feature/dependances-code-docker` |

## Sprint 3 : application de bureau (terminé)

| Besoin | Critères d'acceptation | Branche |
|---|---|---|
| Je veux pouvoir arrêter une analyse. | L'ancien résultat est gardé. | `feature/analyse-interruptible` |
| Je veux voir tous mes projets dans une application. | Accueil, problèmes, détail et réglages. Ignorer un problème demande une raison. | `feature/application-bureau` |

## Sprint 4 : protection (terminé)

| Besoin | Critères d'acceptation | Branche |
|---|---|---|
| Je veux qu'un commit dangereux soit bloqué. | Seuls les nouveaux problèmes bloquent. Un hook déjà présent est gardé. | `feature/protection-commits` |
| Je veux une seconde vérification sur GitHub. | Les actions ont une version fixée et les problèmes s'affichent à côté du code. | `feature/controle-github` |
| Je veux régler tout cela depuis l'application. | La protection s'active et se retire projet par projet. | `feature/page-protection` |

Reste à vérifier : le contrôle GitHub n'a tourné que dans un conteneur Linux, pas encore sur GitHub.

## Sprint 5 : finitions (à faire)

| Besoin | Critères d'acceptation | Branche prévue |
|---|---|---|
| Je veux suivre l'évolution de mes projets. | Une page montre les analyses passées et les problèmes corrigés. | `feature/historique` |
| Je veux partager un résultat. | Export en PDF, HTML et SARIF, sans aucun secret en clair. | `feature/rapports` |
| Je veux installer Aegis facilement. | Un installateur Windows, sans terminal. | `feature/installateur` |
| Je veux comprendre le projet en lisant le README. | Il décrit la nouvelle version et les anciens scripts Python sont retirés. | `feature/nouveau-readme` |

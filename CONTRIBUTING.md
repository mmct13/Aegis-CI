# Organisation du travail

Le travail avance par sprints. Les besoins et leur état sont dans le [backlog](docs/agile/backlog.md).

## Branches

- `main` : version stable.
- `dev` : travail terminé du sprint en cours.
- `feature/<nom>` : une fonctionnalité, créée depuis `dev`.
- `fix/<nom>` : une correction, créée depuis `dev`.

Une branche terminée rejoint `dev` avec `git merge --no-ff`, pour que la fonctionnalité reste visible dans l'historique. À la fin du sprint, `dev` reçoit une étiquette `sprint-<numéro>`, puis rejoint `main`.

## Commits

Format : `type(partie): description`. Par exemple `feat(moteur): blocage des commits dangereux`.
Types : `feat`, `fix`, `docs`, `test`, `refactor`, `ci`.

## Une fonctionnalité est terminée quand

- ses critères d'acceptation sont remplis ;
- les types et les tests passent (`npm run typecheck` et `npm test`, dans `moteur` et `application`) ;
- l'analyse d'Aegis sur lui-même ne trouve aucun problème à partir du seuil ;
- le mode d'emploi est à jour.

# Aegis-CI: Le Guide Complet

Ce document détaille le fonctionnement interne d'Aegis-CI et comment l'utiliser au quotidien pour maintenir un haut niveau de sécurité.

## 1. Architecture du Projet

Aegis-CI est conçu autour de scripts Python modulaires situés dans `scripts/` et orchestrés par des hooks `pre-commit` ou une CI GitHub Actions.

```
Aegis-CI/
├── .github/workflows/   # Définition du pipeline CI/CD (GitHub Actions)
├── scripts/             # Cœur du framework
│   ├── config.py        # Gestion de la configuration (aegis.yaml)
│   ├── dlp_check.py     # Module de détection de fuite de données (DLP) multi-domaines
│   ├── sast_check.py    # Module d'analyse logique du code (SAST via Semgrep)
│   ├── reporter.py      # Module de génération de rapports PDF génériques
│   └── compliance_check.py # Vérification SCA multi-écosystèmes (Python, Angular, .NET)
├── tests/               # Tests unitaires (Pytest)
├── resources/           # Assets graphiques (Logos, Fonts)
├── .pre-commit-config.yaml # Configuration des hooks Git locaux
├── pyproject.toml       # Configuration du projet et des dépendances
└── aegis.yaml           # (Optionnel) Fichier de configuration utilisateur
```

## 2. Les Modules de Sécurité

### 2.1. Module DLP (`dlp_check.py`)
Ce script analyse les fichiers pour détecter des données sensibles selon le(s) domaine(s) configuré(s).
*   **Méthode** : Moteur de règles utilisant des Regex (ex: Emails, SSN) + validations algorithmiques (ex: Algorithme de Luhn pour les PAN).
*   **Usage** : Automatique via pre-commit, ou manuel : `python scripts/dlp_check.py <fichiers>`

### 2.2. Module SAST (`sast_check.py`)
Ce script utilise le moteur open-source Semgrep pour analyser la logique du code et trouver des failles (Injections, XSS, etc.).
*   **Méthode** : Analyse statique basée sur des règles (`p/default`, `p/security-audit`).
*   **Outputs** : Génère un fichier `aegis_sast.sarif` pour l'intégration CI/CD (GitHub Code Scanning, GitLab SAST).
*   **Usage** : `python scripts/sast_check.py`

### 2.3. Module Reporting (`reporter.py`)
Génère des rapports attestant de la conformité du code.
*   **Outputs** : 
    *   `aegis_report.pdf` : Rapport PDF officiel pour les directions.
    *   `aegis_report.html` : Dashboard web interactif Premium (animations, glassmorphism) pour les développeurs.
*   **Style** : Dynamique, basé sur la palette de couleurs et le nom d'entreprise définis dans `aegis.yaml`.
*   **Usage** : `python scripts/reporter.py`

## 3. Workflow de Développement

### Installer l'environnement de développement
Pour contribuer à Aegis-CI ou le modifier :

1.  Créer un virtualenv :
    ```bash
    python -m venv .venv
    source .venv/bin/activate  # ou .venv\Scripts\activate sous Windows
    ```
2.  Installer en mode éditable :
    ```bash
    pip install -e .
    pip install pytest
    ```

### Lancer les Tests
Avant tout commit, assurez-vous que les tests passent :
```bash
pytest
```
Les tests couvrent notamment la logique critique de détection des cartes bancaires (`tests/test_dlp.py`).

## 4. Intégration Continue (CI)

Le fichier `.github/workflows/security.yml` définit le pipeline de sécurité. Il s'exécute à chaque `push` ou `pull_request`.

**Étapes du Pipeline :**
1.  **Unit Tests** : Vérifie que le code d'Aegis fonctionne correctement.
2.  **Secret Detection** : Gitleaks scanne l'historique pour trouver des clés API.
3.  **SAST** : Semgrep analyse le code pour trouver des failles de sécurité logiques.
4.  **SCA** : Trivy vérifie les vulnérabilités dans les dépendances.

## 5. FAQ

**Q: Comment changer le logo du rapport ?**
R: Ajoutez un fichier `resources/logo.png` dans votre projet. Le script s'adapte automatiquement, un ratio rectangulaire est conseillé.

**Q: Le scan bloque mon commit légitime, que faire ?**
R: Si c'est un faux positif DLP, vérifiez que vous ne commitez pas de vrais numéros de test. Utilisez des numéros factices invalides pour Luhn si besoin. En dernier recours, `git commit --no-verify`.

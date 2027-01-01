```text
    ___               _          ______ ____
   /   |  ___  ____ _(_)____    / ____//  _/
  / /| | / _ \/ __ `/ / ___/___/ /     / /
 / ___ |/  __/ /_/ / (__  )___/ /___ _/ /
/_/  |_|\___/\__, /_/____/   /______/___/
```

> **Aegis-CI** : un contrôle de sécurité DevSecOps à chaque changement de code.
> *Si un problème grave est trouvé, la livraison s'arrête.*

![État des vérifications](https://img.shields.io/github/actions/workflow/status/mmct13/Aegis-CI/security.yml?style=for-the-badge)
![Version de Python](https://img.shields.io/badge/python-3.8%2B-blue?style=for-the-badge)
![Licence](https://img.shields.io/badge/license-MIT-green?style=for-the-badge)

## 🛡️ Présentation

**Aegis-CI** est un outil de sécurité modulaire qui s'intègre aux pipelines CI/CD. Il aide à repérer les données sensibles oubliées dans le code (numéros de carte, IBAN, clés d'accès) et les failles connues avant la mise en production.

Ses règles s'inspirent des besoins de secteurs exigeants, comme la banque et la finance. C'est un projet personnel : il n'est pas certifié PCI-DSS et ne remplace ni un audit ni une certification.

### 🚀 Fonctionnalités

*   **🧠 Analyse statique du code (SAST)** :
    *   Basée sur `semgrep`.
    *   Recherche des failles (injection SQL, XSS, désérialisation non sûre) en Python, Angular/TypeScript et .NET/C#.
*   **🔒 Détection de données sensibles (DLP)** :
    *   Banque : numéros de carte (PAN) et IBAN.
    *   Vie privée / RGPD : e-mails, numéros de téléphone, adresses IP.
    *   Santé / HIPAA : numéros de sécurité sociale américains (SSN).
    *   Bloque les commits qui contiennent des données sensibles.
*   **👮 Contrôle des dépendances et des règles** :
    *   **Python** : dépendances comparées aux CVE connues (`safety`).
    *   **Node/Angular** : `npm audit`.
    *   **.NET** : `dotnet list package --vulnerable`.
    *   **Règles par domaine** : vérifie la présence des fichiers obligatoires (par exemple `PRIVACY.md` pour le RGPD).
    *   Bloque la livraison en cas de faille critique.
*   **📊 Rapports** :
    *   Rapport de sécurité en PDF.
    *   Tableau de bord HTML interactif.
    *   **Export SARIF** : fichier `aegis_sast.sarif` pour les intégrations CI/CD (par exemple GitHub Code Scanning).
    *   Couleurs et nom de l'entreprise réglables dans `aegis.yaml`.
*   **🧹 Hygiène du code** :
    *   Détection des secrets (clés d'API, jetons) avec `gitleaks`.
    *   Contrôle de la qualité et du style du code.

## 🛠️ Installation et utilisation

### Prérequis
*   Python 3.8 ou plus
*   Git

### Configuration (aegis.yaml)

Aegis-CI accepte plusieurs domaines à la fois. Créez un fichier `aegis.yaml` à la racine de votre dépôt :

```yaml
company_name: "Entreprise Exemple"
domains:
  - banking
  - gdpr
colors:
  primary: [0, 102, 51]      # Couleur principale des rapports
  secondary: [0, 51, 25]
  background: [245, 250, 245]
  text: [30, 30, 30]
```

### Démarrage rapide (développeurs)

1.  **Cloner le dépôt**
    ```bash
    git clone https://github.com/mmct13/Aegis-CI.git
    cd Aegis-CI
    ```

2.  **Installer les dépendances**
    ```bash
    pip install .
    # Ou, pour le développement :
    pip install -r requirements.txt
    ```

3.  **Lancer les tests**
    ```bash
    pytest
    ```

4.  **Générer un rapport**
    ```bash
    python scripts/reporter.py
    ```
    *Le fichier `aegis_report.pdf` est créé dans le dossier courant.*

## 🤝 Intégration

Pour utiliser Aegis-CI dans **votre** projet, suivez le [guide d'intégration](INTEGRATION_GUIDE.md).

## 📄 Documentation

*   **[Guide complet (GUIDE.md)](GUIDE.md)** : architecture et extension de l'outil.
*   **[Guide d'intégration](INTEGRATION_GUIDE.md)** : ajouter Aegis-CI à un dépôt existant.

## 👨‍💻 Contribuer

Les contributions sont les bienvenues : ouvrez une issue ou une pull request.

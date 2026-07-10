#!/usr/bin/env python3
import sys
import subprocess
import json
import os

def run_semgrep():
    print("🛡️  Aegis SAST: Analyse logique du code (Semgrep)...")
    try:
        # Génération du rapport SARIF pour les intégrations CI/CD
        print("   Génération de aegis_sast.sarif...")
        subprocess.run(
            ['semgrep', 'scan', '--config=p/default', '--config=p/security-audit', '--sarif', '-o', 'aegis_sast.sarif', '.'],
            capture_output=True
        )
        
        # Exécution pour l'analyse interne en JSON
        cmd = ['semgrep', 'scan', '--config=p/default', '--config=p/security-audit', '--json', '.']
        
        # Sur Windows, semgrep peut être un .exe ou un script Python, on tente l'appel classique
        result = subprocess.run(
            cmd,
            capture_output=True
        )
        stdout_text = result.stdout.decode('utf-8', errors='ignore')
        stderr_text = result.stderr.decode('utf-8', errors='ignore')
    except FileNotFoundError:
        print("⚠️  ERREUR: L'outil 'semgrep' n'est pas installé ou introuvable dans le PATH.")
        print("   Installez-le avec: pip install semgrep")
        return False

    try:
        data = json.loads(stdout_text)
    except json.JSONDecodeError:
        print("⚠️  Erreur de parsing de la sortie Semgrep. Sortie brute :")
        print(stdout_text)
        print(stderr_text)
        return False

    results = data.get('results', [])
    if not results:
        print("✅ Aegis SAST: Aucune vulnérabilité logique détectée.")
        # Écrire un fichier temporaire pour que le reporter puisse lire le résultat
        with open('.aegis_sast_results.json', 'w', encoding='utf-8') as f:
            json.dump({'vulns': 0}, f)
        return True

    errors = 0
    warnings = 0
    
    print(f"❌ {len(results)} problèmes détectés par l'analyse statique :")
    
    for issue in results:
        severity = issue.get('extra', {}).get('severity', 'WARNING')
        path = issue.get('path', 'Unknown')
        line = issue.get('start', {}).get('line', '?')
        message = issue.get('extra', {}).get('message', '').split('\n')[0]
        rule_id = issue.get('check_id', 'Unknown')
        
        if severity == 'ERROR':
            errors += 1
            print(f"   [CRITICAL] {path}:{line} - {rule_id}")
            print(f"      {message[:100]}...")
        else:
            warnings += 1
            print(f"   [WARNING] {path}:{line} - {rule_id}")
            
    # Sauvegarde des résultats pour le reporter
    with open('.aegis_sast_results.json', 'w', encoding='utf-8') as f:
        json.dump({'vulns': len(results), 'errors': errors, 'warnings': warnings}, f)

    if errors > 0:
        print(f"\n⛔ DEPLOYMENT REFUSED: {errors} vulnérabilités CRITIQUES bloquantes trouvées par Semgrep.")
        return False
    else:
        print(f"\n⚠️  {warnings} avertissements trouvés, mais aucune erreur bloquante.")
        return True

def main():
    if not run_semgrep():
        sys.exit(1)
    sys.exit(0)

if __name__ == '__main__':
    main()

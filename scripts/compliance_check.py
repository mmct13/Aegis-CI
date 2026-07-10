#!/usr/bin/env python3
import sys
import subprocess
import json
import os
import glob

# Ajout du dossier courant au path pour importer config.py
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
try:
    from scripts.config import get_active_domains
except ImportError:
    # Fallback pour utilisation standalone
    def get_active_domains():
        return ['generic']

def run_safety_check():
    """Exécute safety check pour Python."""
    if not os.path.exists('requirements.txt'):
        return True
        
    print("🛡️  Aegis Compliance: Audit des dépendances Python (Safety)...")
    try:
        result = subprocess.run(
            [sys.executable, '-m', 'safety', 'check', '-r', 'requirements.txt', '--json'], 
            capture_output=True
        )
        stdout_text = result.stdout.decode('utf-8', errors='ignore')
    except FileNotFoundError:
        print("⚠️  ERREUR: L'outil 'safety' n'est pas installé.")
        return False

    if result.returncode != 0:
        # Extract json part if safety outputs warnings before json
        json_str = stdout_text
        if '[' in stdout_text and ']' in stdout_text:
            json_str = stdout_text[stdout_text.find('['):stdout_text.rfind(']')+1]
        try:
            vulnerabilities = json.loads(json_str)
        except json.JSONDecodeError:
            print("⚠️  Erreur parsing JSON Safety. Sortie brute:")
            print(stdout_text)
            return False

        if vulnerabilities:
            print(f"❌ CRITICAL: {len(vulnerabilities)} vulnérabilités Python trouvées !")
            for vuln in vulnerabilities:
                package = vuln[0] if isinstance(vuln, list) else vuln.get('package_name', 'Unknown')
                version = vuln[2] if isinstance(vuln, list) else vuln.get('installed_version', 'Unknown')
                print(f"   - {package} ({version})")
            return False
            
    print("✅ Aegis Compliance: Aucune vulnérabilité Python connue détectée.")
    return True

def run_npm_audit():
    """Exécute npm audit pour Angular/Node.js."""
    if not os.path.exists('package.json'):
        return True
        
    print("🛡️  Aegis Compliance: Audit des dépendances Node/Angular (npm audit)...")
    try:
        # Check npm command is available (shell=True on Windows may be needed, but list format is safer, let's use npm.cmd on Windows if needed, but subprocess usually finds it if we pass shell=True or 'npm')
        cmd = 'npm.cmd' if os.name == 'nt' else 'npm'
        result = subprocess.run(
            [cmd, 'audit', '--json'], 
            capture_output=True
        )
        stdout_text = result.stdout.decode('utf-8', errors='ignore')
    except FileNotFoundError:
        print("⚠️  ERREUR: L'outil 'npm' n'est pas installé.")
        return False

    try:
        audit_data = json.loads(stdout_text)
        # npm audit exits with non-zero if vulnerabilities are found
        vulns = audit_data.get('metadata', {}).get('vulnerabilities', {})
        total_vulns = sum(vulns.values()) if isinstance(vulns, dict) else 0
        
        if total_vulns > 0:
            high_critical = vulns.get('high', 0) + vulns.get('critical', 0)
            if high_critical > 0:
                print(f"❌ CRITICAL: {high_critical} vulnérabilités High/Critical Node/Angular trouvées !")
                return False
            else:
                print(f"⚠️  WARNING: {total_vulns} vulnérabilités mineures Node/Angular trouvées. (Déploiement autorisé)")
    except json.JSONDecodeError:
        # Si npm audit plante sans JSON valide
        if result.returncode != 0:
             print("❌ CRITICAL: npm audit a retourné une erreur.")
             return False
        
    print("✅ Aegis Compliance: Audit Node/Angular validé.")
    return True

def run_dotnet_audit():
    """Exécute dotnet list package --vulnerable pour .NET."""
    csproj_files = glob.glob('**/*.csproj', recursive=True)
    sln_files = glob.glob('**/*.sln', recursive=True)
    
    if not csproj_files and not sln_files:
        return True
        
    print("🛡️  Aegis Compliance: Audit des dépendances .NET (dotnet list package --vulnerable)...")
    try:
        result = subprocess.run(
            ['dotnet', 'list', 'package', '--vulnerable'], 
            capture_output=True
        )
        stdout_text = result.stdout.decode('utf-8', errors='ignore')
    except FileNotFoundError:
        print("⚠️  ERREUR: L'outil 'dotnet' n'est pas installé.")
        return False

    if "has the following vulnerable packages" in stdout_text or "a les packages vulnérables suivants" in stdout_text:
        print(f"❌ CRITICAL: Vulnérabilités .NET trouvées !")
        # On affiche un extrait
        lines = [line for line in stdout_text.split('\n') if '>' in line or 'Critical' in line or 'High' in line]
        for line in lines[:5]:
            print(f"   {line.strip()}")
        if len(lines) > 5:
            print("   ...")
        return False
        
    print("✅ Aegis Compliance: Audit .NET validé.")
    return True

def run_domain_checks(domains):
    """Exécute des audits spécifiques au domaine."""
    success = True
    print(f"🛡️  Aegis Compliance: Audit spécifique aux domaines ({', '.join(domains)})...")

    if 'gdpr' in domains:
        if not os.path.exists('PRIVACY.md') and not os.path.exists('privacy.md'):
            print("❌ GDPR Compliance: Fichier PRIVACY.md manquant.")
            success = False
        else:
            print("✅ GDPR Compliance: Politique de confidentialité trouvée.")

    if 'generic' in domains or len(domains) == 0:
        if not os.path.exists('LICENSE') and not os.path.exists('LICENSE.md'):
            print("⚠️  Generic Compliance: Fichier LICENSE recommandé mais non trouvé.")

    return success

def main():
    domains = get_active_domains()
    all_passed = True

    if not run_safety_check():
        all_passed = False
        
    if not run_npm_audit():
        all_passed = False
        
    if not run_dotnet_audit():
        all_passed = False

    if not run_domain_checks(domains):
        all_passed = False

    if not all_passed:
        print("\n⛔ DEPLOYMENT REFUSED: Des vulnérabilités ou non-conformités ont été détectées.")
        sys.exit(1)
        
    sys.exit(0)

if __name__ == '__main__':
    main()

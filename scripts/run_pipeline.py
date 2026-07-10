#!/usr/bin/env python3
import subprocess
import sys
import os

# Fix console encoding for emojis on Windows
os.environ["PYTHONIOENCODING"] = "utf-8"
os.environ["PYTHONUTF8"] = "1"
if sys.stdout.encoding.lower() != 'utf-8':
    try:
        sys.stdout.reconfigure(encoding='utf-8')
    except AttributeError:
        pass

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..')))

def run_script(script_name):
    print(f"\n{'='*50}")
    print(f"🚀 Exécution de {script_name}...")
    print(f"{'='*50}\n")
    
    # We use python executable
    result = subprocess.run([sys.executable, os.path.join("scripts", script_name)])
    
    if result.returncode != 0:
        print(f"\n❌ ERREUR: L'étape {script_name} a échoué.")
        return False
    return True

def main():
    try:
        from scripts.banner import print_banner
        print_banner()
    except:
        print("🛡️  AEGIS-CI PIPELINE RUNNER\n")
        
    scripts_to_run = [
        "dlp_check.py",
        "sast_check.py",
        "compliance_check.py"
    ]
    
    pipeline_success = True
    
    for script in scripts_to_run:
        if not run_script(script):
            pipeline_success = False
            # On continue pour générer le rapport final même si une étape échoue
            
    # On exécute le reporter à la fin dans tous les cas
    run_script("reporter.py")
    
    print(f"\n{'='*50}")
    if pipeline_success:
        print("✅ PIPELINE TERMINÉ AVEC SUCCÈS.")
        sys.exit(0)
    else:
        print("⛔ PIPELINE ÉCHOUÉ : Des vulnérabilités ou fuites de données ont été trouvées.")
        sys.exit(1)

if __name__ == "__main__":
    main()

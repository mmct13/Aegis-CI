#!/usr/bin/env python3
import sys
import re
import argparse
import os

# Ajout du dossier courant au path pour importer config.py
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
try:
    from scripts.config import get_active_domains
except ImportError:
    # Fallback pour utilisation standalone
    def get_active_domains():
        return ['generic']

def luhn_check(card_number):
    """Vérifie si une suite de chiffres est une carte bancaire valide (Algo de Luhn)"""
    digits = [int(d) for d in str(card_number)]
    checksum = 0
    double = False
    for digit in reversed(digits):
        if double:
            digit *= 2
            if digit > 9: digit -= 9
        checksum += digit
        double = not double
    return (checksum % 10) == 0

# --- MOTEUR DE RÈGLES ---
RULES = {
    'banking': [
        {
            'name': 'Numéro de carte bancaire (PAN)',
            'regex': re.compile(r'\b(?:\d[ -]*?){13,19}\b'),
            'validator': lambda match: luhn_check(match.replace(' ', '').replace('-', ''))
        }
    ],
    'gdpr': [
        {
            'name': 'Adresse Email',
            'regex': re.compile(r'\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b'),
            'validator': None
        },
        {
            'name': 'Numéro de téléphone (Format basique)',
            'regex': re.compile(r'\b(?:\+?\d{1,3}[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b'),
            'validator': None
        }
    ],
    'healthcare': [
        {
            'name': 'Numéro de sécurité sociale US (SSN)',
            'regex': re.compile(r'\b\d{3}-\d{2}-\d{4}\b'),
            'validator': None
        }
    ],
    'generic': [
        {
            'name': 'Clé privée (Basic)',
            'regex': re.compile(r'-----BEGIN (?:RSA|DSA|EC|OPENSSH|PRIVATE) KEY-----'),
            'validator': None
        },
        {
            'name': 'Token Angular (environment.ts)',
            'regex': re.compile(r'(?i)(?:api_?key|access_?token|secret|password)\s*[:=]\s*[\'"](?:(?!\b[A-Z0-9_]+\b)[a-zA-Z0-9\-_]{16,})[\'"]'),
            'validator': None
        },
        {
            'name': 'Chaîne de connexion .NET (ConnectionString)',
            'regex': re.compile(r'(?i)(?:User\s+Id|Uid)\s*=\s*[^;]+;\s*(?:Password|Pwd)\s*=\s*[^;]+'),
            'validator': None
        }
    ]
}

def scan_file(filepath, active_domains):
    """Scanne un fichier à la recherche de violations selon les domaines actifs."""
    violations = []
    
    # Rassembler les règles applicables
    applicable_rules = []
    for domain in active_domains:
        if domain in RULES:
            applicable_rules.extend(RULES[domain])

    try:
        with open(filepath, 'r', encoding='utf-8', errors='ignore') as f:
            content = f.read()
            
            for rule in applicable_rules:
                matches = rule['regex'].finditer(content)
                for match in matches:
                    candidate = match.group(0)
                    if rule['validator']:
                        if rule['validator'](candidate):
                            violations.append((rule['name'], candidate))
                    else:
                        violations.append((rule['name'], candidate))
                        
    except Exception as e:
        print(f"⚠️ Erreur lors de la lecture de {filepath}: {e}")
    
    return violations

def main():
    parser = argparse.ArgumentParser(description='Aegis DLP Scanner: Détecte les données sensibles.')
    parser.add_argument('filenames', nargs='*', help='Fichiers à scanner')
    args = parser.parse_args()

    active_domains = get_active_domains()
    print(f"🛡️  Aegis DLP: Analyse en cours... (Domaines actifs: {', '.join(active_domains)})")

    found_violation = False

    for filename in args.filenames:
        violations = scan_file(filename, active_domains)
        if violations:
            print(f"❌ CRITICAL: Données sensibles trouvées dans {filename}:")
            for name, value in violations:
                print(f"   - {name}: {value}")
            found_violation = True
    
    if found_violation:
        print("\n⛔ COMMIT BLOQUÉ : Veuillez supprimer les données sensibles avant de commiter.")
        sys.exit(1)
    else:
        print("✅ Aegis DLP: Aucune donnée sensible détectée.")
        sys.exit(0)

if __name__ == '__main__':
    main()

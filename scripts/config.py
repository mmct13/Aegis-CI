import os
import yaml

DEFAULT_CONFIG = {
    'company_name': 'Aegis Standard',
    'domains': ['generic'],
    'colors': {
        'primary': [0, 48, 135],
        'secondary': [0, 32, 96],
        'background': [240, 242, 245],
        'text': [20, 20, 20]
    }
}

def load_config():
    """Charge la configuration depuis aegis.yaml ou retourne la configuration par défaut."""
    config_path = 'aegis.yaml'
    config = DEFAULT_CONFIG.copy()
    
    if os.path.exists(config_path):
        try:
            with open(config_path, 'r', encoding='utf-8') as f:
                user_config = yaml.safe_load(f)
                if user_config:
                    # Update configuration selectively
                    if 'company_name' in user_config:
                        config['company_name'] = user_config['company_name']
                    if 'domains' in user_config:
                        config['domains'] = user_config['domains']
                    if 'colors' in user_config:
                        for k, v in user_config['colors'].items():
                            config['colors'][k] = v
        except Exception as e:
            print(f"⚠️ Erreur lors du chargement de {config_path}: {e}")
            print("   Utilisation de la configuration par défaut.")
    
    return config

def get_active_domains():
    """Retourne la liste des domaines actifs."""
    config = load_config()
    domains = config.get('domains', ['generic'])
    if not isinstance(domains, list):
        domains = [domains]
    return [d.lower() for d in domains]

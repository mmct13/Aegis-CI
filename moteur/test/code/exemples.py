def page():
    nom = request.args.get("nom")
    # attendu: py-injection-sql py-sql-assemble
    cur.execute(f"select * from clients where nom = '{nom}'")
    cur.execute("select * from clients where nom = %s", (nom,))
    # attendu: py-sql-assemble
    cur.execute("delete from " + table)
    # attendu: py-commande py-commande-assemblee
    os.system("convert " + request.form["fichier"])
    subprocess.run(["convert", request.form["fichier"]])
    # attendu: py-eval
    eval(nom)
    # attendu: py-pickle
    d = pickle.loads(contenu)
    # attendu: py-pickle
    y = yaml.load(f)
    y = yaml.safe_load(f)
    y = yaml.load(f, Loader=yaml.SafeLoader)
    # attendu: py-page-piegee
    render_template_string("<p>" + nom)
    render_template("page.html", nom=nom)
    # attendu: py-chemin
    open("fichiers/" + nom)
    open("fichiers/" + secure_filename(nom))
    # attendu: py-tls
    requests.get("https://interne", verify=False)
    # attendu: py-hachage
    h = hashlib.sha256(password.encode()).hexdigest()
    h = hashlib.sha256(contenu).hexdigest()
    # attendu: py-debug
    app.run(debug=True)
    # attendu: py-hasard
    jeton = random.randint(1000, 9999)
    lancer = random.randint(1, 6)

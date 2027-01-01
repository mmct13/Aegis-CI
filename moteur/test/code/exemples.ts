import { exec, execFile } from "node:child_process";
export async function api(req: any, res: any, db: any, sql: any, request: any, formData: any) {
  // attendu: js-injection-sql js-sql-assemble
  db.query(`select * from clients where nom = '${req.query.nom}'`);
  const nom = formData.get("nom");
  // attendu: js-injection-sql js-sql-assemble
  await sql.unsafe("select * from clients where nom = " + nom);
  await db.query("select * from clients where nom = $1", [req.query.nom]);
  await sql`select * from clients where nom = ${nom}`;
  const id = Number(req.params.id);
  const table = choisir();
  // attendu: js-sql-assemble
  await db.query(`delete from ${table}`);
  // attendu: js-commande js-commande-assemblee
  exec(`convert ${req.body.fichier} sortie.png`);
  execFile("convert", [req.body.fichier, "sortie.png"]);
  // attendu: js-eval
  eval(req.body.calcul);
  eval("1 + 1");
  // attendu: js-page-piegee
  res.send("<p>" + req.query.q + "</p>");
  res.json({ q: req.query.q });
  // attendu: js-chemin
  fs.readFile("fichiers/" + req.params.nom, () => {});
  fs.readFile("fichiers/" + path.basename(req.params.nom), () => {});
  // attendu: js-adresse-libre
  await fetch(req.query.url);
  await fetch("https://api.exemple.ci/?q=" + encodeURIComponent(req.query.q));
  await fetch("https://api.exemple.ci", { method: "POST", body: JSON.stringify(await request.json()) });
  // attendu: js-redirection
  res.redirect(req.query.retour);
  res.redirect("/accueil");
  res.redirect(`/ticket/${req.query.id}`);
  // attendu: js-redirection
  res.redirect(`/${req.query.id}`);
  await fetch(`https://api.exemple.ci/clients/${req.query.id}`);
  // attendu: js-adresse-libre
  await fetch(`https://${req.query.hote}/clients`);
  // attendu: js-tls
  https.get("https://interne", { rejectUnauthorized: false });
  // attendu: js-hasard
  const jeton = Math.random().toString(36);
  const position = Math.random() * 10;
  // attendu: js-hachage
  const h = crypto.createHash("sha256").update(password).digest("hex");
  const empreinte = crypto.createHash("sha256").update(contenu).digest("hex");
  // attendu: js-jwt
  jwt.verify(t, cle, { algorithms: ["none"] });
  jwt.verify(t, cle, { algorithms: ["HS256"] });
  // attendu: js-cookie
  res.cookie("session", v, { httpOnly: false });
}
export async function page(c: any, db: any, searchParams: any) {
  // attendu: js-injection-sql js-sql-assemble
  await db.query("select * from clients where nom = " + c.req.query("nom"));
  const { q } = await searchParams;
  // attendu: js-page-piegee
  document.body.innerHTML = q;
  document.body.textContent = q;
}

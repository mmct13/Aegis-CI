<?php
$q = $_GET['q'];
// attendu: php-injection-sql
mysqli_query($db, "SELECT * FROM clients WHERE nom = '$q'");
// attendu: php-injection-sql
DB::select("SELECT * FROM clients WHERE nom = '" . $request->input('q') . "'");
// attendu: php-injection-sql
Client::query()->whereRaw("nom = '{$request->nom}'")->get();
DB::select('SELECT * FROM clients WHERE nom = ?', [$request->input('q')]);
DB::table('clients')->where('nom', $request->nom)->get();
$id = (int) $_GET['id'];
mysqli_query($db, "SELECT * FROM clients WHERE id = $id");
// attendu: php-commande
exec("convert " . $_POST['fichier']);
exec("convert " . escapeshellarg($_POST['fichier']));
// attendu: php-page-piegee
echo "Bonjour " . $_GET['nom'];
echo "Bonjour " . htmlspecialchars($_GET['nom']);
// attendu: php-fichier
include $_GET['page'];
include 'entete.php';
// attendu: php-unserialize
$o = unserialize($_COOKIE['panier']);
// attendu: php-eval
eval($code);
// attendu: php-envoi-fichier
move_uploaded_file($_FILES['photo']['tmp_name'], 'photos/' . $_FILES['photo']['name']);
move_uploaded_file($_FILES['photo']['tmp_name'], 'photos/' . uniqid() . '.jpg');
// attendu: php-hachage
$h = md5($password);
$e = md5($contenu);
$ok = password_hash($password, PASSWORD_DEFAULT);
// attendu: php-tls
curl_setopt($c, CURLOPT_SSL_VERIFYPEER, false);
// attendu: php-tous-les-champs
User::create($request->all());
User::create($request->validated());
// attendu: php-phpinfo
phpinfo();

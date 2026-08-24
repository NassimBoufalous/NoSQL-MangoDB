# TP Jour 1 — NoSQL & MongoDB
### Réponses — base `nyc`, collection `restaurants`

Jeu de données : `primer-dataset.json`, 25 359 restaurants new-yorkais (source officielle MongoDB,
github.com/mongodb/docs-assets).

Les commandes sont du mongosh (shell MongoDB), pas du SQL — MongoDB n'utilise pas SQL, mais son propre
langage de requête (MQL). Je garde quand même le même format Commande / Sortie partout pour que ce soit
lisible d'un coup d'œil.

À partir de la Q20, la base est modifiée (insertion, updates, suppressions), donc les comptages ne collent
plus à ceux de la Q1 — c'est normal, la Partie 5 explique l'écart en détail.

---

## Partie 0 — Mise en place

Commande : `use nyc` puis `db.restaurants.countDocuments({})`

Sortie : 25359

→ Ça correspond au `wc -l` fait sur le fichier JSON avant l'import : rien n'a été perdu ni dupliqué.

---

## Partie 1 — Lecture & opérateurs

Q1. Combien de restaurants au total ?

Commande : `db.restaurants.countDocuments({})`

Sortie : 25359

Q2. Combien de cuisines différentes ?

Commande : `db.restaurants.distinct("cuisine").length`

Sortie : 85

Q3. Restaurants à Brooklyn ?

Commande : `db.restaurants.countDocuments({ borough: "Brooklyn" })`

Sortie : 6086

Q4. Cuisine French, exactement ?

Commande : `db.restaurants.countDocuments({ cuisine: "French" })`

Sortie : 344

Q5. Manhattan ET cuisine Italian ?

Commande : `db.restaurants.countDocuments({ borough: "Manhattan", cuisine: "Italian" })`

Sortie : 621

Q6. Bronx ET cuisine Chinese ?

Commande : `db.restaurants.countDocuments({ borough: "Bronx", cuisine: "Chinese" })`

Sortie : 323

Q7. Restaurants nommés exactement "Subway" ?

Commande : `db.restaurants.countDocuments({ name: "Subway" })`

Sortie : 421

Puis, les 3 premiers avec juste nom + arrondissement :

Commande : `db.restaurants.find({ name: "Subway" }, { name: 1, borough: 1, _id: 0 }).limit(3)`

Sortie :

{ borough: 'Manhattan', name: 'Subway' },
{ borough: 'Manhattan', name: 'Subway' },
{ borough: 'Queens', name: 'Subway' }


Q8. Cuisines Japanese, Korean, Thai, Indian avec `$in` ?

Commande : `db.restaurants.countDocuments({ cuisine: { $in: ["Japanese", "Korean", "Thai", "Indian"] } })`

Sortie : 1623

Q9. Le champ de recherche qui ment

(a) Recherche sensible à la casse :

Commande : `db.restaurants.countDocuments({ name: /BBQ/ })`

Sortie : 0

(b) Insensible à la casse :

Commande : `db.restaurants.countDocuments({ name: /BBQ/i })`

Sortie : 73

(c) Écart de 73. En cause : dans la vraie base, "BBQ" est écrit "Bbq" (une seule majuscule) —
confirmé en regardant les 3 restaurants récupérés seulement en (b) : `Dallas Bbq`, `Dallas Bbq`,
`Virgil'S Bbq`.

(d) Même test avec "House" :

Commande : `db.restaurants.countDocuments({ name: /House/ })` → Sortie : 387

Commande : `db.restaurants.countDocuments({ name: /House/i })` → Sortie : 503

Écart : 116. Cause différente cette fois : ce sont des mots composés comme `Steakhouse`, `Roadhouse`,
`Clubhouse` où le "h" est en minuscule à l'intérieur du mot, pas une variante d'orthographe d'un mot isolé
comme pour BBQ.

(e) Je livrerais la version (b), insensible à la casse — un usager ne connaît pas la casse exacte saisie par
l'inspecteur. Mais attention : une regex non ancrée avec le drapeau `i` force un `COLLSCAN`, aucun index
standard ne peut être utilisé. En production, la vraie solution est un index texte MongoDB
(`createIndex({ name: "text" })` + `$text: { $search: ... }`) — vu au Jour 2.

Q10. Combien dans le code postal 10462 ?

Commande : `db.restaurants.countDocuments({ "address.zipcode": "10462" })`

Sortie : 150

Q11. Nom du restaurant `restaurant_id: "30075445"` ?

Commande : `db.restaurants.findOne({ restaurant_id: "30075445" }, { name: 1, _id: 0 })`

Sortie : "Morris Park Bake Shop"

---

## Partie 2 — Tableaux & sous-documents

Q12. Au moins une note avec un score > 50 ?

Commande : `db.restaurants.countDocuments({ "grades.score": { $gt: 50 } })`

Sortie : 349

Q13. « Mal noté » — mais quand ?

(a) Au moins un "C" n'importe quand :

Commande : `db.restaurants.countDocuments({ "grades.grade": "C" })`

Sortie : 2708

(b) Uniquement si la première entrée du tableau est "C" :

Commande : `db.restaurants.countDocuments({ "grades.0.grade": "C" })`

Sortie : 220

(c) Écart de 2488. En inspectant les dates d'un restaurant multi-notes, l'indice `0` correspond à
la note la plus récente. La requête (b) répond donc réellement à "ce restaurant est-il *actuellement*
mal noté ?" — c'est celle que je publierais.

Q14. Restaurants avec un tableau `grades` vide ?

Commande : `db.restaurants.countDocuments({ grades: { $size: 0 } })`

Sortie : 738

→ Peut correspondre à un restaurant jamais inspecté, ou à un rattachement d'historique raté à l'import.

Q15. Au moins 6 notes ?

Commande : `db.restaurants.countDocuments({ "grades.5": { $exists: true } })`

Sortie : 3864

Q16. Première note à "A" ?

Commande : `db.restaurants.countDocuments({ "grades.0.grade": "A" })`

Sortie : 20687

Q17. Le piège `$elemMatch`

(a) Version naïve :

Commande : `db.restaurants.countDocuments({ "grades.grade": "B", "grades.score": { $gt: 20 } })`

Sortie : 4908

(b) Version correcte :

Commande : `db.restaurants.countDocuments({ grades: { $elemMatch: { grade: "B", score: { $gt: 20 } } } })`

Sortie : 4280

(c) Écart de 628. Sans `$elemMatch`, les deux conditions peuvent être satisfaites par deux notes
*différentes* du même tableau. Seul `$elemMatch` impose que ce soit la même note — c'est la bonne réponse à
la question métier.

Q18. Scores négatifs — quel impact réel ?

(a)

Commande : `db.restaurants.countDocuments({ "grades.score": { $lt: 0 } })`

Sortie : 13

→ Un score négatif n'a aucun sens : le barème d'inspection sanitaire NYC est toujours ≥ 0.

(b)

Commande : `db.restaurants.aggregate([{ $unwind: "$grades" }, { $group: { _id: null, moy: { $avg: "$grades.score" } } }])`

[ { _id: null, moy: 11.434842161583735 } ]

Commande : `db.restaurants.aggregate([{ $unwind: "$grades" }, { $match: { "grades.score": { $gte: 0 } } }, { $group: { _id: null, moy: { $avg: "$grades.score" } } }])`

Sortie : [ { _id: null, moy: 11.436572235838051 } ]

→ Écart : +0,015 % seulement.

(c) Non, ça ne justifie pas un nettoyage en urgence sur un indicateur global (13 valeurs sur des dizaines de
milliers de notes). Mais ça reste une anomalie à corriger avant une analyse plus fine, ou avant tout
affichage public d'un score individuel négatif.

Q19. Restaurant avec la meilleure note de tout le dataset ?

Commande : `db.restaurants.find({ "grades.0": { $exists: true } }, { name: 1, "grades.score": 1, _id: 0 }).sort({ "grades.score": -1 }).limit(1)`

Sortie : "Concrete Restaurant", score maximal = 90

---

## Partie 3 — Création & mise à jour

Q20. Insertion de mon propre restaurant

Commande : `db.restaurants.insertOne({ name: "Le TP-NB (Nassim B.)", borough: "Montpellier", cuisine: "French", address: { coord: [3.8767, 43.6108] }, grades: [{ grade: "A", score: 7, date: new Date() }] })`

Sortie : date: new Date()  }] })
{
  acknowledged: true,
  insertedId: ObjectId('6a8c152949fe812c7105de87')
}

Q21. Ajouter une note au restaurant 30075445

Commande : `db.restaurants.updateOne({ restaurant_id: "30075445" }, { $push: { grades: { grade: "A", score: 3, date: new Date() } } })`

Sortie : {
  acknowledged: true,
  insertedId: null,
  matchedCount: 1,
  modifiedCount: 1,
  upsertedCount: 0
}

Q22. Marquer "à risque" les restaurants avec une note > 50

Commande : `db.restaurants.updateMany({ "grades.score": { $gt: 50 } }, { $set: { risque: "eleve" } })`

{
  acknowledged: true,
  insertedId: null,
  matchedCount: 349,
  modifiedCount: 349,
  upsertedCount: 0
}

Q23. Label qualité sur toute la cuisine French

Commande : `db.restaurants.updateMany({ cuisine: "French" }, { $set: { label_qualite: true } })`

{
  acknowledged: true,
  insertedId: null,
  matchedCount: 345,
  modifiedCount: 345,
  upsertedCount: 0
}

---

## Partie 4 — Suppression & qualité de données

Q24. Combien de documents `borough: "Missing"` ?

Commande : `db.restaurants.countDocuments({ borough: "Missing" })`

Sortie : 51

Q25. Suppression

Commande : `db.restaurants.deleteMany({ borough: "Missing" })`

Sortie : { acknowledged: true, deletedCount: 51 }

Commande : `db.restaurants.countDocuments({})`

Sortie : 25309

Q26. Décision de gouvernance

(a) 738 tableaux `grades` vides (Q14) rapportés à 25309 documents restants :

Sortie : 2,915971 %

(b) Les deux anomalies sont de nature différente : `borough: "Missing"` est une information irrécupérable
(impossible de deviner l'arrondissement a posteriori), donc supprimée. Un tableau `grades` vide est une
absence légitime et temporaire (restaurant pas encore inspecté), donc conservée.

---

## Partie 5 — Automatisation

Q27. Rapport automatisé

Voir "rapport.js", exécuté via :

Commande : `docker exec -i mongo-ipssi mongosh -u admin -p ipssi2025 --authenticationDatabase admin nyc < rapport.js`


Q28. Export Staten Island

Voir "staten_island.json"

Sortie : 969 lignes exportées

---

Partie 6 — Réflexion

R1. Les 5 V, chiffrés

Volume : 25 359 documents (Q1) pour un seul organisme municipal. Un SGBDR tiendrait ce volume précis, mais à l'échelle nationale ou pluri-décennale, la scalabilité horizontale du modèle document devient nécessaire.
Variété : sous-document (address), tableau de sous-documents (grades), champs scalaires — sur les 3864 restaurants ayant au moins 6 notes (Q15), la structure varie énormément d'un document à l'autre, ce qu'un schéma SQL rigide gère mal sans multiplier les jointures.
Véracité : 13 restaurants avec un score négatif, dénué de sens métier (Q18a), déplaçant la moyenne globale de seulement +0,015 % (Q18b) — un exemple de mesure de l'impact réel plutôt que de supposition.

R2. CAP & BASE appliqué au service

MongoDB est CP par défaut. Scénario : le restaurant de la Q11 ("Morris Park Bake Shop") vient d'être fermé pour insalubrité, juste avant qu'une partition réseau isole le nœud consulté par l'app publique.

Choix C : l'usager ne reçoit aucune réponse pendant la partition (timeout), mais ne voit jamais le statut périmé "ouvert".
Choix A : l'usager reçoit une réponse immédiate, potentiellement l'ancien statut "ouvert" — risque de s'y rendre alors que l'établissement est fermé pour insalubrité.

Ce risque n'est pas théorique : on l'a déjà mesuré indirectement en Q13. En interrogeant l'historique complet des notes plutôt que la note la plus récente, on trouvait 2708 restaurants avec au moins un "C" un jour donné, contre seulement 220 si on ne regarde que leur dernière inspection — un écart de 2488 (Q13c). Ça illustre concrètement ce que "servir une donnée périmée" veut dire ici : sans garantie de fraîcheur, un système en mode A pourrait très bien renvoyer une de ces 2488 anciennes notes au lieu du statut réel du restaurant, exactement le type d'incohérence que le choix C empêche par construction.

Je tranche donc pour C : le dommage accepté est une indisponibilité temporaire, largement préférable à une fausse information de santé publique — surtout quand on a la preuve, avec ces 2488 documents (Q13c), que l'historique périmé et le statut actuel peuvent diverger dans des proportions loin d'être négligeables.

R3. Embarqué vs référencé — le calcul

(a) 3864 restaurants ont au moins 6 notes (Q15) ; celui de la Q21 en a 6 après le $push. Via Object.bsonsize() (524 octets pour ce document à 6 notes), une note pèse environ 87 octets.

(b) 520 notes (10 ans d'inspections hebdomadaires) ⇒ document d'environ 25 Ko, très loin de la limite BSON de 16 Mo (il faudrait ~190 000 notes pour l'atteindre).

(c) Avantage de l'embarqué : une seule requête findOne récupère le restaurant et tout son historique. Limite : coûteux à interroger transversalement (tous restaurants confondus) sans $unwind global. Je basculerais vers un modèle référencé au-delà de quelques Mo par document, ou dès que le besoin dominant devient l'interrogation transversale des inspections.
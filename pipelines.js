// ============================================================
// TP Jour 4 - Partie B1, B2, B3
// A executer avec : mongosh -u admin -p ipssi2025 --authenticationDatabase admin citibike < pipelines.js
// Chaque bloc est commente avec le numero de question.
// Copiez les commandes ET les resultats exacts dans reponses_jour4.md
// ============================================================

// ---------- B0 : point de controle ----------
print("=== B0 : countDocuments ===");
printjson(db.trips.countDocuments({}));
print("=== B0 : findOne ===");
printjson(db.trips.findOne());


// ---------- Q10 : champs avec espaces ----------
// (a) filtre find sur un champ avec espace : guillemets obligatoires (notation crochets)
print("=== Q10a : find sur 'start station id' ===");
printjson(db.trips.find({ "start station id": 476 }).limit(1).toArray());

// (b) reference dans un $group : meme regle, toujours entre guillemets, precede de $
print("=== Q10b : group sur 'start station id' ===");
printjson(db.trips.aggregate([
  { $group: { _id: "$start station id", n: { $sum: 1 } } },
  { $limit: 3 }
]).toArray());
// Explication : "start station id" est un nom de champ avec espace. En JS/mongosh,
// une CLE d'objet contenant un espace doit etre entre guillemets : { "start station id": 476 }.
// Sans les guillemets -> db.trips.find({ start station id: 476 }) est un SyntaxError JavaScript
// (le parseur mongosh n'accepte pas un espace dans un identifiant nu).
// Meme regle pour le $group : "$start station id" est une STRING (le $ + nom de champ),
// donc l'espace a l'interieur de la chaine ne pose aucun probleme, contrairement a une cle nue.


// ---------- Q11 : plage temporelle ----------
print("=== Q11 : plage temporelle ===");
printjson(db.trips.aggregate([
  { $group: {
      _id: null,
      debut: { $min: "$start time" },
      fin:   { $max: "$stop time" }
  } }
]).toArray());


// ---------- Q12 : Top 5 stations de depart ----------
print("=== Q12 : Top 5 stations de depart ===");
printjson(db.trips.aggregate([
  { $group: { _id: "$start station name", n: { $sum: 1 } } },
  { $sort: { n: -1 } },
  { $limit: 5 }
]).toArray());


// ---------- Q13 : repartition par usertype ----------
print("=== Q13 : usertype - count + duree moyenne ===");
printjson(db.trips.aggregate([
  { $group: {
      _id: "$usertype",
      n: { $sum: 1 },
      dureeMoyenne: { $avg: "$tripduration" }
  } }
]).toArray());


// ---------- Q14 : trajets par jour ----------
print("=== Q14 : trajets par jour ===");
printjson(db.trips.aggregate([
  { $group: {
      _id: { $dateTrunc: { date: "$start time", unit: "day" } },
      n: { $sum: 1 }
  } },
  { $sort: { _id: 1 } }
]).toArray());


// ---------- Q15 : heure de pointe ----------
print("=== Q15 : trajets par heure de depart (top 5) ===");
printjson(db.trips.aggregate([
  { $group: { _id: { $hour: "$start time" }, n: { $sum: 1 } } },
  { $sort: { n: -1 } },
  { $limit: 5 }
]).toArray());


// ---------- Q16 : distribution des durees ($bucket) ----------
print("=== Q16 : bucket tripduration ===");
printjson(db.trips.aggregate([
  { $bucket: {
      groupBy: "$tripduration",
      boundaries: [0, 300, 600, 1800, 3600, 1000000],
      default: "hors_bornes",
      output: { n: { $sum: 1 } }
  } }
]).toArray());


// ---------- Q17 : boucles (depart = arrivee) ----------
print("=== Q17 : trajets en boucle ===");
printjson(db.trips.aggregate([
  { $match: { $expr: { $eq: ["$start station id", "$end station id"] } } },
  { $count: "boucles" }
]).toArray());


// ============================================================
// B2 - Qualite de donnees et optimiseur
// ============================================================

// ---------- Q18 : birth year piege ----------
print("=== Q18a : birth year string vs int ===");
printjson(db.trips.aggregate([
  { $group: { _id: { $type: "$birth year" }, n: { $sum: 1 } } }
]).toArray());

print("=== Q18b : croisement type x usertype ===");
printjson(db.trips.aggregate([
  { $group: {
      _id: { type: { $type: "$birth year" }, usertype: "$usertype" },
      n: { $sum: 1 }
  } }
]).toArray());
// Piste : comparez ces effectifs a la repartition usertype de Q13.
// Un filtre { "birth year": { $lt: 1950 } } ne compare qu'aux valeurs NUMERIQUES :
// BSON compare par type ; les chaines ne "matchent" jamais un $lt numerique -> faux negatifs silencieux.


// ---------- Q19 : age moyen (annees numeriques uniquement) ----------
print("=== Q19 : age moyen 2016 ===");
printjson(db.trips.aggregate([
  { $match: { "birth year": { $type: "number" } } },
  { $project: { age: { $subtract: [2016, "$birth year"] } } },
  { $group: {
      _id: null,
      ageMoyen: { $avg: "$age" },
      n: { $sum: 1 },
      ageMax: { $max: "$age" }
  } }
]).toArray());


// ---------- Q20 : valeurs aberrantes de duree ----------
print("=== Q20a : trajets > 3h et > 24h ===");
printjson(db.trips.aggregate([
  { $facet: {
      plus3h:  [ { $match: { tripduration: { $gt: 10800 } } }, { $count: "n" } ],
      plus24h: [ { $match: { tripduration: { $gt: 86400 } } }, { $count: "n" } ]
  } }
]).toArray());

print("=== Q20b : top 3 trajets les plus longs ===");
printjson(db.trips.find({}, { tripduration: 1, usertype: 1, _id: 0 })
  .sort({ tripduration: -1 })
  .limit(3)
  .toArray());


// ---------- Q21 : duree moyenne par usertype hors aberrants ----------
print("=== Q21 : duree moyenne hors trajets > 3h ===");
printjson(db.trips.aggregate([
  { $match: { tripduration: { $lte: 10800 } } },
  { $group: {
      _id: "$usertype",
      n: { $sum: 1 },
      dureeMoyenne: { $avg: "$tripduration" }
  } }
]).toArray());

print("=== Q21c : nombre de trajets exclus ===");
printjson(db.trips.countDocuments({ tripduration: { $gt: 10800 } }));


// ---------- Q22 : $match en premier - verification par explain ----------
// Pipeline A : match puis group
var pipelineA = [
  { $match: { usertype: "Subscriber" } },
  { $group: { _id: "$start station id", n: { $sum: 1 } } }
];
// Pipeline B : group puis match (logiquement equivalent)
var pipelineB = [
  { $group: { _id: { s: "$start station id", u: "$usertype" }, n: { $sum: 1 } } },
  { $match: { "_id.u": "Subscriber" } }
];

print("=== Q22 : explain pipeline A (match puis group) ===");
printjson(db.trips.explain("executionStats").aggregate(pipelineA));

print("=== Q22 : explain pipeline B (group puis match) ===");
printjson(db.trips.explain("executionStats").aggregate(pipelineB));
// Regardez dans les deux explain() le champ executionStats.totalDocsExamined
// et le stage "$cursor" / "queryPlanner" -> l'optimiseur remonte le $match
// AVANT le $group dans le pipeline B pour qu'il s'execute au niveau du curseur,
// des lors qu'il ne depend pas d'un champ calcule par le $group.


// ---------- Q23 : limite de l'optimiseur ----------
var pipelineC = [
  { $group: { _id: "$start station id", n: { $sum: 1 } } },
  { $match: { n: { $gt: 50 } } }
];
print("=== Q23 : explain pipeline C (match sur champ calcule) ===");
printjson(db.trips.explain("executionStats").aggregate(pipelineC));

print("=== Q23 : nombre de stations > 50 departs ===");
printjson(db.trips.aggregate(pipelineC).toArray().length);
// Ici, $match porte sur "n", qui EST CREE par le $group -> impossible de le
// remonter avant : l'optimiseur ne peut pas deplacer un filtre sur un champ
// qui n'existe pas encore au moment du scan initial.
// Regle generale : l'optimiseur ne peut remonter un $match que s'il porte
// uniquement sur des champs presents dans les documents source (pas sur des
// champs produits par un stage precedent : $group, $project calcule, $unwind...).


// ============================================================
// B3 - Materialisation et jointure
// ============================================================

// ---------- Q24 : $merge pour creer 'stations' ----------
print("=== Q24 : creation de la collection stations ===");
db.trips.aggregate([
  { $group: {
      _id: "$start station id",
      nom: { $first: "$start station name" },
      position: { $first: "$start station location" },
      departs: { $sum: 1 }
  } },
  { $merge: { into: "stations", whenMatched: "replace" } }
]);

print("=== Q24 : nombre de stations ===");
printjson(db.stations.countDocuments({}));

print("=== Q24 : top 3 stations par departs ===");
printjson(db.stations.find().sort({ departs: -1 }).limit(3).toArray());


// ---------- Q26 : $lookup ----------
print("=== Q26 : top 5 stations d'arrivee avec nom via lookup ===");
printjson(db.trips.aggregate([
  { $group: { _id: "$end station id", n: { $sum: 1 } } },
  { $sort: { n: -1 } },
  { $limit: 5 },
  { $lookup: {
      from: "stations",
      localField: "_id",
      foreignField: "_id",
      as: "station"
  } },
  { $unwind: "$station" },
  { $project: { _id: 0, stationId: "$_id", nom: "$station.nom", n: 1 } }
]).toArray());
// Comparez ce classement au Top 5 departs de Q12 : une station presente dans
// les deux classements, avec un flux net entrant tres superieur au flux
// sortant, peut signaler un desequilibre logistique (rebalancing necessaire).
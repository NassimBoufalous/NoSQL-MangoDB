// ============================================================
// TP Jour 4 - Partie B4 : index geospatial 2dsphere
// A executer avec : mongosh -u admin -p ipssi2025 --authenticationDatabase admin citibike < geo.js
// Point de reference : Times Square [-73.9855, 40.7580] (longitude, latitude)
// ============================================================

var timesSquare = { type: "Point", coordinates: [-73.9855, 40.7580] };

// ---------- Q27 : $near SANS index -> doit echouer ----------
print("=== Q27 : $near sans index (doit lever une erreur) ===");
try {
  printjson(db.trips.find({
    "start station location": {
      $near: { $geometry: timesSquare, $maxDistance: 500 }
    }
  }).toArray());
} catch (e) {
  print("ERREUR ATTENDUE :");
  print(e);
}
// $near (contrairement a $geoWithin/$geoIntersects) EXIGE un index 2dsphere ou 2d
// car il ne peut pas etre execute par un simple COLLSCAN : il repose sur la
// structure de l'index pour trier par distance de facon efficace.


// ---------- Q28 : creation de l'index + requete ----------
print("=== Q28 : creation index 2dsphere ===");
printjson(db.trips.createIndex({ "start station location": "2dsphere" }));

print("=== Q28 : $near avec index ===");
var resultatsNear = db.trips.find({
  "start station location": {
    $near: { $geometry: timesSquare, $maxDistance: 500 }
  }
}, { "start station name": 1, _id: 0 }).toArray();
printjson(resultatsNear.length);
printjson(resultatsNear.slice(0, 5));
// $near renvoie les resultats TRIES PAR DISTANCE CROISSANTE (le plus proche en premier).


// ---------- Q29 : countDocuments avec $near -> echoue, utiliser $geoWithin ----------
print("=== Q29a : countDocuments avec $near (doit lever une erreur) ===");
try {
  printjson(db.trips.countDocuments({
    "start station location": {
      $near: { $geometry: timesSquare, $maxDistance: 500 }
    }
  }));
} catch (e) {
  print("ERREUR ATTENDUE :");
  print(e);
}
// countDocuments() est implemente en interne comme une agregation ($group + $sum),
// et $near ne peut etre utilise QUE dans un stage find() classique ou comme
// premier stage $geoNear d'un pipeline - pas comme filtre $match ordinaire.

function rayonRadians(km) {
  return km / 6378.1;
}

print("=== Q29b : trajets a moins de 500 m avec $geoWithin/$centerSphere ===");
printjson(db.trips.countDocuments({
  "start station location": {
    $geoWithin: {
      $centerSphere: [timesSquare.coordinates, rayonRadians(0.5)]
    }
  }
}));

print("=== Q29c : trajets a moins de 1000 m avec $geoWithin/$centerSphere ===");
printjson(db.trips.countDocuments({
  "start station location": {
    $geoWithin: {
      $centerSphere: [timesSquare.coordinates, rayonRadians(1)]
    }
  }
}));


// ---------- Q30 : $geoNear sur la collection stations ----------
print("=== Q30 : creation index 2dsphere sur stations ===");
printjson(db.stations.createIndex({ position: "2dsphere" }));

print("=== Q30 : geoNear stations < 1km de Times Square ===");
printjson(db.stations.aggregate([
  { $geoNear: {
      near: timesSquare,
      distanceField: "distanceMetres",
      maxDistance: 1000,          // en metres, unite native de $geoNear sur donnees GeoJSON
      spherical: true
  } },
  { $project: {
      _id: 0,
      nom: 1,
      departs: 1,
      distanceMetres: { $round: ["$distanceMetres", 0] }
  } },
  { $sort: { distanceMetres: 1 } }
]).toArray());
// $geoNear DOIT etre le premier stage du pipeline car il s'appuie directement
// sur l'index geospatial pour calculer et trier par distance ; place ailleurs,
// il ne peut plus s'appuyer sur un index (le moteur ne sait plus sur quel
// sous-ensemble de documents et dans quel ordre operer).
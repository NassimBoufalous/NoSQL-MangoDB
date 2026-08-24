db = db.getSiblingDB('nyc');

print("=== RAPPORT NYC RESTAURANTS - MODULE MIA4 JOUR 1 ===");
print("");

// 1. Nombre total de restaurants
const total = db.restaurants.countDocuments({});
print("1) Nombre total de restaurants : " + total);
print("");

// 2. Top 5 des cuisines les plus fréquentes
print("2) Top 5 des cuisines les plus fréquentes :");
const cuisines = db.restaurants.distinct("cuisine");
let cuisineCounts = [];
cuisines.forEach(function (c) {
  cuisineCounts.push({ cuisine: c, count: db.restaurants.countDocuments({ cuisine: c }) });
});
cuisineCounts.sort(function (a, b) { return b.count - a.count; });
for (let i = 0; i < 5; i++) {
  print("   " + (i + 1) + ". " + cuisineCounts[i].cuisine + " : " + cuisineCounts[i].count);
}
print("");

// 3. Nombre de restaurants par arrondissement
print("3) Nombre de restaurants par arrondissement :");
const boroughs = db.restaurants.distinct("borough");
boroughs.forEach(function (b) {
  const count = db.restaurants.countDocuments({ borough: b });
  print("   " + b + " : " + count);
});
print("");

// Écart avec la Q1 (25359 restaurants au départ)
const ecart = total - 25359;
print("=== Écart avec le total initial (Q1 = 25359) ===");
print("Écart : " + ecart + " document(s)");
print("Explication : +1 (insertion Q20 - mon restaurant fictif Montpellier) - 51 (suppression Q25 des");
print("documents borough: 'Missing') = " + ecart + ". La liste des arrondissements (point 3) contient");
print("désormais 'Montpellier' (1 document), qui n'existait pas dans le jeu de données d'origine.");
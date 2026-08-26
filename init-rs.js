// init-rs.js — initialisation du Replica Set rs0
// mongo1 reçoit priority: 2 pour être élu primary de façon déterministe
// au démarrage (voir Q2) : à priorité égale, l'élection dépendrait de l'ordre
// d'arrivée des heartbeats, donc non reproductible.

rs.initiate({
  _id: "rs0",
  members: [
    { _id: 0, host: "mongo1:27017", priority: 2 },
    { _id: 1, host: "mongo2:27017", priority: 1 },
    { _id: 2, host: "mongo3:27017", priority: 1 }
  ]
});
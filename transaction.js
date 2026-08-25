// TP Jour 2 — Q19 : Transaction ACID multi-documents
// Scénario modération : supprimer un commentaire ET décrémenter
// num_mflix_comments du film associé, de façon atomique.
//
// Prérequis : instance MongoDB en replica set sur le port 27018
//   docker run -d --name mongo-rs -p 27018:27017 mongo:7.0 --replSet rs0
//   docker exec mongo-rs mongosh --eval "rs.initiate()"
// Puis réimporter movies et comments sur cette instance (port 27018).
//
// Exécution :
//   docker cp .\transaction.js mongo-rs:/tmp/transaction.js
//   docker exec -i mongo-rs mongosh -u admin -p ipssi2025 --authenticationDatabase admin mflix --file /tmp/transaction.js

const db = db.getSiblingDB("mflix");

// --- 1) Choisir 2 commentaires dont le film référencé existe réellement ---
// (le jeu de données contient des commentaires orphelins, cf. Q2 — on les évite ici
// via un $lookup qui ne garde que les commentaires dont le film existe bel et bien)
const validComments = db.comments.aggregate([
  { $lookup: { from: "movies", localField: "movie_id", foreignField: "_id", as: "m" } },
  { $match: { m: { $ne: [] } } },
  { $limit: 2 }
]).toArray();

const sampleComment = validComments[0];
const sampleComment2 = validComments[1];

print("=== Commentaire choisi pour le test (transaction 1) ===");
printjson({ _id: sampleComment._id, movie_id: sampleComment.movie_id });

const movieBefore = db.movies.findOne({ _id: sampleComment.movie_id }, { title: 1, num_mflix_comments: 1 });
print("=== Film AVANT transaction ===");
printjson(movieBefore);

// --- 2) Transaction réussie : suppression + décrément atomique ---
print("\n=== Transaction 1 : COMMIT (cas nominal) ===");

const session = db.getMongo().startSession();
session.startTransaction();

try {
  const sessionDb = session.getDatabase("mflix");

  sessionDb.comments.deleteOne({ _id: sampleComment._id });
  sessionDb.movies.updateOne(
    { _id: sampleComment.movie_id },
    { $inc: { num_mflix_comments: -1 } }
  );

  session.commitTransaction();
  print("Transaction validée (commitTransaction).");
} catch (e) {
  session.abortTransaction();
  print("Transaction annulée suite à une erreur : " + e);
} finally {
  session.endSession();
}

const movieAfter = db.movies.findOne({ _id: sampleComment.movie_id }, { title: 1, num_mflix_comments: 1 });
const commentStillExists = db.comments.findOne({ _id: sampleComment._id });

print("=== Film APRÈS transaction ===");
printjson(movieAfter);
print("=== Le commentaire existe-t-il encore ? ===");
printjson(commentStillExists);

// --- 3) Transaction avortée volontairement : rien ne doit être appliqué ---
print("\n=== Transaction 2 : ABORT (test d'atomicité) ===");

print("=== Commentaire choisi pour le test (transaction 2) ===");
printjson({ _id: sampleComment2._id, movie_id: sampleComment2.movie_id });

const movieBefore2 = db.movies.findOne({ _id: sampleComment2.movie_id }, { title: 1, num_mflix_comments: 1 });
print("=== Film AVANT (avant abort volontaire) ===");
printjson(movieBefore2);

const session2 = db.getMongo().startSession();
session2.startTransaction();

try {
  const sessionDb2 = session2.getDatabase("mflix");

  sessionDb2.comments.deleteOne({ _id: sampleComment2._id });
  sessionDb2.movies.updateOne(
    { _id: sampleComment2.movie_id },
    { $inc: { num_mflix_comments: -1 } }
  );

  // Simulation d'une erreur au milieu du traitement -> on force un abort
  throw new Error("Erreur simulée pour tester l'abort");

  // session2.commitTransaction(); // jamais atteint
} catch (e) {
  session2.abortTransaction();
  print("Transaction annulée (abortTransaction) : " + e.message);
} finally {
  session2.endSession();
}

const movieAfter2 = db.movies.findOne({ _id: sampleComment2.movie_id }, { title: 1, num_mflix_comments: 1 });
const commentStillExists2 = db.comments.findOne({ _id: sampleComment2._id });

print("=== Film APRÈS abort (doit être identique à AVANT) ===");
printjson(movieAfter2);
print("=== Le commentaire existe-t-il encore (doit être true) ? ===");
printjson(commentStillExists2);

print("\n=== Vérification d'atomicité ===");
print("Compteur inchangé après abort : " + (movieBefore2.num_mflix_comments === movieAfter2.num_mflix_comments));
print("Commentaire toujours présent après abort : " + (commentStillExists2 !== null));
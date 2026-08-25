"""
TP Jour 2 — Partie 4 : PyMongo (Q16, Q17, Q18)
Computed Pattern (réconciliation + correction) et Subset Pattern.
"""

from pymongo import MongoClient, UpdateOne

# --- Connexion ---
# Port 27020 utilisé côté host pour éviter le conflit avec un service
# MongoDB local Windows qui écoute déjà sur 127.0.0.1:27017.
client = MongoClient(
    "mongodb://admin:ipssi2025@127.0.0.1:27020/mflix?authSource=admin&directConnection=true"
)
db = client["mflix"]
movies = db["movies"]
comments = db["comments"]


def q16_reconciliation():
    """
    Q16 — Calcule le vrai nombre de commentaires par film (via un seul $group)
    et compare au champ num_mflix_comments. Retourne un dict {movie_id: (vrai, stocké)}
    pour les films incohérents.
    """
    print("=== Q16 — Réconciliation Computed Pattern ===")

    # 1) Vrai comptage en une seule agrégation sur comments
    pipeline = [
        {"$group": {"_id": "$movie_id", "real_count": {"$sum": 1}}}
    ]
    real_counts = {doc["_id"]: doc["real_count"] for doc in comments.aggregate(pipeline)}

    # 2) Comparaison avec le champ stocké sur chaque film qui possède le champ
    incoherents = []
    cursor = movies.find(
        {"num_mflix_comments": {"$exists": True}},
        {"_id": 1, "num_mflix_comments": 1}
    )
    total_with_field = 0
    for m in cursor:
        total_with_field += 1
        stored = m["num_mflix_comments"]
        real = real_counts.get(m["_id"], 0)
        if stored != real:
            incoherents.append((m["_id"], real, stored))

    print(f"Films avec le champ num_mflix_comments : {total_with_field}")
    print(f"Films incohérents (stocké != réel) : {len(incoherents)}")
    if total_with_field:
        pct = round(100 * len(incoherents) / total_with_field, 2)
        print(f"Pourcentage d'incohérence : {pct} %")

    return incoherents, real_counts


def q17_correction(incoherents):
    """
    Q17 — Corrige num_mflix_comments avec la vraie valeur via bulk_write.
    Se base sur la liste des incohérences détectées en Q16 (movie_id, real, stored),
    qui inclut aussi les films ayant réellement 0 commentaire (real=0) alors que
    leur compteur stocké était différent de 0.
    """
    print("\n=== Q17 — Correction des compteurs (bulk_write) ===")

    operations = [
        UpdateOne({"_id": movie_id}, {"$set": {"num_mflix_comments": real}})
        for movie_id, real, stored in incoherents
    ]

    if not operations:
        print("Aucune opération à effectuer.")
        return

    result = movies.bulk_write(operations)
    print(f"Documents modifiés (modifiedCount) : {result.modified_count}")


def q18_subset_pattern():
    """
    Q18 — Subset Pattern : pour les 10 films les plus commentés, embarque
    un champ recent_comments avec les 3 commentaires les plus récents
    {name, text, date}.
    """
    print("\n=== Q18 — Subset Pattern (10 films les plus commentés) ===")

    # Top 10 films les plus commentés
    top10 = list(comments.aggregate([
        {"$group": {"_id": "$movie_id", "nb": {"$sum": 1}}},
        {"$sort": {"nb": -1}},
        {"$limit": 10}
    ]))

    for entry in top10:
        movie_id = entry["_id"]

        recent = list(comments.find(
            {"movie_id": movie_id},
            {"_id": 0, "name": 1, "text": 1, "date": 1}
        ).sort("date", -1).limit(3))

        movies.update_one(
            {"_id": movie_id},
            {"$set": {"recent_comments": recent}}
        )

        movie_title = movies.find_one({"_id": movie_id}, {"title": 1}).get("title")
        print(f"{movie_title} ({entry['nb']} commentaires) -> "
              f"{len(recent)} commentaires embarqués")

    # Vérification sur un film
    sample = movies.find_one(
        {"_id": top10[0]["_id"]},
        {"title": 1, "recent_comments": 1}
    )
    print("\nVérification sur le film le plus commenté :")
    print(f"Titre : {sample['title']}")
    print(f"Nombre de sous-documents dans recent_comments : {len(sample.get('recent_comments', []))}")


if __name__ == "__main__":
    incoherents, real_counts = q16_reconciliation()
    q17_correction(incoherents)

    # Re-vérification : Q16 doit maintenant renvoyer 0 incohérence
    print("\n=== Re-vérification après correction ===")
    incoherents_after, _ = q16_reconciliation()

    q18_subset_pattern()

    client.close()
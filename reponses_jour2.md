# Réponses Jour 2 — MFlix

> Module MIA4 · Conception et intégration d'un SGBD NoSQL — IPSSI Montpellier
> Les résultats chiffrés doivent être exécutés dans votre instance puis reportés **exactement** : ils dépendent des index déjà présents et d'une éventuelle modification préalable de la base.

---

## Partie 0 — Import des données

```powershell
curl.exe -L -o movies.json https://raw.githubusercontent.com/neelabalan/mongodb-sample-dataset/main/sample_mflix/movies.json
curl.exe -L -o comments.json https://raw.githubusercontent.com/neelabalan/mongodb-sample-dataset/main/sample_mflix/comments.json

docker cp movies.json mongo-ipssi:/tmp/movies.json
docker cp comments.json mongo-ipssi:/tmp/comments.json

docker exec mongo-ipssi mongoimport -u admin -p ipssi2025 --authenticationDatabase admin `
  --db mflix --collection movies --drop --file /tmp/movies.json

docker exec mongo-ipssi mongoimport -u admin -p ipssi2025 --authenticationDatabase admin `
  --db mflix --collection comments --drop --file /tmp/comments.json
```


---

## Partie 1 — Modélisation & intégrité référentielle

### Q1 — Comptages de base

```javascript
use('mflix');
db.movies.countDocuments();
db.comments.countDocuments();
db.movies.distinct('genres').length;
```

**Résultat :
{
  movies: 23539,
  comments: 50304,
  genres: 25
}

### Q2 — Commentaires orphelins

```javascript
db.comments.aggregate([
  { $lookup: { from: 'movies', localField: 'movie_id', foreignField: '_id', as: 'm' } },
  { $match: { m: { $size: 0 } } },
  { $count: 'orphans' }
]);
```

**Résultat :
[
  {
    orphans: 9224
  }
]

### Q3 — Films distincts référencés par au moins un commentaire

```javascript
db.comments.aggregate([
  { $group: { _id: '$movie_id' } },
  { $count: 'distinct_movies' }
]);
```

**Résultat :
{ distinct_movies: 14245 } 

### Q4 — Computed Pattern : écart du compteur

```javascript
// (a) Films portant le champ
db.movies.countDocuments({ num_mflix_comments: { $exists: true } });

// (b) Cas "The Taking of Pelham 1 2 3"
db.movies.findOne({ title: 'The Taking of Pelham 1 2 3' }, { num_mflix_comments: 1 });
db.comments.countDocuments({ movie_id: /* ObjectId du film relevé en (b) */ });
```

| Question | Résultat |
|---|---|
| (a) Films avec `num_mflix_comments` | 15740
| (b) Valeur du compteur (Pelham 1 2 3) | 437 |
| (b) Nombre réel de commentaires |161 |
| (c) Écart absolu : 276 commentaires
        Écart relatif : 171,43% 

**(c)** Surestimation

**(d)** 
Le site afficherait 437 commentaires sous le film, alors que la collection `comments` en contient réellement 161. L'utilisateur verrait donc un nombre incorrect sur la fiche du film. S'il ouvre la liste complète, il trouverait 161 commentaires et non 437.

Cet écart montre qu'un compteur dénormalisé améliore les lectures, mais qu'il doit être synchronisé lors de chaque ajout ou suppression. Il est également nécessaire de prévoir une vérification périodique pour détecter et corriger les incohérences.

### Q5 — Type bracketing sur `year`

```javascript
db.movies.countDocuments({ year: { $type: 'string' } });
```

**Résultat : 37


**Explication :** MongoDB compare les valeurs selon un ordre de types (le *type bracketing*) : un filtre `{ year: { $gte: 2000 } }` ne compare qu'à l'intérieur du même type BSON. Les documents où `year` est une chaîne sont donc silencieusement ignorés par une comparaison numérique, sans erreur ni avertissement.

### Q6 — `imdb.rating` vide

```javascript
db.movies.countDocuments({ 'imdb.rating': '' });
```

**Résultat : 61


**Piège :** une chaîne vide `""` n'est pas une valeur numérique ; si elle n'est pas explicitement filtrée avant un `$avg`, elle est soit exclue silencieusement (si l'opérateur ignore les non-numériques), soit source d'erreur selon le pipeline, faussant potentiellement la moyenne calculée.

---

## Partie 2 — Indexation & `explain()`

Voir le détail complet des commandes et métriques dans **`index_bench.md`**.

### Q7 — Index multi-clés sur `genres`

Résumé : avant l'index, `find({ genres: "Film-Noir" })` produit un **COLLSCAN** (balayage complet, `totalDocsExamined` = 23539). Après `createIndex({ genres: 1 })`, le plan passe en **IXSCAN → FETCH**, avec `totalDocsExamined` ≈ `nReturned`.

### Q8 — Index composé & règle ESR

Ordre retenu : `{ genres: 1, "imdb.rating": -1, year: 1 }`.

- **Equality** (`genres`) en premier : réduit l'ensemble de documents dès la première clé d'index.
- **Sort** (`imdb.rating`) en second : permet à MongoDB de restituer les résultats déjà triés, sans étape `SORT` en mémoire.
- **Range** (`year`) en dernier : une comparaison de plage (`$gte`) ne peut être suivie efficacement que si elle est la dernière clé exploitée.

Nombre de films `{ genres: "Drama", year: { $gte: 2000 } }` : 7761.

Vérification : `explain("executionStats")` avec cet index ne montre pas de stage `SORT` dans le plan gagnant.

### Q9 — Index text vs `$regex`

| Requête | Résultat |
|---|---|
| (a) `$regex: /Godfather/` sur `title` | 5 |
| (b) `$text: "godfather"` (index text sur `title`+`plot`) | 12 |
| (c) Écart | 12-5 =  7 |
| (d) `$text: "godfathers"` |12 — identique grâce au **stemming** |

**(c)** La version `$text` trouve des films supplémentaires dont le mot « godfather » apparaît dans le **plot** (synopsis) et non dans le titre — ce que le `$regex` sur `title` seul ne peut pas détecter.

**(d)** `$text` applique un stemming qui rapproche « godfather » et « godfathers » d'une même racine ; les deux recherches donnent donc un nombre de résultats identique ou très proche. Un `$regex` équivalent (`/godfathers/`) aurait raté tous les documents contenant seulement la forme singulière, car il fait une correspondance littérale sans normalisation linguistique.

**(e)** Le `$regex` reste préférable pour rechercher une **sous-chaîne qui n'est pas un mot entier** — un fragment de référence produit, un numéro de série, un extrait d'URL — car `$text` découpe le contenu en mots entiers et ne peut pas retrouver un motif partiel à l'intérieur d'un mot.

### Q10 — Index existants

```javascript
db.movies.getIndexes();
db.movies.dropIndex("title_text_plot_text");
```

L'index non créé manuellement mais toujours présent est l'index par défaut sur `_id` (`_id_`), créé automatiquement par MongoDB à la création de la collection.

**Pourquoi un index inutilisé est un coût pur :** chaque écriture (insert/update/delete) doit mettre à jour toutes les structures d'index existantes, même celles jamais consultées en lecture. Un index inutilisé ralentit donc les écritures et occupe de la RAM, sans jamais apporter de bénéfice de lecture en contrepartie.

---

## Partie 3 — Agrégation analytique (Q11–Q15)
Les pipelines complets sont dans **`analyses.js`**. Résultats :
 
**Q11 — Top 5 genres par nombre de films**
 
| Genre | Nombre de films |
|---|---|
| Drama | 13789 |
| Comedy | 7024 |
| Romance | 3665 |
| Crime | 2678 |
| Thriller | 2658 |
 
**Q12 — Top 3 décennies par nombre de films**
 
| Décennie | Nombre de films |
|---|---|
| 2000 | 7749 |
| 2010 | 5972 |
| 1990 | 3773 |
 
**Q13 — Note IMDB moyenne des films Drama**
 
Moyenne : **6.8305** (arrondie à 4 décimales), calculée sur **13751** films (notes numériques uniquement).
 
**Q14 — Top 3 réalisateurs par nombre de films**
 
| Réalisateur | Nombre de films |
|---|---|
| Woody Allen | 40 |
| John Ford | 35 |
| Takashi Miike | 34 |
 
**Q15 — Top 5 films les plus commentés**
 
| Titre | Nombre de commentaires |
|---|---|
| The Taking of Pelham 1 2 3 | 161 |
| Ocean's Eleven | 158 |
| 50 First Dates | 158 |
| Terminator Salvation | 158 |
| About a Boy | 158 |

## Partie 4 — PyMongo (Q16–Q18)
 
Le script **`patterns.py`** :
 
- **Q16** calcule le nombre réel de commentaires par film via un unique `$group` sur `comments`, charge le résultat dans un dictionnaire Python, puis compare à `num_mflix_comments`.

  - Films portant le champ `num_mflix_comments` : **15740**
  - Films incohérents (première mesure) : **8291** sur 15740, soit **52.67 %**

- **Q17** corrige les compteurs avec `bulk_write` (liste d'`UpdateOne`).
  - `modifiedCount` : **8291**

  - Relance de Q16 après correction : **0 incohérence (0.0 %)** — confirmé.

  > ⚠️ **Note technique** : la première version du script ne corrigeait que les films ayant au moins un commentaire réel, oubliant les cas où `num_mflix_comments` était non nul alors que le film n'avait **aucun** commentaire réel (`real = 0`). Ce piège a été corrigé en basant la correction sur la liste complète des incohérences détectées (et non uniquement sur les films présents dans l'agrégation `comments`), ce qui illustre bien la difficulté de fiabiliser un compteur dénormalisé.
- **Q18** applique le **Subset Pattern** : pour les 10 films les plus commentés, un champ `recent_comments` embarque les 3 commentaires les plus récents (`{ name, text, date }`).
| Film | Nb commentaires (total) | Nb embarqués |
|---|---|---|
| The Taking of Pelham 1 2 3 | 161 | 3 |
| Terminator Salvation | 158 | 3 |
| 50 First Dates | 158 | 3 |
| Ocean's Eleven | 158 | 3 |
| About a Boy | 158 | 3 |
| Sherlock Holmes | 157 | 3 |
| The Mummy | 157 | 3 |
| Hellboy II: The Golden Army | 155 | 3 |
| Anchorman: The Legend of Ron Burgundy | 154 | 3 |
| The Mummy Returns | 154 | 3 |
 
  Vérification sur le film le plus commenté (*The Taking of Pelham 1 2 3*) : le champ `recent_comments` contient bien **3** sous-documents.
 
  On n'embarque que 3 commentaires (et non la totalité, jusqu'à 161 pour ce film) afin de garder le document `movies` léger et rapide à charger pour un affichage courant (aperçu), tout en laissant l'historique complet consultable dans `comments`.
 
---
## Partie 5 — Transaction ACID (Q19)
 
```powershell
docker run -d --name mongo-rs -p 27018:27017 mongo:7.0 --replSet rs0
docker exec mongo-rs mongosh --eval "rs.initiate()"
docker cp .\movies.json mongo-rs:/tmp/movies.json
docker cp .\comments.json mongo-rs:/tmp/comments.json
docker exec mongo-rs mongoimport --db mflix --collection movies --drop --file /tmp/movies.json
docker exec mongo-rs mongoimport --db mflix --collection comments --drop --file /tmp/comments.json
docker cp .\transaction.js mongo-rs:/tmp/transaction.js
docker exec -i mongo-rs mongosh mflix --file /tmp/transaction.js
```
 
Scénario : suppression d'un commentaire **et** décrément de `num_mflix_comments` du film associé, dans une seule transaction (`startTransaction` / `commitTransaction`, avec `abortTransaction` testé en cas d'erreur simulée). Note : ce conteneur `mongo-rs` (replica set requis pour les transactions) est lancé sans authentification, contrairement à `mongo-ipssi`.
 
**Résultats obtenus**
 
*Transaction 1 — cas nominal (commit) :*
 
| État | Compteur `num_mflix_comments` | Commentaire présent ? |
|---|---|---|
| Avant (film *In the Land of the Head Hunters*) | 1 | Oui |
| Après `commitTransaction()` | **0** | **Non** (supprimé) |
 
Les deux écritures (suppression du commentaire + décrément du compteur) ont été appliquées **ensemble**, de façon atomique.
 
*Transaction 2 — test d'abort volontaire (erreur simulée au milieu du traitement) :*
 
| État | Compteur `num_mflix_comments` | Commentaire présent ? |
|---|---|---|
| Avant (film *The Land Beyond the Sunset*) | 2 | Oui |
| Après `abortTransaction()` | **2** (inchangé) | **Oui** (toujours présent) |
 
Malgré l'exécution du `deleteOne` et de l'`updateOne` **avant** l'erreur simulée, aucune des deux écritures n'a été persistée après l'abort : la transaction garantit bien un tout-ou-rien.
 
**Garanties observées :**
- **Atomicité** — confirmée expérimentalement : la transaction 2 prouve qu'un `deleteOne` et un `updateOne` déjà exécutés dans une transaction sont annulés en bloc par `abortTransaction()`, sans laisser de trace.
- **Cohérence** — l'état final de la base reste valide : jamais de compteur décrémenté sans suppression du commentaire correspondant (et inversement).
- **Isolation** — aucune autre session ne peut lire un état intermédiaire (commentaire supprimé mais compteur pas encore décrémenté) pendant que la transaction est en cours.
- **Durabilité** — après `commitTransaction()` (transaction 1), les deux écritures restent persistées (vérifié par une relecture après coup).
---
## Partie 6 — Réflexion
 
### R1 — Ce que le SGBD ne fait plus pour vous
 
Les commentaires orphelins détectés en **Q2** ( **9224** sur 50304, soit **18.34** %) montrent que MongoDB ne vérifie aucune contrainte de clé étrangère : rien n'empêche un `movie_id` de pointer vers un document supprimé ou jamais existant. Cette responsabilité d'intégrité référentielle passe entièrement à l'application. Concrètement, **près d'un commentaire sur cinq** de cette base pointe vers un film inexistant.
 
Deux stratégies pour l'application :
1. **Valider l'existence du film avant insertion du commentaire** (`findOne` sur `movies._id` avant `insertOne`) — coût : une lecture supplémentaire à chaque écriture, et ne protège pas contre une suppression ultérieure du film référencé.
2. **Contrôle périodique par batch** (job planifié exécutant une agrégation type Q2) — coût : détection non instantanée (les orphelins existent entre deux exécutions), et charge ponctuelle sur la base au moment du batch.
### R2 — Embed vs reference : la borne
 
Le film le plus commenté (Q15) porte **161** commentaires. En observant un document `comments` type :
 
```javascript
{
  _id: ObjectId('5a9427648b0beebeb69579cc'),
  name: 'Andrea Le',
  email: 'andrea_le@fakegmail.com',
  movie_id: ObjectId('573a1390f29313caabcd418c'),
  text: 'Rem officiis eaque repellendus amet eos doloribus. Porro dolor voluptatum voluptates neque culpa molestias. Voluptate unde nulla temporibus ullam.',
  date: ISODate('2012-03-26T23:20:16.000Z')
}
```
 
on estime un poids d'environ **300 octets** par commentaire (2 `ObjectId` de 12 octets chacun, une date de 8 octets, un `text` d'environ 150 caractères, un `name` et un `email` courts, plus l'overhead BSON des noms de champs).
 
Un embed de la totalité des commentaires dans ce film atteindrait donc environ **161 × 300 ≈ 48 300 octets, soit ~47 Ko** — largement en dessous des 16 Mo, y compris pour ce film qui concentre le plus de commentaires du catalogue.
 
Ce n'est donc pas la limite des 16 Mo qui tranche ici, puisqu'on en est très loin même dans le pire cas observé : la relation est **1:beaucoup non bornée** (le nombre de commentaires par film croît indéfiniment avec le temps), les commentaires ont un **cycle de vie propre** (modération, suppression indépendante du film — comme démontré en Q19), et ils sont **rarement lus avec la fiche film complète** dans tous les contextes (ex. liste de films sans avoir besoin des commentaires). Le reference reste donc le bon choix structurel, motivé par la nature de la relation bien avant que la taille ne devienne un problème.
 
Un embed reste pertinent dans un cas précis : un **sous-ensemble borné et récent** (le Subset Pattern de Q18), utilisé pour accélérer l'affichage principal sans payer le coût d'une jointure, tout en conservant l'historique complet en reference.
 
### R3 — ESR vérifié par l'expérience
 
L'ordre Equality → Sort → Range est optimal car :
- **Equality** d'abord permet à l'index de réduire immédiatement l'ensemble de documents à un sous-arbre du B-Tree.
- **Sort** ensuite permet à MongoDB de lire les documents déjà dans l'ordre attendu directement depuis l'index, sans étape de tri en mémoire.
- **Range** en dernier car une comparaison de plage ne peut plus garantir un ordre exploitable pour les clés suivantes — la placer avant le sort casserait l'ordre trié.
Vérification expérimentale (index inversé `{ genres: 1, year: 1, "imdb.rating": -1 }`, forcé via `.hint()`) :
 
| Métrique | Index ESR `{genres, imdb.rating, year}` | Index mal ordonné `{genres, year, imdb.rating}` |
|---|---|---|
| Stage `SORT` présent ? | Non | **Oui** — `winningPlan.inputStage.stage = SORT` |
| `totalKeysExamined` | 7834 | 7761 |
| `totalDocsExamined` | 7761 | 7761 |
| `executionTimeMillis` | 8 | **19** |
 
**(a)** Avec l'index mal ordonné, un stage `SORT` apparaît bel et bien dans le `winningPlan` : MongoDB doit d'abord récupérer les 7761 documents via `IXSCAN` + `FETCH`, puis les **trier en mémoire** (`sortPattern: {"imdb.rating": -1}`, `totalDataSizeSorted: 625437` octets) avant de les renvoyer — car l'index ne peut pas fournir directement l'ordre demandé quand `year` (Range) est placé avant `imdb.rating` (Sort).
 
**(b)** L'écart de `totalKeysExamined`/`totalDocsExamined` est minime entre les deux index (7834 vs 7761), la vraie différence se joue sur le **temps d'exécution** : **19 ms contre 8 ms**, soit un index mal ordonné **environ 2,4 fois plus lent**, entièrement imputable à l'étape `SORT` en mémoire absente de l'index ESR.
 
**(c)** Si le tri en mémoire dépasse les 32 Mo autorisés par défaut (ici on est loin de la limite avec ~625 Ko), MongoDB lève une erreur (`Sort exceeded memory limit`) sauf si l'option `allowDiskUse: true` est passée à l'agrégation, auquel cas le tri est effectué en utilisant des fichiers temporaires sur disque, au prix d'une latence accrue.
 
### R4 — Patterns : le bénéfice et sa facture
 
Le Computed Pattern (`num_mflix_comments`) évite de recompter les commentaires à chaque affichage de fiche film : sans lui, chaque affichage des **14245** films distincts référencés par au moins un commentaire (Q3) nécessiterait un `count` sur `comments`, coûteux à l'échelle du catalogue.
 
Le risque est chiffré par la **Q16** : **8291** compteurs incohérents relevés sur **15740** films portant le champ, soit **52.67 %** — plus d'un film sur deux affichait un nombre de commentaires faux avant correction. Fait notable : certaines incohérences concernaient des films dont le compteur stocké était non nul alors qu'ils n'avaient **aucun** commentaire réel, illustrant que ce pattern peut diverger silencieusement de façon arbitrairement importante, pas seulement par un léger décalage.
 
**Conclusion :** ce pattern n'est acceptable en production que si les lectures dominent largement les écritures, si la mise à jour du compteur est intégrée de façon fiable (idéalement transactionnelle, cf. Q19) à chaque écriture sur `comments`, et si une réconciliation périodique (comme en Q16/Q17) est prévue pour rattraper les dérives — un taux d'incohérence de plus de 50% montre qu'une confiance aveugle dans ce type de champ dénormalisé est risquée sans ce filet de sécurité.
 
---
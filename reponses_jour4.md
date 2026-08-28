# TP Jour 4 — Réponses

## PARTIE A — Sharding appliqué

### Q1 — Rôle des 4 conteneurs

Commande :
```
cat setup-shard.sh
```

Réponse :

- **cfg1** : membre du config server replica set (cfgRS). Stocke le metadata catalog (`config.chunks`, `config.collections`, `config.shards`) : c'est la « carte » du cluster.
- **shardA, shardB** : replica sets hébergeant les données applicatives (`census.zips`), réparties selon la shard key.
- **mongos** : routeur de requêtes. Il n'héberge aucune donnée et consulte le config server pour savoir vers quel(s) shard(s) envoyer les requêtes.

**Pourquoi réduire la taille des chunks de 128 Mo à 1 Mo ?**

Dans ce TP, le dataset est petit (~29 470 documents). Avec des chunks de 128 Mo, quasiment tout le dataset resterait dans un seul chunk et il serait difficile d'observer les splits/migrations.

En production, des chunks de 1 Mo seraient en revanche une mauvaise idée : trop de chunks signifie davantage de métadonnées, de migrations et de charge CPU/IO/réseau.

### Contrôle initial

```
Base courante : census
Nombre de documents dans census.zips : 29470
Indexes de zips :
[
  { v: 2, key: { _id: 1 }, name: '_id_' },
  { v: 2, key: { state: 1 }, name: 'state_1' }
]
```

La collection `zips` possède déjà un index sur `state` — c'est logiquement la clé de shard utilisée pour ce TP.

### Q2 — Distribution après sharding sur `state`

Commande :
```
db.zips.getShardDistribution()
```

Sortie exacte :
```
Shard shardB at shardB/shardB:27018
{
  data: '1006KiB',
  docs: 9242,
  chunks: 1,
  'estimated data per chunk': '1006KiB',
  'estimated docs per chunk': 9242
}
---
Shard shardA at shardA/shardA:27018
{
  data: '2.15MiB',
  docs: 29470,
  chunks: 1,
  'estimated data per chunk': '2.15MiB',
  'estimated docs per chunk': 29470
}
---
Totals
{
  data: '3.13MiB',
  docs: 38712,
  chunks: 2,
  'Shard shardB': [ '31.31 % data', '23.87 % docs in cluster', '111B avg obj size on shard' ],
  'Shard shardA': [ '68.68 % data', '76.12 % docs in cluster', '111B avg obj size on shard' ]
}
```

- UUID de la collection : `bf150b56-8614-4332-972b-d7e087f4dfbe`
- Nombre de chunks initiaux : **6**


### Q3 — Frontières initiales des chunks

Commande :
```js
const c = db.getSiblingDB("config");
const u = c.collections.findOne({ _id: "census.zips" }).uuid;
c.chunks.find({ uuid: u }).sort({ shard: 1 }).toArray().forEach(x => {
  const borne = v => (v && v.constructor && /^(MinKey|MaxKey)$/.test(v.constructor.name))
    ? v.constructor.name : v;
  print(x.shard + " [" + borne(x.min.state) + " -> " + borne(x.max.state) + "]");
})
```

Sortie exacte :
```
shardA [KY -> MI]
shardA [MI -> NY]
shardA [NY -> TX]
shardA [TX -> MaxKey]
shardB [MinKey -> FL]
shardB [FL -> KY]
```

6 chunks au total, répartis par ordre alphabétique de `state` : shardB héberge la plage `[MinKey, KY)`, shardA héberge tout le reste `[KY, MaxKey]`.

### Q4 — Découper plus, est-ce rééquilibrer ?

Commande :
```js
["FL","MI","NY","TX"].forEach(s => sh.splitAt("census.zips", { state: s }))
```

Sortie exacte :
```
splitAt sur state = FL
Erreur/avertissement split FL : MongoServerError: new split key { state: "FL" } is a boundary key of existing chunk [{ state: "FL" },{ state: "KY" })
splitAt sur state = MI
Erreur/avertissement split MI : MongoServerError: new split key { state: "MI" } is a boundary key of existing chunk [{ state: "MI" },{ state: "NY" })
splitAt sur state = NY
Erreur/avertissement split NY : MongoServerError: new split key { state: "NY" } is a boundary key of existing chunk [{ state: "NY" },{ state: "TX" })
splitAt sur state = TX
Erreur/avertissement split TX : MongoServerError: new split key { state: "TX" } is a boundary key of existing chunk [{ state: "TX" },{ state: MaxKey })
```

Distribution après tentative de splits : **inchangée**, 6 chunks, mêmes frontières qu'en Q3 :
```
shardA [KY -> MI]
shardA [MI -> NY]
shardA [NY -> TX]
shardA [TX -> MaxKey]
shardB [MinKey -> FL]
shardB [FL -> KY]
```

Top 5 états par nombre de codes ZIP :
```js
[
  { _id: 'TX', n: 1676 },
  { _id: 'NY', n: 1596 },
  { _id: 'CA', n: 1523 },
  { _id: 'PA', n: 1458 },
  { _id: 'IL', n: 1240 }
]
```

**Conclusion Q4** : découper davantage n'est **pas** synonyme de rééquilibrer. Ici, `FL`, `MI`, `NY` et `TX` correspondent déjà exactement aux frontières de chunks existantes (Q3) : MongoDB refuse donc de créer un nouveau split, puisque la clé demandée est déjà une borne d'un chunk existant. Un split ne fait que découper un chunk en deux morceaux logiques ; il n'implique aucun déplacement de données. C'est le **balancer** (processus séparé) qui migre ensuite les chunks entre shards pour équilibrer la charge — split et migration sont deux mécanismes distincts.

### Q5 — Le piège du comptage

Commande :
```
db.zips.countDocuments({})
```
Sortie : `29470`

Commande :
```
db.zips.estimatedDocumentCount()
```
Sortie : `38712`

Écart estimé − exact = **9242**

**Explication du piège** : `countDocuments({})` effectue un vrai comptage via le query router (mongos), qui ne compte que les documents réellement possédés par chaque shard selon les métadonnées de routage à jour (il exclut les doublons/orphelins). `estimatedDocumentCount()`, en revanche, additionne les compteurs de collection stockés localement sur chaque shard — des compteurs qui peuvent inclure des **documents orphelins** : des documents physiquement encore présents sur un shard après une migration de chunk, mais qui n'appartiennent plus (au sens des métadonnées) à ce shard. Ici, l'écart de 9242 correspond exactement au nombre de documents présents sur `shardB` (Q2) : cela suggère que `shardB` contient des copies orphelines de documents qui ont depuis été migrés vers/depuis `shardA`, sans avoir été nettoyés.

Sur un cluster shardé, il faut donc systématiquement préférer `countDocuments()` (exact, mais plus coûteux) à `estimatedDocumentCount()` (rapide, mais basé sur des métadonnées locales potentiellement fausses) dès qu'on soupçonne des migrations en cours ou récentes.

### Q6 / Q7 — Requête ciblée (targeted) vs diffusée (broadcast)

**Requête 1 : filtre sur `state = "NY"`** (le champ de la shard key)

```js
db.zips.find({ state: "NY" }).explain("executionStats")
```

Résumé :
- Stage racine : **`SINGLE_SHARD`**
- `nReturned` : 1596
- `totalDocsExamined` : 1596
- `totalKeysExamined` : 1596
- Un seul shard interrogé (`shardA`), via un `IXSCAN` sur l'index `state_1` puis un `FETCH`.

**Requête 2 : filtre sur `city = "NEW YORK"`** (champ hors shard key)

```js
db.zips.find({ city: "NEW YORK" }).explain("executionStats")
```

Résumé :
- Stage racine : **`SHARD_MERGE`**
- `nReturned` : 40
- `totalDocsExamined` : 38712 (9242 sur shardB + 29470 sur shardA)
- `totalKeysExamined` : 0
- Chaque shard exécute un `COLLSCAN` (avec `SHARDING_FILTER` pour ignorer les orphelins), car aucun index n'existe sur `city`.
- Ratio broadcast `totalDocsExamined / nReturned` : **967.8**

**Conclusion Q6/Q7** : `state` étant la clé de shard, une requête qui filtre exactement dessus permet à `mongos` de calculer directement le(s) shard(s) concerné(s) et d'envoyer la requête **uniquement** à `shardA` (requête *targeted*, très efficace : `SINGLE_SHARD`). À l'inverse, filtrer sur `city` — un champ qui n'a aucun rapport avec la clé de shard — oblige `mongos` à diffuser la requête à **tous** les shards (*scatter-gather*, `SHARD_MERGE`), et comme `city` n'est indexé nulle part, chaque shard doit en plus faire un scan complet de sa portion de données. Résultat : environ 968 documents examinés pour chaque document utile renvoyé, contre un ratio de 1 pour la requête ciblée. C'est l'illustration directe de l'importance de bien choisir sa clé de shard en fonction des patterns de requêtes réels de l'application.

### Q8 — Collection `zips_hashed`

Sortie exacte :
```

Ancienne collection zips_hashed supprimée.

État actuel de zips_hashed :
Documents zips_hashed : 0
Collections présentes :
[ 'zips' ]
```

**Statut** : étape **incomplète** — la collection `zips_hashed` a été supprimée puis pas encore réimportée (0 document, elle n'apparaît même plus dans la liste des collections).

### Q9


---

## PARTIE B — Performances & diagnostic

### Q10 — Champs avec espaces


Exemple correct :
```js
db.trips.find({ "start station id": 476 })
```
et :
```js
{ $group: { _id: "$start station id" } }
```

Les champs contenant des espaces doivent être écrits entre guillemets.

### Q11 — Plage temporelle

Commande :
```js
db.trips.aggregate([
  {
    $group: {
      _id: null,
      minStart: { $min: "$start time" },
      maxStop: { $max: "$stop time" }
    }
  }
])
```

Sortie exacte :
```js
[
  {
    minStart: ISODate('2016-01-01T00:00:41.000Z'),
    maxStop: ISODate('2016-01-05T21:47:46.000Z')
  }
]
```

Commentaire : le jeu de données ne couvre pas uniquement le 1er et le 2 janvier. Il contient des trajets jusqu'au 5 janvier 2016.

### Q12 — Top 5 stations de départ

Commande :
```js
db.trips.aggregate([
  { $group: { _id: "$start station name", n: { $sum: 1 } } },
  { $sort: { n: -1 } },
  { $limit: 5 }
])
```

Sortie exacte :
```js
[
  { _id: 'Central Park S & 6 Ave', n: 114 },
  { _id: 'Lafayette St & E 8 St', n: 99 },
  { _id: 'Carmine St & 6 Ave', n: 95 },
  { _id: 'Broadway & E 14 St', n: 93 },
  { _id: 'E 17 St & Broadway', n: 86 }
]
```

### Q13 — Répartition par usertype

Commande :
```js
db.trips.aggregate([
  { $group: { _id: "$usertype", n: { $sum: 1 }, moyenne: { $avg: "$tripduration" } } }
])
```

Sortie exacte :
```js
[
  { _id: 'Customer', n: 1989, moyenne: 2610.709401709402 },
  { _id: 'Subscriber', n: 8011, moyenne: 762.3570091124703 }
]
```

Rapport entre les deux moyennes : 2610.709401709402 / 762.3570091124703 ≈ **3.42**

Les trajets des Customers sont donc en moyenne environ 3,42 fois plus longs que ceux des Subscribers.

Hypothèse métier : les Subscribers utilisent davantage Citi Bike pour des trajets réguliers domicile-travail, tandis que les Customers correspondent davantage à un usage occasionnel/touristique, potentiellement plus long.

### Q14 — Trajets par jour

Commande :
```js
db.trips.aggregate([
  { $group: { _id: { $dateTrunc: { date: "$start time", unit: "day" } }, n: { $sum: 1 } } },
  { $sort: { _id: 1 } }
])
```

Sortie exacte :
```js
[
  { _id: ISODate('2016-01-01T00:00:00.000Z'), n: 6348 },
  { _id: ISODate('2016-01-02T00:00:00.000Z'), n: 3652 }
]
```

Nombre de jours : **2**

⚠️ Q11 indique que `maxStop` atteint le 5 janvier, alors que Q14 ne donne que deux dates de départ. Cet écart peut venir de la façon dont le pipeline a été écrit ou de la structure des données — il faut conserver la sortie réelle du script sans la corriger manuellement.

### Q15 — Top 5 heures

Commande :
```js
db.trips.aggregate([
  { $group: { _id: { $hour: "$start time" }, n: { $sum: 1 } } },
  { $sort: { n: -1 } },
  { $limit: 5 }
])
```

Sortie exacte :
```js
[
  { _id: 13, n: 1061 },
  { _id: 12, n: 827 },
  { _id: 11, n: 778 },
  { _id: 15, n: 709 },
  { _id: 14, n: 685 }
]
```

Commentaire : le pic est à 13h, suivi de 12h et 11h. Le 1er janvier 2016 étant un jour férié, ce profil ne correspond pas forcément au schéma classique domicile-travail ; il reflète plus probablement des déplacements de loisir/tourisme en journée.

### Q16 — Distribution des durées

Commande :
```js
db.trips.aggregate([
  { $bucket: {
      groupBy: "$tripduration",
      boundaries: [0, 300, 600, 1800, 3600, Infinity],
      default: "autre",
      output: { n: { $sum: 1 } }
  } }
])
```

Sortie exacte :
```js
[
  { _id: 0, n: 2009 },
  { _id: 300, n: 3136 },
  { _id: 600, n: 3953 },
  { _id: 1800, n: 652 },
  { _id: 3600, n: 250 }
]
```

Tranche la plus peuplée : **600–1800 secondes** (10 à 30 minutes), avec 3953 trajets.

### Q17 — Boucles

Commande :
```js
db.trips.countDocuments({ $expr: { $eq: ["$start station id", "$end station id"] } })
```

Sortie exacte : `316`

### Q18 — Le champ piégé `birth year`

**Type des valeurs**

Commande :
```js
db.trips.aggregate([{ $group: { _id: { $type: "$birth year" }, n: { $sum: 1 } } }])
```

Sortie exacte :
```js
[
  { _id: 'int', n: 8011 },
  { _id: 'string', n: 1989 }
]
```

**Croisement avec usertype**

Commande :
```js
db.trips.aggregate([
  { $group: { _id: { usertype: "$usertype", birthType: { $type: "$birth year" } }, n: { $sum: 1 } } }
])
```

Sortie exacte :
```js
[
  { _id: { usertype: 'Customer', birthType: 'string' }, n: 1989 },
  { _id: { usertype: 'Subscriber', birthType: 'int' }, n: 8011 }
]
```

Découverte : correspondance exacte avec Q13 — les Customers ont `birth year` stocké en string, les Subscribers en int.

### Q19 — Âge moyen 2016

Commande :
```js
db.trips.aggregate([
  { $match: { "birth year": { $type: "int" } } },
  { $group: {
      _id: null,
      moyenneAge: { $avg: { $subtract: [2016, "$birth year"] } },
      effectif: { $sum: 1 },
      ageMax: { $max: { $subtract: [2016, "$birth year"] } }
  } }
])
```

Sortie exacte :
```js
[
  { moyenneAge: 39.85744601173386, effectif: 8011, ageMax: 131 }
]
```

Âge maximum crédible ? **Non** — 131 ans est manifestement aberrant.

Action en production : isoler/flaguer la donnée, vérifier le document source et mettre en place une règle de qualité des données plutôt que de supprimer silencieusement la valeur.

### Q20 — Valeurs aberrantes

Commande :
```js
db.trips.aggregate([
  { $facet: {
      plus3h: [ { $match: { tripduration: { $gt: 10800 } } }, { $count: "n" } ],
      plus24h: [ { $match: { tripduration: { $gt: 86400 } } }, { $count: "n" } ],
      top3: [
        { $sort: { tripduration: -1 } },
        { $limit: 3 },
        { $project: { _id: 0, tripduration: 1, usertype: 1 } }
      ]
  } }
])
```

Sortie exacte :
```
> 3 heures  = 54
> 24 heures = 9
```
```js
[
  { tripduration: 326222, usertype: 'Subscriber' },
  { tripduration: 279620, usertype: 'Customer' },
  { tripduration: 173357, usertype: 'Customer' }
]
```

Explication métier possible : vélo oublié/non redocké, problème de restitution, dysfonctionnement du système ou éventuel problème de capteur/données.

### Q21 — Moyennes sans trajets > 3h

Commande :
```js
db.trips.aggregate([
  { $match: { tripduration: { $lte: 10800 } } },
  { $group: { _id: "$usertype", n: { $sum: 1 }, moyenne: { $avg: "$tripduration" } } }
])
```

Sortie exacte :
```js
[
  { _id: 'Customer', n: 1948, moyenne: 1717.92659137577 },
  { _id: 'Subscriber', n: 7998, moyenne: 648.5897724431107 }
]
```

**(a) Nouvelles moyennes**
- Customer : 1717.92659137577 s
- Subscriber : 648.5897724431107 s

**(b) Écart par rapport à Q13**
- Customer : (1717.92659137577 − 2610.709401709402) / 2610.709401709402 × 100 ≈ **−34.16 %**
- Subscriber : (648.5897724431107 − 762.3570091124703) / 762.3570091124703 × 100 ≈ **−14.92 %**

Les deux populations ne sont donc pas affectées de la même manière : les Customers sont davantage influencés par les valeurs extrêmes.

**(c) Nombre de trajets exclus**
- 1989 − 1948 = 41 Customers
- 8011 − 7998 = 13 Subscribers
- Total = 54 trajets → 54 / 10000 × 100 = **0.54 %**

**(d) Valeur à communiquer**

Pour une analyse métier de la durée « normale », il vaut mieux communiquer les moyennes après exclusion des trajets > 3h, en précisant explicitement la règle :
- Customer : 1717.93 s ≈ 28.63 min
- Subscriber : 648.59 s ≈ 10.81 min

Cela évite que quelques trajets manifestement aberrants tirent fortement la moyenne vers le haut.

---

## PARTIE B5 — Diagnostic

### Q22 — Optimiseur : `$match` avant / après `$group`

**Pipeline A** (`$match` avant `$group`) :
```js
[
  { $match: { usertype: 'Subscriber' } },
  { $group: { _id: '$start station id', n: { $sum: 1 } } }
]
```

Explain A (extrait) :
- `$cursor` : `winningPlan.inputStage.stage = 'COLLSCAN'`, avec `filter: { usertype: { $eq: 'Subscriber' } }` déjà appliqué au niveau du scan.
- `totalDocsExamined: 10000`, `nReturned: 8011` avant le `$group`.
- `$group` produit ensuite `nReturned: 459` (stations distinctes chez les Subscribers).

**Pipeline B** (`$match` après `$group`, sur `_id.u`) :
```js
[
  { $group: { _id: { s: '$start station id', u: '$usertype' }, n: { $sum: 1 } } },
  { $match: { '_id.u': 'Subscriber' } }
]
```

Explain B (extrait) :
- Fait remarquable : bien que le `$match` soit écrit *après* le `$group`, le `$cursor` initial affiche déjà `parsedQuery: { usertype: { $eq: 'Subscriber' } }` — l'optimiseur d'agrégation a donc réussi à **repousser le filtre avant le `$group`**, car il détecte que `_id.u` correspond directement au champ source `usertype`.
- Mêmes stats : `totalDocsExamined: 10000`, `nReturned: 8011` avant le group.

**Conclusion Q22** : dans ce cas précis, les deux pipelines sont équivalents en performance grâce à l'optimiseur d'agrégation de MongoDB, qui sait réordonner un `$match` portant sur une clé de regroupement directement issue d'un champ source. Aucun index sur `usertype` n'existe ici (`COLLSCAN`, 10000 documents examinés dans les deux cas) — un index sur `usertype` accélérerait les deux pipelines de la même façon.

### Q23 — Limite de l'optimiseur : filtre sur champ calculé

**Pipeline C** :
```js
[
  { $group: { _id: '$start station id', n: { $sum: 1 } } },
  { $match: { n: { $gt: 50 } } },
  { $sort: { n: -1, _id: 1 } }
]
```

Explain C (extrait) :
- Le `$cursor` a un `parsedQuery: {}` **vide** : contrairement à Q22, le filtre `n > 50` ne peut **pas** être repoussé avant le `$group`, car `n` est un champ calculé (accumulateur `$sum`) qui n'existe qu'après l'agrégation.
- `totalDocsExamined: 10000` (COLLSCAN complet, sans filtre).
- `$group` : `nReturned: 462` (stations distinctes).
- `$match` : `nReturned: 34`.
- `$sort` : `nReturned: 34`.

**Conclusion Q23** : c'est la limite de l'optimiseur — un filtre sur un champ dérivé d'un accumulateur ne peut jamais être poussé avant le `$group` qui le produit, contrairement à un filtre sur un champ directement issu de la source (cas Q22).

Stations avec plus de 50 départs (34 au total) :
```js
[
  { _id: 2006, n: 114 }, { _id: 293, n: 99 }, { _id: 368, n: 95 },
  { _id: 285, n: 93 }, { _id: 497, n: 86 }, { _id: 3143, n: 80 },
  { _id: 3168, n: 76 }, { _id: 426, n: 68 }, { _id: 435, n: 67 },
  { _id: 3002, n: 67 }, { _id: 284, n: 64 }, { _id: 250, n: 63 },
  { _id: 151, n: 61 }, { _id: 504, n: 61 }, { _id: 487, n: 59 },
  { _id: 3163, n: 59 }, { _id: 499, n: 57 }, { _id: 509, n: 57 },
  { _id: 281, n: 56 }, { _id: 382, n: 56 }, { _id: 505, n: 56 },
  { _id: 3160, n: 56 }, { _id: 3165, n: 56 }, { _id: 438, n: 54 },
  { _id: 236, n: 53 }, { _id: 401, n: 53 }, { _id: 483, n: 53 },
  { _id: 402, n: 52 }, { _id: 445, n: 52 }, { _id: 519, n: 52 },
  { _id: 297, n: 51 }, { _id: 387, n: 51 }, { _id: 444, n: 51 },
  { _id: 3137, n: 51 }
]
```

Nombre de stations > 50 départs : **34**

### Q24 — Création / résultat de la collection `stations`

Nombre de stations : **462**

Top 3 départs :
```js
[
  { _id: 2006, nom: 'Central Park S & 6 Ave', departs: 114 },
  { _id: 293, nom: 'Lafayette St & E 8 St', departs: 99 },
  { _id: 368, nom: 'Carmine St & 6 Ave', departs: 95 }
]
```

### Q25


### Q26 — Top 5 arrivées avec `$lookup`

Sortie exacte :
```js
[
  { arrivees: 96, stationId: 497, nom: 'E 17 St & Broadway' },
  { arrivees: 95, stationId: 2006, nom: 'Central Park S & 6 Ave' },
  { arrivees: 91, stationId: 285, nom: 'Broadway & E 14 St' },
  { arrivees: 85, stationId: 426, nom: 'West St & Chambers St' },
  { arrivees: 85, stationId: 435, nom: 'W 21 St & 6 Ave' }
]
```

### Q27 — `$near` sans index

Résultat : **erreur**.

```
MongoServerError: ... planner returned error :: caused by :: unable to find index for $geoNear query
code: 291, codeName: 'NoQueryExecutionPlans'
```

Conclusion : `$near` (comme `$geoNear`) nécessite obligatoirement un index géospatial (`2d` ou `2dsphere`) sur le champ interrogé. Sans index, MongoDB refuse d'exécuter la requête plutôt que de faire un scan complet non trié.

### Q28 — `$near` avec index `2dsphere`

Après création d'un index `2dsphere` sur `start station location` :

Nombre de trajets renvoyés à moins de 500 m : **148**

5 premiers trajets/stations dans l'ordre `$near` :
```js
[
  { 'start station id': 493, 'start station name': 'W 45 St & 6 Ave',
    'start station location': { type: 'Point', coordinates: [-73.98291153, 40.7568001] } },
  { 'start station id': 493, 'start station name': 'W 45 St & 6 Ave',
    'start station location': { type: 'Point', coordinates: [-73.98291153, 40.7568001] } },
  { 'start station id': 493, 'start station name': 'W 45 St & 6 Ave',
    'start station location': { type: 'Point', coordinates: [-73.98291153, 40.7568001] } },
  { 'start station id': 493, 'start station name': 'W 45 St & 6 Ave',
    'start station location': { type: 'Point', coordinates: [-73.98291153, 40.7568001] } },
  { 'start station id': 2021, 'start station name': 'W 45 St & 8 Ave',
    'start station location': { type: 'Point', coordinates: [-73.98859651, 40.75929124] } }
]
```

### Q29 — `countDocuments` + `$near`, puis `$geoWithin`

`countDocuments` combiné à `$near` échoue :
```
MongoServerError: $geoNear, $near, and $nearSphere are not allowed in this context,
as these operators require sorting geospatial data. Consider using $geoWithin instead.
code: 5626500, codeName: 'Location5626500'
```

Conclusion : `$near`/`$geoNear`/`$nearSphere` imposent un tri implicite par distance, incompatible avec `countDocuments` (qui n'a pas besoin d'ordre). Il faut utiliser `$geoWithin` (avec `$centerSphere` ou équivalent) pour un simple comptage sans tri.

Résultats obtenus avec `$geoWithin` :
- Trajets à moins de 500 m : **148**
- Trajets à moins de 1000 m : **774**

### Q30 — `$geoNear` sur `stations`

Nombre de stations à moins de 1 km : **34**

Station la plus proche :
```js
[
  { _id: 493, nom: 'W 45 St & 6 Ave', departs: 4, distanceMetres: 256 }
]
```

Liste complète (34 stations, triées par distance croissante) :
```js
[
  { _id: 493,  nom: 'W 45 St & 6 Ave',            departs: 4,  distanceMetres: 256 },
  { _id: 2021, nom: 'W 45 St & 8 Ave',            departs: 33, distanceMetres: 298 },
  { _id: 173,  nom: 'Broadway & W 49 St',         departs: 24, distanceMetres: 310 },
  { _id: 465,  nom: 'Broadway & W 41 St',         departs: 10, distanceMetres: 332 },
  { _id: 524,  nom: 'W 43 St & 6 Ave',            departs: 26, distanceMetres: 362 },
  { _id: 477,  nom: 'W 41 St & 8 Ave',            departs: 17, distanceMetres: 421 },
  { _id: 529,  nom: 'W 42 St & 8 Ave',            departs: 34, distanceMetres: 465 },
  { _id: 500,  nom: 'Broadway & W 51 St',         departs: 27, distanceMetres: 510 },
  { _id: 450,  nom: 'W 49 St & 8 Ave',            departs: 35, distanceMetres: 516 },
  { _id: 510,  nom: 'W 51 St & 6 Ave',            departs: 9,  distanceMetres: 521 },
  { _id: 479,  nom: '9 Ave & W 45 St',            departs: 38, distanceMetres: 543 },
  { _id: 484,  nom: 'W 44 St & 5 Ave',            departs: 22, distanceMetres: 562 },
  { _id: 533,  nom: 'Broadway & W 39 St',         departs: 8,  distanceMetres: 575 },
  { _id: 523,  nom: 'W 38 St & 8 Ave',            departs: 23, distanceMetres: 619 },
  { _id: 3233, nom: 'E 48 St & 5 Ave',            departs: 12, distanceMetres: 633 },
  { _id: 447,  nom: '8 Ave & W 52 St',            departs: 18, distanceMetres: 636 },
  { _id: 469,  nom: 'Broadway & W 53 St',         departs: 10, distanceMetres: 651 },
  { _id: 488,  nom: 'W 39 St & 9 Ave',            departs: 38, distanceMetres: 714 },
  { _id: 362,  nom: 'Broadway & W 37 St',         departs: 15, distanceMetres: 719 },
  { _id: 449,  nom: 'W 52 St & 9 Ave',            departs: 46, distanceMetres: 764 },
  { _id: 520,  nom: 'W 52 St & 5 Ave',            departs: 25, distanceMetres: 790 },
  { _id: 3235, nom: 'E 41 St & Madison Ave',      departs: 9,  distanceMetres: 802 },
  { _id: 267,  nom: 'Broadway & W 36 St',         departs: 10, distanceMetres: 803 },
  { _id: 515,  nom: 'W 43 St & 10 Ave',           departs: 47, distanceMetres: 803 },
  { _id: 495,  nom: 'W 47 St & 10 Ave',           departs: 40, distanceMetres: 821 },
  { _id: 3234, nom: 'E 40 St & Madison Ave',      departs: 12, distanceMetres: 831 },
  { _id: 468,  nom: 'Broadway & W 55 St',         departs: 20, distanceMetres: 863 },
  { _id: 485,  nom: 'W 37 St & 5 Ave',            departs: 20, distanceMetres: 867 },
  { _id: 352,  nom: 'W 56 St & 6 Ave',            departs: 31, distanceMetres: 921 },
  { _id: 359,  nom: 'E 47 St & Park Ave',         departs: 6,  distanceMetres: 943 },
  { _id: 519,  nom: 'Pershing Square North',      departs: 52, distanceMetres: 947 },
  { _id: 517,  nom: 'Pershing Square South',      departs: 9,  distanceMetres: 959 },
  { _id: 492,  nom: 'W 33 St & 7 Ave',            departs: 39, distanceMetres: 982 },
  { _id: 456,  nom: 'E 53 St & Madison Ave',      departs: 5,  distanceMetres: 986 }
]
```

### Q31 — `explain()` avant / après index

**(a) Avant index**

Commande :
```js
db.trips.find({ "start station id": 476 }).explain("executionStats")
```

Résumé :
- stage : `COLLSCAN`
- `totalDocsExamined` : 10000
- `nReturned` : 36
- `totalKeysExamined` : 0

MongoDB a dû parcourir les 10 000 documents pour trouver les 36 correspondants.

**(b) Après création de l'index**

Commande :
```js
db.trips.createIndex({ "start station id": 1 })
db.trips.find({ "start station id": 476 }).explain("executionStats")
```

Résumé :
- stage racine : `FETCH` → `IXSCAN`
- `totalKeysExamined` : 36
- `totalDocsExamined` : 36
- `nReturned` : 36

**(c) Ratio avant / après**

- Documents examinés avant : 10000
- Documents examinés après : 36
- Ratio : 10000 / 36 ≈ **277.78**

L'index réduit le nombre de documents examinés d'un facteur d'environ 278.

Le ratio idéal `totalDocsExamined / nReturned` est ici 36/36 = **1**, exactement le cas obtenu après création de l'index.

### Q32 — Profiler

Nombre d'entrées visibles dans `system.profile` après activation du profiling : **2**

```js
[
  {
    op: 'command',
    ns: 'citibike.trips',
    command: {
      aggregate: 'trips',
      pipeline: [
        { $match: { usertype: 'Subscriber' } },
        { $group: { _id: '$start station id', n: { $sum: 1 } } },
        { $sort: { n: -1 } },
        { $limit: 5 }
      ]
    },
    millis: 4,
    planSummary: 'COLLSCAN'
  },
  {
    op: 'query',
    ns: 'citibike.trips',
    command: { find: 'trips', filter: { 'end station name': 'W 52 St & 9 Ave' } },
    millis: 2,
    planSummary: 'COLLSCAN'
  }
]
```

Les deux opérations capturées sont exécutées en `COLLSCAN`, ce qui confirme l'absence d'index adapté sur `usertype` et sur `end station name`.

### Q33 — Collection `system.profile`

Commande de type `db.system.profile.stats()` — éléments essentiels à retenir (le détail WiredTiger complet n'apporte rien de plus pour l'analyse) :

| Champ | Valeur |
|---|---|
| `capped` | `true` |
| `count` | 2 |
| `size` | 1944 |
| `storageSize` | 4096 |
| `maxSize` | 1048576 |
| `avgObjSize` | 972 |
| `nindexes` | 0 |
| `ns` | `citibike.system.profile` |
| `sharded` | `false` |

Point clé : `system.profile` est une **collection cappée** (`capped: true`) avec une taille maximale fixe (`maxSize`). Une fois cette taille atteinte, les entrées les plus anciennes sont automatiquement écrasées par les nouvelles (comportement FIFO), ce qui explique pourquoi il faut consulter le profiler rapidement après les tests ou augmenter sa taille pour des sessions de diagnostic plus longues.

### Q34 — Requêtes `COLLSCAN`

**Avec le filtre initial `millis > 100`** (Q34 tel que posé) :
```js
db.system.profile.find({ planSummary: "COLLSCAN", millis: { $gt: 100 } }).sort({ millis: -1 })
```
Sortie : `[]`

→ Aucune entrée ne dépasse 100 ms, ce qui est cohérent avec le jeu de données de test (petit volume, requêtes en quelques millisecondes).

**En relâchant le seuil (`millis > 0`)**, pour illustrer les COLLSCAN réellement capturés :
```js
[
  {
    op: 'command', ns: 'citibike.trips',
    command: { aggregate: 'trips', pipeline: [
      { $match: { usertype: 'Subscriber' } },
      { $group: { _id: '$start station id', n: { $sum: 1 } } },
      { $sort: { n: -1 } }, { $limit: 5 }
    ] },
    docsExamined: 10000, nreturned: 5, millis: 4, planSummary: 'COLLSCAN'
  },
  {
    op: 'query', ns: 'citibike.trips',
    command: { find: 'trips', filter: { 'end station name': 'W 52 St & 9 Ave' } },
    docsExamined: 10000, nreturned: 48, millis: 2, planSummary: 'COLLSCAN'
  }
]
```

Cela confirme que les deux requêtes scannent bien les 10 000 documents mais restent sous la barre des 100 ms, d'où le résultat vide obtenu avec le seuil initial.

---

## Tests supplémentaires (R2, R3)

### R2 — Test `$project` puis `$match`

Pipeline testé :
```js
db.trips.aggregate([
  { $project: { usertype: 0 } },
  { $match: { usertype: 'Subscriber' } }
])
```

Résultat de l'explain :
- `$project` exclut le champ `usertype` (`transformBy: { usertype: false, _id: true }`) sur les 10000 documents.
- `$match` sur `usertype` s'exécute ensuite mais renvoie **`nReturned: 0`**.

**Conclusion R2** : en excluant un champ via `$project` avant de le filtrer avec `$match`, le champ n'existe plus dans les documents en aval — le filtre ne peut donc jamais correspondre. C'est un piège classique d'ordre de pipeline : il faut toujours filtrer (`$match`) **avant** de retirer les champs dont on a besoin pour filtrer, ou ne jamais exclure un champ qu'on prévoit d'utiliser plus loin dans le pipeline.

### R3 — Médiane des durées

Sortie exacte :
```js
[
  { mediane: 579 }
]
```

La durée médiane des trajets est de **579 secondes** (environ 9 min 39 s), à comparer aux moyennes de Q13 (762 s pour les Subscribers, 2610 s pour les Customers) : la médiane, bien plus basse que la moyenne des Customers, confirme que la distribution des durées est fortement asymétrique (tirée vers le haut par les valeurs extrêmes vues en Q20).


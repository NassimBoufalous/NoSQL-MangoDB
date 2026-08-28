# bench_shard.md — Partie A : mesures de sharding

> Les résultats ci-dessous viennent des commandes exécutées sur le cluster `cfg1` / `shardA` / `shardB` / `mongos`.
>
> Version utilisée : MongoDB 7.0.40.

---

## 1. Distribution avant rééquilibrage forcé (Q2)

Commande :

```javascript
use census

db.zips.getShardDistribution()
```

Résultat observé :

```text
Shard shardB at shardB/shardB:27018
{
  data: '1006KiB',
  docs: 9242,
  chunks: 2,
  'estimated data per chunk': '503KiB',
  'estimated docs per chunk': 4621
}
```

Au début, on avait donc **2 chunks**.

La répartition n’est pas parfaitement équilibrée. La shard key utilisée est `state`, qui ne permet pas une répartition très fine puisque le nombre de valeurs possibles est limité. En plus, les États n’ont pas tous le même nombre de documents.

Par exemple :

* TX : 1 676 documents
* NY : 1 596 documents
* CA : 1 523 documents

Cela explique pourquoi certains chunks peuvent être plus chargés que d’autres.

---

## 2. Frontières des chunks (Q3)

Commande :

```javascript
use census

const c = db.getSiblingDB("config");

const u = c.collections.findOne({ _id: "census.zips" }).uuid;

c.chunks.find({ uuid: u }).sort({ shard: 1 }).toArray().forEach(x => {
  const borne = v => (v && v.constructor && /^(MinKey|MaxKey)$/.test(v.constructor.name))
    ? v.constructor.name
    : v;

  print(x.shard + " [" + borne(x.min.state) + " -> " + borne(x.max.state) + "]");
})
```

Résultat :

```text
shardA [KY -> MI]
shardA [MI -> NY]
shardA [NY -> TX]
shardA [TX -> MaxKey]
shardB [MinKey -> FL]
shardB [FL -> KY]
```

La première coupure observée se fait à **KY**.

`MinKey` correspond à la plus petite valeur BSON possible et `MaxKey` à la plus grande.

La coupure à `KY` n’est pas située au milieu de l’alphabet. Le but du balancer n’est pas de séparer les États alphabétiquement. Il cherche surtout à répartir les données entre les shards.

---

## 3. Distribution après les coupures supplémentaires (Q4)

Commandes :

```javascript
use census

["FL", "MI", "NY", "TX"].forEach(s => {
  sh.splitAt("census.zips", { state: s })
})

// attendre environ une minute

db.zips.getShardDistribution()
```

Lors de l'exécution, les quatre commandes `splitAt()` ont renvoyé une erreur :

```text
splitAt sur state = FL
MongoServerError: new split key { state: "FL" } is a boundary key of existing chunk [{ state: "FL" },{ state: "KY" })

splitAt sur state = MI
MongoServerError: new split key { state: "MI" } is a boundary key of existing chunk [{ state: "MI" },{ state: "NY" })

splitAt sur state = NY
MongoServerError: new split key { state: "NY" } is a boundary key of existing chunk [{ state: "NY" },{ state: "TX" })

splitAt sur state = TX
MongoServerError: new split key { state: "TX" } is a boundary key of existing chunk [{ state: "TX" },{ state: MaxKey })
```

Ces erreurs montrent que `FL`, `MI`, `NY` et `TX` étaient déjà des frontières de chunks. Les commandes n'ont donc pas créé de nouveaux chunks.

La distribution obtenue est :

```text
Shard shardA at shardA/shardA:27018
{
  data: '2.15MiB',
  docs: 29470,
  chunks: 4,
  'estimated data per chunk': '551KiB',
  'estimated docs per chunk': 7367
}

Shard shardB at shardB/shardB:27018
{
  data: '1006KiB',
  docs: 9242,
  chunks: 2,
  'estimated data per chunk': '503KiB',
  'estimated docs per chunk': 4621
}

Totals
{
  data: '3.13MiB',
  docs: 38712,
  chunks: 6,
  'Shard shardA': [
    '68.68 % data',
    '76.12 % docs in cluster',
    '111B avg obj size on shard'
  ],
  'Shard shardB': [
    '31.31 % data',
    '23.87 % docs in cluster',
    '111B avg obj size on shard'
  ]
}
```

### (a) Nombre de chunks

Après les découpages, on a **6 chunks** au total :

* shardA : 4 chunks
* shardB : 2 chunks

### (c) Nombre de documents par État

Commande :

```javascript
db.zips.aggregate([
  { $group: { _id: "$state", n: { $sum: 1 } } },
  { $sort: { n: -1, _id: 1 } },
  { $limit: 5 }
]).toArray()
```

Résultat :

```javascript
[
  { _id: "TX", n: 1676 },
  { _id: "NY", n: 1596 },
  { _id: "CA", n: 1523 },
  { _id: "PA", n: 1458 },
  { _id: "IL", n: 1240 }
]
```

Le nombre de documents varie donc pas mal selon les États.

Avec `{ state: 1 }` comme shard key, tous les documents d’un même État se retrouvent dans la même plage de valeurs. Par exemple, les 1 676 documents de TX ne peuvent pas être séparés entre plusieurs shards simplement en ajoutant des splits sur `state`.

Cela limite l’équilibrage lorsque certains États contiennent beaucoup plus de documents que d’autres. Une shard key plus fine permettrait de mieux répartir les données.

---

## 4. Les trois `explain()` — targeted vs broadcast (Q6/Q7)

### Explain 1 — `db.zips.find({ state: "NY" })`

Commande :

```javascript
db.zips.find({
  state: "NY"
}).explain("executionStats")
```

Extrait :

```javascript
{
  queryPlanner: {
    winningPlan: {
      stage: "SINGLE_SHARD",
      shards: [
        {
          shardName: "shardA",
          winningPlan: {
            stage: "FETCH",
            inputStage: {
              stage: "IXSCAN",
              indexName: "state_1",
              indexBounds: {
                state: ['["NY", "NY"]']
              }
            }
          }
        }
      ]
    }
  },
  executionStats: {
    nReturned: 1596,
    totalKeysExamined: 1596,
    totalDocsExamined: 1596
  }
}
```

Ici, MongoDB utilise uniquement **shardA**.

* `winningPlan.stage` : `SINGLE_SHARD`
* shard utilisée : `shardA`
* `nReturned` : 1 596
* `totalDocsExamined` : 1 596
* `totalKeysExamined` : 1 596
* index utilisé : `state_1`
* plan local : `FETCH → IXSCAN`

La requête est donc **targeted** : grâce à la shard key `state`, MongoDB sait directement sur quel shard chercher.

---

### Explain 2 — `db.zips.find({ city: "NEW YORK" })`

Commande :

```javascript
db.zips.find({
  city: "NEW YORK"
}).explain("executionStats")
```

Extrait :

```javascript
{
  queryPlanner: {
    winningPlan: {
      stage: "SHARD_MERGE",
      shards: [
        {
          shardName: "shardB",
          winningPlan: {
            stage: "SHARDING_FILTER",
            inputStage: {
              stage: "COLLSCAN"
            }
          }
        },
        {
          shardName: "shardA",
          winningPlan: {
            stage: "SHARDING_FILTER",
            inputStage: {
              stage: "COLLSCAN"
            }
          }
        }
      ]
    }
  },
  executionStats: {
    nReturned: 40,
    totalKeysExamined: 0,
    totalDocsExamined: 38712
  }
}
```

Cette fois, la requête est envoyée aux **deux shards**, car le filtre porte sur `city` et pas sur la shard key.

Résultats par shard :

```text
shardA :
nReturned = 40
totalDocsExamined = 29 470

shardB :
nReturned = 0
totalDocsExamined = 9 242
```

On a donc :

* `winningPlan.stage` : `SHARD_MERGE`
* shards utilisées : `shardA` et `shardB`
* `nReturned` : 40
* `totalDocsExamined` : 38 712
* `totalKeysExamined` : 0
* plan local : `SHARDING_FILTER → COLLSCAN`

C’est donc une requête **broadcast**.

---

### Explain 3 — `db.zips_hashed.find({ state: "NY" })`

Cette requête doit être testée après avoir créé la collection shardée par hash :

```javascript
sh.shardCollection("census.zips_hashed", { _id: "hashed" })
```

Puis après l'import :

```powershell
docker exec mongos mongoimport --db census --collection zips_hashed --file /tmp/zips.json
```

Commande :

```javascript
db.zips_hashed.find({
  state: "NY"
}).explain("executionStats")
```

La différence avec la première collection vient de la shard key. Ici, la collection est shardée avec `{ _id: "hashed" }`, alors que la requête filtre sur `state`.

MongoDB ne peut donc pas utiliser `state` pour déterminer un shard précis. La requête devient alors un **broadcast** vers les shards.

### (a) Targeted vs broadcast

La requête :

```javascript
db.zips.find({ state: "NY" })
```

est targeted car le plan indique :

```text
winningPlan.stage = SINGLE_SHARD
winningPlan.shards = [shardA]
```

À l’inverse :

```javascript
db.zips.find({ city: "NEW YORK" })
```

est broadcast :

```text
winningPlan.stage = SHARD_MERGE
winningPlan.shards = [shardA, shardB]
```

### (b) Ratio documents examinés / documents retournés

Pour la requête broadcast :

```text
38 712 / 40 = 967,8
```

On examine donc environ **968 documents pour chaque document retourné**.

### (c) Cas de 20 shards et 500 millions de documents

Avec 20 shards, une requête qui ne permet pas de cibler un shard peut être envoyée aux **20 shards**.

Dans le pire cas, si les 500 millions de documents doivent être examinés, le volume total lu peut donc atteindre 500 millions de documents.

Le sharding n’empêche donc pas le coût d’une requête broadcast. Si la requête ne contient pas la shard key, elle doit potentiellement être exécutée sur tous les shards, puis `mongos` récupère et fusionne les résultats.

---

## 5. Choix de la shard key (Q9b)

| Shard key candidate    | Cardinalité                  | Distribution mesurée                                               | Requêtes ciblées ?                   | Verdict                                                                                           |
| ---------------------- | ---------------------------- | ------------------------------------------------------------------ | ------------------------------------ | ------------------------------------------------------------------------------------------------- |
| `{ state: 1 }`         | Faible, environ 50 États     | Pas parfaitement équilibrée ; les États ont des volumes différents | Oui pour les requêtes sur `state`    | Bonne pour cibler les requêtes sur l’État, mais limitée pour équilibrer les données               |
| `{ _id: "hashed" }`    | Très élevée                  | Distribution attendue beaucoup plus uniforme                       | Non pour `state` ou `city`           | Bonne pour répartir les données, mais les recherches métier sur `state` deviennent des broadcasts |
| `{ zip: 1 }`           | Élevée                       | Pas mesurée directement                                            | Oui pour les recherches sur `zip`    | Intéressante si les requêtes utilisent principalement le ZIP, moins adaptée au besoin `state`     |
| `{ state: 1, zip: 1 }` | Plus élevée que `state` seul | Pas mesurée directement                                            | Oui sur `state` et sur `state + zip` | Bon compromis : on garde le ciblage par État tout en permettant une granularité plus fine         |

Pour les besoins de ce TP, **`{ state: 1, zip: 1 }` semble être le meilleur compromis** parmi les clés proposées. Elle permet toujours de cibler une requête sur `state`, tout en offrant davantage de possibilités de découpage qu’une clé basée uniquement sur `state`.

---

## 6. Vérification finale Q5(d) — documents orphelins

Commandes :

```javascript
use census

db.zips.countDocuments({})

db.zips.estimatedDocumentCount()
```

Résultat :

```text
countDocuments({}) = 29470
estimatedDocumentCount() = 29470
```

Les deux valeurs sont identiques.

Après avoir laissé le cluster fonctionner suffisamment longtemps, les documents orphelins ont donc été nettoyés.

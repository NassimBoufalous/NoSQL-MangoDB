# TP Jour 4 — Commandes Partie A (Sharding) et B5 (Diagnostic)

Copiez-collez chaque bloc chez vous, exécutez, et reportez la **commande + le résultat exact**
dans `bench_shard.md` (Partie A) et `diagnostic.md` (B5).

---

## A0 — Monter le cluster

```bash
# Arrêter le cluster du Jour 3 d'abord
docker compose -f ../../Jour3/apprenant/docker-compose.rs.yml down -v

chmod +x setup-shard.sh && ./setup-shard.sh
docker exec -it mongos mongosh --eval 'sh.status()'
```

Si `zips.json` manque :
```bash
curl -L -o zips.json \
  https://raw.githubusercontent.com/neelabalan/mongodb-sample-dataset/main/sample_training/zips.json
docker cp zips.json mongos:/tmp/zips.json
docker exec mongos mongoimport --db census --collection zips --drop --file /tmp/zips.json
```

**Q1** — pour répondre, ouvrez `setup-shard.sh` et repérez ses 5 étapes : init du config server
(`cfg1`), init des replica sets shard (`shardA`, `shardB`), `sh.addShard(...)` sur `mongos`,
réduction de `chunksize`. `cfg1` héberge le **metadata catalog** (la table de routage
`config.chunks` / `config.collections`) ; `mongos` n'héberge **aucune donnée applicative**, c'est
un simple routeur sans état.

---

## A1 — Sharder sur `state`

Depuis `mongos` :
```bash
docker exec -it mongos mongosh
```
Puis dans le shell :
```javascript
sh.enableSharding("census")
use census
db.zips.createIndex({ state: 1 })
sh.shardCollection("census.zips", { state: 1 })
```

**Q2** (après ~30s) :
```javascript
db.zips.getShardDistribution()
```



**Q3** — frontières de chunks :
```javascript
const c = db.getSiblingDB("config");
const u = c.collections.findOne({ _id: "census.zips" }).uuid;
c.chunks.find({ uuid: u }).sort({ shard: 1 }).toArray().forEach(x => {
  const borne = v => (v && v.constructor && /^(MinKey|MaxKey)$/.test(v.constructor.name))
    ? v.constructor.name : v;
  print(x.shard + " [" + borne(x.min.state) + " -> " + borne(x.max.state) + "]");
})
```

**Q4** — forcer 4 coupures supplémentaires :
```javascript
["FL","MI","NY","TX"].forEach(s => sh.splitAt("census.zips", { state: s }))
// attendre ~1 min
db.zips.getShardDistribution()
// puis pour (c) :
db.zips.aggregate([{$group:{_id:"$state",n:{$sum:1}}},{$sort:{n:-1}},{$limit:5}])
```

---

## A2 — Le piège du comptage

**Q5** :
```javascript
db.zips.countDocuments({})
db.zips.estimatedDocumentCount()
```
Pour (d), cherchez la valeur par défaut de `orphanCleanupDelaySecs` (paramètre serveur du
balancer) et notez votre prédiction par écrit avant de revérifier en fin de Partie B.

---

## A3 — Targeted vs broadcast

**Q6** :
```javascript
db.zips.find({ state: "NY" }).explain("executionStats")
```
.{
  queryPlanner: {
    mongosPlannerVersion: 1,
    winningPlan: {
      stage: 'SINGLE_SHARD',
      shards: [
        {
          shardName: 'shardA',
          connectionString: 'shardA/shardA:27018',
          serverInfo: {
            host: 'shardA',
            port: 27018,
            version: '7.0.40',
            gitVersion: '37741b538c02da076d1e34d66113ac0230d4523a'
          },
          namespace: 'census.zips',
          indexFilterSet: false,
          parsedQuery: { state: { '$eq': 'NY' } },
          queryHash: '266CE811',
          planCacheKey: '82D69A9C',
          optimizationTimeMillis: 0,
          maxIndexedOrSolutionsReached: false,
          maxIndexedAndSolutionsReached: false,
          maxScansToExplodeReached: false,
          winningPlan: {
            stage: 'FETCH',
            inputStage: {
              stage: 'IXSCAN',
              keyPattern: { state: 1 },
              indexName: 'state_1',
              isMultiKey: false,
              multiKeyPaths: { state: [] },
              isUnique: false,
              isSparse: false,
              isPartial: false,
              indexVersion: 2,
              direction: 'forward',
              indexBounds: { state: [ '["NY", "NY"]' ] }
            }
          },
          rejectedPlans: []
        }
      ]
    }
  },
  executionStats: {
    nReturned: 1596,
    executionTimeMillis: 1,
    totalKeysExamined: 1596,
    totalDocsExamined: 1596,
    executionStages: {
      stage: 'SINGLE_SHARD',
      nReturned: 1596,
      executionTimeMillis: 1,
      totalKeysExamined: 1596,
      totalDocsExamined: 1596,
      totalChildMillis: Long('1'),
      shards: [
        {
          shardName: 'shardA',
          executionSuccess: true,
          nReturned: 1596,
          executionTimeMillis: 1,
          totalKeysExamined: 1596,
          totalDocsExamined: 1596,
          executionStages: {
            stage: 'FETCH',
            nReturned: 1596,
            executionTimeMillisEstimate: 0,
            works: 1597,
            advanced: 1596,
            needTime: 0,
            needYield: 0,
            saveState: 1,
            restoreState: 1,
            isEOF: 1,
            docsExamined: 1596,
            alreadyHasObj: 0,
            inputStage: {
              stage: 'IXSCAN',
              nReturned: 1596,
              executionTimeMillisEstimate: 0,
              works: 1597,
              advanced: 1596,
              needTime: 0,
              needYield: 0,
              saveState: 1,
              restoreState: 1,
              isEOF: 1,
              keyPattern: { state: 1 },
              indexName: 'state_1',
              isMultiKey: false,
              multiKeyPaths: { state: [] },
              isUnique: false,
              isSparse: false,
              isPartial: false,
              indexVersion: 2,
              direction: 'forward',
              indexBounds: { state: [ '["NY", "NY"]' ] },
              keysExamined: 1596,
              seeks: 1,
              dupsTested: 0,
              dupsDropped: 0
            }
          }
        }
      ]
    }
  },
  serverInfo: {
    host: 'mongos',
    port: 27017,
    version: '7.0.40',
    gitVersion: '37741b538c02da076d1e34d66113ac0230d4523a'
  },
  serverParameters: {
    internalQueryFacetBufferSizeBytes: 104857600,
    internalQueryFacetMaxOutputDocSizeBytes: 104857600,
    internalLookupStageIntermediateDocumentMaxSizeBytes: 104857600,
    internalDocumentSourceGroupMaxMemoryBytes: 104857600,
    internalQueryMaxBlockingSortMemoryUsageBytes: 104857600,
    internalQueryProhibitBlockingMergeOnMongoS: 0,
    internalQueryMaxAddToSetBytes: 104857600,
    internalDocumentSourceSetWindowFieldsMaxMemoryBytes: 104857600,
    internalQueryFrameworkControl: 'forceClassicEngine'
  },
  command: {
    find: 'zips',
    filter: { state: 'NY' },
    lsid: { id: UUID('a5108bc0-6977-499b-b6c0-fab688f32fba') },
    '$clusterTime': {
      clusterTime: Timestamp({ t: 1787903075, i: 5 }),
      signature: {
        hash: Binary.createFromBase64('AAAAAAAAAAAAAAAAAAAAAAAAAAA=', 0),
        keyId: 0
      }
    },
    '$db': 'census'
  },
  ok: 1,
  '$clusterTime': {
    clusterTime: Timestamp({ t: 1787903353, i: 1 }),
    signature: {
      hash: Binary.createFromBase64('AAAAAAAAAAAAAAAAAAAAAAAAAAA=', 0),
      keyId: Long('0')
    }
  },
  operationTime: Timestamp({ t: 1787903345, i: 1 })
}

```javascript
 db.zips.find({ city: "NEW YORK" }).explain("executionStats")

{
  queryPlanner: {
    mongosPlannerVersion: 1,
    winningPlan: {
      stage: 'SHARD_MERGE',
      shards: [
        {
          shardName: 'shardB',
          connectionString: 'shardB/shardB:27018',
          serverInfo: {
            host: 'shardB',
            port: 27018,
            version: '7.0.40',
            gitVersion: '37741b538c02da076d1e34d66113ac0230d4523a'
          },
          namespace: 'census.zips',
          indexFilterSet: false,
          parsedQuery: { city: { '$eq': 'NEW YORK' } },
          queryHash: 'D87C15E0',
          planCacheKey: 'D87C15E0',
          optimizationTimeMillis: 0,
          maxIndexedOrSolutionsReached: false,
          maxIndexedAndSolutionsReached: false,
          maxScansToExplodeReached: false,
          winningPlan: {
            stage: 'SHARDING_FILTER',
            inputStage: {
              stage: 'COLLSCAN',
              filter: { city: { '$eq': 'NEW YORK' } },
              direction: 'forward'
            }
          },
          rejectedPlans: []
        },
        {
          shardName: 'shardA',
          connectionString: 'shardA/shardA:27018',
          serverInfo: {
            host: 'shardA',
            port: 27018,
            version: '7.0.40',
            gitVersion: '37741b538c02da076d1e34d66113ac0230d4523a'
          },
          namespace: 'census.zips',
          indexFilterSet: false,
          parsedQuery: { city: { '$eq': 'NEW YORK' } },
          queryHash: 'D87C15E0',
          planCacheKey: 'D87C15E0',
          optimizationTimeMillis: 0,
          maxIndexedOrSolutionsReached: false,
          maxIndexedAndSolutionsReached: false,
          maxScansToExplodeReached: false,
          winningPlan: {
            stage: 'SHARDING_FILTER',
            inputStage: {
              stage: 'COLLSCAN',
              filter: { city: { '$eq': 'NEW YORK' } },
              direction: 'forward'
            }
          },
          rejectedPlans: []
        }
      ]
    }
  },
  executionStats: {
    nReturned: 40,
    executionTimeMillis: 12,
    totalKeysExamined: 0,
    totalDocsExamined: 29470,
    executionStages: {
      stage: 'SHARD_MERGE',
      nReturned: 40,
      executionTimeMillis: 12,
      totalKeysExamined: 0,
      totalDocsExamined: 29470,
      totalChildMillis: Long('13'),
      shards: [
        {
          shardName: 'shardB',
          executionSuccess: true,
          nReturned: 0,
          executionTimeMillis: 2,
          totalKeysExamined: 0,
          totalDocsExamined: 9242,
          executionStages: {
            stage: 'SHARDING_FILTER',
            nReturned: 0,
            executionTimeMillisEstimate: 0,
            works: 9243,
            advanced: 0,
            needTime: 9242,
            needYield: 0,
            saveState: 9,
            restoreState: 9,
            isEOF: 1,
            chunkSkips: 0,
            inputStage: {
              stage: 'COLLSCAN',
              filter: { city: { '$eq': 'NEW YORK' } },
              nReturned: 0,
              executionTimeMillisEstimate: 0,
              works: 9243,
              advanced: 0,
              needTime: 9242,
              needYield: 0,
              saveState: 9,
              restoreState: 9,
              isEOF: 1,
              direction: 'forward',
              docsExamined: 9242
            }
          }
        },
        {
          shardName: 'shardA',
          executionSuccess: true,
          nReturned: 40,
          executionTimeMillis: 11,
          totalKeysExamined: 0,
          totalDocsExamined: 20228,
          executionStages: {
            stage: 'SHARDING_FILTER',
            nReturned: 40,
            executionTimeMillisEstimate: 1,
            works: 20229,
            advanced: 40,
            needTime: 20188,
            needYield: 0,
            saveState: 20,
            restoreState: 20,
            isEOF: 1,
            chunkSkips: 0,
            inputStage: {
              stage: 'COLLSCAN',
              filter: { city: { '$eq': 'NEW YORK' } },
              nReturned: 40,
              executionTimeMillisEstimate: 1,
              works: 20229,
              advanced: 40,
              needTime: 20188,
              needYield: 0,
              saveState: 20,
              restoreState: 20,
              isEOF: 1,
              direction: 'forward',
              docsExamined: 20228
            }
          }
        }
      ]
    }
  },
  serverInfo: {
    host: 'mongos',
    port: 27017,
    version: '7.0.40',
    gitVersion: '37741b538c02da076d1e34d66113ac0230d4523a'
  },
  serverParameters: {
    internalQueryFacetBufferSizeBytes: 104857600,
    internalQueryFacetMaxOutputDocSizeBytes: 104857600,
    internalLookupStageIntermediateDocumentMaxSizeBytes: 104857600,
    internalDocumentSourceGroupMaxMemoryBytes: 104857600,
    internalQueryMaxBlockingSortMemoryUsageBytes: 104857600,
    internalQueryProhibitBlockingMergeOnMongoS: 0,
    internalQueryMaxAddToSetBytes: 104857600,
    internalDocumentSourceSetWindowFieldsMaxMemoryBytes: 104857600,
    internalQueryFrameworkControl: 'forceClassicEngine'
  },
  command: {
    find: 'zips',
    filter: { city: 'NEW YORK' },
    lsid: { id: UUID('a5108bc0-6977-499b-b6c0-fab688f32fba') },
    '$clusterTime': {
      clusterTime: Timestamp({ t: 1787903353, i: 1 }),
      signature: {
        hash: Binary.createFromBase64('AAAAAAAAAAAAAAAAAAAAAAAAAAA=', 0),
        keyId: 0
      }
    },
    '$db': 'census'
  },
  ok: 1,
  '$clusterTime': {
    clusterTime: Timestamp({ t: 1787903355, i: 1 }),
    signature: {
      hash: Binary.createFromBase64('AAAAAAAAAAAAAAAAAAAAAAAAAAA=', 0),
      keyId: Long('0')
    }
  },
  operationTime: Timestamp({ t: 1787903355, i: 1 })
}

**Q7(a)** — le signe distinctif : une requête *targeted* n'a **qu'un seul shard** listé dans
`winningPlan.shards` (stage racine souvent `SINGLE_SHARD`) ; une requête *broadcast* interroge
**tous les shards** (stage racine `SHARD_MERGE` ou équivalent, `shards` contient toutes les
shards enregistrées).

**Q7(b)** : `totalDocsExamined / nReturned` sur la requête broadcast.

**Q7(c)** : extrapolation — avec la même sélectivité mesurée, multipliez le nombre de shards
interrogés et le volume total par les facteurs d'échelle (20 shards, ×50 000 le volume de
`census.zips` pour atteindre 500M docs) et calculez.

---

## A4 — La clé hachée

```javascript
sh.shardCollection("census.zips_hashed", { _id: "hashed" })   // collection encore vide
```
```bash
docker exec mongos mongoimport --db census --collection zips_hashed --file /tmp/zips.json
```
```javascript
db.zips_hashed.getShardDistribution()
db.zips_hashed.find({ state: "NY" }).explain("executionStats")
db.zips_hashed.countDocuments({})
db.zips_hashed.estimatedDocumentCount()
```

**Q9(b)** — tableau de décision à remplir avec vos mesures :

| Shard key candidate       | Cardinalité | Distribution mesurée | Requêtes ciblées ? | Verdict |
|----------------------------|-------------|------------------------|----------------------|---------|
| `{ state: 1 }`             |             |                        |                      |         |
| `{ _id: "hashed" }`        |             |                        |                      |         |
| `{ zip: 1 }`                |             |                        |                      |         |
| `{ state: 1, zip: 1 }`      |             |                        |                      |         |


---

## B5 — Diagnostic

**Q31** :
```javascript
// (a) avant tout index
db.trips.find({ "start station id": 476 }).explain("executionStats")

// (b) créer l'index adapté puis relancer
db.trips.createIndex({ "start station id": 1 })
db.trips.find({ "start station id": 476 }).explain("executionStats")
```
.

**Q32** — profiler :
```javascript
db.setProfilingLevel(1, { slowms: 0 })

db.trips.find({ "end station name": "W 52 St & 9 Ave" }).toArray()
db.trips.aggregate([{ $group: { _id: "$usertype", n: { $sum: 1 } } }]).toArray()

db.setProfilingLevel(0)

db.system.profile.find().sort({ ts: -1 }).limit(10)
  .forEach(d => print(d.op, d.ns, d.millis, JSON.stringify(d.planSummary)))
```

**Q33** :
- Niveau **0** : profiler désactivé (défaut).
- Niveau **1** : n'enregistre que les opérations plus lentes que `slowms` (utilisable en
  production avec un `slowms` élevé, ex. 100 ms).
- Niveau **2** : enregistre **toutes** les opérations — jamais en production chargée (coût CPU/IO
  et volume d'écritures dans `system.profile`).

```javascript
db.system.profile.stats().capped
```
`system.profile` est une **collection cappée** : taille fixe, les entrées les plus anciennes sont
écrasées automatiquement — donc pas de purge à gérer, mais aussi pas d'historique long terme.

**Q34** — dashboard de prod, COLLSCAN lents :
```javascript
db.system.profile.find({
  "planSummary": "COLLSCAN",
  "millis": { $gt: /* N */ 100 }
}).sort({ millis: -1 })
```

---

## Nettoyage final

```bash
docker compose down
docker compose -f docker-compose.shard.yml down -v
```
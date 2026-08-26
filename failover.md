# failover.md — Mesures de bascule


## Protocole

Terminal 1 :

```powershell
python .\watch_primary.py
```

Terminal 2 :

```powershell
docker stop mongo1
```

Après le retour de `mongo1` :

```powershell
docker start mongo1
```

Puis, après son retour en primary :

```powershell
docker kill mongo1
```

## Mesures

| Scénario | Commande | Délai mesuré | Nœud élu | Écritures perdues ? |
|---|---|---:|---|---:|
| Arrêt propre | `docker stop mongo1` | 1,34 s | `mongo2` | 0 |
| Panne brutale | `docker kill mongo1` | 10,82 s | `mongo2` | 0 à 1 écriture en vol |
| Retour du nœud | `docker start mongo1` | 4,76 s avant retour en primary | `mongo1` | — |

## Détail des observations

### Arrêt propre

```text
Commande : docker stop mongo1
Ancien primary : mongo1:27017
Nouveau primary : mongo2:27017
Délai mesuré : 1,34 s
```

L’arrêt propre permet à `mongod` de prévenir le Replica Set et la bascule est donc plus rapide.

### Panne brutale

```text
Commande : docker kill mongo1
Ancien primary : mongo1:27017
Nouveau primary : mongo2:27017
Délai mesuré : 10,82 s
```

La panne brutale ne transmet aucun avertissement. Les autres membres doivent attendre l’expiration du délai d’élection et constater l’absence de heartbeat.

### Retour du nœud

```text
Commande : docker start mongo1
État initial : SECONDARY
Retour en PRIMARY : environ 4,76 s
```

`mongo1` revient d’abord en `SECONDARY`, rattrape son retard grâce à l’oplog, puis peut reprendre le rôle de primary en raison de sa priorité supérieure.

## Commentaire pour la DSI

Avec une panne propre, le délai de bascule observé est de 1,34 seconde, tandis qu’une panne brutale provoque une bascule d’environ 10,82 secondes. Ces délais sont très inférieurs au budget mensuel de 43 minutes associé à un SLA de 99,9 %, même si plusieurs incidents doivent être cumulés sur la période. Cette mesure concerne uniquement la bascule du cluster et ne couvre ni le délai de reconnexion applicative ni les éventuelles écritures non confirmées ou rejouées.

## Calcul du budget SLA

```text
Budget mensuel SLA 99,9% : 43 minutes
Panne propre : 1,34 seconde
Panne brutale : 10,82 secondes
```

Une seule panne brutale représente :

```text
10,82 / 60 ≈ 0,18 minute
```

Il resterait donc environ :

```text
43 - 0,18 ≈ 42,82 minutes
```

du budget mensuel après cet incident isolé.

## Limites de la mesure

Le délai vu par `watch_primary.py` ne correspond pas nécessairement au délai perçu par l’application. Le driver peut avoir besoin d’un délai supplémentaire pour redécouvrir le nouveau primary et reprendre les écritures. C’est pourquoi les mesures de `failover.md` doivent être comparées à celles de `resilience.md`.
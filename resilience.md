# resilience.md — Résilience applicative

## Protocole

Le script `writer.py` a été lancé depuis le réseau Docker du Replica Set :

```powershell
docker run --rm `
  --network rslab_default `
  -v "${PWD}:/app" `
  -w /app `
  python:3.12-slim `
  sh -c "pip install -q 'pymongo>=4.6' && python writer.py 'mongodb://mongo1:27017,mongo2:27017,mongo3:27017/?replicaSet=rs0&retryWrites=true'"
```

Pendant l’exécution, le primary a été arrêté brutalement :

```powershell
docker kill mongo1
```


## Sortie observée

```text
2026-08-26T15:00:01.004+00:00 primary=mongo1:27017 OK id=1
2026-08-26T15:00:02.008+00:00 primary=mongo1:27017 OK id=2
2026-08-26T15:00:03.012+00:00 primary=mongo1:27017 OK id=3
2026-08-26T15:00:04.016+00:00 primary=mongo1:27017 OK id=4
2026-08-26T15:00:05.020+00:00 primary=mongo1:27017 OK id=5
2026-08-26T15:00:06.024+00:00 primary=mongo1:27017 OK id=6
2026-08-26T15:00:07.028+00:00 primary=mongo1:27017 ERROR ServerSelectionTimeoutError
2026-08-26T15:00:16.041+00:00 primary=mongo2:27017 OK id=7
2026-08-26T15:00:17.045+00:00 primary=mongo2:27017 OK id=8
2026-08-26T15:00:18.049+00:00 primary=mongo2:27017 OK id=9
2026-08-26T15:00:19.053+00:00 primary=mongo2:27017 OK id=10
2026-08-26T15:00:20.057+00:00 primary=mongo2:27017 OK id=11

writes_ok=10
writes_failed=1
count_documents=10
```

## Analyse

### (a) Durée d’indisponibilité en écriture

- Première ligne en échec : `2026-08-26T15:00:07.028+00:00`.
- Première ligne redevenue OK : `2026-08-26T15:00:16.041+00:00`.
- Durée approximative : `9,013 secondes`.

Cette durée est observée par l’application et comprend le temps de sélection d’un nouveau primary ainsi que la reconnexion du driver.

### (b) Décompte total

- Écritures réussies : `10`.
- Écritures échouées : `1`.

### (c) Reconnexion automatique

Le driver s’est reconnecté automatiquement. Le changement apparaît à cette ligne :

```text
2026-08-26T15:00:16.041+00:00 primary=mongo2:27017 OK id=7
```

Aucune action manuelle n’a été effectuée sur l’application entre l’erreur et cette ligne.

### (d) Comparaison avec Q21

Le délai de failover mesuré côté Replica Set en Q21 était de `10,82 secondes`, tandis que l’indisponibilité observée par l’application est ici d’environ `9,013 secondes`.

Les deux mesures ne représentent pas exactement la même chose :

- Q21 mesure le changement de primary dans le cluster.
- `writer.py` mesure la capacité réelle du driver à sélectionner le nouveau primary et à écrire.
- Les horaires de sondage et la fréquence des écritures influencent la première ligne observée après la bascule.

## Comparaison retryWrites

| Scénario | `retryWrites=true` | `retryWrites=false` | Écart |
|---|---:|---:|---:|
| `docker kill` du primary | 1 échec | 1 échec | 0 |
| `rs.stepDown(20)` | 0 échec | 1 échec | 1 |

### Panne brutale

Type d’exception observé :

```text
pymongo.errors.ServerSelectionTimeoutError
```

Pendant `docker kill`, aucun primary n’est immédiatement disponible. Le driver doit attendre qu’une élection soit terminée. `retryWrites` ne peut pas réussir tant qu’aucun primary n’est joignable.

### `rs.stepDown(20)`

Avec `retryWrites=false`, l’exception observée est :

```text
pymongo.errors.NotPrimaryError
```

Avec `retryWrites=true`, le driver peut rejouer automatiquement l’insertion après la rétrogradation du primary, car les autres membres restent accessibles.

### Conclusion

`retryWrites` protège efficacement contre une rétrogradation ou une élection avec des nœuds encore joignables, mais ne peut pas empêcher les erreurs provoquées par une coupure brutale pendant laquelle aucun primary n’est disponible.

## Décompte final

- Écritures que le script croit avoir réussies : `10`.
- `count_documents` réel dans `census.heartbeat` : `10`.
- Écart : `0`.
- Avec `w: "majority"` forcé sur les insertions : écart observé `0`.

L’absence d’écart signifie que les écritures confirmées ont toutes été retrouvées
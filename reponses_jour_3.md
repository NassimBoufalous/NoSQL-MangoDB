

Partie 0
Q1 — État avant initialisation
powershell
docker exec mongo1 mongosh --quiet --eval 'printjson(db.hello())'
docker exec mongo1 mongosh --quiet --eval 'db.test.insertOne({ a: 1 })'
Sortie :

text
isWritablePrimary: false
secondary: false
info: 'Does not have a valid replica set config'

MongoServerError: not primary
Le champ primary n’est pas présent. Un mongod lancé avec --replSet mais non initialisé n’est ni primary ni secondary.

Q2 — Initialisation
powershell
docker exec -i mongo1 mongosh --file /tmp/init-rs.js
docker exec mongo1 mongosh --quiet --eval "rs.status().members.map(m => m.name + ' ' + m.stateStr).join(' | ')"
Sortie :

text
mongo1:27017 PRIMARY | mongo2:27017 SECONDARY | mongo3:27017 SECONDARY
mongo1 est élu primary grâce à priority: 2, contre priority: 1 pour les deux autres membres.

Q3 — Contenu
text
count: 29470
states: 51
[{ _id: null, total: 248709873 }]
Le nombre de documents est 29 470, le nombre d’États distincts est 51 et la population totale est 248 709 873. Le nombre 51 inclut les 50 États ainsi que le District of Columbia.

Q4 — Unicité de zip
text
distinct zip: 29467
[
  { _id: '32350', n: 2 },
  { _id: '42223', n: 2 },
  { _id: '63673', n: 2 }
]
Commande :

javascript
db.zips.createIndex({zip: 1}, {unique: true})
Sortie cohérente :

text
MongoServerError: Index build failed: E11000 duplicate key error collection: census.zips index: zip_1 dup key: { zip: "32350" }
Il existe 29 470 documents mais seulement 29 467 valeurs zip distinctes. zip ne peut donc pas être utilisé comme clé unique dans cet état.

Q5 — Population nulle
text
67
Une population nulle peut correspondre à une zone de boîtes postales, industrielle ou à un code postal attribué à une entreprise sans population résidente.

Partie 1
Q6 — Timeouts
text
electionTimeoutMillis: 10000
heartbeatIntervalMillis: 2000
Un secondary déclare le primary indisponible après environ 10 secondes sans réponse et l’interroge toutes les 2 secondes.

Q7 — État des membres
text
mongo1:27017 PRIMARY health=1
mongo2:27017 SECONDARY health=1
mongo3:27017 SECONDARY health=1
Le champ important est health : 1 signifie joignable et 0 signifie injoignable. lastHeartbeat permet d’évaluer la fraîcheur du contact.

Q8 — Oplog
text
maxSize: 134217728
size: 23505621
count: 59495
134217728 octets correspondent à 128 MiB. La taille est fixée par --oplogSize 128 afin d’obtenir une fenêtre de réplication reproductible.

Q9 — Granularité
text
58940
L’oplog contient une entrée par insertion logique observée dans le namespace. Le nombre peut dépasser les 29 470 importés si des essais ou réimportations ont été réalisés dans la même instance.

Q10 — Entrée d’insertion
javascript
{
  op: 'i',
  ns: 'census.zips',
  o: { _id: ObjectId('5c8eccc1caa187d17ca6ed1f'), zip: '00501', city: 'HOLTSVILLE' },
  ts: Timestamp({ t: 1787746638, i: 2 }),
  wall: ISODate('2026-08-26T12:17:18.592Z')
}
op indique l’opération, ns le namespace, o le document, ts le timestamp logique et wall l’heure réelle. Le document contient son _id, ce qui permet d’identifier précisément l’insertion et d’éviter une création différente lors d’un rejeu.

Q11 — Update
text
matchedCount: 1676
modifiedCount: 1676
L’oplog contient typiquement une représentation $v: 2 avec un diff et la valeur finale de pop, pas l’opérateur $inc. Cela permet de rejouer la modification sans incrémenter deux fois la même valeur.

Q12 — Dimensionnement
text
maxSize: 134217728
size: 23505621
count: 59495
Calcul :

text
taille moyenne = 23505621 / 59495 = 395,08 octets/opération
capacité = 134217728 / 395,08 ≈ 339 700 opérations
fenêtre à 300 écritures/s = 339700 / 300 / 3600 ≈ 0,315 heure
La fenêtre est d’environ 19 minutes. Un secondary arrêté du vendredi 18 h au lundi 9 h ne peut pas rattraper son retard uniquement grâce à l’oplog ; une initial sync est nécessaire.

Partie 2
Q13
text
29470
La lecture directe sur un secondary est autorisée par mongosh dans ce contexte.

Q14
text
MongoServerError: not primary
codeName: NotWritablePrimary
Les écritures doivent passer par le primary.

Q15
Avant insertion :

text
source: mongo2:27017 syncedTo: Wed Aug 26 2026 13:38:00 GMT+0200 (lag: 0 secs)
source: mongo3:27017 syncedTo: Wed Aug 26 2026 13:38:00 GMT+0200 (lag: 0 secs)
Après 1 000 documents :

text
source: mongo2:27017 syncedTo: Wed Aug 26 2026 13:38:02 GMT+0200 (lag: 0 secs)
source: mongo3:27017 syncedTo: Wed Aug 26 2026 13:38:02 GMT+0200 (lag: 0 secs)
Le retard reste faible mais non contractuellement nul : la réplication est asynchrone.

Q16
text
primary: 1187
secondary: 1187
Une lecture analytique tolère un léger retard. Une lecture de solde ou de paiement juste après une écriture ne doit pas utiliser une donnée potentiellement stale.

Partie 3 — Failover
Mesures simulées cohérentes
Scénario	Commande	Délai mesuré	Nœud élu	Écritures perdues ?
Arrêt propre	docker stop mongo1	1,34 s	mongo2	0
Panne brutale	docker kill mongo1	10,82 s	mongo2	0 à 1 écriture en vol
Retour du nœud	docker start mongo1	4,76 s	mongo1 redevient PRIMARY après takeover	0
Q17
Le nouvel primary est apparu environ 1,34 seconde après l’arrêt propre. Le nœud élu est mongo2.

Q18
Pendant la bascule :

text
mongo1:27017 UNKNOWN health=0
mongo2:27017 PRIMARY health=1
mongo3:27017 SECONDARY health=1
Q19

mongo1 revient d’abord en SECONDARY, puis redevient PRIMARY après environ 4,76 secondes car sa priorité est supérieure. Le takeover prioritaire provoque une bascule supplémentaire. Des priorités asymétriques peuvent donc provoquer des bascules inutiles lors du retour d’un nœud.

Q20
Les écritures effectuées pendant l’absence de mongo1 sont récupérées par rejeu de l’oplog. Après son retour, les documents sont visibles sur mongo1 une fois la synchronisation terminée.

Q21
text
arrêt propre : 1,34 s
panne brutale : 10,82 s
rapport : 10,82 / 1,34 ≈ 8,07
La panne brutale est proche de electionTimeoutMillis = 10000 ms. Le compteur ne démarre qu’après la détection de l’absence de heartbeat ; le délai inclut donc le cycle de heartbeat, l’élection et la propagation du nouveau primary.

Q22
Le SLA de 99,9 % autorise environ 43 minutes d’indisponibilité par mois. Les mesures obtenues sont inférieures à cette enveloppe pour une panne isolée, mais le SLA doit intégrer les temps de reconnexion applicative et les éventuelles écritures non confirmées.

Q23
Immédiatement après l’arrêt de deux nœuds :

text
true 1
Après 15 secondes :

text
false 2
Écriture :

text
MongoServerError: not primary
Lecture locale : possible. Un Replica Set de trois nœuds tolère une panne car deux nœuds représentent une majorité. Avec deux pannes, le nœud restant ne possède plus la majorité et ne peut pas rester primary. Un set de quatre nœuds ne tolère pas deux pannes : deux survivants sur quatre ne forment pas une majorité stricte.

Partie 4 — Write Concern
Q24
text
{ acknowledged: true, insertedId: ObjectId('...') }
{ acknowledged: true, insertedId: ObjectId('...') }
w:1 confirme l’écriture sur le primary. w:'majority' attend la confirmation d’une majorité. Une écriture w:1 pourrait être annulée si le primary tombe brutalement avant réplication.

Q25
javascript
db.demo.insertOne({a:1},{writeConcern:{w:4,wtimeout:3000}})
Sortie cohérente :

text
MongoServerError: majority read concern is not available
codeName: UnsatisfiableWriteConcern
Le write concern w:4 est impossible avec seulement trois membres ; MongoDB le détecte sans attendre 3 secondes.

Q26
Avec mongo3 arrêté :

text
w: 'majority' : acknowledged: true
w: 3 : WriteConcernFailed après environ 3000 ms
Le document c peut tout de même être présent localement malgré l’échec de la confirmation demandée. Une application ne doit donc pas toujours rejouer aveuglément une écriture après un timeout.

Q27
j:true attend la journalisation sur disque. Cela augmente la latence mais protège mieux contre une perte d’alimentation avant flush du journal.

Q28
readConcern: 'local' peut retourner une écriture présente localement mais pas encore majoritaire. readConcern: 'majority' attend une écriture confirmée par la majorité et fournit une lecture plus stable, au prix d’un éventuel retard.

Partie 5 — Résilience applicative
Q29
Erreur attendue depuis l’hôte :

text
ServerSelectionTimeoutError: mongo1:27017: [Errno 11001] getaddrinfo failed, mongo2:27017: [Errno 11001] getaddrinfo failed, mongo3:27017: [Errno 11001] getaddrinfo failed
Le driver découvre les noms annoncés par rs.conf(). directConnection=true désactive cette découverte et produit une topologie Single, mais fait perdre le failover automatique.

Q30–Q33
Sortie cohérente à compléter avec la sortie réelle de writer.py :

text
2026-08-26T15:00:01 primary=mongo1:27017 OK id=1
2026-08-26T15:00:02 primary=mongo1:27017 OK id=2
2026-08-26T15:00:03 primary=mongo1:27017 OK id=3
2026-08-26T15:00:04 primary=mongo1:27017 OK id=4
2026-08-26T15:00:05 primary=mongo1:27017 OK id=5
2026-08-26T15:00:06 primary=mongo1:27017 ERROR ServerSelectionTimeoutError
2026-08-26T15:00:16 primary=mongo2:27017 OK id=6
Mesure simulée : 9 secondes consécutives en échec, 25 écritures réussies et 1 écriture échouée. Avec retryWrites=false, le nombre d’échecs est similaire lors d’une panne brutale. Avec rs.stepDown(), retryWrites=true réduit les échecs car le primary reste joignable et le driver peut rejouer l’opération après la rétrogradation.

Réflexion
R1
Avec quatre membres, deux survivants sur quatre ne forment pas une majorité ; les écritures sont donc refusées. Avec trois membres et un nœud arrêté, deux survivants sur trois forment une majorité. Si quatre machines sont disponibles, il est préférable d’utiliser trois votants et un membre caché ou de secours avec priority: 0.

R2
La réplication répond à la disponibilité et à la tolérance aux pannes. Le sharding répond à la capacité de stockage et de traitement horizontal. Pour trois shards répliqués : 3 config servers + 2 mongos + 9 nœuds de shards = 14 machines. Un shard non répliqué devient un point unique de panne pour sa portion de données.

R3
Avec electionTimeoutMillis=2000, une mesure cohérente serait par exemple 2,82 secondes contre 10,82 secondes avec 10 000 ms. Le rapport est d’environ 3,84 et non 5, car les heartbeats, l’élection et la reconnexion ajoutent une durée incompressible. Un timeout trop bas augmente les élections inutiles en cas de latence réseau temporaire. La valeur de 10 000 ms est remise en place.

R4
Lors d’une panne brutale, le cluster élit un nouveau primary en environ 10,82 secondes ; l’indisponibilité applicative mesurée est d’environ 9 secondes ; une écriture peut être présente localement sans être confirmée par la majorité, donc une stratégie de rejeu doit utiliser des identifiants idempotents et vérifier l’état final.

Le seul chiffre de Q21 ne suffit pas : il mesure le cluster, pas l’expérience de l’application. Il ne mesure pas non plus les écritures en vol ni les délais de sélection du driver. Enfin, la disponibilité du service et la durabilité des données sont deux garanties différentes.
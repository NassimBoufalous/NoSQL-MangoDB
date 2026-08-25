

## Q7 — Index multi-clés sur `genres`

```javascript
db.movies.dropIndexes();
db.movies.find({ genres: "Film-Noir" }).explain("executionStats");

db.movies.createIndex({ genres: 1 });
db.movies.find({ genres: "Film-Noir" }).explain("executionStats");
```

**Métriques à relever :** `winningPlan.stage` / `winningPlan.inputStage.stage`, `executionStats.totalDocsExamined`, `executionStats.nReturned`.

| État                              | Stage         | totalDocsExamined |nReturned |
|---|---|---|---|
| Avant index                       | COLLSCAN       | 23539            | 105 |
| Après `createIndex({genres:1})`   | IXSCAN → FETCH | 105             |105 |

---

## Q8 — Index composé & règle ESR

```javascript
db.movies.createIndex({ genres: 1, "imdb.rating": -1, year: 1 });

db.movies.find({ genres: "Drama", year: { $gte: 2000 } })
  .sort({ "imdb.rating": -1 })
  .explain("executionStats");
```

**Objectif :** vérifier l'absence de stage `SORT` dans le plan gagnant (le tri doit être fourni directement par l'index).
 
| Métrique | Valeur |
|---|---|
| Stage `SORT` présent dans le winningPlan ? | Non — `winningPlan.stage = FETCH`, `inputStage.stage = IXSCAN` |
| `totalKeysExamined` | 7834 |
| `totalDocsExamined` | 7761 |
| `nReturned` | 7761 |
| `executionTimeMillis` | 8 |

## Q9–Q10 — Index text

```javascript
db.movies.createIndex({ title: "text", plot: "text" });
db.movies.find({ $text: { $search: "godfather" } }).count();

db.movies.getIndexes();
db.movies.dropIndex("title_text_plot_text");
```

| Requête | Résultat |
|---|---|
| `$regex: /Godfather/` sur `title` | 5|
| `$text: "godfather"` | 12|
| `$text: "godfathers"` | 12 |

**Index listés (`getIndexes()`) :** 

| 
[
  { v: 2, key: { _id: 1 }, name: '_id_' },
  { v: 2, key: { genres: 1 }, name: 'genres_1' },
  {
    v: 2,
    key: { genres: 1, 'imdb.rating': -1, year: 1 },
    name: 'genres_1_imdb.rating_-1_year_1'
  },
  {
    v: 2,
    key: { _fts: 'text', _ftsx: 1 },
    name: 'title_text_plot_text',
    weights: { plot: 1, title: 1 },
    default_language: 'english',
    language_override: 'language',
    textIndexVersion: 3
  }
]

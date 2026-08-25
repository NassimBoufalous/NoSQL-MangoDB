use('mflix');

// Q11
printjson(db.movies.aggregate([
  {$unwind:'$genres'}, {$group:{_id:'$genres', count:{$sum:1}}},
  {$sort:{count:-1}}, {$limit:5}
]).toArray());

// Q12
printjson(db.movies.aggregate([
  {$match:{year:{$type:'int'}}},
  {$group:{_id:{$subtract:['$year',{$mod:['$year',10]}]}, count:{$sum:1}}},
  {$sort:{count:-1}}
]).toArray());

// Q13
printjson(db.movies.aggregate([
  {$match:{genres:'Drama','imdb.rating':{$type:'number'}}},
  {$group:{_id:null, average:{$avg:'$imdb.rating'}, count:{$sum:1}}}
]).toArray());

// Q14
printjson(db.movies.aggregate([
  {$unwind:'$directors'}, {$group:{_id:'$directors', count:{$sum:1}}},
  {$sort:{count:-1}}, {$limit:3}
]).toArray());

// Q15
printjson(db.comments.aggregate([
  {$group:{_id:'$movie_id', comments:{$sum:1}}}, {$sort:{comments:-1}}, {$limit:5},
  {$lookup:{from:'movies',localField:'_id',foreignField:'_id',as:'movie'}},
  {$unwind:{path:'$movie',preserveNullAndEmptyArrays:true}},
  {$project:{_id:0,title:'$movie.title',comments:1}}
]).toArray());
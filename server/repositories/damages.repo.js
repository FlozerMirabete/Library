const map = (r) => r && ({
  id: r.id, bookId: r.book_id, studentId: r.student_id, damageType: r.damage_type, description: r.description,
  penaltyAmount: r.penalty_amount, status: r.status, createdAt: r.created_at, resolvedAt: r.resolved_at
});

async function list(db, studentId) {
  const r = studentId
    ? await db.query('SELECT * FROM book_damages WHERE student_id = $1 ORDER BY id DESC', [studentId])
    : await db.query('SELECT * FROM book_damages ORDER BY id DESC LIMIT 500');
  return r.rows.map(map);
}
const findOpen = async (db, bookId, studentId) =>
  map((await db.query("SELECT * FROM book_damages WHERE book_id = $1 AND student_id = $2 AND status = 'UNRESOLVED' LIMIT 1", [bookId, studentId])).rows[0]);
async function insert(db, v) {
  const r = await db.query(
    'INSERT INTO book_damages (book_id, student_id, damage_type, description, penalty_amount) VALUES ($1,$2,$3,$4,$5) RETURNING *',
    [v.bookId, v.studentId, v.damageType, v.description, v.penaltyAmount]
  );
  return map(r.rows[0]);
}
const setStatus = (db, id, status) =>
   db.query("UPDATE book_damages SET status = $2::varchar, resolved_at = CASE WHEN $2::varchar = 'RESOLVED' THEN now() ELSE NULL END WHERE id = $1", [id, status]);

module.exports = { list, findOpen, insert, setStatus };

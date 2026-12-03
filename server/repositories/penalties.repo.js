const map = (r) => r && ({
  id: r.id, damageId: r.damage_id, bookId: r.book_id, studentId: r.student_id, penaltyType: r.penalty_type,
  amount: r.amount, paymentStatus: r.payment_status, paidAt: r.paid_at, createdAt: r.created_at
});

async function list(db, studentId) {
  const r = studentId
    ? await db.query('SELECT * FROM penalties WHERE student_id = $1 ORDER BY id DESC', [studentId])
    : await db.query('SELECT * FROM penalties ORDER BY id DESC LIMIT 500');
  return r.rows.map(map);
}
const get = async (db, id) => map((await db.query('SELECT * FROM penalties WHERE id = $1', [id])).rows[0]);
async function insert(db, v) {
  const r = await db.query(
    'INSERT INTO penalties (damage_id, book_id, student_id, penalty_type, amount) VALUES ($1,$2,$3,$4,$5) RETURNING *',
    [v.damageId, v.bookId, v.studentId, v.penaltyType, v.amount]
  );
  return map(r.rows[0]);
}
async function setPayment(db, id, status) {
  const r = await db.query(
    "UPDATE penalties SET payment_status = $2::varchar, paid_at = CASE WHEN $2::varchar = 'PAID' THEN now() ELSE NULL END WHERE id = $1 RETURNING *",
    [id, status]
  );
  return map(r.rows[0]);
}

module.exports = { list, get, insert, setPayment };

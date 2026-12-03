const { db, tx } = require('../db/pool');
const repo = require('../repositories/damages.repo');
const penalties = require('../repositories/penalties.repo');
const { ensureRecord } = require('./students');
const { validateDamage, parseStudentIdParam } = require('../rules');
const { conflict } = require('../errors');

// Business rule: every lost/damaged report creates exactly one UNPAID penalty. Always called inside a transaction.
async function createWithPenalty(client, v) {
  const damage = await repo.insert(client, v);
  await penalties.insert(client, { damageId: damage.id, bookId: v.bookId, studentId: v.studentId, penaltyType: v.damageType, amount: v.penaltyAmount });
  return damage;
}

const list = (studentId) => repo.list(db, studentId ? parseStudentIdParam(studentId) : undefined);

async function create(input, registrar) {
  const v = validateDamage(input);
  const { registrarStatus } = await ensureRecord(registrar, v.studentId);
  const data = await tx(async (c) => {
    if (await repo.findOpen(c, v.bookId, v.studentId)) throw conflict(`There is already an unresolved issue for book ${v.bookId} and student ${v.studentId}.`);
    return createWithPenalty(c, v);
  });
  return { data, registrarStatus };
}

module.exports = { list, create, createWithPenalty };

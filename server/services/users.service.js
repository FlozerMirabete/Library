const { db } = require('../db/pool');
const repo = require('../repositories/users.repo');
const passwords = require('./passwords');
const { validateUser, parseId } = require('../rules');
const { conflict, notFound } = require('../errors');

const list = () => repo.list(db);

async function create(input) {
  const v = validateUser(input);
  if (await repo.findByUsername(db, v.username)) throw conflict(`The username "${v.username}" is already taken.`);
  return repo.insert(db, { ...v, passwordHash: await passwords.hash(v.password) });
}

async function remove(idParam, actor) {
  const id = parseId(idParam);
  if (id === actor.id) throw conflict('You cannot delete the account you are signed in with.');
  const target = await repo.findById(db, id);
  if (!target) throw notFound(`User ${id} was not found.`);
  if (target.role === 'ADMIN' && target.isActive && (await repo.countActiveAdmins(db)) <= 1) throw conflict('The last administrator cannot be deleted.');
  await repo.remove(db, id);
}

module.exports = { list, create, remove };

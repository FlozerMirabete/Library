// End-to-end tests against a REAL PostgreSQL database (DATABASE_URL). Skipped automatically when none is configured.
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-jwt-secret-0123456789-abcdefghij';
process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const hasDb = Boolean(process.env.DATABASE_URL);
const skip = hasDb ? false : 'DATABASE_URL is not set';

let server; let base; let pool;
const tokens = {};
const config = require('../server/config');

// A fake Registrar so the tests control "found", "not found" and "offline".
const registrar = {
  mode: 'fake', state: 'online',
  async verifyStudent(id) {
    if (this.state === 'offline') return { status: 'unavailable', reason: 'test: offline' };
    if (id === '2026-09999') return { status: 'not_found' };
    return { status: 'verified', student: { studentNumber: id, name: 'Test Student', course: 'BSIT', yearLevel: '1', status: 'Active' } };
  },
  async status() { return { mode: 'fake', baseUrlConfigured: false, reachable: true, latencyMs: 1, offlinePolicy: config.registrar.offlinePolicy, lookupStyle: 'list' }; }
};

async function call(method, path, { token, body, raw } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body !== undefined || raw ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* not json */ }
  return { status: res.status, headers: res.headers, json, text };
}

before(async () => {
  if (!hasDb) return;
  const { db, close } = require('../server/db/pool');
  pool = { db, close };
  const { migrate } = require('../server/db/migrate');
  const users = require('../server/repositories/users.repo');
  const passwords = require('../server/services/passwords');
  await migrate();
  await db.query('TRUNCATE penalties, book_damages, borrowings, library_records, users RESTART IDENTITY CASCADE');
  const accounts = [['admin', 'ADMIN'], ['librarian', 'LIBRARIAN'], ['modsvc', 'SERVICE']];
  for (const [username, role] of accounts) {
    await users.insert(db, { username, passwordHash: await passwords.hash('Test-password-1'), fullName: username, role });
  }
  const { createApp } = require('../server/app');
  server = createApp({ registrar }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const [username] of accounts) {
    const r = await call('POST', '/api/v1/auth/login', { body: { username, password: 'Test-password-1' } });
    tokens[username] = r.json.token;
  }
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
  if (pool) await pool.close();
});

test('GET /api/v1/health reports the API and the database', { skip }, async () => {
  const r = await call('GET', '/api/v1/health');
  assert.equal(r.status, 200);
  assert.equal(r.json.status, 'ok');
  assert.equal(r.json.database, 'up');
  assert.equal((await call('GET', '/health')).status, 200);
});

test('unknown route and malformed JSON return problem+json', { skip }, async () => {
  const nf = await call('GET', '/api/v1/does-not-exist');
  assert.equal(nf.status, 404);
  assert.match(nf.headers.get('content-type'), /application\/problem\+json/);
  assert.equal(nf.json.instance, '/api/v1/does-not-exist');
  const bad = await call('POST', '/api/v1/auth/login', { raw: '{not json' });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.title, 'Bad Request');
});

test('login: wrong password is 401, correct password returns a JWT', { skip }, async () => {
  const wrong = await call('POST', '/api/v1/auth/login', { body: { username: 'admin', password: 'nope-nope-1' } });
  assert.equal(wrong.status, 401);
  const empty = await call('POST', '/api/v1/auth/login', { body: {} });
  assert.equal(empty.status, 400);
  assert.ok(tokens.admin.split('.').length === 3);
  const me = await call('GET', '/api/v1/auth/me', { token: tokens.librarian });
  assert.equal(me.json.role, 'LIBRARIAN');
});

test('protected endpoints reject missing and tampered tokens', { skip }, async () => {
  assert.equal((await call('GET', '/api/v1/books')).status, 401);
  assert.equal((await call('GET', '/api/v1/books', { token: tokens.admin + 'x' })).status, 401);
});

test('roles: LIBRARIAN cannot delete or manage users, SERVICE is read-only, ADMIN can', { skip }, async () => {
  assert.equal((await call('GET', '/api/v1/users', { token: tokens.librarian })).status, 403);
  assert.equal((await call('GET', '/api/v1/users', { token: tokens.admin })).status, 200);
  assert.equal((await call('DELETE', '/api/v1/library/2026-00001', { token: tokens.librarian })).status, 403);
  assert.equal((await call('DELETE', '/api/v1/library/2026-00001', { token: tokens.admin })).status, 404);
  assert.equal((await call('GET', '/api/v1/library', { token: tokens.modsvc })).status, 200);
  assert.equal((await call('GET', '/api/v1/books', { token: tokens.modsvc })).status, 403);
  assert.equal((await call('POST', '/api/v1/library', { token: tokens.modsvc, body: { studentId: '2026-00001' } })).status, 403);
});

test('library record: verified student is created, unknown student is rejected, duplicate is 409', { skip }, async () => {
  const ok = await call('POST', '/api/v1/library', { token: tokens.librarian, body: { studentId: '2026-00123' } });
  assert.equal(ok.status, 201);
  assert.equal(ok.headers.get('x-registrar-status'), 'verified');
  assert.equal(ok.json.status, 'CLEARED');
  assert.equal(ok.json.studentVerified, true);
  const unknown = await call('POST', '/api/v1/library', { token: tokens.librarian, body: { studentId: '2026-09999' } });
  assert.equal(unknown.status, 400);
  assert.match(unknown.json.detail, /not found in the Registrar/);
  assert.equal((await call('POST', '/api/v1/library', { token: tokens.librarian, body: { studentId: '2026-00123' } })).status, 409);
  assert.equal((await call('POST', '/api/v1/library', { token: tokens.librarian, body: { studentId: 'bad' } })).status, 400);
  assert.equal((await call('GET', '/api/v1/library/2026-77777', { token: tokens.admin })).status, 404);
});

test('Registrar offline: default policy saves the student as unverified, "reject" returns 503', { skip }, async () => {
  registrar.state = 'offline';
  try {
    const saved = await call('POST', '/api/v1/library', { token: tokens.librarian, body: { studentId: '2026-00456' } });
    assert.equal(saved.status, 201);
    assert.equal(saved.headers.get('x-registrar-status'), 'unavailable');
    assert.equal(saved.json.studentVerified, false);
    config.registrar.offlinePolicy = 'reject';
    const rejected = await call('POST', '/api/v1/library', { token: tokens.librarian, body: { studentId: '2026-00200' } });
    assert.equal(rejected.status, 503);
    assert.equal((await call('GET', '/api/v1/integration/registrar/students/2026-00123', { token: tokens.librarian })).status, 503);
  } finally {
    config.registrar.offlinePolicy = 'allow_unverified';
    registrar.state = 'online';
  }
});

test('lost book opens an issue and penalty; paying it clears the student', { skip }, async () => {
  const t = tokens.librarian;
  const issue = await call('POST', '/api/v1/book-damages', { token: t, body: { bookId: 'BK-0003', studentId: '2026-00123', damageType: 'LOST', description: 'Lost on campus' } });
  assert.equal(issue.status, 201);
  assert.equal(issue.json.penaltyAmount, 500);
  assert.equal((await call('GET', '/api/v1/library/2026-00123', { token: t })).json.status, 'NOT_CLEARED');
  assert.equal((await call('POST', '/api/v1/book-damages', { token: t, body: { bookId: 'BK-0003', studentId: '2026-00123', damageType: 'LOST' } })).status, 409);

  const cannot = await call('PUT', '/api/v1/library/2026-00123', { token: t, body: { status: 'CLEARED' } });
  assert.equal(cannot.status, 400);

  const pens = await call('GET', '/api/v1/penalties?studentId=2026-00123', { token: tokens.modsvc });
  assert.equal(pens.json.length, 1);
  assert.equal(pens.json[0].paymentStatus, 'UNPAID');

  const paid = await call('PUT', `/api/v1/penalties/${pens.json[0].id}`, { token: t, body: { paymentStatus: 'PAID' } });
  assert.equal(paid.status, 200);
  const rec = await call('GET', '/api/v1/library/2026-00123', { token: tokens.modsvc });
  assert.equal(rec.json.status, 'CLEARED');
  assert.equal(rec.json.openIssues, 0);
  assert.equal((await call('PUT', '/api/v1/penalties/99999', { token: t, body: { paymentStatus: 'PAID' } })).status, 404);
  assert.equal((await call('PUT', `/api/v1/penalties/${pens.json[0].id}`, { token: t, body: { paymentStatus: 'MAYBE' } })).status, 400);
});

test('books: create, find, return, report lost, 400 and 404', { skip }, async () => {
  const t = tokens.librarian;
  const made = await call('POST', '/api/v1/books', { token: t, body: { bookId: 'BK-0100', title: 'Introduction to Programming', studentId: '2026-00123' } });
  assert.equal(made.status, 201);
  assert.equal(made.json.bookStatus, 'BORROWED');
  assert.equal((await call('POST', '/api/v1/books', { token: t, body: { bookId: 'BK-0100', title: 'Again', studentId: '2026-00123' } })).status, 409);
  const missing = await call('POST', '/api/v1/books', { token: t, body: { title: 'No ids' } });
  assert.equal(missing.status, 400);
  assert.ok(missing.json.errors.some((e) => e.field === 'bookId'));
  assert.equal((await call('GET', '/api/v1/books/999999', { token: t })).status, 404);
  assert.equal((await call('GET', '/api/v1/books/abc', { token: t })).status, 400);

  const found = await call('GET', '/api/v1/books?search=programming', { token: t });
  assert.ok(found.json.some((b) => b.bookId === 'BK-0100'));

  const returned = await call('PUT', `/api/v1/books/${made.json.id}`, { token: t, body: { bookStatus: 'RETURNED' } });
  assert.equal(returned.json.bookStatus, 'RETURNED');
  assert.ok(returned.json.returnDate);

  const lost = await call('POST', '/api/v1/books', { token: t, body: { bookId: 'BK-0101', title: 'Lost one', studentId: '2026-00123' } });
  await call('PUT', `/api/v1/books/${lost.json.id}`, { token: t, body: { bookStatus: 'LOST' } });
  const pens = await call('GET', '/api/v1/penalties?studentId=2026-00123', { token: t });
  assert.ok(pens.json.some((p) => p.bookId === 'BK-0101' && p.paymentStatus === 'UNPAID'));
  assert.equal((await call('GET', '/api/v1/library/2026-00123', { token: t })).json.status, 'NOT_CLEARED');
});

test('a student with records cannot be deleted (409); the last admin cannot be deleted', { skip }, async () => {
  assert.equal((await call('DELETE', '/api/v1/library/2026-00123', { token: tokens.admin })).status, 409);
  const me = await call('GET', '/api/v1/auth/me', { token: tokens.admin });
  assert.equal((await call('DELETE', `/api/v1/users/${me.json.id}`, { token: tokens.admin })).status, 409);
});

test('hold: a librarian can block clearance manually and release it', { skip }, async () => {
  const t = tokens.librarian;
  await call('POST', '/api/v1/library', { token: t, body: { studentId: '2026-00141' } });
  const held = await call('PUT', '/api/v1/library/2026-00141', { token: t, body: { status: 'NOT_CLEARED', holdNote: 'ID card not returned' } });
  assert.equal(held.json.status, 'NOT_CLEARED');
  assert.equal(held.json.manualHold, true);
  const released = await call('PUT', '/api/v1/library/2026-00141', { token: t, body: { status: 'CLEARED' } });
  assert.equal(released.json.status, 'CLEARED');
});

test('integration endpoints answer for staff', { skip }, async () => {
  const s = await call('GET', '/api/v1/integration/status', { token: tokens.librarian });
  assert.equal(s.status, 200);
  assert.equal(s.json.registrar.reachable, true);
  const l = await call('GET', '/api/v1/integration/registrar/students/2026-00123', { token: tokens.librarian });
  assert.equal(l.status, 200);
  assert.equal(l.json.student.name, 'Test Student');
  assert.equal((await call('GET', '/api/v1/integration/registrar/students/2026-09999', { token: tokens.librarian })).status, 404);
});

test('Swagger UI and the contract file are served', { skip }, async () => {
  assert.equal((await call('GET', '/docs/')).status, 200);
  const y = await call('GET', '/openapi.yaml');
  assert.equal(y.status, 200);
  assert.match(y.text, /openapi: 3\.0\.3/);
});

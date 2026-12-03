// Creates the first accounts from environment variables (passwords are never in the repository)
// and, when SEED_DEMO_DATA=true, a small demo data set. Safe to run on every start.
const config = require('../config');
const { db, close } = require('./pool');
const users = require('../repositories/users.repo');
const passwords = require('../services/passwords');

async function seedUsers() {
  const created = [];
  for (const acct of [config.seed.admin, config.seed.librarian, config.seed.service]) {
    if (!acct.username || !acct.password) continue;
    if (acct.password.length < 8) { console.warn(`Seed: password for ${acct.username} is shorter than 8 characters, skipped.`); continue; }
    const username = acct.username.trim().toLowerCase();
    if (await users.findByUsername(db, username)) continue;
    await users.insert(db, { username, passwordHash: await passwords.hash(acct.password), fullName: acct.fullName, role: acct.role });
    created.push(`${username} (${acct.role})`);
  }
  return created;
}

async function seedDemoData() {
  const existing = (await db.query('SELECT COUNT(*)::int AS n FROM library_records')).rows[0].n;
  if (existing > 0) return false;
  const students = ['2026-00123', '2026-00456', '2026-00141', '2026-00087', '2026-00200'];
  for (const s of students) await db.query('INSERT INTO library_records (student_id, student_verified) VALUES ($1, TRUE)', [s]);
  await db.query(`INSERT INTO borrowings (book_id, title, student_id, borrow_date, due_date, return_date, book_status) VALUES
    ('BK-0001','Introduction to Programming','2026-00123','2026-10-01','2026-10-15',NULL,'BORROWED'),
    ('BK-0002','Systems Analysis Basics','2026-00456','2026-09-01','2026-09-15','2026-09-14','RETURNED'),
    ('BK-0003','Database Design Fundamentals','2026-00123','2026-09-10','2026-09-24',NULL,'LOST'),
    ('BK-0004','Web Development Essentials','2026-00141','2026-11-20','2026-12-04',NULL,'BORROWED'),
    ('BK-0005','Operating Systems Concepts','2026-00087','2026-11-10','2026-11-24','2026-11-22','DAMAGED')`);
  const d1 = (await db.query("INSERT INTO book_damages (book_id, student_id, damage_type, description, penalty_amount) VALUES ('BK-0003','2026-00123','LOST','Book reported lost',500) RETURNING id")).rows[0].id;
  await db.query("INSERT INTO penalties (damage_id, book_id, student_id, penalty_type, amount) VALUES ($1,'BK-0003','2026-00123','LOST',500)", [d1]);
  const d2 = (await db.query("INSERT INTO book_damages (book_id, student_id, damage_type, description, penalty_amount, status, resolved_at) VALUES ('BK-0005','2026-00087','DAMAGED','Water damage on pages',250,'RESOLVED',now()) RETURNING id")).rows[0].id;
  await db.query("INSERT INTO penalties (damage_id, book_id, student_id, penalty_type, amount, payment_status, paid_at) VALUES ($1,'BK-0005','2026-00087','DAMAGED',250,'PAID',now())", [d2]);
  return true;
}

async function seed() {
  const created = await seedUsers();
  if (created.length) console.log(`Seeded accounts: ${created.join(', ')}`);
  if (config.seed.demoData && (await seedDemoData())) console.log('Seeded demo data.');
}

module.exports = { seed, seedUsers, seedDemoData };

if (require.main === module) {
  config.validate();
  seed().then(() => close()).catch((e) => { console.error(e.message); process.exit(1); });
}

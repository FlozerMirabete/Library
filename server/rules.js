// Pure business rules and validation (no database, no HTTP) so they are easy to test and explain.
const { badRequest } = require('./errors');

const ROLES = ['ADMIN', 'LIBRARIAN', 'SERVICE'];
const BOOK_STATUSES = ['AVAILABLE', 'BORROWED', 'RETURNED', 'LOST', 'DAMAGED'];
const DAMAGE_TYPES = ['LOST', 'DAMAGED'];
const DEFAULT_PENALTY = 500; // sample value; the real amount follows the school policy / replacement cost
const STUDENT_ID_RE = /^\d{4}-\d{4,5}$/; // 2026-0001 (Clinic) and 2026-00123 (Library) are both accepted

const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const isText = (v, max = 200) => typeof v === 'string' && v.trim().length > 0 && v.trim().length <= max;

function isIsoDate(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}
const today = () => new Date().toISOString().slice(0, 10);
function addDays(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function collector() {
  const errors = [];
  return { errors, add: (field, message) => errors.push({ field, message }) };
}
function throwIfAny(c) {
  if (c.errors.length) throw badRequest('Some fields need your attention. Please fix them and try again.', c.errors);
}

function checkStudentId(v, c, field = 'studentId') {
  if (!isText(v, 20)) c.add(field, 'Enter the student ID, for example 2026-00123.');
  else if (!STUDENT_ID_RE.test(v.trim())) c.add(field, 'Student ID must look like 2026-00123: the year, a dash, then 4 or 5 digits.');
}

function parseId(value, label = 'id') {
  if (!/^\d{1,9}$/.test(String(value)) || Number(value) < 1) throw badRequest(`${label} must be a positive whole number.`);
  return Number(value);
}

function parseStudentIdParam(value) {
  const c = collector();
  checkStudentId(value, c);
  if (c.errors.length) throw badRequest(c.errors[0].message, c.errors);
  return value.trim();
}

// Borrowing record (the "books" resource). partial=true is used by PUT: only title, dueDate, returnDate, bookStatus can change.
function validateBorrowing(input, { partial = false } = {}) {
  const b = obj(input);
  const c = collector();
  const v = {};
  if (!partial || b.bookId !== undefined) {
    if (!isText(b.bookId, 30)) c.add('bookId', 'Enter the book ID, for example BK-0001.'); else v.bookId = b.bookId.trim();
  }
  if (!partial || b.title !== undefined) {
    if (!isText(b.title, 200)) c.add('title', 'Enter the book title (up to 200 characters).'); else v.title = b.title.trim();
  }
  if (!partial) { checkStudentId(b.studentId, c); if (isText(b.studentId, 20)) v.studentId = b.studentId.trim(); }
  if (b.bookStatus !== undefined || !partial) {
    const s = b.bookStatus === undefined ? 'BORROWED' : b.bookStatus;
    if (!BOOK_STATUSES.includes(s)) c.add('bookStatus', `Status must be one of: ${BOOK_STATUSES.join(', ')}.`); else v.bookStatus = s;
  }
  for (const f of ['borrowDate', 'dueDate', 'returnDate']) {
    if (b[f] !== undefined && b[f] !== null) {
      if (!isIsoDate(b[f])) c.add(f, 'Use a real date in the format YYYY-MM-DD, for example 2026-10-15.'); else v[f] = b[f];
    } else if (b[f] === null && partial && f === 'returnDate') v[f] = null;
  }
  if (!partial) {
    v.borrowDate = v.borrowDate || today();
    v.dueDate = v.dueDate || addDays(v.borrowDate, 14);
    if (v.dueDate < v.borrowDate) c.add('dueDate', 'The due date cannot be before the borrow date.');
    if (v.bookStatus === 'RETURNED' && !v.returnDate) v.returnDate = today();
  }
  throwIfAny(c);
  return v;
}

// Body for POST /library: only a studentId.
function validateStudentBody(input) {
  const b = obj(input);
  const c = collector();
  checkStudentId(b.studentId, c);
  throwIfAny(c);
  return b.studentId.trim();
}

function validateDamage(input) {
  const b = obj(input);
  const c = collector();
  if (!isText(b.bookId, 30)) c.add('bookId', 'Enter the book ID, for example BK-0003.');
  checkStudentId(b.studentId, c);
  if (!DAMAGE_TYPES.includes(b.damageType)) c.add('damageType', 'Choose Lost or Damaged.');
  if (b.description !== undefined && (typeof b.description !== 'string' || b.description.length > 500)) c.add('description', 'Description can be up to 500 characters.');
  let amount = DEFAULT_PENALTY;
  if (b.penaltyAmount !== undefined && b.penaltyAmount !== null && b.penaltyAmount !== '') {
    amount = Number(b.penaltyAmount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 100000) c.add('penaltyAmount', 'Penalty must be more than 0 and at most 100,000.');
  }
  throwIfAny(c);
  return {
    bookId: b.bookId.trim(), studentId: b.studentId.trim(), damageType: b.damageType,
    description: (b.description || '').trim(), penaltyAmount: Math.round(amount * 100) / 100
  };
}

function validateUser(input) {
  const b = obj(input);
  const c = collector();
  const username = typeof b.username === 'string' ? b.username.trim().toLowerCase() : '';
  if (!/^[a-z0-9._-]{3,32}$/.test(username)) c.add('username', 'Username must be 3 to 32 characters: letters, numbers, dot, dash or underscore.');
  if (typeof b.password !== 'string' || b.password.length < 8 || b.password.length > 72) c.add('password', 'Password must be 8 to 72 characters.');
  if (!ROLES.includes(b.role)) c.add('role', `Role must be one of: ${ROLES.join(', ')}.`);
  if (b.fullName !== undefined && (typeof b.fullName !== 'string' || b.fullName.length > 100)) c.add('fullName', 'Full name can be up to 100 characters.');
  throwIfAny(c);
  return { username, password: b.password, role: b.role, fullName: (b.fullName || '').trim() };
}

function validateHold(input) {
  const b = obj(input);
  const c = collector();
  if (!['CLEARED', 'NOT_CLEARED'].includes(b.status)) c.add('status', 'Status must be CLEARED or NOT_CLEARED.');
  if (b.holdNote !== undefined && b.holdNote !== null && (typeof b.holdNote !== 'string' || b.holdNote.length > 200)) c.add('holdNote', 'Note can be up to 200 characters.');
  throwIfAny(c);
  return { status: b.status, holdNote: b.holdNote ? b.holdNote.trim() : null };
}

// The clearance invariant (mirrors the SQL view library_clearance).
function computeClearance({ manualHold = false, openIssues = 0, unpaidTotal = 0 }) {
  return manualHold || openIssues > 0 || unpaidTotal > 0 ? 'NOT_CLEARED' : 'CLEARED';
}

module.exports = {
  ROLES, BOOK_STATUSES, DAMAGE_TYPES, DEFAULT_PENALTY, STUDENT_ID_RE,
  obj, isText, isIsoDate, today, addDays, parseId, parseStudentIdParam,
  validateBorrowing, validateStudentBody, validateDamage, validateUser, validateHold, computeClearance
};

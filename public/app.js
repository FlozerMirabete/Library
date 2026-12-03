(() => {
  'use strict';
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n) => new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(Number(n) || 0); // ₱1,500.00
  const fmtDate = (d) => (d ? new Date(String(d).slice(0, 10) + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—'); // Sep 25, 2026
  const today = () => new Date().toISOString().slice(0, 10);

  // ---------- session: the JWT is kept in sessionStorage and sent as "Authorization: Bearer" ----------
  const session = {
    get token() { try { return sessionStorage.getItem('lib.token'); } catch { return null; } },
    get user() { try { return JSON.parse(sessionStorage.getItem('lib.user')); } catch { return null; } },
    set(token, user) { sessionStorage.setItem('lib.token', token); sessionStorage.setItem('lib.user', JSON.stringify(user)); },
    clear() { sessionStorage.removeItem('lib.token'); sessionStorage.removeItem('lib.user'); }
  };
  const isStaff = () => ['ADMIN', 'LIBRARIAN'].includes(session.user?.role);
  const isAdmin = () => session.user?.role === 'ADMIN';

  class UiError extends Error { constructor(m, fields) { super(m); this.fields = fields || []; } }

  async function api(path, { method = 'GET', body } = {}) {
    let res;
    try {
      res = await fetch('/api/v1' + path, {
        method,
        headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(session.token ? { authorization: 'Bearer ' + session.token } : {}) },
        body: body ? JSON.stringify(body) : undefined
      });
    } catch { throw new UiError('We could not reach the Library server. Check your internet connection and try again.'); }
    if (res.status === 204) return { data: null, res };
    const data = (res.headers.get('content-type') || '').includes('json') ? await res.json().catch(() => null) : null;
    if (res.status === 401 && path !== '/auth/login') { signOut('Your session has ended. Please sign in again.'); throw new UiError('Session ended.'); }
    if (!res.ok) {
      const msg = res.status === 403 ? 'You do not have permission to do that.'
        : res.status >= 500 && res.status !== 503 ? 'Something went wrong on our side. Please try again.'
        : (data && data.detail) || 'Something went wrong. Please try again.';
      throw new UiError(msg, data && data.errors);
    }
    return { data, res };
  }

  // ---------- small UI helpers ----------
  let toastTimer;
  function toast(msg, kind = '') {
    const t = $('#toast'); t.textContent = msg; t.className = 'toast ' + kind; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 5000);
  }
  const registrarNote = (res) => { if (res.headers.get('x-registrar-status') === 'unavailable') toast('Saved, but the Registrar did not answer, so the student is not verified yet.', 'warn'); };

  function confirmBox({ title, text, label = 'Confirm', danger = false }) {
    return new Promise((resolve) => {
      const d = $('#confirmDialog'); $('#confirmTitle').textContent = title; $('#confirmText').textContent = text;
      const yes = $('#confirmYes'); yes.textContent = label; yes.className = 'btn' + (danger ? ' danger' : '');
      const done = (v) => { d.close(); yes.onclick = no.onclick = null; resolve(v); };
      const no = $('#confirmNo'); yes.onclick = () => done(true); no.onclick = () => done(false);
      d.oncancel = () => resolve(false);
      d.showModal(); no.focus();
    });
  }

  // fields: [{name,label,type,required,pattern,title,hint,options:[[value,label]],value,min,step,rows}]
  function openForm({ title, fields, submitLabel = 'Save', note, onSubmit }) {
    const d = $('#formDialog'); $('#formTitle').textContent = title;
    const inputs = fields.map((f) => {
      const id = 'f_' + f.name; const common = `id="${id}" name="${f.name}" ${f.required ? 'required' : ''} ${f.title ? `title="${esc(f.title)}"` : ''} ${f.pattern ? `pattern="${f.pattern}"` : ''}`;
      let control;
      if (f.options) control = `<select ${common}>${f.options.map(([v, l]) => `<option value="${esc(v)}" ${v === f.value ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
      else if (f.type === 'textarea') control = `<textarea ${common} rows="${f.rows || 3}">${esc(f.value || '')}</textarea>`;
      else control = `<input ${common} type="${f.type || 'text'}" value="${esc(f.value ?? '')}" ${f.min != null ? `min="${f.min}"` : ''} ${f.step ? `step="${f.step}"` : ''} autocomplete="off">`;
      return `<label for="${id}">${esc(f.label)}${f.hint ? `<span class="hint">${esc(f.hint)}</span>` : ''}${control}<span class="field-error" data-err="${f.name}" role="alert"></span></label>`;
    }).join('');
    $('#formBody').innerHTML = `<form novalidate><div class="form-error" id="formError" role="alert" hidden></div>${note ? `<div class="note">${note}</div>` : ''}${inputs}
      <div class="dialog-actions"><button type="button" class="btn secondary" data-cancel>Cancel</button><button type="submit" class="btn">${esc(submitLabel)}</button></div></form>`;
    const form = $('form', d);
    const showErrors = (fieldErrs, general) => {
      form.querySelectorAll('[data-err]').forEach((e) => { e.textContent = ''; });
      form.querySelectorAll('[aria-invalid]').forEach((e) => e.removeAttribute('aria-invalid'));
      let first = null;
      for (const fe of fieldErrs || []) {
        const el = form.querySelector(`[data-err="${fe.field}"]`); const input = form.elements[fe.field];
        if (el) { el.textContent = fe.message; if (input) { input.setAttribute('aria-invalid', 'true'); first = first || input; } }
      }
      const g = $('#formError'); g.hidden = !general; g.textContent = general || '';
      if (first) first.focus();
    };
    form.querySelector('[data-cancel]').onclick = () => d.close();
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const local = [];
      for (const f of fields) {
        const el = form.elements[f.name]; const v = el.value.trim();
        if (f.required && !v) local.push({ field: f.name, message: `Please fill in ${f.label.toLowerCase()}.` });
        else if (f.pattern && v && !new RegExp('^(?:' + f.pattern + ')$').test(v)) local.push({ field: f.name, message: f.title || `Check ${f.label.toLowerCase()}.` });
      }
      if (local.length) return showErrors(local, '');
      const values = Object.fromEntries(fields.map((f) => [f.name, form.elements[f.name].value.trim()]));
      const btn = form.querySelector('[type=submit]'); btn.disabled = true; const old = btn.textContent; btn.textContent = 'Saving…';
      try { await onSubmit(values); d.close(); }
      catch (err) { showErrors(err.fields, err.fields && err.fields.length ? 'Some fields need your attention.' : err.message); }
      finally { btn.disabled = false; btn.textContent = old; }
    });
    d.showModal(); (form.querySelector('input,select,textarea') || form).focus();
  }

  const badge = (text, kind = '') => `<span class="badge ${kind}">${esc(text)}</span>`;
  const statusBadge = {
    clearance: (s) => badge(s === 'CLEARED' ? 'Cleared' : 'Not cleared', s === 'CLEARED' ? '' : 'bad'),
    book: (s) => badge({ AVAILABLE: 'Available', BORROWED: 'Borrowed', RETURNED: 'Returned', LOST: 'Lost', DAMAGED: 'Damaged' }[s] || s, { BORROWED: 'warn', LOST: 'bad', DAMAGED: 'bad' }[s] || ''),
    issue: (s) => badge(s === 'RESOLVED' ? 'Resolved' : 'Open', s === 'RESOLVED' ? '' : 'bad'),
    pay: (s) => badge(s === 'PAID' ? 'Paid' : 'Unpaid', s === 'PAID' ? '' : 'bad')
  };

  const loading = () => '<div class="state" role="status"><div class="skeleton"></div><div class="skeleton" style="width:70%"></div><span class="sr-only">Loading…</span></div>';
  const empty = (msg, action = '') => `<div class="state"><p>${esc(msg)}</p>${action}</div>`;
  const failed = (msg) => `<div class="state error" role="alert"><p>${esc(msg)}</p><button class="btn secondary" data-retry>Try again</button></div>`;
  const head = (title, sub, actions = '') => `<div class="page-head"><div><h1>${esc(title)}</h1><p>${esc(sub)}</p></div><div class="actions">${actions}</div></div>`;

  function table(cols, rows) {
    return `<table><thead><tr>${cols.map((c) => `<th scope="col">${esc(c.h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) =>
      `<tr>${cols.map((c) => `<td ${c.actions ? 'class="row-actions"' : `data-label="${esc(c.h)}"`}>${c.cell(r)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  }
  const btnA = (action, id, text, cls = 'secondary') => `<button class="btn small ${cls}" data-action="${action}" data-id="${esc(id)}">${esc(text)}</button>`;

  // ---------- pages ----------
  const view = () => $('#view');
  const STUDENT_PATTERN = '\\d{4}-\\d{4,5}';
  const STUDENT_TITLE = 'Use the format 2026-00123: the year, a dash, then 4 or 5 digits.';

  const pages = {
    overview: {
      label: 'Overview', roles: ['ADMIN', 'LIBRARIAN'],
      async render() {
        const [lib, books, issues, pens] = (await Promise.all(['/library', '/books', '/book-damages', '/penalties'].map(api))).map((r) => r.data);
        const borrowed = books.filter((b) => b.bookStatus === 'BORROWED');
        const overdue = borrowed.filter((b) => b.dueDate < today());
        const open = issues.filter((i) => i.status === 'UNRESOLVED');
        const unpaid = pens.filter((p) => p.paymentStatus === 'UNPAID').reduce((s, p) => s + p.amount, 0);
        const notCleared = lib.filter((l) => l.status === 'NOT_CLEARED').length;
        view().innerHTML = head('Overview', 'What is happening in the library today.', btnGo('issues', 'Report lost / damaged book')) +
          `<div class="stats">
            <div class="stat"><div class="label">Books borrowed</div><div class="value">${borrowed.length}</div></div>
            <div class="stat"><div class="label">Overdue books</div><div class="value">${overdue.length}</div></div>
            <div class="stat"><div class="label">Open book issues</div><div class="value">${open.length}</div></div>
            <div class="stat"><div class="label">Unpaid penalties</div><div class="value">${money(unpaid)}</div></div>
            <div class="stat"><div class="label">Students not cleared</div><div class="value">${notCleared} of ${lib.length}</div></div></div>
          <div class="panel"><div class="panel-head"><h2>Needs attention</h2><a class="link" href="#/issues">View all issues</a></div>
            ${open.length ? `<ul class="attention">${open.slice(0, 5).map((i) => `<li><span><strong>${esc(i.damageType === 'LOST' ? 'Lost book' : 'Damaged book')}</strong> · ${esc(i.studentId)} · ${esc(i.bookId)}</span><span class="amount">${money(i.penaltyAmount)}</span></li>`).join('')}</ul>` : empty('No open book issues. Every student is clear of lost or damaged books.')}</div>
          <div class="panel"><div class="panel-head"><h2>Recent borrowing records</h2><a class="link" href="#/books">View all</a></div>
            ${books.length ? table([{ h: 'Book', cell: (b) => esc(b.title) }, { h: 'Student', cell: (b) => esc(b.studentId) }, { h: 'Due', cell: (b) => fmtDate(b.dueDate) }, { h: 'Status', cell: (b) => statusBadge.book(b.bookStatus) }], books.slice(0, 5)) : empty('No borrowing records yet.')}</div>`;
      }
    },

    books: {
      label: 'Books & Borrowing', roles: ['ADMIN', 'LIBRARIAN'],
      async render() {
        const { data: rows } = await api('/books');
        view().innerHTML = head('Books & Borrowing', 'Track which student has which book.', isStaff() ? '<button class="btn" id="addBook">＋ Record borrowing</button>' : '') +
          `<div class="panel"><div class="tools"><label class="sr-only" for="q">Search</label><input id="q" type="search" placeholder="Search book, book ID or student ID" style="max-width:340px">
          <label class="sr-only" for="st">Status</label><select id="st" style="max-width:200px"><option value="">All statuses</option>${['BORROWED', 'RETURNED', 'LOST', 'DAMAGED', 'AVAILABLE'].map((s) => `<option value="${s}">${s[0] + s.slice(1).toLowerCase()}</option>`).join('')}</select></div><div id="rows"></div></div>`;
        const draw = () => {
          const q = $('#q').value.toLowerCase(); const st = $('#st').value;
          const f = rows.filter((b) => (!st || b.bookStatus === st) && (!q || [b.title, b.bookId, b.studentId].some((x) => x.toLowerCase().includes(q))));
          $('#rows').innerHTML = f.length ? table([
            { h: 'Book', cell: (b) => `<strong>${esc(b.title)}</strong><br><span class="mono">${esc(b.bookId)}</span>` },
            { h: 'Student', cell: (b) => esc(b.studentId) }, { h: 'Borrowed', cell: (b) => fmtDate(b.borrowDate) },
            { h: 'Due', cell: (b) => fmtDate(b.dueDate) + (b.bookStatus === 'BORROWED' && b.dueDate < today() ? ' ' + badge('Overdue', 'bad') : '') },
            { h: 'Status', cell: (b) => statusBadge.book(b.bookStatus) },
            { actions: true, h: 'Actions', cell: (b) => `<div class="actions">${b.bookStatus === 'BORROWED' ? btnA('return', b.id, 'Mark returned') + btnA('lost', b.id, 'Report lost') + btnA('damaged', b.id, 'Report damaged') : ''}${isAdmin() ? btnA('delete', b.id, 'Delete', 'danger') : ''}</div>` }
          ], f) : empty(rows.length ? 'No records match your search.' : 'No borrowing records yet.', rows.length ? '' : '<button class="btn" data-open="addBook">Record the first borrowing</button>');
        };
        draw(); $('#q').oninput = draw; $('#st').onchange = draw;
        const reload = () => show();
        const add = () => openForm({
          title: 'Record a borrowing', submitLabel: 'Save borrowing',
          fields: [
            { name: 'studentId', label: 'Student ID', required: true, pattern: STUDENT_PATTERN, title: STUDENT_TITLE, hint: 'Example: 2026-00123. The Registrar confirms the student.' },
            { name: 'bookId', label: 'Book ID', required: true, hint: 'Example: BK-0009' },
            { name: 'title', label: 'Book title', required: true },
            { name: 'dueDate', label: 'Due date', type: 'date', hint: 'Leave empty for 14 days from today.' }],
          onSubmit: async (v) => { if (!v.dueDate) delete v.dueDate; const { res } = await api('/books', { method: 'POST', body: v }); toast('Borrowing saved.'); registrarNote(res); reload(); }
        });
        $('#addBook')?.addEventListener('click', add);
        view().querySelector('[data-open="addBook"]')?.addEventListener('click', add);
        $('#rows').onclick = async (e) => {
          const b = e.target.closest('[data-action]'); if (!b) return;
          const id = b.dataset.id; const a = b.dataset.action;
          try {
            if (a === 'return') { await api(`/books/${id}`, { method: 'PUT', body: { bookStatus: 'RETURNED' } }); toast('Book marked as returned.'); }
            else if (a === 'lost' || a === 'damaged') {
              if (!(await confirmBox({ title: `Report this book as ${a}?`, text: 'This creates an unpaid penalty and marks the student as Not cleared until it is settled.', label: 'Yes, report it', danger: true }))) return;
              await api(`/books/${id}`, { method: 'PUT', body: { bookStatus: a.toUpperCase() } }); toast('Issue recorded and penalty created.', 'warn');
            } else if (a === 'delete') {
              if (!(await confirmBox({ title: 'Delete this borrowing record?', text: 'This cannot be undone.', label: 'Delete', danger: true }))) return;
              await api(`/books/${id}`, { method: 'DELETE' }); toast('Record deleted.');
            }
            reload();
          } catch (err) { toast(err.message, 'error'); }
        };
      }
    },

    issues: {
      label: 'Lost & Damaged', roles: ['ADMIN', 'LIBRARIAN'],
      async render() {
        const { data: rows } = await api('/book-damages');
        view().innerHTML = head('Lost & Damaged', 'Book issues that block a student\'s clearance.', '<button class="btn" id="addIssue">＋ Report lost / damaged book</button>') +
          `<div class="panel">${rows.length ? table([
            { h: 'Student', cell: (r) => esc(r.studentId) }, { h: 'Book', cell: (r) => `<span class="mono">${esc(r.bookId)}</span>` },
            { h: 'Type', cell: (r) => (r.damageType === 'LOST' ? 'Lost' : 'Damaged') }, { h: 'Details', cell: (r) => esc(r.description || '—') },
            { h: 'Penalty', cell: (r) => `<span class="amount">${money(r.penaltyAmount)}</span>` }, { h: 'Status', cell: (r) => statusBadge.issue(r.status) }
          ], rows) : empty('No lost or damaged books reported. Good news for every student\'s clearance.')}</div>`;
        $('#addIssue').onclick = () => openForm({
          title: 'Report lost / damaged book', submitLabel: 'Save issue',
          note: 'Saving this marks the student as <strong>Not cleared</strong> until the penalty is paid.',
          fields: [
            { name: 'studentId', label: 'Student ID', required: true, pattern: STUDENT_PATTERN, title: STUDENT_TITLE, hint: 'Example: 2026-00123' },
            { name: 'bookId', label: 'Book ID', required: true, hint: 'Example: BK-0003' },
            { name: 'damageType', label: 'What happened?', options: [['LOST', 'Book was lost'], ['DAMAGED', 'Book was damaged']] },
            { name: 'description', label: 'Description', type: 'textarea' },
            { name: 'penaltyAmount', label: 'Penalty amount (PHP)', type: 'number', min: 1, step: '0.01', value: '500', required: true, hint: 'Sample amount. Confirm the replacement cost with school policy.' }],
          onSubmit: async (v) => { v.penaltyAmount = Number(v.penaltyAmount); const { res } = await api('/book-damages', { method: 'POST', body: v }); toast('Issue saved and penalty created.', 'warn'); registrarNote(res); show(); }
        });
      }
    },

    penalties: {
      label: 'Penalties', roles: ['ADMIN', 'LIBRARIAN', 'SERVICE'],
      async render() {
        const { data: rows } = await api('/penalties');
        const unpaid = rows.filter((p) => p.paymentStatus === 'UNPAID').reduce((s, p) => s + p.amount, 0);
        view().innerHTML = head('Penalties', 'Charges for lost or damaged books. Finance keeps the official payment record.') +
          `<div class="stats"><div class="stat"><div class="label">Unpaid total</div><div class="value">${money(unpaid)}</div></div></div>
           <div class="panel">${rows.length ? table([
            { h: 'Student', cell: (p) => esc(p.studentId) }, { h: 'Book', cell: (p) => `<span class="mono">${esc(p.bookId)}</span>` },
            { h: 'Reason', cell: (p) => (p.penaltyType === 'LOST' ? 'Lost book' : 'Damaged book') }, { h: 'Amount', cell: (p) => `<span class="amount">${money(p.amount)}</span>` },
            { h: 'Payment', cell: (p) => statusBadge.pay(p.paymentStatus) + (p.paidAt ? `<br><small>${fmtDate(p.paidAt)}</small>` : '') },
            ...(isStaff() ? [{ actions: true, h: 'Actions', cell: (p) => (p.paymentStatus === 'UNPAID' ? btnA('paid', p.id, 'Mark paid') : btnA('unpaid', p.id, 'Mark unpaid')) }] : [])
          ], rows) : empty('No penalties. Nothing is owed to the library.')}</div>`;
        view().onclick = async (e) => {
          const b = e.target.closest('[data-action]'); if (!b) return;
          const paid = b.dataset.action === 'paid';
          if (!(await confirmBox({ title: paid ? 'Mark this penalty as paid?' : 'Mark this penalty as unpaid?', text: paid ? 'The book issue will be resolved and the student may become Cleared.' : 'The book issue will be re-opened and the student will be Not cleared.', label: paid ? 'Mark paid' : 'Mark unpaid' }))) return;
          try { await api(`/penalties/${b.dataset.id}`, { method: 'PUT', body: { paymentStatus: paid ? 'PAID' : 'UNPAID' } }); toast(paid ? 'Penalty marked as paid.' : 'Penalty marked as unpaid.'); show(); }
          catch (err) { toast(err.message, 'error'); }
        };
      }
    },

    clearance: {
      label: 'Student Clearance', roles: ['ADMIN', 'LIBRARIAN', 'SERVICE'],
      async render() {
        const { data: rows } = await api('/library');
        view().innerHTML = head('Student Clearance', 'A student is Cleared only when nothing is owed or unresolved.', isStaff() ? '<button class="btn" id="addStudent">＋ Add student</button>' : '') +
          `<div class="panel">${rows.length ? table([
            { h: 'Student', cell: (r) => `<strong>${esc(r.studentId)}</strong>${r.studentVerified ? '' : '<br>' + badge('Not verified by Registrar', 'warn')}` },
            { h: 'Clearance', cell: (r) => statusBadge.clearance(r.status) + (r.manualHold ? `<br><small>On hold${r.holdNote ? ': ' + esc(r.holdNote) : ''}</small>` : '') },
            { h: 'Open issues', cell: (r) => r.openIssues }, { h: 'Unpaid', cell: (r) => `<span class="amount">${money(r.unpaidTotal)}</span>` },
            ...(isStaff() ? [{ actions: true, h: 'Actions', cell: (r) => `<div class="actions">${r.manualHold ? btnA('release', r.studentId, 'Release hold') : btnA('hold', r.studentId, 'Place hold')}${isAdmin() ? btnA('delete', r.studentId, 'Delete', 'danger') : ''}</div>` }] : [])
          ], rows) : empty('No students have a library record yet.', isStaff() ? '<button class="btn" data-open="add">Add the first student</button>' : '')}</div>`;
        const add = () => openForm({
          title: 'Add a student', submitLabel: 'Add student',
          fields: [{ name: 'studentId', label: 'Student ID', required: true, pattern: STUDENT_PATTERN, title: STUDENT_TITLE, hint: 'Example: 2026-00123. The Registrar confirms the student.' }],
          onSubmit: async (v) => { const { res } = await api('/library', { method: 'POST', body: v }); toast('Student added.'); registrarNote(res); show(); }
        });
        $('#addStudent')?.addEventListener('click', add);
        view().querySelector('[data-open="add"]')?.addEventListener('click', add);
        view().onclick = async (e) => {
          const b = e.target.closest('[data-action]'); if (!b) return;
          const id = b.dataset.id; const a = b.dataset.action;
          try {
            if (a === 'hold') {
              return openForm({ title: 'Place a clearance hold', submitLabel: 'Place hold', fields: [{ name: 'holdNote', label: 'Reason', hint: 'Example: ID card not returned' }],
                onSubmit: async (v) => { await api(`/library/${id}`, { method: 'PUT', body: { status: 'NOT_CLEARED', holdNote: v.holdNote } }); toast('Hold placed.'); show(); } });
            }
            if (a === 'release') { await api(`/library/${id}`, { method: 'PUT', body: { status: 'CLEARED' } }); toast('Hold released.'); }
            if (a === 'delete') {
              if (!(await confirmBox({ title: `Delete the record of ${id}?`, text: 'This cannot be undone. Students with borrowing or penalty history cannot be deleted.', label: 'Delete', danger: true }))) return;
              await api(`/library/${id}`, { method: 'DELETE' }); toast('Record deleted.');
            }
            show();
          } catch (err) { toast(err.message, 'error'); }
        };
      }
    },

    integration: {
      label: 'Registrar Link', roles: ['ADMIN', 'LIBRARIAN'],
      async render() {
        const { data } = await api('/integration/status'); const r = data.registrar;
        view().innerHTML = head('Registrar Link', 'How the Library checks that a student really exists.') +
          `<div class="panel"><h2>Connection</h2><dl class="kv" style="margin-top:12px">
            <dt>Mode</dt><dd>${r.mode === 'live' ? 'Live Registrar module' : 'Practice data (mock)'}</dd>
            <dt>Registrar answering</dt><dd>${r.reachable ? badge('Yes') : badge('No', 'bad')} ${r.latencyMs ? `<small>${r.latencyMs} ms</small>` : ''}</dd>
            <dt>If it is offline</dt><dd>${r.offlinePolicy === 'reject' ? 'Reject the request' : 'Save the student as “not verified”'}</dd>${r.detail ? `<dt>Detail</dt><dd>${esc(r.detail)}</dd>` : ''}</dl></div>
          <div class="panel"><h2>Look up a student</h2><form id="lookup" novalidate style="margin-top:12px"><label for="sid">Student ID<span class="hint">Example: 2026-00123</span><input id="sid" pattern="${STUDENT_PATTERN}" required></label><button class="btn" type="submit">Ask the Registrar</button></form><div id="result" role="status" style="margin-top:16px"></div></div>`;
        $('#lookup').onsubmit = async (e) => {
          e.preventDefault(); const id = $('#sid').value.trim(); const out = $('#result');
          if (!new RegExp('^' + STUDENT_PATTERN + '$').test(id)) { out.innerHTML = `<div class="form-error">${STUDENT_TITLE}</div>`; return; }
          out.innerHTML = loading();
          try { const { data: d } = await api('/integration/registrar/students/' + encodeURIComponent(id)); const s = d.student;
            out.innerHTML = `<div class="note"><strong>${esc(s.name)}</strong><br>${esc(s.studentNumber)} · ${esc(s.course)} · Year ${esc(s.yearLevel)} · ${esc(s.status)}</div>`; }
          catch (err) { out.innerHTML = `<div class="form-error">${esc(err.message)}</div>`; }
        };
      }
    },

    users: {
      label: 'Accounts', roles: ['ADMIN'],
      async render() {
        const { data: rows } = await api('/users');
        view().innerHTML = head('Accounts', 'Who can sign in to LibraryHub.', '<button class="btn" id="addUser">＋ Add account</button>') +
          `<div class="panel">${table([{ h: 'Username', cell: (u) => esc(u.username) }, { h: 'Name', cell: (u) => esc(u.fullName || '—') },
            { h: 'Role', cell: (u) => esc({ ADMIN: 'Administrator', LIBRARIAN: 'Librarian', SERVICE: 'Other modules (read-only)' }[u.role]) },
            { h: 'Created', cell: (u) => fmtDate(u.createdAt) }, { actions: true, h: 'Actions', cell: (u) => (u.username === session.user.username ? '' : btnA('delete', u.id, 'Delete', 'danger')) }], rows)}</div>`;
        $('#addUser').onclick = () => openForm({
          title: 'Add an account', submitLabel: 'Create account',
          fields: [{ name: 'username', label: 'Username', required: true, pattern: '[a-z0-9._-]{3,32}', title: 'Use 3 to 32 lowercase letters, numbers, dots, dashes or underscores.' },
            { name: 'fullName', label: 'Full name' }, { name: 'password', label: 'Password', type: 'password', required: true, hint: 'At least 8 characters.' },
            { name: 'role', label: 'Role', options: [['LIBRARIAN', 'Librarian'], ['ADMIN', 'Administrator'], ['SERVICE', 'Other modules (read-only)']] }],
          onSubmit: async (v) => { await api('/users', { method: 'POST', body: v }); toast('Account created.'); show(); }
        });
        view().onclick = async (e) => {
          const b = e.target.closest('[data-action="delete"]'); if (!b) return;
          if (!(await confirmBox({ title: 'Delete this account?', text: 'The person will no longer be able to sign in.', label: 'Delete', danger: true }))) return;
          try { await api(`/users/${b.dataset.id}`, { method: 'DELETE' }); toast('Account deleted.'); show(); } catch (err) { toast(err.message, 'error'); }
        };
      }
    }
  };
  function btnGo(page, text) { return `<a class="btn" href="#/${page}">＋ ${esc(text)}</a>`; }

  // ---------- routing and shell ----------
  const allowed = () => Object.entries(pages).filter(([, p]) => p.roles.includes(session.user?.role));
  const current = () => { const id = location.hash.replace(/^#\//, ''); return pages[id] && pages[id].roles.includes(session.user?.role) ? id : allowed()[0][0]; };

  async function show() {
    const id = current(); const page = pages[id];
    $('#nav').innerHTML = allowed().map(([k, p]) => `<a href="#/${k}" ${k === id ? 'aria-current="page"' : ''}>${esc(p.label)}</a>`).join('');
    $('#crumb').textContent = page.label; document.title = `${page.label} · LibraryHub`;
    $('#sidebar').classList.remove('open'); $('#menuBtn').setAttribute('aria-expanded', 'false');
    view().onclick = null; view().innerHTML = loading();
    try { await page.render(); }
    catch (err) { if (session.token) { view().innerHTML = failed(err.message); view().querySelector('[data-retry]').onclick = show; } }
  }

  function showApp() {
    $('#loginView').hidden = true; $('#appView').hidden = false;
    $('#who').textContent = `${session.user.fullName || session.user.username} · ${session.user.role.toLowerCase()}`;
    if (!location.hash) location.hash = '#/' + allowed()[0][0];
    show();
  }
  function showLogin(message) {
    $('#appView').hidden = true; $('#loginView').hidden = false;
    const e = $('#loginError'); e.hidden = !message; e.textContent = message || '';
    $('#loginForm').elements.username.focus();
  }
  function signOut(message) { session.clear(); location.hash = ''; showLogin(message); }

  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.target; const btn = $('#loginBtn'); const err = $('#loginError');
    err.hidden = true;
    if (!f.elements.username.value.trim() || !f.elements.password.value) { err.textContent = 'Enter your username and your password.'; err.hidden = false; return; }
    btn.disabled = true; btn.textContent = 'Signing in…';
    try {
      const { data } = await api('/auth/login', { method: 'POST', body: { username: f.elements.username.value, password: f.elements.password.value } });
      session.set(data.token, data.user); f.reset(); showApp();
    } catch (ex) { err.textContent = ex.message; err.hidden = false; }
    finally { btn.disabled = false; btn.textContent = 'Sign in'; }
  });
  $('#signOut').onclick = () => signOut();
  $('#menuBtn').onclick = () => { const o = $('#sidebar').classList.toggle('open'); $('#menuBtn').setAttribute('aria-expanded', String(o)); };
  window.addEventListener('hashchange', () => { if (session.token) show(); });

  if (session.token && session.user) showApp(); else showLogin();
})();

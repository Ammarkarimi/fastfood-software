/*
 * Licence admin panel (admin.html). Lists all shops; set the paid-until date, extend,
 * block / unblock, delete, and send the licence code by WhatsApp.
 * Owners: a person with several shops gets one login for the owner dashboard (/owner).
 * Talks to /api/admin with the admin password (ADMIN_PASSWORD on the server).
 */
(function () {
  'use strict';
  var esc = App.esc, $ = App.$, $$ = App.$$;
  var KEY = 'ffp-admin-token'; // only a 12-hour login token is kept, never the password
  var SITE_URL = location.origin + '/';
  var APP_URL = SITE_URL + 'app'; // the billing screen ("/" is the home page)
  var DESKTOP_URL = SITE_URL + 'download/windows'; // redirects to the newest Windows installer (vercel.json)
  var OWNER_URL = SITE_URL + 'owner';
  var st = { pw: '', data: null, q: '', filter: 'all' };
  try { st.token = sessionStorage.getItem(KEY) || ''; sessionStorage.removeItem('ffp-admin-pw'); } catch (e) { /* private mode */ }

  function api(action, payload) {
    return fetch('/api/admin', {
      method: 'POST',
      headers: st.token ? { 'Content-Type': 'application/json', 'X-Admin-Token': st.token } : { 'Content-Type': 'application/json', 'X-Admin-Password': st.pw || '', 'X-Admin-Code': st.code || '' },
      body: JSON.stringify(Object.assign({ action: action }, payload || {})),
      cache: 'no-store'
    }).then(function (r) {
      var tok = r.headers.get('X-Admin-Token');
      if (tok) { st.token = tok; st.pw = st.code = ''; try { sessionStorage.setItem(KEY, tok); } catch (e) { /* ignore */ } }
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok || !j.ok) { var err = new Error(j.error || 'Server error (' + r.status + ')'); err.status = r.status; throw err; }
        return j;
      });
    });
  }

  function run(action, payload, okMsg) {
    return api(action, payload).then(function (d) {
      st.data = d; draw();
      if (okMsg) App.toast(okMsg, 'ok');
      return d;
    }).catch(function (e) {
      if (e.status === 401) return logout('Session ended. Log in again.');
      App.toast(e.message, 'warn');
      throw e;
    });
  }

  // ------------------------------------------------------------------ login
  function loginView(msg) {
    $('#a-logout').hidden = $('#a-settings').hidden = true;
    $('#a-main').innerHTML =
      '<div class="lock-wrap"><form class="card lock-card" id="a-login">' +
        '<h1>Licence admin</h1>' +
        '<p class="muted">Log in to manage shop licences.</p>' +
        '<label class="field"><span>Admin password</span><input class="input input-lg" type="password" name="pw" autocomplete="current-password" autofocus required></label>' +
        '<label class="field"><span>Authenticator code <span class="muted small">(only with 2-step login on)</span></span><input class="input input-lg" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6"></label>' +
        '<p class="field-error" id="a-err" ' + (msg ? '' : 'hidden') + '>' + esc(msg || '') + '</p>' +
        '<div class="btn-row" style="margin-top:14px"><button class="btn btn-primary">Log in</button><button type="button" class="btn btn-ghost" id="a-2fa-login">Set up 2-step login</button></div>' +
      '</form></div>';
    var f = $('#a-login');
    $('#a-2fa-login').addEventListener('click', twoStep);
    f.elements.pw.focus();
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      st.token = ''; st.pw = f.elements.pw.value; st.code = f.elements.code.value.trim();
      api('list').then(function (d) {
        st.data = d; draw();
      }).catch(function (e2) {
        var err = $('#a-err'); err.textContent = e2.status === 401 ? e2.message + '.' : e2.message; err.hidden = false;
      });
    });
  }

  function logout(msg) {
    st.pw = st.code = st.token = ''; st.data = null;
    try { sessionStorage.removeItem(KEY); } catch (e) { /* ignore */ }
    loginView(msg);
  }

  // ------------------------------------------------------------------ helpers
  function fmt(d) { return d ? App.fmtDate(App.parseDateKey(d)) : '-'; }
  function ago(iso) {
    if (!iso) return 'never';
    var mins = Math.round((Date.now() - Date.parse(iso)) / 60000);
    if (mins < 60 * 24 && new Date(iso).toDateString() === new Date().toDateString()) return 'today';
    var days = Math.max(1, Math.round(mins / 1440));
    return days === 1 ? 'yesterday' : days + ' days ago';
  }
  function statusOf(s) {
    if (s.status === 'blocked') return { key: 'blocked', label: 'Blocked', cls: 'bad' };
    if (s.status === 'expired') return { key: 'expired', label: 'Expired ' + (s.daysLeft === -1 ? 'yesterday' : Math.abs(s.daysLeft) + ' days ago'), cls: 'bad' };
    if (s.daysLeft <= 7) return { key: 'soon', label: s.daysLeft === 0 ? 'Ends today' : 'Ends in ' + s.daysLeft + ' day' + (s.daysLeft === 1 ? '' : 's'), cls: 'warn' };
    return { key: 'active', label: 'Active', cls: 'good' };
  }
  function waLink(s) {
    var digits = String(s.phone || '').replace(/\D/g, '');
    if (digits.length === 10) digits = '91' + digits;
    var msg = 'Yumtrix licence for ' + s.shopName + '\n' +
      'Open: ' + APP_URL + '\n' +
      (s.desktop ? 'Windows desktop app: ' + DESKTOP_URL + '\n' : '') +
      'Licence code: ' + s.code + '\n' +
      'Valid until: ' + fmt(s.paidUntil);
    return 'https://wa.me/' + digits + '?text=' + encodeURIComponent(msg);
  }
  var PLATFORM = { windows: 'Windows app', tablet: 'tablet or phone', browser: 'web browser' };
  /** "1 Windows app, 2 tablet or phone" from the devices the licence server has seen. */
  function devicesText(s) {
    var by = {}, order = [];
    Object.keys(s.devices || {}).forEach(function (id) {
      var p = String((s.devices[id] || {}).platform || '') || 'other';
      if (!by[p]) { by[p] = 0; order.push(p); }
      by[p]++;
    });
    return order.map(function (p) { return by[p] + ' ' + (PLATFORM[p] || p); }).join(', ');
  }
  function plusMonths(dateStr, n) {
    var d = App.parseDateKey(dateStr), day = d.getDate();
    d.setDate(1); d.setMonth(d.getMonth() + n);
    var last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    d.setDate(Math.min(day, last));
    return App.dateKey(d);
  }

  // ------------------------------------------------------------------ main view
  function draw() {
    $('#a-logout').hidden = $('#a-settings').hidden = false;
    var shops = st.data.shops || [];
    var counts = { all: shops.length, active: 0, soon: 0, expired: 0, blocked: 0, desktop: 0 };
    shops.forEach(function (s) { counts[statusOf(s).key]++; if (s.desktop) counts.desktop++; });
    var vendor = (st.data.settings && st.data.settings.vendor) || {};
    var main = $('#a-main');
    main.innerHTML =
      '<div class="page-head"><div><h1>Shop licences</h1></div>' +
        '<div class="head-actions"><button class="btn btn-primary" id="a-new">' + Icons.svg('plus') + 'New shop</button></div></div>' +
      (!vendor.name && !vendor.phone ? '<div class="notice">Add your name and phone in <button class="link" data-a="settings">Your details</button>. Shops see them when their licence is blocked or expired.</div>' : '') +
      '<div class="kpis small-kpis">' +
        kpi('Shops', counts.all) + kpi('Active', counts.active + counts.soon, 'good') +
        kpi('Ending within 7 days', counts.soon, counts.soon ? 'warn' : '') +
        kpi('Expired', counts.expired, counts.expired ? 'bad' : '') + kpi('Blocked', counts.blocked, counts.blocked ? 'bad' : '') +
        kpi('With desktop app', counts.desktop) +
      '</div>' +
      '<div class="toolbar wrap">' +
        '<label class="search">' + Icons.svg('search') + '<input id="a-q" type="search" placeholder="Search shop, phone or code" value="' + esc(st.q) + '"></label>' +
        '<div class="chips" id="a-filter">' + [['all', 'All'], ['active', 'Active'], ['soon', 'Ending soon'], ['expired', 'Expired'], ['blocked', 'Blocked'], ['desktop', 'Desktop app']].map(function (f) {
          return '<button class="chip ' + (st.filter === f[0] ? 'on' : '') + '" data-f="' + f[0] + '">' + f[1] + '</button>';
        }).join('') + '</div>' +
      '</div>' +
      '<div id="a-list"></div>' +
      '<div id="a-leads"></div>' +
      '<div class="page-head owners-head"><div><h1>Owners with more than one shop</h1><p class="muted small">One login to see all their shops at ' + esc(OWNER_URL) + '. Only shops of owners with the dashboard turned on send data to the server.</p></div>' +
        '<div class="head-actions"><button class="btn" id="a-new-owner">' + Icons.svg('plus') + 'New owner</button></div></div>' +
      '<div id="a-owners"></div>';
    drawList();
    drawOwners();
    drawLeads();
    if (!st.leadsLoaded) { st.leadsLoaded = true; loadLeads(); }
    $('#a-new-owner').addEventListener('click', function () { editOwner(null); });
    $('#a-new').addEventListener('click', function () { editShop(null); });
    $('#a-q').addEventListener('input', function (e) { st.q = e.target.value; drawList(); });
    $('#a-filter').addEventListener('click', function (e) {
      var b = e.target.closest('[data-f]'); if (!b) return;
      st.filter = b.dataset.f;
      $$('#a-filter .chip').forEach(function (c) { c.classList.toggle('on', c === b); });
      drawList();
    });
    main.onclick = onClick;
    main.onchange = onChange;
  }

  function kpi(label, value, cls) { return '<div class="kpi ' + (cls || '') + '"><span>' + esc(label) + '</span><b>' + value + '</b></div>'; }

  function drawList() {
    var q = st.q.trim().toLowerCase();
    var list = (st.data.shops || []).filter(function (s) {
      var k = statusOf(s).key;
      if (st.filter === 'desktop') { if (!s.desktop) return false; }
      else if (st.filter === 'active') { if (!(k === 'active' || k === 'soon')) return false; }
      else if (st.filter !== 'all' && k !== st.filter) return false;
      return !q || [s.shopName, s.phone, s.code, s.notes].join(' ').toLowerCase().indexOf(q) >= 0;
    });
    var box = $('#a-list');
    if (!st.data.shops.length) { box.innerHTML = '<div class="empty"><h2>No shops yet</h2><p class="muted">Create a licence for each shop with "New shop", then send them the code.</p></div>'; return; }
    if (!list.length) { box.innerHTML = '<div class="empty small">No matching shops.</div>'; return; }
    box.innerHTML = '<div class="table-wrap"><table class="table admin-table"><thead><tr>' +
      '<th>Shop</th><th>Licence code</th><th>Paid until</th><th>Status</th><th>Menu</th><th>Desktop app</th><th>Last used</th><th></th></tr></thead><tbody>' +
      list.map(function (s) {
        var so = statusOf(s);
        return '<tr data-code="' + esc(s.code) + '">' +
          '<td><b>' + esc(s.shopName) + '</b><div class="muted small">' + esc([s.phone, s.notes].filter(Boolean).join(' - ')) + '</div>' +
            (s.ownerName ? '<div class="muted small">Owner: ' + esc(s.ownerName) + '</div>' : '') +
            (s.together && findShop(s.together.code) ? '<div class="muted small">Billed together with ' + esc(findShop(s.together.code).shopName) + '</div>' : '') + '</td>' +
          '<td><span class="mono">' + esc(s.code) + '</span> <button class="icon-btn" data-a="copy" title="Copy code">' + Icons.svg('copy') + '</button></td>' +
          '<td class="nowrap">' + esc(fmt(s.paidUntil)) + '</td>' +
          '<td><span class="badge ' + so.cls + '">' + esc(so.label) + '</span></td>' +
          '<td><button class="btn btn-sm" data-a="menu" title="Menu for ' + esc(s.shopName) + '">' + (s.menu && s.menu.count ? s.menu.count + ' items' : 'Add menu') + '</button></td>' +
          '<td><label class="switch" title="Windows desktop app for ' + esc(s.shopName) + '"><input type="checkbox" data-desk aria-label="Windows desktop app for ' + esc(s.shopName) + '" ' + (s.desktop ? 'checked' : '') + '><span></span></label></td>' +
          '<td>' + esc(ago(s.lastSeenAt)) + (s.deviceCount ? '<div class="muted small">' + esc(devicesText(s)) + '</div>' : '') + '</td>' +
          '<td class="row-actions"><div class="acts">' +
            '<button class="btn btn-sm" data-a="extend">+1 month</button> ' +
            (s.blocked ? '<button class="btn btn-sm" data-a="unblock">Unblock</button> ' : '<button class="btn btn-sm btn-danger-ghost" data-a="block">Block</button> ') +
            '<a class="btn btn-sm" data-a="wa" target="_blank" rel="noopener" href="' + esc(waLink(s)) + '">WhatsApp</a> ' +
            '<button class="icon-btn" data-a="edit" title="Edit">' + Icons.svg('edit') + '</button>' +
            '<button class="icon-btn" data-a="del" title="Delete">' + Icons.svg('trash') + '</button>' +
          '</div></td></tr>';
      }).join('') + '</tbody></table></div>' +
      '<p class="muted small table-note">Every licence works on the website, tablets and phones. Turn on "Desktop app" for shops that also want the Windows app; it uses the same licence code. ' +
      'Shops are checked when their app is online. A block, a new date or a desktop change reaches the shop at its next check (when the app opens, every 6 hours, or when the internet comes back).</p>';
  }

  function findShop(code) { return (st.data.shops || []).find(function (s) { return s.code === code; }); }
  function findOwner(id) { return (st.data.owners || []).find(function (o) { return o.id === id; }); }

  // ------------------------------------------------------------------ owners
  function drawOwners() {
    var box = $('#a-owners');
    var owners = st.data.owners || [];
    if (!owners.length) {
      box.innerHTML = '<div class="empty small">No owners yet. Add one when a customer has two or more shops and wants to see them together.</div>';
      return;
    }
    box.innerHTML = '<div class="table-wrap"><table class="table admin-table"><thead><tr>' +
      '<th>Owner</th><th>Login mobile</th><th>Shops</th><th>Dashboard</th><th>Last data from shops</th><th></th></tr></thead><tbody>' +
      owners.map(function (o) {
        var shops = o.shops.map(findShop).filter(Boolean);
        var last = shops.reduce(function (a, s) { return s.lastSyncAt && (!a || s.lastSyncAt > a) ? s.lastSyncAt : a; }, null);
        return '<tr data-owner="' + esc(o.id) + '">' +
          '<td><b>' + esc(o.name) + '</b>' + (o.notes ? '<div class="muted small">' + esc(o.notes) + '</div>' : '') + '</td>' +
          '<td class="mono">' + esc(o.phone) + '</td>' +
          '<td>' + (shops.length ? shops.map(function (s) { return esc(s.shopName); }).join('<br>') : '<span class="muted">none</span>') + '</td>' +
          '<td><label class="switch" title="Owner dashboard for ' + esc(o.name) + '"><input type="checkbox" data-dash aria-label="Owner dashboard for ' + esc(o.name) + '" ' + (o.dashboard ? 'checked' : '') + '><span></span></label></td>' +
          '<td>' + esc(o.dashboard ? ago(last) : '-') + '</td>' +
          '<td class="row-actions"><div class="acts">' +
            '<a class="btn btn-sm" target="_blank" rel="noopener" href="' + esc(ownerWa(o)) + '">WhatsApp</a> ' +
            '<button class="icon-btn" data-o="edit" title="Edit">' + Icons.svg('edit') + '</button>' +
            '<button class="icon-btn" data-o="del" title="Delete">' + Icons.svg('trash') + '</button>' +
          '</div></td></tr>';
      }).join('') + '</tbody></table></div>' +
      '<p class="muted small table-note">With the dashboard on, the owner\'s shops send their bills, expenses and items to the server every hour from 9:00 am to 11:00 pm, and advance orders within about a minute. The owner sees reports of each shop and can change items and rates; the shops get the changes when online.</p>';
  }

  // ------------------------------------------------------------------ enquiries (landing page contact form)
  var LEAD_STATUS = [['new', 'New'], ['called', 'Called'], ['customer', 'Customer'], ['closed', 'Not interested']];
  function loadLeads(action, payload) {
    return api(action || 'leads', payload).then(function (j) { st.leads = j.leads || []; drawLeads(); })
      .catch(function (e) { if (e.status === 401) return logout('Session ended. Log in again.'); App.toast(e.message, 'warn'); });
  }
  function waTo(phone, text) {
    var d = String(phone || '').replace(/\D/g, '');
    if (d.length === 10) d = '91' + d;
    return 'https://wa.me/' + d + (text ? '?text=' + encodeURIComponent(text) : '');
  }
  function drawLeads() {
    var box = $('#a-leads');
    if (!box) return;
    var list = st.leads || [];
    var fresh = list.filter(function (l) { return l.status === 'new'; }).length;
    box.innerHTML = '<div class="page-head leads-head"><div><h1>Enquiries' + (fresh ? ' <span class="badge warn">' + fresh + ' new</span>' : '') + '</h1>' +
      '<p class="muted small">Sent from the contact form on the website. Create a licence when a shop wants to start.</p></div>' +
      '<div class="head-actions"><button class="btn" data-l="reload">' + Icons.svg('reprint') + 'Refresh</button></div></div>' +
      (!list.length ? '<div class="empty-box muted">No enquiries yet.</div>' :
      '<div class="table-wrap"><table class="table"><thead><tr><th>Date</th><th>Name</th><th>Shop</th><th>Message</th><th>Status</th><th></th></tr></thead><tbody>' +
      list.map(function (l) {
        return '<tr data-lead="' + esc(l.id) + '">' +
          '<td class="nowrap">' + esc(App.fmtDateTime(Date.parse(l.at))) + '</td>' +
          '<td><b>' + esc(l.name) + '</b><br><span class="mono small">' + esc(l.phone) + '</span></td>' +
          '<td>' + esc(l.shop || '-') + (l.city ? '<br><span class="muted small">' + esc(l.city) + '</span>' : '') + (l.devices ? '<br><span class="muted small">' + esc(l.devices) + '</span>' : '') + '</td>' +
          '<td class="lead-msg">' + esc(l.message || '') + '</td>' +
          '<td><select class="input input-sm" data-l="status">' + LEAD_STATUS.map(function (x) { return '<option value="' + x[0] + '"' + (l.status === x[0] ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select></td>' +
          '<td class="row-actions nowrap"><a class="btn btn-sm" href="tel:' + esc(String(l.phone).replace(/[^\d+]/g, '')) + '">Call</a> ' +
            '<a class="btn btn-sm" target="_blank" rel="noopener" href="' + esc(waTo(l.phone, 'Hello ' + l.name + ', thank you for your interest in Yumtrix billing software.')) + '">WhatsApp</a> ' +
            '<button class="btn btn-sm btn-primary" data-l="create">Create licence</button> ' +
            '<button class="icon-btn" data-l="del" title="Delete">' + Icons.svg('trash') + '</button></td></tr>';
      }).join('') + '</tbody></table></div>');
  }
  function leadClick(e) {
    var b = e.target.closest('[data-l]');
    if (!b || b.tagName === 'SELECT') return false;
    if (b.dataset.l === 'reload') { loadLeads(); return true; }
    var tr = b.closest('tr[data-lead]'), l = tr && (st.leads || []).find(function (x) { return x.id === tr.dataset.lead; });
    if (!l) return true;
    if (b.dataset.l === 'create') {
      editShop(null, { shopName: l.shop || l.name, phone: l.phone, notes: [l.name, l.city, l.message].filter(Boolean).join(', ').slice(0, 300) });
      if (l.status === 'new' || l.status === 'called') loadLeads('lead-status', { id: l.id, status: 'customer' });
    } else if (b.dataset.l === 'del') {
      App.confirm('Delete the enquiry from ' + l.name + '?', { ok: 'Delete', danger: true }).then(function (ok) { if (ok) loadLeads('lead-delete', { id: l.id }); });
    }
    return true;
  }
  document.addEventListener('change', function (e) {
    var sel = e.target.closest && e.target.closest('select[data-l="status"]');
    var tr = sel && sel.closest('tr[data-lead]');
    if (tr) loadLeads('lead-status', { id: tr.dataset.lead, status: sel.value });
  });

  function ownerWa(o, password) {
    var digits = String(o.phone || '').replace(/\D/g, '');
    if (digits.length === 10) digits = '91' + digits;
    var msg = 'Yumtrix owner dashboard\n' +
      'Open: ' + OWNER_URL + '\n' +
      'Mobile number: ' + o.phone + '\n' +
      (password ? 'Password: ' + password + '\n' : '') +
      'Shops: ' + o.shops.map(findShop).filter(Boolean).map(function (s) { return s.shopName; }).join(', ');
    return 'https://wa.me/' + digits + '?text=' + encodeURIComponent(msg);
  }

  function ownerClick(e) {
    var b = e.target.closest('[data-o]');
    if (!b) return false;
    var tr = b.closest('tr[data-owner]'), o = tr && findOwner(tr.dataset.owner);
    if (!o) return true;
    if (b.dataset.o === 'edit') editOwner(o);
    else if (b.dataset.o === 'del') {
      App.confirm('Delete the owner login of ' + o.name + '? Their shops keep working and stop sending data to the server.', { ok: 'Delete', danger: true, title: 'Delete owner' })
        .then(function (ok) { if (ok) run('owner-delete', { id: o.id }, 'Owner deleted'); });
    }
    return true;
  }

  function ownerPayload(o, patch) {
    return Object.assign({ id: o.id, name: o.name, phone: o.phone, notes: o.notes, shops: o.shops, dashboard: o.dashboard }, patch);
  }

  function editOwner(o) {
    var isNew = !o;
    var d = o || { name: '', phone: '', notes: '', shops: [], dashboard: true };
    var shops = (st.data.shops || []).slice().sort(function (a, b) { return a.shopName.localeCompare(b.shopName); });
    App.modal({
      title: isNew ? 'New owner' : 'Edit ' + d.name,
      size: 'md',
      body: '<form id="a-of" class="form-grid" autocomplete="off">' +
        '<label class="field span-2"><span>Owner name</span><input class="input" name="name" required value="' + esc(d.name) + '" autofocus></label>' +
        '<label class="field"><span>Mobile number (login)</span><input class="input" name="phone" inputmode="tel" required value="' + esc(d.phone) + '"></label>' +
        '<label class="field"><span>' + (isNew ? 'Password' : 'New password') + '</span><input class="input" name="password" type="text" minlength="8" ' + (isNew ? 'required' : 'placeholder="leave empty to keep"') + ' autocomplete="new-password"></label>' +
        '<div class="field span-2"><span>Shops</span><div class="owner-shops">' +
          (shops.length ? shops.map(function (s) {
            var other = s.ownerId && s.ownerId !== d.id;
            return '<label class="check"><input type="checkbox" name="shop" value="' + esc(s.code) + '" ' + (d.shops.indexOf(s.code) >= 0 ? 'checked' : '') + (other ? ' disabled' : '') + '> <span><b>' + esc(s.shopName) + '</b> <span class="muted small mono">' + esc(s.code) + '</span>' +
              (other ? ' <span class="muted small">(owner: ' + esc(s.ownerName) + ')</span>' : '') + '</span></label>';
          }).join('') : '<p class="muted">Create the shop licences first.</p>') +
        '</div></div>' +
        '<label class="check span-2"><input type="checkbox" name="dashboard" ' + (d.dashboard ? 'checked' : '') + '> <span><b>Owner dashboard on</b><br><span class="muted small">The shops send their data to the server and the owner can log in. Turn off to stop both.</span></span></label>' +
        '<label class="field span-2"><span>Notes</span><input class="input" name="notes" value="' + esc(d.notes || '') + '" placeholder="e.g. dashboard fee"></label>' +
      '</form>',
      footer: '<button class="btn" data-close>Cancel</button><button class="btn btn-primary" id="a-os">' + (isNew ? 'Create owner' : 'Save') + '</button>',
      onOpen: function (el, h) {
        var f = $('#a-of', el);
        function save(e) {
          if (e) e.preventDefault();
          if ($('#a-os', el).disabled) return;
          if (!f.reportValidity()) return;
          var pw = f.elements.password.value;
          var p = {
            name: f.elements.name.value, phone: f.elements.phone.value, password: pw, notes: f.elements.notes.value,
            dashboard: f.elements.dashboard.checked,
            shops: Array.prototype.filter.call(f.querySelectorAll('[name=shop]'), function (c) { return c.checked; }).map(function (c) { return c.value; })
          };
          if (!isNew) p.id = o.id;
          $('#a-os', el).disabled = true;
          run('owner-save', p, isNew ? '' : 'Saved').then(function (res) {
            h.close();
            if (isNew || pw) ownerReady(findOwner(isNew ? res.createdOwner : o.id), pw);
          }).catch(function () { $('#a-os', el).disabled = false; });
        }
        $('#a-os', el).addEventListener('click', save);
        f.addEventListener('submit', save);
      }
    });
  }

  function ownerReady(o, pw) {
    if (!o) return;
    App.modal({
      title: 'Owner login ready',
      size: 'md',
      body: '<p>Send these details to <b>' + esc(o.name) + '</b>. The password is not shown again.</p>' +
        '<table class="kv-table"><tr><th>Dashboard</th><td>' + esc(OWNER_URL) + '</td></tr>' +
        '<tr><th>Mobile number</th><td class="mono">' + esc(o.phone) + '</td></tr>' +
        '<tr><th>Password</th><td class="mono big-code">' + esc(pw) + '</td></tr>' +
        '<tr><th>Shops</th><td>' + o.shops.map(findShop).filter(Boolean).map(function (s) { return esc(s.shopName); }).join(', ') + '</td></tr></table>' +
        (o.dashboard ? '<p class="muted small">The shops start sending their data the next time their billing app checks the licence (when it opens, every 6 hours, or when the shop presses Check now in Settings).</p>'
          : '<p class="muted small">The dashboard is off for this owner: turn it on to let them log in.</p>'),
      footer: '<a class="btn btn-primary" target="_blank" rel="noopener" href="' + esc(ownerWa(o, pw)) + '">Send on WhatsApp</a>'
    });
  }

  function onClick(e) {
    if (ownerClick(e)) return;
    if (leadClick(e)) return;
    var b = e.target.closest('[data-a]');
    if (!b) return;
    var a = b.dataset.a;
    if (a === 'settings') return vendorSettings();
    if (a === 'wa') return; // normal link
    var tr = b.closest('tr[data-code]');
    var s = tr && findShop(tr.dataset.code);
    if (!s) return;
    if (a === 'copy') {
      copy(s.code).then(function () { App.toast('Copied ' + s.code, 'ok'); });
    } else if (a === 'extend') {
      if (st.busy) return; // a second click would add another month
      st.busy = true;
      var done = function () { st.busy = false; };
      run('extend', { code: s.code, months: 1 }, s.shopName + ': paid until ' + fmt(plusMonths(s.paidUntil >= st.data.today ? s.paidUntil : st.data.today, 1))).then(done, done);
    } else if (a === 'block') {
      App.confirm('Block ' + s.shopName + '? Billing stops on their devices at the next licence check. They can still see old bills and take a backup.', { ok: 'Block', danger: true, title: 'Block shop' })
        .then(function (ok) { if (ok) run('block', { code: s.code }, s.shopName + ' blocked'); });
    } else if (a === 'unblock') {
      run('unblock', { code: s.code }, s.shopName + ' unblocked');
    } else if (a === 'edit') {
      editShop(s);
    } else if (a === 'menu') {
      editMenu(s);
    } else if (a === 'del') {
      App.confirm('Delete the licence for ' + s.shopName + '? Their app will show "Licence not valid" at the next check. This cannot be undone.', { ok: 'Delete', danger: true, title: 'Delete licence' })
        .then(function (ok) { if (ok) run('delete', { code: s.code }, 'Licence deleted'); });
    }
  }

  // "Desktop app" switch in the shop list
  function onChange(e) {
    var t = e.target;
    if (t.matches && t.matches('[data-dash]')) {
      var ow = findOwner(t.closest('tr[data-owner]').dataset.owner);
      var turnOn = t.checked;
      t.disabled = true;
      run('owner-save', ownerPayload(ow, { dashboard: turnOn }), ow.name + ': owner dashboard ' + (turnOn ? 'on' : 'off'))
        .catch(function () { t.checked = !turnOn; t.disabled = false; });
      return;
    }
    if (!t.matches || !t.matches('[data-desk]')) return;
    var tr = t.closest('tr[data-code]'), s = tr && findShop(tr.dataset.code);
    if (!s) return;
    var on = t.checked;
    var undo = function () { t.checked = !on; t.disabled = false; };
    var ask = on ? Promise.resolve(true) : App.confirm('Remove the Windows desktop app for ' + s.shopName + '? Billing stops in their Windows app at the next licence check. The website, tablets and phones keep working.', { ok: 'Remove', danger: true, title: 'Remove desktop app' });
    ask.then(function (ok) {
      if (!ok) return undo();
      t.disabled = true;
      run('update', { code: s.code, desktop: on }, on ? '' : s.shopName + ': desktop app removed').then(function () {
        if (on) desktopAdded(findShop(s.code));
      }, undo);
    });
  }

  function desktopAdded(s) {
    if (!s) return;
    App.modal({
      title: 'Desktop app added',
      size: 'md',
      body: '<p><b>' + esc(s.shopName) + '</b> can now use the Windows desktop app with the same licence code. Send them the download link.</p>' +
        '<table class="kv-table"><tr><th>Windows app</th><td>' + esc(DESKTOP_URL) + '</td></tr>' +
        '<tr><th>Licence code</th><td class="mono big-code">' + esc(s.code) + '</td></tr>' +
        '<tr><th>Valid until</th><td>' + esc(fmt(s.paidUntil)) + '</td></tr></table>' +
        '<p class="muted small">If the shop already has the app open, it unlocks at its next licence check, or straight away when they press Check again.</p>',
      footer: '<button class="btn" data-copy>' + Icons.svg('copy') + 'Copy link</button>' +
        '<a class="btn btn-primary" target="_blank" rel="noopener" href="' + esc(waLink(s)) + '">Send on WhatsApp</a>',
      onOpen: function (el) {
        $('[data-copy]', el).addEventListener('click', function () { copy(DESKTOP_URL).then(function () { App.toast('Link copied', 'ok'); }); });
      }
    });
  }

  // ------------------------------------------------------------------ shop menu
  function rateText(p) {
    var r = '\u20b9' + p.price;
    if (p.type === 'weight') return r + (p.per === 1000 ? ' / kg' : ' / ' + p.per + ' g');
    if (p.type === 'volume') return r + (p.per === 1000 ? ' / litre' : ' / ' + p.per + ' ml');
    return r + ' / ' + (p.unit || 'piece');
  }
  function menuTable(list) {
    var sorted = list.slice().sort(function (a, b) { return (a.category || '').localeCompare(b.category || '') || (a.sort || 0) - (b.sort || 0) || a.name.localeCompare(b.name); });
    return '<div class="table-wrap menu-preview"><table class="table"><thead><tr><th>Group</th><th>Item</th><th>Rate</th></tr></thead><tbody>' +
      sorted.map(function (p) { return '<tr><td class="muted">' + esc(p.category || '-') + '</td><td>' + esc(p.name) + '</td><td class="nowrap">' + esc(rateText(p)) + '</td></tr>'; }).join('') +
      '</tbody></table></div>';
  }
  /** Items in a file: a backup from the app, or a plain list of items. */
  function itemsOf(dump) {
    if (Array.isArray(dump)) return dump;
    if (dump && dump.data && Array.isArray(dump.data.products)) return dump.data.products;
    if (dump && Array.isArray(dump.products)) return dump.products;
    return null;
  }
  function editMenu(s) {
    var has = !!(s.menu && s.menu.count);
    App.modal({
      title: 'Menu for ' + s.shopName,
      size: 'lg',
      body:
        '<p>' + (has ? '<b>' + s.menu.count + ' items</b>, saved ' + esc(ago(s.menu.updatedAt)) + '. ' : 'No menu yet. ') +
          'Every screen that uses the licence ' + esc(s.code) + ' gets this menu: a new screen uses it at shop setup, and a screen that is already set up is asked once at its next licence check.</p>' +
        '<p class="muted small">To make a menu file, set up the items on any screen in the app and use Settings, Backup and data, Create backup. Only the items in the file are used; bills and settings are left out.</p>' +
        '<div id="m-items">' + (has ? '<p class="muted">Loading items...</p>' : '') + '</div>',
      footer:
        (has ? '<button class="btn btn-danger-ghost" data-m="clear">Remove menu</button><button class="btn" data-m="download">' + Icons.svg('download') + 'Download</button>' : '') +
        '<label class="btn btn-primary">' + Icons.svg('upload') + (has ? 'Upload new menu' : 'Upload menu file') + '<input type="file" data-m="file" accept=".json,application/json" hidden></label>',
      onOpen: function (el, h) {
        var current = [];
        if (has) {
          api('menu-get', { code: s.code }).then(function (d) {
            current = d.products || [];
            $('#m-items', el).innerHTML = current.length ? menuTable(current) : '<p class="muted">No items.</p>';
          }).catch(function (e) { $('#m-items', el).innerHTML = '<p class="field-error">' + esc(e.message) + '</p>'; });
        }
        el.addEventListener('click', function (e) {
          var b = e.target.closest('[data-m]');
          if (!b) return;
          if (b.dataset.m === 'download') {
            var dump = { app: 'fastfood-pos', version: 1, exportedAt: new Date().toISOString(), data: { products: current, orders: [], expenses: [], kv: [] } };
            App.downloadFile('menu-' + s.shopName.replace(/[^A-Za-z0-9]+/g, '-') + '.json', JSON.stringify(dump), 'application/json');
          } else if (b.dataset.m === 'clear') {
            App.confirm('Remove the menu of ' + s.shopName + '? Screens that already loaded it keep their items.', { ok: 'Remove', danger: true, title: 'Remove menu' }).then(function (ok) {
              if (ok) run('menu-clear', { code: s.code }, 'Menu removed').then(function () { h.close(); });
            });
          }
        });
        $('[data-m=file]', el).addEventListener('change', function (e) {
          var file = e.target.files && e.target.files[0];
          e.target.value = '';
          if (!file) return;
          var reader = new FileReader();
          reader.onload = function () {
            var items = null;
            try { items = itemsOf(JSON.parse(reader.result)); } catch (err) { /* not JSON */ }
            items = (items || []).filter(function (p) { return p && typeof p.name === 'string' && p.name.trim(); });
            if (!items.length) { App.toast('No items found in this file. Use a backup file from the app.', 'warn'); return; }
            $('#m-items', el).innerHTML = '<p><b>New menu: ' + items.length + ' items</b> (not saved yet)</p>' + menuTable(items);
            App.confirm('Save this menu of ' + items.length + ' items for ' + s.shopName + '?', { ok: 'Save menu', title: 'Save menu' }).then(function (ok) {
              if (!ok) { $('#m-items', el).innerHTML = current.length ? menuTable(current) : ''; return; }
              run('menu-set', { code: s.code, products: items }, s.shopName + ': menu saved, ' + items.length + ' items').then(function () { h.close(); });
            });
          };
          reader.readAsText(file);
        });
      }
    });
  }

  function copy(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
    var t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select();
    try { document.execCommand('copy'); } catch (e) { /* ignore */ }
    t.remove();
    return Promise.resolve();
  }

  // ------------------------------------------------------------------ dialogs
  /** The devices of a shop, with Remove, and the switch for new devices. */
  function devicesField(s) {
    var list = Object.keys(s.devices || {}).map(function (id) { return Object.assign({ id: id }, s.devices[id]); })
      .sort(function (a, b) { return String(b.lastSeenAt).localeCompare(String(a.lastSeenAt)); });
    return '<div class="field span-2"><span>Devices (' + list.length + ')</span>' +
      (list.length ? '<table class="table table-sm"><tbody>' + list.map(function (d) {
        return '<tr><td>' + esc(d.platform || 'Device') + ' <span class="muted small mono">' + esc(d.id.slice(-6)) + '</span></td>' +
          '<td class="muted small">Added ' + esc(String(d.firstSeenAt || '').slice(0, 10)) + ', last seen ' + esc(String(d.lastSeenAt || '').slice(0, 10)) + '</td>' +
          '<td><button type="button" class="btn btn-sm btn-danger-ghost" data-dev="' + esc(d.id) + '">Remove</button></td></tr>';
      }).join('') + '</tbody></table>' : '<p class="muted small">No device yet.</p>') +
      '<label class="check"><input type="checkbox" name="newDevices"' + (s.noNewDevices ? '' : ' checked') + '> Allow new devices (turn off once the shop is set up, so a leaked code cannot add one)</label></div>';
  }

  function editShop(s, prefill) {
    var isNew = !s;
    var today = st.data.today;
    var d = s || Object.assign({ shopName: '', phone: '', notes: '', paidUntil: plusMonths(today, 1), desktop: false }, prefill || {});
    App.modal({
      title: isNew ? 'New shop' : 'Edit ' + d.shopName,
      size: 'md',
      body: '<form id="a-form" class="form-grid">' +
        '<label class="field span-2"><span>Shop name</span><input class="input" name="shopName" required value="' + esc(d.shopName) + '" autofocus></label>' +
        '<label class="field"><span>Owner phone (for WhatsApp)</span><input class="input" name="phone" inputmode="tel" value="' + esc(d.phone || '') + '"></label>' +
        '<label class="field"><span>Paid until</span><input class="input" type="date" name="paidUntil" required value="' + esc(d.paidUntil) + '"></label>' +
        '<div class="span-2 chips" id="a-quick">' +
          '<button type="button" class="chip" data-m="1">1 month</button><button type="button" class="chip" data-m="3">3 months</button>' +
          '<button type="button" class="chip" data-m="6">6 months</button><button type="button" class="chip" data-m="12">1 year</button>' +
          '<span class="muted small" style="align-self:center">from today</span>' +
        '</div>' +
        '<div class="span-2 field"><span>Where they can use it</span>' +
          '<p class="muted small use-always">Website, tablets and phones: always included</p>' +
          '<label class="check desk-check"><input type="checkbox" name="desktop" ' + (d.desktop ? 'checked' : '') + '> <span><b>Windows desktop app</b><br><span class="muted small">Same licence code. The shop installs the app on its computer and it works without internet.</span></span></label>' +
        '</div>' +
        '<label class="field span-2"><span>Notes</span><input class="input" name="notes" value="' + esc(d.notes || '') + '" placeholder="e.g. city, monthly fee"></label>' +
        (isNew ? '' : togetherField(s)) +
        (isNew ? '' : devicesField(s)) +
        (isNew ? '' : '<p class="muted small span-2">Licence code: <span class="mono">' + esc(s.code) + '</span></p>') +
      '</form>',
      footer: (isNew ? '' : '<button class="btn btn-danger-ghost" id="a-bills-clear" style="margin-right:auto">Delete cloud bills</button>') +
        '<button class="btn" data-close>Cancel</button><button class="btn btn-primary" id="a-save">' + (isNew ? 'Create licence' : 'Save') + '</button>',
      onOpen: function (el, h) {
        var f = $('#a-form', el);
        $('#a-quick', el).addEventListener('click', function (e) {
          var b = e.target.closest('[data-m]'); if (!b) return;
          f.elements.paidUntil.value = plusMonths(today, Number(b.dataset.m));
        });
        function save(e) {
          if (e) e.preventDefault();
          if ($('#a-save', el).disabled) return; // Enter pressed twice: create one shop
          if (!f.reportValidity()) return;
          var p = { shopName: f.elements.shopName.value, phone: f.elements.phone.value, notes: f.elements.notes.value, paidUntil: f.elements.paidUntil.value, desktop: f.elements.desktop.checked };
          if (!isNew) p.code = s.code;
          if (f.elements.newDevices) p.newDevices = f.elements.newDevices.checked;
          var tw = f.elements.together;
          if (tw && tw.value !== ((s.together && s.together.code) || '')) p.together = tw.value;
          $('#a-save', el).disabled = true;
          run(isNew ? 'create' : 'update', p, isNew ? '' : 'Saved').then(function (res) {
            h.close();
            if (isNew) created(findShop(res.created));
            else if (p.desktop && !s.desktop) desktopAdded(findShop(s.code));
          }).catch(function () { $('#a-save', el).disabled = false; });
        }
        $('#a-save', el).addEventListener('click', save);
        f.addEventListener('submit', save);
        $('#a-form', el).addEventListener('click', function (e) {
          var b = e.target.closest('[data-dev]'); if (!b) return;
          App.confirm('Remove this device from ' + s.shopName + '? It stops working with this licence. With new devices allowed, it can be added again by entering the code.', { title: 'Remove device', ok: 'Remove', danger: true }).then(function (ok) {
            if (ok) run('device-remove', { code: s.code, deviceId: b.dataset.dev }, 'Device removed').then(function () { b.closest('tr').remove(); });
          });
        });
        var bc = $('#a-bills-clear', el);
        if (bc) bc.addEventListener('click', function () {
          App.confirm('Delete all bills and expenses of ' + s.shopName + ' from the cloud copy? Items, menu, settings and the licence stay. First delete the bills on each device of this shop (Settings, Backup), or a device sends them again. This cannot be undone.',
            { title: 'Delete cloud bills', ok: 'Delete', danger: true }).then(function (ok) {
            if (!ok) return;
            bc.disabled = true;
            api('bills-clear', { code: s.code }).then(function (d) { App.toast('Cloud bills deleted (' + d.removed + ' files).', 'ok'); },
              function (e) { App.toast(e.message, 'warn'); }).then(function () { bc.disabled = false; });
          });
        });
      }
    });
  }

  /** Combined billing: one billing screen for this shop and one other shop of the same client. */
  function togetherField(s) {
    var cur = (s.together && s.together.code) || '';
    var others = st.data.shops.filter(function (x) { return x.code !== s.code; });
    return '<label class="field span-2"><span>Bill together with (one billing screen for two shops)</span><select class="input" name="together">' +
      '<option value="">No, separate billing</option>' + others.map(function (x) {
        return '<option value="' + esc(x.code) + '" ' + (x.code === cur ? 'selected' : '') + '>' + esc(x.shopName + ' (' + x.code + ')') + '</option>';
      }).join('') + '</select>' +
      '<span class="muted small">Only for a client with both shops on the same computer or tablet. Bills are made in this shop\'s tab with the items of both shops; each shop keeps its own reports.' +
      (s.together && !s.together.main ? ' Now set from the other shop.' : '') + '</span></label>';
  }

  function created(s) {
    if (!s) return;
    App.modal({
      title: 'Licence created',
      size: 'md',
      body: '<p>Send these details to <b>' + esc(s.shopName) + '</b>. They open the app link' + (s.desktop ? ' (or install the Windows app)' : '') + ', enter the code, and can start billing.</p>' +
        '<table class="kv-table"><tr><th>App link</th><td>' + esc(APP_URL) + '</td></tr>' +
        (s.desktop ? '<tr><th>Windows app</th><td>' + esc(DESKTOP_URL) + '</td></tr>' : '') +
        '<tr><th>Licence code</th><td class="mono big-code">' + esc(s.code) + '</td></tr>' +
        '<tr><th>Valid until</th><td>' + esc(fmt(s.paidUntil)) + '</td></tr></table>',
      footer: '<button class="btn" data-copy>' + Icons.svg('copy') + 'Copy code</button>' +
        '<a class="btn btn-primary" target="_blank" rel="noopener" href="' + esc(waLink(s)) + '">Send on WhatsApp</a>',
      onOpen: function (el) {
        $('[data-copy]', el).addEventListener('click', function () { copy(s.code).then(function () { App.toast('Copied ' + s.code, 'ok'); }); });
      }
    });
  }

  function vendorSettings() {
    var v = (st.data.settings && st.data.settings.vendor) || {};
    App.modal({
      title: 'Your details',
      size: 'sm',
      body: '<p class="muted">Shown to a shop when its licence is blocked or expired, so they know whom to contact.</p>' +
        '<form id="a-v" class="form-grid">' +
          '<label class="field span-2"><span>Your name or business name</span><input class="input" name="name" value="' + esc(v.name || '') + '" autofocus></label>' +
          '<label class="field span-2"><span>Phone / WhatsApp</span><input class="input" name="phone" inputmode="tel" value="' + esc(v.phone || '') + '"></label>' +
          '<label class="field span-2"><span>Owner dashboard: shops get the owner\'s item changes every</span><select class="input" name="syncMinutes">' +
            [15, 30, 60, 120].map(function (m) { return '<option value="' + m + '"' + (m === ((st.data.settings || {}).syncMinutes || 60) ? ' selected' : '') + '>' + m + ' minutes</option>'; }).join('') +
          '</select><small class="muted">Bills are sent every hour from 9:00 am to 11:00 pm, advance orders within about a minute.</small></label>' +
          '<label class="check span-2"><input type="checkbox" name="backupAll" ' + ((st.data.settings || {}).backupAll ? 'checked' : '') + '> <span><b>Cloud copy for every shop</b><br><span class="muted small">Every shop sends a copy of its bills, items and settings to the server every hour from 9:00 am to 11:00 pm, so a new or replaced device can restore everything. Shops with the owner dashboard always have it. Each copy is a write to Vercel Blob: on the free Hobby plan the monthly limit is small, so turn this on with the Pro plan.</span></span></label>' +
        '</form>' +
        '<p style="margin-top:12px"><button type="button" class="btn" id="a-2fa">Set up 2-step login</button></p>',
      footer: '<button class="btn" data-close>Cancel</button><button class="btn btn-primary" id="a-vs">Save</button>',
      onOpen: function (el, h) {
        var busy = false;
        function save(e) {
          if (e) e.preventDefault();
          if (busy) return;
          busy = true;
          var f = $('#a-v', el);
          run('settings', { name: f.elements.name.value, phone: f.elements.phone.value, syncMinutes: Number(f.elements.syncMinutes.value), backupAll: f.elements.backupAll.checked }, 'Saved').then(function () { h.close(); }, function () { busy = false; });
        }
        $('#a-vs', el).addEventListener('click', save);
        $('#a-v', el).addEventListener('submit', save);
        $('#a-2fa', el).addEventListener('click', twoStep);
      }
    });
  }

  // ------------------------------------------------------------------ 2-step login set-up
  var B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  function b32bytes(sec) {
    var bits = '', out = [];
    sec.replace(/\s/g, '').split('').forEach(function (c) { bits += ('00000' + B32.indexOf(c).toString(2)).slice(-5); });
    for (var i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2));
    return new Uint8Array(out);
  }
  /** The 6-digit code for a key at this moment (same as the server and the authenticator app). */
  function totpNow(sec, offset) {
    var step = Math.floor(Date.now() / 30000) + (offset || 0), msg = new Uint8Array(8);
    for (var i = 7, v = step; i >= 0; i--) { msg[i] = v & 255; v = Math.floor(v / 256); }
    return crypto.subtle.importKey('raw', b32bytes(sec), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']).then(function (k) {
      return crypto.subtle.sign('HMAC', k, msg);
    }).then(function (buf) {
      var h = new Uint8Array(buf), o = h[19] & 15;
      var n = ((h[o] & 127) << 24 | h[o + 1] << 16 | h[o + 2] << 8 | h[o + 3]) % 1000000;
      return ('000000' + n).slice(-6);
    });
  }
  function twoStep() {
    var raw = crypto.getRandomValues(new Uint8Array(20)), sec = '';
    var bits = Array.prototype.map.call(raw, function (b) { return ('0000000' + b.toString(2)).slice(-8); }).join('');
    for (var i = 0; i + 5 <= bits.length; i += 5) sec += B32[parseInt(bits.slice(i, i + 5), 2)];
    App.modal({
      title: '2-step login',
      body: '<ol class="small" style="padding-left:18px;line-height:1.6">' +
          '<li>In Google Authenticator (or any authenticator app) choose <b>Add a code</b>, then <b>Enter a setup key</b>. Name: Yumtrix admin. Key:</li>' +
          '<p class="mono" style="font-size:16px;letter-spacing:1px;margin:6px 0">' + sec.replace(/(.{4})/g, '$1 ').trim() + '</p>' +
          '<li>Type the 6-digit code the app shows, to check it:</li>' +
          '<p><input class="input" id="a-2fa-code" inputmode="numeric" maxlength="6" style="max-width:140px"> <span id="a-2fa-ok" class="small"></span></p>' +
          '<li>In Vercel: project <b>fastfood-pos</b>, Settings, Environment Variables, add <span class="mono">ADMIN_TOTP_SECRET</span> with this key (tick Sensitive), then Redeploy.</li>' +
          '<li>From then on the admin login asks for the code from the app. Keep the key somewhere safe: without the phone or the key, only Vercel access can turn it off.</li>' +
        '</ol>',
      footer: '<button class="btn" data-close>Close</button>',
      onOpen: function (el) {
        $('#a-2fa-code', el).addEventListener('input', function (e) {
          var c = e.target.value.trim(), out = $('#a-2fa-ok', el);
          if (c.length < 6) { out.textContent = ''; return; }
          Promise.all([totpNow(sec, -1), totpNow(sec, 0), totpNow(sec, 1)]).then(function (ok) {
            out.textContent = ok.indexOf(c) >= 0 ? 'Correct. Now do step 3.' : 'Not matching. Check the key and the phone time.';
            out.className = 'small ' + (ok.indexOf(c) >= 0 ? 'good' : 'field-error');
          });
        });
      }
    });
  }

  $('#a-logout').addEventListener('click', function () { logout(); });
  $('#a-settings').addEventListener('click', vendorSettings);

  if (st.token) {
    api('list').then(function (d) { st.data = d; draw(); }).catch(function () { logout(); });
  } else loginView();
})();

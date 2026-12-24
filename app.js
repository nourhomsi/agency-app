/* وكالة — v0.1
   قاعدة صارمة: التوكن في الذاكرة بس. مفيش تخزين على الجهاز، ومفيش طباعة في الكونسول،
   ومفيش تمرير في أي رابط. اللي بيتخزن هو معرّف الجدول واسمه فقط. */
'use strict';

var CONFIG = {
  CLIENT_ID: '566645669698-3gpu5tc9hiskem4k3ilhlc71m740qu0p.apps.googleusercontent.com',            // مثال: 1234567890-abc.apps.googleusercontent.com
  API_KEY: 'AIzaSyA-ttGDGQxkq_DaoN8Job4FT5_WSAm0x-I',              // مفتاح API مقيّد بالرابط وبـPicker + Drive
  APP_ID: '566645669698',               // رقم المشروع (Project number)
  SCOPE: 'https://www.googleapis.com/auth/drive.file',
  TASKS_TAB: 'المهام',
  DASH_TAB: 'لوحة-المؤشرات',
  STATUS_NEW: 'جديدة',
  TASKS_RANGE: 'A1:K300',
  DASH_RANGE: 'A1:C30',
  POLL_MS: 60000,
  KEY_FILE_ID: 'agency.fileId',
  KEY_FILE_TITLE: 'agency.fileTitle'
};

var METRIC_LABELS = ['موافقات بانتظار قرارك', 'مهام غير مكتملة', 'مشروعات مفتوحة'];

var state = {
  token: null,
  expiresAt: 0,
  tokenClient: null,
  pickerReady: false,
  fileId: null,
  fileTitle: '',
  busy: false,
  timer: null,
  poll: null
};

function $(id) { return document.getElementById(id); }

function setState(text) { $('state').textContent = text; }

function banner(text, isError) {
  var el = $('banner');
  if (!text) { el.hidden = true; return; }
  el.textContent = text;
  el.className = 'banner' + (isError ? ' err' : '');
  el.hidden = false;
}

function show(id, on) { $(id).hidden = !on; }

function configMissing() {
  var m = [];
  if (!CONFIG.CLIENT_ID) m.push('CLIENT_ID');
  if (!CONFIG.API_KEY) m.push('API_KEY');
  if (!CONFIG.APP_ID) m.push('APP_ID');
  return m;
}

function nowStamp() {
  var d = new Date();
  var p = function (n) { return String(n).padStart(2, '0'); };
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
    ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

function apiUrl(path) { return 'https://sheets.googleapis.com/v4/spreadsheets' + path; }

function apiError(res, body) {
  var err = (body && body.error) || {};
  var reason = (err.errors && err.errors[0] && err.errors[0].reason) || err.status || ('HTTP_' + res.status);
  var e = new Error(reason);
  e.reason = reason;
  e.status = res.status;
  return e;
}

function api(path, init) {
  var opts = init || {};
  var headers = Object.assign({ 'Authorization': 'Bearer ' + state.token }, opts.headers || {});
  opts.headers = headers;
  return fetch(apiUrl(path), opts).then(function (res) {
    if (res.status === 401) {
      onTokenLost();
      var auth = new Error('AUTH');
      auth.reason = 'AUTH';
      auth.status = 401;
      throw auth;
    }
    if (!res.ok) {
      return res.json().catch(function () { return {}; }).then(function (body) {
        throw apiError(res, body);
      });
    }
    return res.json();
  });
}

/* بيحوّل رد جوجل لرسالة عربية محددة، وبيقول إذا كان الخطأ في الملف نفسه ولا في الإعداد. */
function explain(err) {
  var r = (err && err.reason) || '';
  if (r === 'AUTH') {
    return { text: 'الدخول انتهى. اضغط «تحديث الدخول».', fileGone: false };
  }
  if (r === 'SERVICE_DISABLED' || r === 'ACCESS_NOT_CONFIGURED') {
    return { text: 'Google Sheets API مش متفعل في مشروع جوجل. فعّله من APIs & Services ← Library، وبعدها جرّب تاني. الملف اللي اخترته محفوظ، مش محتاج تختاره من جديد.', fileGone: false };
  }
  if (r === 'PERMISSION_DENIED' || r === 'FORBIDDEN' || r === 'INSUFFICIENT_PERMISSIONS') {
    return { text: 'مفيش وصول للجدول ده. اتأكد إنك داخل بنفس الحساب اللي عنده الملف، أو اختار الجدول من جديد.', fileGone: true };
  }
  if (r === 'NOT_FOUND') {
    return { text: 'الملف مش موجود أو اتمسح. اختار جدول تاني.', fileGone: true };
  }
  if (r === 'FAILED_PRECONDITION') {
    return { text: 'الملف مش جدول Sheets صالح. اختار ملف تاني.', fileGone: true };
  }
  if (r === 'RATE_LIMIT_EXCEEDED' || r === 'QUOTA_EXCEEDED' || r === 'RESOURCE_EXHAUSTED') {
    return { text: 'عدد الطلبات على جوجل كتر. استنى دقيقة وجرّب تاني.', fileGone: false };
  }
  var code = (err && err.status) ? (' (' + err.status + ')') : '';
  return { text: 'رفض من جوجل' + code + ': ' + (r || 'من غير تفاصيل') + '. جرّب تاني، ولو اتكرر ابعتلي الرسالة دي بالظبط.', fileGone: false };
}

function fail(err) {
  var info = explain(err);
  if (info.fileGone) { onFileLost(info.text); return; }
  banner(info.text, true);
}

/* ---------- الدخول ---------- */

function initAuth() {
  if (!window.google || !google.accounts || !google.accounts.oauth2) { return false; }
  state.tokenClient = google.accounts.oauth2.initTokenClient({
    client_id: CONFIG.CLIENT_ID,
    scope: CONFIG.SCOPE,
    callback: function (resp) {
      if (resp && resp.access_token) {
        state.token = resp.access_token;
        state.expiresAt = Date.now() + ((resp.expires_in || 3600) * 1000);
        banner('');
        startSession();
      } else {
        banner('الدخول ماحصلش. جرّب تاني.', true);
      }
    }
  });
  return true;
}

function signIn() {
  if (!state.tokenClient && !initAuth()) {
    banner('مكتبة الدخول لسه بتحمّل. استنى ثانية وجرّب تاني.', true);
    return;
  }
  state.tokenClient.requestAccessToken({ prompt: '' });
}

function onTokenLost() {
  state.token = null;
  state.expiresAt = 0;
  show('board', false);
  show('signin', true);
  $('btn-signin').hidden = true;
  $('btn-renew').hidden = false;
  setState('محتاج تحديث الدخول');
  banner('انتهت صلاحية الدخول. اضغط «تحديث الدخول».', false);
}

function signOut() {
  var t = state.token;
  state.token = null;
  state.expiresAt = 0;
  state.fileId = null;
  localStorage.removeItem(CONFIG.KEY_FILE_ID);
  localStorage.removeItem(CONFIG.KEY_FILE_TITLE);
  if (t && window.google && google.accounts && google.accounts.oauth2) {
    google.accounts.oauth2.revoke(t, function () {});
  }
  show('board', false);
  show('pick', false);
  show('signin', true);
  $('btn-signin').hidden = false;
  $('btn-renew').hidden = true;
  setState('مش داخل');
}

/* ---------- الملف ---------- */

function loadStoredFile() {
  state.fileId = localStorage.getItem(CONFIG.KEY_FILE_ID) || null;
  state.fileTitle = localStorage.getItem(CONFIG.KEY_FILE_TITLE) || '';
}

function saveFile(id, title) {
  state.fileId = id;
  state.fileTitle = title || '';
  localStorage.setItem(CONFIG.KEY_FILE_ID, id);
  localStorage.setItem(CONFIG.KEY_FILE_TITLE, state.fileTitle);
}

function clearFile() {
  state.fileId = null;
  state.fileTitle = '';
  localStorage.removeItem(CONFIG.KEY_FILE_ID);
  localStorage.removeItem(CONFIG.KEY_FILE_TITLE);
}

function onFileLost(text) {
  clearFile();
  show('board', false);
  show('pick', true);
  setState('الملف مش متاح');
  banner(text || 'مش قادر أوصل للجدول. اختاره من جديد.', true);
}

function verifyFile() {
  return api('/' + state.fileId + '?fields=properties.title').then(function (body) {
    var title = body && body.properties ? body.properties.title : '';
    if (state.fileTitle && title && title !== state.fileTitle) {
      clearFile();
      show('pick', true);
      banner('الملف اللي اتخزن اتغيّر. اختار الجدول من جديد.', true);
      return false;
    }
    if (!state.fileTitle) { saveFile(state.fileId, title); }
    return true;
  });
}

function initPicker() {
  return new Promise(function (resolve) {
    if (state.pickerReady) { resolve(true); return; }
    if (!window.gapi) { resolve(false); return; }
    gapi.load('picker', function () {
      state.pickerReady = !!(window.google && google.picker);
      resolve(state.pickerReady);
    });
  });
}

function openPicker() {
  if (!state.token) { banner('سجّل الدخول الأول.', true); return; }
  initPicker().then(function (ok) {
    if (!ok) { banner('مكتبة اختيار الملفات لسه بتحمّل. جرّب تاني.', true); return; }
    var view = new google.picker.View(google.picker.ViewId.SPREADSHEETS);
    var picker = new google.picker.PickerBuilder()
      .setOAuthToken(state.token)
      .setDeveloperKey(CONFIG.API_KEY)
      .setAppId(CONFIG.APP_ID)
      .addView(view)
      .setCallback(function (data) {
        if (data.action !== google.picker.Action.PICKED) { return; }
        var doc = data.docs && data.docs[0];
        if (!doc) { return; }
        saveFile(doc.id, doc.name);
        banner('');
        startSession();
      })
      .build();
    picker.setVisible(true);
  });
}

/* ---------- البيانات ---------- */

function getValues(tab, range) {
  return api('/' + state.fileId + '/values/' + encodeURIComponent(tab + '!' + range) + '?majorDimension=ROWS')
    .then(function (body) { return body.values || []; });
}

function renderMetrics(rows) {
  var map = {};
  rows.forEach(function (r) { if (r && r[0]) { map[String(r[0]).trim()] = r[1]; } });
  var box = $('metrics');
  box.textContent = '';
  METRIC_LABELS.forEach(function (label) {
    var cell = document.createElement('div');
    cell.className = 'metric';
    var b = document.createElement('b');
    b.textContent = (map[label] === undefined || map[label] === '') ? '—' : String(map[label]);
    var s = document.createElement('span');
    s.textContent = label;
    cell.appendChild(b); cell.appendChild(s);
    box.appendChild(cell);
  });
  $('file-line').textContent = state.fileTitle ? ('الملف: ' + state.fileTitle) : '';
}

function renderTasks(rows) {
  var list = $('tasks');
  list.textContent = '';
  var body = rows.slice(1).filter(function (r) { return r && r[0]; });
  $('tasks-empty').hidden = body.length > 0;
  body.slice(-12).reverse().forEach(function (r) {
    var li = document.createElement('li');
    var t = document.createElement('span');
    t.className = 't';
    t.textContent = r[3] || '(بدون عنوان)';
    var pill = document.createElement('span');
    var status = r[7] || '';
    pill.className = 'pill' + (status === 'مكتملة' ? ' done' : '');
    pill.textContent = status || '—';
    var m = document.createElement('span');
    m.className = 'm';
    m.textContent = [r[0], r[2], r[9] ? 'المخرج جاهز' : ''].filter(Boolean).join(' · ');
    t.appendChild(pill);
    li.appendChild(t); li.appendChild(m);
    list.appendChild(li);
  });
}

function loadData() {
  if (!state.fileId || !state.token) { return Promise.resolve(); }
  return Promise.all([
    getValues(CONFIG.DASH_TAB, CONFIG.DASH_RANGE),
    getValues(CONFIG.TASKS_TAB, CONFIG.TASKS_RANGE)
  ]).then(function (out) {
    renderMetrics(out[0]);
    renderTasks(out[1]);
    setState('متصل');
  });
}

function nextTaskId(rows) {
  var max = 0;
  rows.forEach(function (r) {
    var m = r && r[0] ? String(r[0]).match(/TSK-(\d+)/) : null;
    if (m) { max = Math.max(max, parseInt(m[1], 10)); }
  });
  return 'TSK-' + String(max + 1).padStart(3, '0');
}

function createTask(title, role, output) {
  return getValues(CONFIG.TASKS_TAB, CONFIG.TASKS_RANGE).then(function (rows) {
    var id = nextTaskId(rows);
    var row = [id, '', role, title, '', output, '', CONFIG.STATUS_NEW, 'عالية', '', 'أضيفت من التطبيق · ' + nowStamp()];
    return api('/' + state.fileId + '/values/' + encodeURIComponent(CONFIG.TASKS_TAB + '!A:K') +
      ':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ values: [row] })
    }).then(function () { return id; });
  });
}

/* ---------- الواجهة ---------- */

function startSession() {
  show('signin', false);
  if (!state.fileId) {
    show('pick', true);
    setState('اختار الملف');
    return;
  }
  show('pick', false);
  verifyFile().then(function (ok) {
    if (!ok) { return; }
    show('board', true);
    return loadData().catch(fail);
  }).catch(fail);
}

function boot() {
  loadStoredFile();
  var missing = configMissing();
  if (missing.length) {
    show('setup', true);
    var ul = $('missing');
    ul.textContent = '';
    missing.forEach(function (k) {
      var li = document.createElement('li');
      li.textContent = k;
      ul.appendChild(li);
    });
    setState('الإعداد ناقص');
    return;
  }
  show('setup', false);
  show('signin', true);
  setState('مش داخل');
  initAuth();
}

document.addEventListener('DOMContentLoaded', function () {
  boot();

  $('btn-signin').addEventListener('click', signIn);
  $('btn-renew').addEventListener('click', signIn);
  $('btn-pick').addEventListener('click', openPicker);
  $('btn-out').addEventListener('click', signOut);

  $('form').addEventListener('submit', function (e) {
    e.preventDefault();
    if (state.busy) { return; }
    var title = $('f-title').value.trim();
    if (!title) { return; }
    state.busy = true;
    $('form-msg').textContent = 'بيتكتب…';
    createTask(title, $('f-role').value, $('f-out').value.trim())
      .then(function (id) {
        $('form').reset();
        $('form-msg').textContent = 'اتضافت: ' + id;
        return loadData();
      })
      .catch(function (err) {
        var info = explain(err);
        $('form-msg').textContent = info.text;
        if (info.fileGone) { onFileLost(info.text); }
      })
      .then(function () { state.busy = false; });
  });

  state.poll = setInterval(function () {
    if (document.visibilityState === 'visible' && state.token && state.fileId) {
      loadData().catch(function () {});
    }
  }, CONFIG.POLL_MS);

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && state.token && state.fileId) {
      loadData().catch(function () {});
    }
  });
});

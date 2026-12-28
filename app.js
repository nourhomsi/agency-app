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
  STATUS_COL: 'H',
  CLAIM_COL: 'L',
  CLAIM_PREFIX: 'حجز التطبيق · ',
  LOG_TAB: 'سجل-النشاط',
  APPROVALS_TAB: 'الموافقات',
  README_TAB: 'اقرأني',
  CLIENTS_TAB: 'العملاء',
  PROJECTS_TAB: 'المشروعات',
  CLIENTS_RANGE: 'A1:N200',
  PROJECTS_RANGE: 'A1:L200',
  APPROVALS_DICT_KEY: 'أنواع الموافقة',
  APPROVALS_RANGE: 'A1:J50',
  APPROVAL_STATUS_COL: 'I',
  APPROVAL_DECISION_COL: 'J',
  DECISION_PENDING: 'بانتظار القرار',
  TASKS_RANGE: 'A1:L300',
  DASH_RANGE: 'A1:C30',
  POLL_MS: 60000,
  MAX_TASKS_SHOWN: 30,
  KEY_FILE_ID: 'agency.fileId',
  KEY_FILE_TITLE: 'agency.fileTitle',
  KEY_DEVICE: 'agency.device',
  KEY_SNAP: 'agency.snap'
};

var METRIC_LABELS = ['موافقات بانتظار قرارك', 'مهام غير مكتملة', 'مشروعات مفتوحة'];

/* تعريفات المؤشرات — منقولة بالحرف من معادلات تاب «لوحة-المؤشرات» في ملف الوكالة.
   «مسودة» مستثناة من «مشروعات مفتوحة» زي المعادلة، وبنقرا خلية الشيت كمان ونقارن. */
var OPEN_PROJECT_STATES = ['قيد التنفيذ', 'بانتظار موافقة'];
var OPEN_TASK_STATES = ['جديدة', 'قيد التنفيذ', 'بانتظار مراجعة'];

/* المصدر الأساسي لقايمة النوع. لو تاب اقرأني فيه سطر «أنواع الموافقة» بيتقرا منه. */
var APPROVAL_TYPES_FALLBACK = ['نشر', 'إنفاق', 'تسعير', 'عقد', 'تواصل'];
var APPROVAL_TYPES = APPROVAL_TYPES_FALLBACK.slice();
var PROJECT_STATES = ['مسودة', 'قيد التنفيذ', 'بانتظار موافقة', 'مكتمل', 'متوقف'];
var APP_V = '0.9.6';

var state = {
  token: null,
  expiresAt: 0,
  tokenClient: null,
  pickerReady: false,
  fileId: null,
  fileTitle: '',
  dashTab: null,
  tasksTab: null,
  logTab: null,
  apprTab: null,
  readmeTab: null,
  clientsTab: null,
  projectsTab: null,
  types: null,
  typesLoaded: false,
  tabTitles: [],
  busy: false,
  writing: false,
  snapshot: null,
  selfMoved: {},
  clients: [],
  projects: [],
  approvals: [],
  tasksRows: [],
  taskFilter: '',
  view: 'board',
  tokenWaiters: [],
  timer: null,
  poll: null
};

function $(id) { return document.getElementById(id); }

function setState(text) { $('state').textContent = text; }

/* kind: true = خطأ (أحمر) · 'ok' = نجاح (أخضر) · غير كده = تحذير/معلومة (أصفر). */
function banner(text, kind) {
  var el = $('banner');
  if (!text) { el.hidden = true; return; }
  el.textContent = text;
  el.className = 'banner' + (kind === true ? ' err' : (kind === 'ok' ? ' ok' : ''));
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
  e.detail = err.message || '';
  return e;
}

function api(path, init) {
  var opts = init || {};
  var headers = Object.assign({ 'Authorization': 'Bearer ' + state.token }, opts.headers || {});
  opts.headers = headers;
  return fetch(apiUrl(path), opts).then(function (res) {
    if (res.status === 401) {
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
  if (err && /parse range/i.test(err.detail || '')) {
    var names = (state.tabTitles && state.tabTitles.length) ? state.tabTitles.join('، ') : 'مش قادر أقرا أسماء التابات';
    return { text: 'جوجل مش لاقي التاب ده في الملف. التابات اللي فيه: ' + names + '.', fileGone: false };
  }
  if (r === 'INVALID_ARGUMENT' || (err && err.status === 400)) {
    var said = (err && err.detail) ? err.detail : (r || 'من غير تفاصيل');
    return { text: 'جوجل رفض الطلب (400) وقال: ' + said + ' — ابعتلي النص ده وأنا أصلحه.', fileGone: false };
  }
  var code = (err && err.status) ? (' (' + err.status + ')') : '';
  return { text: 'رفض من جوجل' + code + ': ' + (r || 'من غير تفاصيل') + '. جرّب تاني، ولو اتكرر ابعتلي الرسالة دي بالظبط.', fileGone: false };
}

function fail(err) {
  if (err && err.reason === 'AUTH') { onTokenLost(); return; }
  var info = explain(err);
  if (info.fileGone) { onFileLost(info.text); return; }
  banner(info.text, true);
}

/* رسالة مسار الحفظ: بتقول صريح إن مفيش حاجة اتكتبت، وبتسيب الفورم زي ما هو. */
function explainWrite(err) {
  if (err && err.reason === 'AUTH') {
    return {
      text: 'الدخول انتهى ومفيش أي حاجة اتكتبت في الجدول. اضغط «تحديث الدخول» اللي تحت، وبعدها «أضف المهمة» تاني. مش هيتكرر صف: التطبيق بيبص على آخر صف قبل ما يضيف.',
      needAuth: true,
      fileGone: false
    };
  }
  var info = explain(err);
  info.needAuth = false;
  return info;
}

function setFormMsg(text, isError) {
  var el = $('form-msg');
  el.textContent = text;
  el.className = isError ? 'muted err' : 'muted';
}

function showRenew(on) {
  var b = $('btn-renew2');
  if (b) { b.hidden = !on; }
}

/* ---------- الدخول ---------- */

/* رد GIS بيروح لكل اللي مستني توكن دلوقتي، مش لدالة واحدة. */
function tokenCallback(resp) {
  var waiters = state.tokenWaiters || [];
  state.tokenWaiters = [];
  if (resp && resp.access_token) {
    state.token = resp.access_token;
    state.expiresAt = Date.now() + ((resp.expires_in || 3600) * 1000);
    banner('');
    waiters.forEach(function (w) { w.ok(resp.access_token); });
    return;
  }
  var why = (resp && resp.error) || 'no_token';
  waiters.forEach(function (w) { w.fail(why); });
}

function authMessage(why) {
  if (why === 'LIB') { return 'مكتبة الدخول لسه بتحمّل. استنى ثانية وجرّب تاني.'; }
  if (why === 'popup_closed' || why === 'popup_closed_by_user') { return 'اتقفلت نافذة الدخول قبل ما تخلص. اضغط الزرار تاني.'; }
  if (why === 'access_denied') { return 'رفضت صلاحية الوصول للجدول. التطبيق مابيشتغلش من غيرها.'; }
  if (why === 'interaction_required' || why === 'immediate_failed') { return 'جوجل عايز تأكيد منك. اضغط «تسجيل الدخول بجوجل» تاني.'; }
  return 'الدخول ماحصلش (' + why + '). جرّب تاني.';
}

function initAuth() {
  if (!window.google || !google.accounts || !google.accounts.oauth2) { return false; }
  state.tokenClient = google.accounts.oauth2.initTokenClient({
    client_id: CONFIG.CLIENT_ID,
    scope: CONFIG.SCOPE,
    callback: tokenCallback
  });
  return true;
}

/* طلب توكن، وبيرجّع Promise. لازم يتنادى من جوّه لمسة المستخدم. */
function requestToken() {
  if (!state.tokenClient && !initAuth()) { return Promise.reject(new Error('LIB')); }
  return new Promise(function (resolve, reject) {
    state.tokenWaiters.push({ ok: resolve, fail: reject });
    try {
      state.tokenClient.requestAccessToken({ prompt: '' });
    } catch (e) {
      state.tokenWaiters = [];
      reject(new Error('no_token'));
    }
  });
}

function tokenFresh() {
  return !!(state.token && Date.now() < (state.expiresAt - 90000));
}

function ensureToken() {
  if (tokenFresh()) { return Promise.resolve(state.token); }
  return requestToken();
}

/* بينفّذ العملية، ولو رجع 401 بيجيب توكن جديد ويعيدها مرة واحدة بس.
   401 معناه الطلب اترفض قبل ما يتنفذ، فالإعادة مش بتكرر كتابة. */
function withAuth(fn) {
  return ensureToken().then(fn).catch(function (err) {
    if (err && err.reason === 'AUTH') { return requestToken().then(fn); }
    throw err;
  });
}

function signIn() {
  requestToken().then(function () { startSession(); }).catch(function (why) {
    banner(authMessage(why && why.message ? why.message : why), true);
  });
}

function onTokenLost() {
  if (state.writing) { showRenew(true); return; }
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

function getValues(tab, range, render) {
  var q = '?majorDimension=ROWS' + (render ? ('&valueRenderOption=' + render) : '');
  var one = function (rng) {
    return api('/' + state.fileId + '/values/' + encodeURIComponent(rng) + q)
      .then(function (body) { return body.values || []; });
  };
  return one(tab + '!' + range).catch(function (err) {
    /* لو جوجل مش عارف يقرا النطاق، بنجرب الشكل اللي بيطلب فيه علامات تنصيص حوالين اسم التاب. */
    if (err && /parse range/i.test(err.detail || '')) { return one("'" + tab + "'!" + range); }
    throw err;
  });
}

/* رابط حقيقي بس: http أو https، من نص الخلية أو من =HYPERLINK("…"). */
function extractUrl(raw) {
  var s = String(raw || '').trim();
  var m = s.match(/HYPERLINK\(\s*"([^"]+)"/i);
  if (m) { s = String(m[1]).trim(); }
  return /^https?:\/\/[^\s]+$/i.test(s) ? s : '';
}

/* أسماء التابات الحقيقية في الملف اللي اتختر، مش اللي مكتوبة في الكود. */
function getSheetTitles() {
  return api('/' + state.fileId + '?fields=properties.title,sheets.properties.title').then(function (body) {
    state.tabTitles = (body.sheets || []).map(function (s) { return (s.properties && s.properties.title) || ''; }).filter(Boolean);
    return state.tabTitles;
  });
}

/* توحيد الاسم للمقارنة: تطويل، وأشكال الشرطة، والمسافات، وعلامات التنصيص. */
function normName(s) {
  return String(s || '')
    .replace(/\u0640/g, '')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/['"\u2018\u2019\u201C\u201D]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function pickTab(want, titles) {
  if (!want) { return null; }
  if (titles.indexOf(want) !== -1) { return want; }
  var n = normName(want);
  for (var i = 0; i < titles.length; i++) {
    if (normName(titles[i]) === n) { return titles[i]; }
  }
  return null;
}

function resolveTabs() {
  state.dashTab = pickTab(CONFIG.DASH_TAB, state.tabTitles);
  state.tasksTab = pickTab(CONFIG.TASKS_TAB, state.tabTitles);
  state.logTab = pickTab(CONFIG.LOG_TAB, state.tabTitles);
  state.apprTab = pickTab(CONFIG.APPROVALS_TAB, state.tabTitles);
  state.readmeTab = pickTab(CONFIG.README_TAB, state.tabTitles);
  state.clientsTab = pickTab(CONFIG.CLIENTS_TAB, state.tabTitles);
  state.projectsTab = pickTab(CONFIG.PROJECTS_TAB, state.tabTitles);
  return { dash: state.dashTab, tasks: state.tasksTab, log: state.logTab, appr: state.apprTab, readme: state.readmeTab, clients: state.clientsTab, projects: state.projectsTab };
}

/* المؤشرات بتتحسب من الصفوف نفسها (مش من خلية الشيت)، وبنقارنها بخلايا اللوحة.
   أي فرق بيظهر في تنبيه بالأرقام والمصدر — مابنخفيهوش. */
function computeMetrics() {
  var clients = bodyRows(state.clients).length;
  var projects = bodyRows(state.projects).filter(function (p) {
    return OPEN_PROJECT_STATES.indexOf(String(p.row[7] || '').trim()) !== -1;
  }).length;
  var tasks = bodyRows(state.tasksRows).filter(function (t) {
    return OPEN_TASK_STATES.indexOf(String(t.row[7] || '').trim()) !== -1;
  }).length;
  var apprs = bodyRows(state.approvals).filter(function (a) {
    return String(a.row[8] || '').trim() === CONFIG.DECISION_PENDING;
  }).length;
  return {
    'عدد العملاء المسجلين': clients,
    'مشروعات مفتوحة': projects,
    'مهام غير مكتملة': tasks,
    'موافقات بانتظار قرارك': apprs
  };
}

/* نسبة الإنجاز مخزّنة في الشيت كنسبة مئوية: 1 = 100%، و0.5556 = 56%.
   التطبيق كان بيطبع الرقم الخام + «%»، فكان 100% يظهر «1%» و56% تظهر «0.5556%».
   الدالة دي بتعرض الرقم صح، وبتقبل الأرقام العربية وعلامة النسبة والمسافات. */
function pctText(v, empty) {
  var blank = (empty === undefined) ? '—' : empty;
  if (v === undefined || v === null || String(v).trim() === '') { return blank; }
  var s = String(v).trim()
    .replace(/[\u0660-\u0669]/g, function (d) { return String(d.charCodeAt(0) - 0x0660); })
    .replace(/[\u06F0-\u06F9]/g, function (d) { return String(d.charCodeAt(0) - 0x06F0); })
    .replace(/[%\u066A]/g, '')
    .replace(/[,\u066C\s]/g, '')
    .replace(/\u066B/g, '.');
  var n = parseFloat(s);
  if (!isFinite(n)) { return String(v); }
  if (n > 0 && n <= 1) { n = n * 100; }
  /* تقريب لعدد صحيح زي ما الشيت بيعرضها (0.5556 = 56%)، عشان الرقمين ما يختلفوش. */
  n = Math.round(n);
  return String(n) + '%';
}

function normNum(v) {
  var s = String(v === undefined || v === null ? '' : v).trim();
  s = s.replace(/,/g, '').replace(/\s+/g, '');
  return s;
}

function renderMetrics(rows) {
  var sheet = {};
  (rows || []).forEach(function (r) {
    if (r && String(r[0] || '').trim()) { sheet[String(r[0]).trim()] = r[1]; }
  });
  var calc = computeMetrics();
  var box = $('metrics');
  if (!box) { return; }
  box.textContent = '';
  var diffs = [];
  METRIC_LABELS.forEach(function (label) {
    var v = calc[label];
    var cell = document.createElement('div');
    cell.className = 'metric';
    var b = document.createElement('b');
    b.textContent = (v === undefined) ? '—' : String(v);
    var s = document.createElement('span');
    s.textContent = label;
    cell.appendChild(b);
    cell.appendChild(s);
    box.appendChild(cell);
    var sh = sheet[label];
    if (sh !== undefined && normNum(sh) !== '' && normNum(sh) !== normNum(v)) {
      diffs.push(label + ': التطبيق ' + v + ' · خلية الشيت ' + normNum(sh));
    }
  });
  $('file-line').textContent = state.fileTitle ? ('الملف: ' + state.fileTitle) : '';
  var w = $('metric-warn');
  if (w) {
    if (diffs.length) {
      w.hidden = false;
      w.textContent = 'تنبيه: الأرقام المعروضة محسوبة من الصفوف، وخلايا «لوحة-المؤشرات» فيها أرقام تانية — ' +
        diffs.join(' · ') + '. الفرق مش مخفي؛ افتح الشيت وشوف أنهي واحد صح.';
    } else {
      w.hidden = true;
      w.textContent = '';
    }
  }
}

function renderTasks(rows, links) {
  state.tasksRows = rows || [];
  if (links) { state.tasksLinks = links; } else { links = state.tasksLinks || {}; }
  var list = $('tasks');
  if (!list) { return; }
  list.textContent = '';
  var body = bodyRows(rows);
  var f = state.taskFilter || '';
  var shown = body.filter(function (item) {
    var pid = String(item.row[1] || '').trim();
    if (!f) { return true; }
    if (f === '__none__') { return !pid; }
    return pid === f;
  });
  var empty = $('tasks-empty');
  if (empty) {
    empty.hidden = shown.length > 0;
    empty.textContent = body.length ? 'مفيش مهام مطابقة للتصفية.' : 'مفيش مهام لسه.';
  }
  var cap = CONFIG.MAX_TASKS_SHOWN || 30;
  var more = shown.length > cap;
  var note = $('tasks-more');
  if (note) {
    note.hidden = !more;
    note.textContent = more ? ('بيظهر آخر ' + cap + ' مهمة من ' + shown.length + ' مطابقة للتصفية.') : '';
  }
  shown.slice(-cap).reverse().forEach(function (item) {
    var r = item.row;
    var li = document.createElement('li');
    var t = document.createElement('span');
    t.className = 't';
    t.textContent = r[3] || '(بدون عنوان)';
    var status = String(r[7] || '');
    var pill = document.createElement('span');
    pill.className = 'pill' + (status === 'مكتملة' ? ' done' : '');
    pill.textContent = status || '—';
    t.appendChild(pill);
    li.appendChild(t);
    var m = document.createElement('span');
    m.className = 'm';
    m.textContent = [r[0], r[2]].filter(Boolean).join(' · ');
    li.appendChild(m);
    var pl = projectLabel(r[1]);
    li.appendChild(newNode('span', 'm proj' + (pl.kind === 'ok' ? '' : ' muted'), 'المشروع: ' + pl.text));
    var rawLink = String(r[9] || '').trim();
    var url = (links && links[item.index]) ? links[item.index] : '';
    if (url) {
      var a = document.createElement('a');
      a.className = 'out-link';
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = 'فتح المخرج ↗';
      li.appendChild(a);
    } else if (rawLink) {
      li.appendChild(newNode('span', 'm out-plain', rawLink));
    }
    var next = NEXT_STATUS[status];
    if (next) {
      var b = document.createElement('button');
      b.className = 'mini';
      b.type = 'button';
      b.textContent = next.label;
      b.addEventListener('click', function () {
        /* «خلّصها» بيسأل عن اللينك الأول — الإكمال وتسجيل المخرج في خطوة واحدة،
           ومن غير ما يبقى اللينك إجباري. */
        if (next.to === 'مكتملة') { openCompletePanel(li, item, b); }
        else { moveTask(item.index, status, next.to, b); }
      });
      li.appendChild(b);
    }
    var edit = document.createElement('button');
    edit.className = 'mini ghost';
    edit.type = 'button';
    edit.textContent = 'غيّر المشروع';
    edit.addEventListener('click', function () { openProjectEditor(li, item, edit); });
    li.appendChild(edit);
    var outBtn = document.createElement('button');
    outBtn.className = 'mini ghost';
    outBtn.type = 'button';
    outBtn.textContent = 'تعديل المخرج';
    outBtn.addEventListener('click', function () { openOutputEditor(li, item, outBtn); });
    li.appendChild(outBtn);
    list.appendChild(li);
  });
}

function loadData() {
  if (!state.fileId || !state.token) { return Promise.resolve(); }
  var tasksTab = state.tasksTab || CONFIG.TASKS_TAB;
  return Promise.all([
    getValues(state.dashTab || CONFIG.DASH_TAB, CONFIG.DASH_RANGE),
    getValues(tasksTab, CONFIG.TASKS_RANGE),
    state.apprTab ? getValues(state.apprTab, CONFIG.APPROVALS_RANGE).catch(function () { return null; }) : Promise.resolve(null),
    getValues(tasksTab, 'J2:J300', 'FORMULA').catch(function () { return null; }),
    getValues(state.clientsTab || CONFIG.CLIENTS_TAB, CONFIG.CLIENTS_RANGE).catch(function () { return null; }),
    getValues(state.projectsTab || CONFIG.PROJECTS_TAB, CONFIG.PROJECTS_RANGE).catch(function () { return null; })
  ]).then(function (out) {
    state.clients = out[4] || [];
    state.projects = out[5] || [];
    state.approvals = out[2] || [];
    state.tasksRows = out[1] || [];
    /* المؤشرات بعد ما كل الصفوف تتحمّل: بتتحسب من نفس الصفوف اللي بتعرضها الشاشات. */
    renderMetrics(out[0]);
    renderProjects();
    renderTaskFilter();
    fillProjectSelects();
    var links = {};
    if (out[3]) {
      out[3].forEach(function (row, i) {
        var u = extractUrl(row && row[0]);
        if (u) { links[i + 2] = u; }
      });
    }
    renderTasks(out[1], links);
    /* العملاء بعد المهام: كروت العملاء بتعدّ مهام مشروعاتها، فمحتاجة صفوف المهام محمّلة الأول. */
    renderClients();
    if (out[2]) { renderApprovalsSafe(out[2]); }
    else if (state.apprTab) { setApprMsg('مش قادر أقرا تاب الموافقات دلوقتي.', true); }
    else { setApprMsg('تاب «الموافقات» مش موجود في الملف، فمفيش قرارات من هنا.', true); }
    announce(computeSnapshot(out[1], out[2]));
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

/* بيكتب صف جديد ويرجّع رقم الصف اللي نزل فيه، من رد جوجل نفسه. */
function appendRowLocated(tab, row) {
  return api('/' + state.fileId + '/values/' + encodeURIComponent(tab) + ':append?valueInputOption=RAW', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ values: [row] })
  }).then(function (body) {
    var range = (body && body.updates && body.updates.updatedRange) || '';
    var m = range.match(/![A-Z]+(\d+):/);
    return { rowIndex: m ? parseInt(m[1], 10) : 0, range: range };
  });
}

/* لو معرّفين طلعوا نفس الرقم (جهازين حسبوا نفس "التالي" في نفس اللحظة)،
   بناخد رقم جديد من قراءة حديثة ونصلّح صفنا احنا، وبعدها نتحقق. محاولة واحدة بس. */
function ensureUniqueId(tab, range, id, rowIndex, prefix, what) {
  if (!rowIndex) { return Promise.resolve({ id: id, fixed: false }); }
  return getValues(tab, range).then(function (rows) {
    var hits = 0;
    rows.forEach(function (r) { if (r && String(r[0] || '') === id) { hits++; } });
    if (hits <= 1) { return { id: id, fixed: false }; }
    var next = nextIdIn(rows, prefix);
    return putCell(tab, 'A' + rowIndex, next).then(function () {
      return getValues(tab, range).then(function (rows2) {
        var mine = String(((rows2[rowIndex - 1] || [])[0]) || '');
        var count = 0;
        rows2.forEach(function (r) { if (r && String(r[0] || '') === next) { count++; } });
        if (mine !== next || count !== 1) {
          throw soft('الصف اتكتب بمعرّف مكرر (' + id + ')، وحاولت أصلحه لـ' + next +
            ' بس مش متأكد إنه اتصلح. افتح تاب ' + what + ' واتأكد قبل ما تعتمد عليه.');
        }
        return { id: next, fixed: true };
      });
    });
  });
}

function createTask(title, role, output, stamp, project) {
  var mark = stamp || nowStamp();
  var tasksTab = state.tasksTab || CONFIG.TASKS_TAB;
  return getValues(tasksTab, CONFIG.TASKS_RANGE).then(function (rows) {
    var body = rows.slice(1).filter(function (r) { return r && r[0]; });
    var last = body.length ? body[body.length - 1] : null;
    /* لو آخر صف هو نفسه اللي كنا بنكتبه (نفس البصمة)، يبقى اتكتب خلاص ومش بنكرره. */
    if (last && last[10] && String(last[10]).indexOf(mark) !== -1) {
      return { id: String(last[0]), dup: true };
    }
    var id = nextTaskId(rows);
    var row = [id, project || '', role, title, '', output, '', CONFIG.STATUS_NEW, 'عالية', '', 'أضيفت من التطبيق · ' + mark];
    /* اسم التاب لوحده في المسار، من غير !A:K: النقطتين اللي جوه النطاق بتتلخبط مع
       الـ:append اللي في آخر المسار. والتاب لوحده نطاق صالح وبيلاقي الجدول من أوله. */
    return appendRowLocated(tasksTab, row).then(function (loc) {
      return ensureUniqueId(tasksTab, CONFIG.TASKS_RANGE, id, loc.rowIndex, 'TSK', 'المهام').then(function (u) {
        var finalRow = (u.id === id) ? row : [u.id].concat(row.slice(1));
        return { id: u.id, dup: false, row: finalRow, rowIndex: loc.rowIndex, fixed: u.fixed };
      });
    });
  });
}

var TASK_FIELDS = ['معرّف المهمة', 'معرّف المشروع', 'الدور المسؤول', 'عنوان المهمة', 'المدخلات',
  'المخرج المطلوب', 'تاريخ الاستحقاق', 'الحالة', 'الأولوية', 'رابط المخرج', 'ملاحظات'];

/* مقارنة القيمة مش شكلها.
   جوجل بترجّع الخلية الرقمية معروضة بشكلها (مثال: «4٬000 ج.م» أو «100%») بينما التطبيق كتب 4000 أو 1.
   فبنوحّد الطرفين: أرقام عربية → إنجليزية، وشيل رموز العملة والنسبة وفواصل الآلاف والمسافات،
   ولو الطرفين بقوا أرقام خالصة نقارن القيمة رقميًا؛ غير كده نقارنة نص عادي. */
function canonValue(v) {
  var s = String(v === undefined || v === null ? '' : v).trim();
  s = s.replace(/[\u0660-\u0669]/g, function (d) { return String(d.charCodeAt(0) - 0x0660); })
       .replace(/[\u06F0-\u06F9]/g, function (d) { return String(d.charCodeAt(0) - 0x06F0); });
  var pct = /%/.test(s);
  var t = s
    .replace(/ج\.?\s*م\.?/g, '')
    .replace(/ر\.?\s*س\.?/g, '')
    .replace(/EGP|SAR|USD|EUR/gi, '')
    .replace(/[%\u066C\u066B,\u00A0\u2009\s]/g, function (c) { return c === '\u066B' ? '.' : ''; });
  if (/^-?\d+(\.\d+)?$/.test(t)) {
    /* خلية عليها تنسيق نسبة: «40%» معناها 0.4 مخزّنة، فبنقارنها بإنصاف. */
    return { num: pct ? (Number(t) / 100) : Number(t) };
  }
  return { text: s };
}

function sameValue(a, b) {
  var A = canonValue(a);
  var B = canonValue(b);
  if (A.num !== undefined && B.num !== undefined) { return A.num === B.num; }
  return A.text === B.text;
}

/* بيقرا الصف راجع ويقارن كل خانة كتبناها. أي فرق = فشل صريح، مش نجاح. */
function verifyFields(tab, range, id, row, labels, what) {
  return getValues(tab, range).then(function (rows) {
    var found = null;
    rows.forEach(function (r) { if (r && String(r[0] || '') === id) { found = r; } });
    if (!found) {
      throw soft('الصف اتبعت بس مش لاقيه في الشيت (' + id + '). افتح تاب ' + what + ' واتأكد قبل ما تعتمد عليه.');
    }
    var bad = [];
    for (var i = 0; i < row.length; i++) {
      var want = (row[i] === undefined || row[i] === null) ? '' : String(row[i]);
      var got = (found[i] === undefined || found[i] === null) ? '' : String(found[i]);
      if (!sameValue(want, got)) {
        bad.push((labels[i] || ('خانة ' + (i + 1))) + ': كتبت «' + want + '» واللي رجع «' + got + '»');
      }
    }
    if (bad.length) {
      throw soft('الصف اتكتب بـ' + id + ' بس مش مطابق في ' + bad.length + ' خانة — ' + bad.join(' · ') + '. مش هقول إنه نجح.');
    }
    return id;
  });
}

/* ---------- حلقة المهمة ---------- */

var NEXT_STATUS = {
  'جديدة': { to: 'قيد التنفيذ', label: 'ابدأ' },
  'قيد التنفيذ': { to: 'بانتظار مراجعة', label: 'للمراجعة' },
  'بانتظار مراجعة': { to: 'مكتملة', label: 'خلّصها' }
};

function soft(text) {
  var e = new Error('SOFT');
  e.soft = true;
  e.text = text;
  return e;
}

function setTaskMsg(text, isError) {
  var el = $('task-msg');
  if (!el) { return; }
  el.textContent = text;
  el.className = isError ? 'muted err' : 'muted';
}

function claimStamp() {
  var d = new Date();
  var p = function (n) { return String(n).padStart(2, '0'); };
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
    ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
}

/* معرّف ثابت للنسخة على الجهاز ده، بيتحفظ مرة واحدة. عشان حجزنا مايمنعناش إحنا. */
function deviceId() {
  var id = null;
  try { id = localStorage.getItem(CONFIG.KEY_DEVICE); } catch (e) { id = null; }
  if (id) { return id; }
  var alphabet = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  var s = '';
  for (var i = 0; i < 4; i++) {
    s += alphabet.charAt(Math.floor(Math.random() * alphabet.length));
  }
  id = 'جهاز-' + s;
  try { localStorage.setItem(CONFIG.KEY_DEVICE, id); } catch (e) { /* التخزين مقفول: المعرّف بيفضل في الذاكرة */ }
  return id;
}

/* معرّف الجهاز اللي كتب ختم الحجز، أو '' لو الختم من نسخة قديمة من غير معرّف. */
function claimDevice(text) {
  var parts = String(text || '').split('·');
  var last = parts.length ? parts[parts.length - 1].trim() : '';
  return /^جهاز-[0-9A-Z]{4}$/.test(last) ? last : '';
}

/* عمر ختم الحجز بالمللي ثانية، ولا null لو الخانة فاضية أو مش ختم. */
function claimAge(text) {
  var m = String(text || '').match(/(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) { return null; }
  var d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
  return Date.now() - d.getTime();
}

/* كتابة خلية واحدة بس. النطاق من غير نقطتين عشان مايتلخبطش مع :append. */
function putCell(tab, cell, value) {
  return api('/' + state.fileId + '/values/' + encodeURIComponent(tab + '!' + cell) + '?valueInputOption=RAW', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ values: [[value]] })
  });
}

/* كتابة صف كامل في نطاق واحد (بيستخدمها تعديل بيانات العميل: من B لـL، والمعرّف في A ما بيتلمسش). */
function writeRow(tab, range, values) {
  return api('/' + state.fileId + '/values/' + encodeURIComponent(tab + '!' + range) + '?valueInputOption=RAW', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ values: [values] })
  });
}

function readCell(tab, cell) {
  return getValues(tab, cell).then(function (rows) {
    return (rows && rows[0] && rows[0][0] !== undefined) ? String(rows[0][0]) : '';
  });
}

function logRow(entityType, entityId, action, detail) {
  var row = [nowStamp(), entityType, entityId, action, 'أحمد (تطبيق الموبايل)', detail, ''];
  return api('/' + state.fileId + '/values/' + encodeURIComponent(state.logTab) + ':append?valueInputOption=RAW', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ values: [row] })
  });
}

/* وصف سطر «إنشاء مهمة» في السجل — نفس شكل سطور إنشاء المهام الموجودة. */
function taskCreatedDetail(job) {
  var parts = [];
  parts.push(job.project ? ('مهمة جديدة في ' + job.project) : 'مهمة جديدة من غير مشروع');
  if (job.role) { parts.push('الدور: ' + job.role); }
  if (job.title) { parts.push('«' + job.title + '»'); }
  if (job.out) { parts.push('المخرج المطلوب: ' + job.out); }
  return parts.join(' · ');
}

function logMove(taskId, from, to) {
  return logRow('مهمة', taskId, 'تغيير حالة', 'من «' + from + '» إلى «' + to + '»');
}

/* تحريك مهمة خطوة واحدة: قراءة حديثة ← حجز ← تأكيد الحجز ← كتابة الحالة ← تأكيدها ← سطر في السجل. */
function moveTask(rowIndex, expected, to, btn) {
  if (state.busy) { return; }
  var tab = state.tasksTab || CONFIG.TASKS_TAB;
  var claim = CONFIG.CLAIM_PREFIX + claimStamp() + ' · ' + deviceId();
  var statusCell = CONFIG.STATUS_COL + rowIndex;
  var claimCell = CONFIG.CLAIM_COL + rowIndex;
  var taskId = '';
  state.busy = true;
  state.writing = true;
  showRenew(false);
  if (btn) { btn.disabled = true; }
  setTaskMsg('بيتحوّل…', false);

  function run() {
    if (!state.logTab) {
      throw soft('تاب «سجل-النشاط» مش موجود في الملف، ومش باغيّر حالة من غير ما تتسجل. مفيش أي تغيير.');
    }
    return getValues(tab, CONFIG.TASKS_RANGE).then(function (rows) {
      var row = rows[rowIndex - 1] || [];
      taskId = String(row[0] || '');
      var now = String(row[7] || '');
      if (!sameValue(now, expected)) {
        throw soft('الحالة اتغيّرت قبل ما أكتب: بقت «' + (now || 'فاضية') + '» مش «' + expected + '». مفيش أي تغيير، وعملت تحديث للشاشة.');
      }
      var held = String(row[11] || '');
      var age = claimAge(held);
      var by = claimDevice(held);
      /* حجز من جهاز تاني حديث = يرفض. حجز من الجهاز ده نفسه = مايمنعش. */
      if (by && by !== deviceId() && age !== null && age >= 0 && age < 120000) {
        throw soft('حد تاني بيعدّل المهمة دي دلوقتي (حجز من ' + by + ' قبل ' + Math.max(1, Math.round(age / 1000)) + ' ثانية). مفيش أي تغيير.');
      }
      return putCell(tab, claimCell, claim);
    }).then(function () {
      return readCell(tab, claimCell).then(function (got) {
        if (got !== claim) {
          throw soft('الحجز ماتأكدش — حد تاني حجز الصف في نفس اللحظة. الحالة ماتغيّرتش.');
        }
        return putCell(tab, statusCell, to);
      });
    }).then(function () {
      /* بنقرا الحالة والختم مع بعض: لو الختم اتغير، يبقى حد تاني اشتغل بعدنا. */
      return getValues(tab, statusCell + ':' + claimCell).then(function (r) {
        var line = (r && r[0]) || [];
        var got = (line[0] === undefined || line[0] === null) ? '' : String(line[0]);
        var heldNow = (line[4] === undefined || line[4] === null) ? '' : String(line[4]);
        if (got !== to) {
          throw soft('كتبت «' + to + '» بس الشيت رجّع «' + (got || 'فاضي') + '». مش متأكد إنها اتسجلت — افتح الشيت واتأكد.');
        }
        if (heldNow !== claim) {
          throw soft('الحالة اتكتبت «' + to + '»، بس حد تاني حجز الصف بعدك — يعني ممكن يكون غيّرها. افتح الشيت وبص على الحالة الحالية.');
        }
        return logMove(taskId, expected, to).catch(function (e) {
          if (e && e.soft) { throw e; }
          throw soft('الحالة بقت «' + to + '» فعلًا، بس السطر ماتسجلش في سجل-النشاط: ' +
            ((e && (e.detail || e.reason)) || 'خطأ غير معروف') + '.');
        });
      });
    });
  }

  ensureToken()
    .then(function () { return withAuth(run); })
    .then(function () { setTaskMsg('اتغيّرت: ' + taskId + ' ← «' + to + '»', false); state.selfMoved[taskId] = Date.now(); })
    .catch(function (err) {
      if (err && err.soft) { setTaskMsg(err.text, true); return; }
      var info = explainWrite(err);
      setTaskMsg(info.text, true);
      if (info.needAuth) { showRenew(true); }
      if (info.fileGone) { onFileLost(info.text); }
    })
    .then(function () {
      state.busy = false;
      state.writing = false;
      if (btn) { btn.disabled = false; }
      return loadData().catch(function () {});
    });
}

function setApprMsg(text, isError) {
  var el2 = $('appr-msg');
  if (!el2) { return; }
  el2.textContent = text;
  el2.className = isError ? 'muted err' : 'muted';
}

function newNode(tag, cls, text) {
  var e = document.createElement(tag);
  if (cls) { e.className = cls; }
  if (text !== undefined && text !== null) { e.textContent = text; }
  return e;
}

/* الموافقات: القرار هنا سجل لقراره، مش تنفيذ. */
function renderApprovals(rows) {
  var box = $('approvals');
  if (!box) { return; }
  box.textContent = '';
  var body = [];
  rows.forEach(function (r, i) {
    if (i === 0 || !r || !r[0]) { return; }
    body.push({ row: r, index: i + 1 });
  });
  var pending = body.filter(function (x) { return String(x.row[8] || '') === CONFIG.DECISION_PENDING; });
  var decided = body.filter(function (x) { return String(x.row[8] || '') !== CONFIG.DECISION_PENDING; });
  var countEl = $('appr-count');
  if (countEl) {
    countEl.textContent = pending.length ? (pending.length + ' بانتظار قرارك') : 'مفيش موافقات بانتظار قرارك';
  }

  pending.forEach(function (item) {
    var r = item.row;
    var card = newNode('div', 'appr');
    var top = newNode('div', 'top');
    top.appendChild(newNode('span', 'id', String(r[0] || '')));
    if (r[2]) { top.appendChild(newNode('span', 'type', String(r[2]))); }
    card.appendChild(top);
    card.appendChild(newNode('p', 'desc', String(r[3] || '')));
    var apl = projectLabel(r[1]);
    card.appendChild(newNode('p', 'risk', 'المشروع: ' + apl.text));
    if (r[4]) { card.appendChild(newNode('p', 'risk', 'المخاطر: ' + String(r[4]))); }
    var cost = (r[5] === '' || r[5] === undefined || r[5] === null) ? '0' : String(r[5]);
    card.appendChild(newNode('p', 'cost', 'التكلفة التقديرية: ' + cost + ' ج.م'));

    var condWrap = newNode('label', 'cond-wrap', 'الشرط (لو «معتمدة بشروط»)');
    var cond = document.createElement('input');
    cond.type = 'text';
    cond.className = 'cond-input';
    cond.maxLength = 200;
    cond.placeholder = 'مثال: بعد موافقة العميل كتابةً';
    condWrap.appendChild(cond);
    card.appendChild(condWrap);

    var acts = newNode('div', 'acts');
    [['معتمدة', 'ok'], ['معتمدة بشروط', 'cond'], ['مرفوضة', 'no']].forEach(function (pair) {
      var b = newNode('button', pair[1], pair[0]);
      b.type = 'button';
      b.addEventListener('click', function () {
        decideApproval(item.index, CONFIG.DECISION_PENDING, pair[0], cond.value.trim(), b);
      });
      acts.appendChild(b);
    });
    card.appendChild(acts);
    box.appendChild(card);
  });

  decided.slice(-5).reverse().forEach(function (item) {
    var r = item.row;
    var card = newNode('div', 'appr decided');
    var top = newNode('div', 'top');
    top.appendChild(newNode('span', 'id', String(r[0] || '')));
    top.appendChild(newNode('span', 'badge', String(r[8] || '')));
    card.appendChild(top);
    card.appendChild(newNode('p', 'desc', String(r[3] || '')));
    if (r[9]) { card.appendChild(newNode('p', 'decision', 'قرار المدير العام: «' + String(r[9]) + '»')); }
    box.appendChild(card);
  });

  if (!pending.length && !decided.length) {
    box.appendChild(newNode('p', 'muted', 'مفيش موافقات في التاب.'));
  }
}

/* لو المستخدم بيكتب الشرط، التحديث التلقائي مايمسحش اللي كتبه. */
function renderApprovalsSafe(rows) {
  var box = $('approvals');
  if (box && box.contains(document.activeElement)) { return; }
  renderApprovals(rows);
}

/* قرار على موافقة: قراءة حديثة ← حجز في خانة القرار ← تأكيد ← كتابة حالة القرار ← تأكيد ← نص القرار ← تأكيد ← سطر في السجل. */
function decideApproval(rowIndex, expected, decision, condition, btn) {
  if (state.busy) { return; }
  var tab = state.apprTab;
  if (!tab) { setApprMsg('تاب الموافقات مش موجود في الملف.', true); return; }
  if (!state.logTab) { setApprMsg('تاب «سجل-النشاط» مش موجود، ومش باسجل قرار من غير ما يتكتب. مفيش أي تغيير.', true); return; }
  if (decision === 'معتمدة بشروط' && !condition) {
    setApprMsg('اكتب الشرط الأول في خانة الشرط، وبعدها اضغط «معتمدة بشروط».', true);
    return;
  }
  var stamp = claimStamp();
  var claim = CONFIG.CLAIM_PREFIX + stamp + ' · ' + deviceId();
  var statusCell = CONFIG.APPROVAL_STATUS_COL + rowIndex;
  var decisionCell = CONFIG.APPROVAL_DECISION_COL + rowIndex;
  var finalText = decision + (condition ? ' — الشرط: ' + condition : '') + ' — أحمد من التطبيق، ' + stamp;
  var apprId = '';
  var previousDecision = '';
  var claimed = false;
  var statusWritten = false;
  state.busy = true;
  state.writing = true;
  showRenew(false);
  if (btn) { btn.disabled = true; }
  setApprMsg('بيسجل القرار…', false);

  function run() {
    return getValues(tab, CONFIG.APPROVALS_RANGE).then(function (rows) {
      var row = rows[rowIndex - 1] || [];
      apprId = String(row[0] || '');
      previousDecision = String(row[9] || '');
      var now = String(row[8] || '');
      if (!sameValue(now, expected)) {
        throw soft('حالة الموافقة اتغيّرت قبل ما أكتب: بقت «' + (now || 'فاضية') + '» مش «' + expected + '». مفيش أي تغيير.');
      }
      var by = claimDevice(previousDecision);
      var age = claimAge(previousDecision);
      if (by && by !== deviceId() && age !== null && age >= 0 && age < 120000) {
        throw soft('حد تاني بيعالج الموافقة دي دلوقتي (حجز من ' + by + '). مفيش أي تغيير.');
      }
      return putCell(tab, decisionCell, claim).then(function () { claimed = true; });
    }).then(function () {
      return readCell(tab, decisionCell).then(function (got) {
        if (got !== claim) {
          throw soft('الحجز ماتأكدش — حد تاني حجز نفس الخانة. مفيش أي قرار اتسجل.');
        }
        return putCell(tab, statusCell, decision).then(function () { statusWritten = true; });
      });
    }).then(function () {
      return getValues(tab, statusCell + ':' + decisionCell).then(function (r) {
        var line = (r && r[0]) || [];
        var got = (line[0] === undefined || line[0] === null) ? '' : String(line[0]);
        var heldNow = (line[1] === undefined || line[1] === null) ? '' : String(line[1]);
        if (got !== decision) {
          throw soft('كتبت «' + decision + '» بس الشيت رجّع «' + (got || 'فاضي') + '». مش متأكد إنها اتسجلت — افتح الشيت واتأكد.');
        }
        if (heldNow !== claim) {
          throw soft('حالة القرار اتكتبت «' + decision + '»، بس حد تاني حجز الخانة بعدك. افتح الشيت وبص على اللي فيها.');
        }
        return putCell(tab, decisionCell, finalText);
      });
    }).then(function () {
      return readCell(tab, decisionCell).then(function (got) {
        if (got !== finalText) {
          throw soft('حالة القرار اتسجلت «' + decision + '»، بس نص القرار ماتأكدش. افتح الشيت وبص على خانتي القرار.');
        }
        return logRow('موافقة', apprId, 'قرار',
          'من «' + expected + '» إلى «' + decision + '»' + (condition ? ' — الشرط: ' + condition : '')).catch(function (e) {
          if (e && e.soft) { throw e; }
          throw soft('القرار «' + decision + '» اتسجل فعلًا، بس السطر ماتسجلش في سجل-النشاط: ' +
            ((e && (e.detail || e.reason)) || 'خطأ غير معروف') + '.');
        });
      });
    });
  }

  ensureToken()
    .then(function () { return withAuth(run); })
    .then(function () {
      setApprMsg('اتسجل قرار ' + apprId + ': «' + decision + '». ده سجل قرار — مفيش أي تنفيذ.', false);
    })
    .catch(function (err) {
      var chain = Promise.resolve();
      if (claimed && !statusWritten) {
        /* نرجّع خانة القرار للي كانت عليه، عشان الخانة ماتفضلش فيها آثار محاولة فاشلة. */
        chain = putCell(tab, decisionCell, previousDecision).catch(function () {
          setApprMsg('الخانة J ممكن يكون فيها أثر حجز — افتح الشيت وامسحه.', true);
        });
      }
      return chain.then(function () {
        if (err && err.soft) { setApprMsg(err.text, true); return; }
        var info = explainWrite(err);
        setApprMsg(info.text, true);
        if (info.needAuth) { showRenew(true); }
        if (info.fileGone) { onFileLost(info.text); }
      });
    })
    .then(function () {
      state.busy = false;
      state.writing = false;
      if (btn) { btn.disabled = false; }
      return loadData().catch(function () {});
    });
}

/* ---------- إشعارات ---------- */

function loadSnapshot() {
  try {
    var s = localStorage.getItem(CONFIG.KEY_SNAP);
    if (s) { state.snapshot = JSON.parse(s); }
  } catch (e) { state.snapshot = null; }
}

function notifySupport() {
  return ('Notification' in window) && ('serviceWorker' in navigator);
}

function selfMoved(id) {
  var ts = state.selfMoved[id];
  return !!ts && (Date.now() - ts) < 120000;
}

function renderNotifyState() {
  var btn = $('btn-notify');
  var msg = $('notify-msg');
  if (!btn || !msg) { return; }
  if (!notifySupport()) {
    btn.hidden = true;
    msg.textContent = 'المتصفح ده مابيدعمش إشعارات النظام. التنبيه جوّا التطبيق شغال طول ما هو مفتوح.';
    return;
  }
  if (Notification.permission === 'granted') {
    btn.hidden = true;
    msg.textContent = 'الإشعارات مفعّلة على الجهاز ده.';
  } else if (Notification.permission === 'denied') {
    btn.hidden = true;
    msg.textContent = 'المتصفح رافض الإشعارات. تقدر تسمح بيها من إعدادات الموقع في المتصفح.';
  } else {
    btn.hidden = false;
    msg.textContent = 'لسه مسمحتش بالإشعارات.';
  }
}

function askNotify() {
  if (!notifySupport()) { renderNotifyState(); return; }
  Notification.requestPermission().then(function (p) {
    renderNotifyState();
    if (p === 'granted') { systemNotify('وكالة', 'الإشعارات شغالة. هتوصلك هنا وقت ما يحصل جديد.'); }
  }).catch(function () { renderNotifyState(); });
}

function systemNotify(title, body) {
  if (!notifySupport() || Notification.permission !== 'granted') { return; }
  navigator.serviceWorker.getRegistration().then(function (reg) {
    if (reg && reg.showNotification) {
      reg.showNotification(title, {
        body: body, lang: 'ar', dir: 'rtl',
        icon: './icon-192.png', badge: './icon-192.png',
        tag: 'agency-' + Date.now()
      });
    }
  }).catch(function () {});
}

function showAlert(msgs) {
  var el = $('alert');
  if (!el) { return; }
  el.textContent = '';
  msgs.forEach(function (m) { el.appendChild(newNode('div', 'alert-line', m)); });
  var b = newNode('button', 'link', 'تم');
  b.type = 'button';
  b.addEventListener('click', function () { el.hidden = true; });
  el.appendChild(b);
  el.hidden = false;
}

function computeSnapshot(taskRows, apprRows) {
  var appr = [], rev = [];
  (apprRows || []).forEach(function (r, i) {
    if (i === 0 || !r || !r[0]) { return; }
    if (String(r[8] || '') === CONFIG.DECISION_PENDING) {
      appr.push({ id: String(r[0]), label: [String(r[0]), String(r[2] || ''), String(r[3] || '')].join(' — ') });
    }
  });
  (taskRows || []).forEach(function (r, i) {
    if (i === 0 || !r || !r[0]) { return; }
    if (String(r[7] || '') === 'بانتظار مراجعة') {
      rev.push({ id: String(r[0]), label: [String(r[0]), String(r[3] || '')].join(' — ') });
    }
  });
  return { appr: appr, rev: rev };
}

/* بيقارن باللي شافه قبل كده ويعلن الجديد بس. أول تحميل بيسجل من غير إشعارات. */
function announce(snap) {
  var prev = state.snapshot;
  state.snapshot = {
    appr: snap.appr.map(function (x) { return x.id; }),
    rev: snap.rev.map(function (x) { return x.id; })
  };
  try { localStorage.setItem(CONFIG.KEY_SNAP, JSON.stringify(state.snapshot)); } catch (e) {}
  updateBadge(snap.appr.length + snap.rev.length);
  if (!prev || !prev.appr || !prev.rev) { return; }
  var msgs = [];
  snap.appr.forEach(function (x) {
    if (prev.appr.indexOf(x.id) === -1 && !selfMoved(x.id)) { msgs.push('موافقة بانتظار قرارك: ' + x.label); }
  });
  snap.rev.forEach(function (x) {
    if (prev.rev.indexOf(x.id) === -1 && !selfMoved(x.id)) { msgs.push('مهمة وصلت للمراجعة: ' + x.label); }
  });
  if (!msgs.length) { return; }
  showAlert(msgs);
  msgs.forEach(function (m) { systemNotify('وكالة', m); });
}

function updateBadge(n) {
  if (navigator.setAppBadge) {
    navigator.setAppBadge(n).catch(function () {});
  } else if (navigator.clearAppBadge && !n) {
    navigator.clearAppBadge().catch(function () {});
  }
}

function setTypesMsg(text, isError) {
  var el2 = $('a-type-msg');
  if (!el2) { return; }
  el2.textContent = text || '';
  el2.className = isError ? 'muted err' : 'muted';
  el2.hidden = !text;
}

/* بيعمر قايمة النوع. لو فشل أي حاجة، بيفضل عندنا القايمة المحلية فالخانة ماتفضلش فاضية أبدًا. */
function fillTypes() {
  var sel = $('a-type');
  if (!sel) { return; }
  var fromReadme = !!(state.types && state.types.length);
  var types = fromReadme ? state.types : APPROVAL_TYPES_FALLBACK;
  var current = sel.value;
  sel.textContent = '';
  types.forEach(function (t) {
    var o = document.createElement('option');
    o.textContent = t;
    sel.appendChild(o);
  });
  if (current && types.indexOf(current) !== -1) { sel.value = current; }
  if (!sel.options || !sel.options.length) {
    setTypesMsg('قايمة النوع ماجاتش خالص. اقفل الصفحة وافتحها، ولو فضلت فاضية ابعتلي صورة.', true);
  } else if (fromReadme) {
    setTypesMsg('القايمة مقروءة من تاب اقرأني.', false);
  } else {
    setTypesMsg('القايمة دي من التطبيق (نشر، إنفاق، تسعير، عقد، تواصل) — تاب اقرأني مفيهوش سطر «أنواع الموافقة».', false);
  }
}

/* بيحاول يقرا قاموس الأنواع من اقرأني. لو مفيش سطر، بيرجع null. */
function readTypesFromReadme() {
  var tab = state.readmeTab;
  if (!tab) { return Promise.resolve(null); }
  return getValues(tab, 'A1:C60').catch(function () { return null; }).then(function (rows) {
    if (!rows) { return null; }
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i] || [];
      if (String(r[0] || '').trim() === CONFIG.APPROVALS_DICT_KEY) {
        var list = String(r[1] || '').split(/[،,]/).map(function (s) { return s.trim(); }).filter(Boolean);
        if (list.length) { return list; }
      }
    }
    return null;
  });
}

function ensureTypes() {
  if (state.typesLoaded) { return Promise.resolve(); }
  state.typesLoaded = true;
  return readTypesFromReadme().then(function (list) {
    if (list && list.length) { state.types = list; }
    fillTypes();
  }).catch(function () { fillTypes(); });
}

/* ---------- طلب موافقة جديد ---------- */

function todayISO() {
  var d = new Date();
  var p = function (n) { return String(n).padStart(2, '0'); };
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

function nextApprovalId(rows) {
  var max = 0;
  rows.forEach(function (r) {
    var m = (r && r[0]) ? String(r[0]).match(/^APR-(\d+)$/) : null;
    if (m) { max = Math.max(max, parseInt(m[1], 10)); }
  });
  return 'APR-' + String(max + 1).padStart(3, '0');
}

function createApproval(job) {
  var tab = state.apprTab;
  return getValues(tab, CONFIG.APPROVALS_RANGE).then(function (rows) {
    var body = rows.slice(1).filter(function (r) { return r && r[0]; });
    var last = body.length ? body[body.length - 1] : null;
    /* منع التكرار: نفس الوصف والنوع واليوم ولسه بانتظار القرار → يبقى هو نفسه. */
    if (last && String(last[3] || '') === job.desc && String(last[2] || '') === job.type &&
        String(last[8] || '') === CONFIG.DECISION_PENDING && String(last[7] || '') === job.date) {
      return { id: String(last[0]), dup: true };
    }
    var id = nextApprovalId(rows);
    var row = [id, job.project || '', job.type, job.desc, job.risk || '', job.cost || 0,
      'أحمد (تطبيق الموبايل)', job.date, CONFIG.DECISION_PENDING, ''];
    return appendRowLocated(tab, row).then(function (loc) {
      return ensureUniqueId(tab, CONFIG.APPROVALS_RANGE, id, loc.rowIndex, 'APR', 'الموافقات')
        .then(function (u) { return { id: u.id, dup: false, fixed: u.fixed }; });
    });
  });
}

function verifyCreatedApproval(id, desc) {
  return getValues(state.apprTab, CONFIG.APPROVALS_RANGE).then(function (rows) {
    var found = null;
    rows.forEach(function (r, i) { if (r && String(r[0] || '') === id) { found = { row: r, index: i + 1 }; } });
    if (!found) {
      throw soft('الطلب اتبعت بس مش لاقيه في الشيت. افتح تاب الموافقات واتأكد قبل ما تعتمد عليه.');
    }
    if (!sameValue(found.row[3], desc)) {
      throw soft('الطلب موجود بـ' + id + ' بس الوصف اللي في الشيت مش زي اللي كتبته. افتح الشيت واتأكد.');
    }
    if (!sameValue(found.row[8], CONFIG.DECISION_PENDING)) {
      throw soft('الطلب اتسجل بـ' + id + ' بس حالته «' + (found.row[8] || 'فاضية') + '» مش «بانتظار القرار».');
    }
    return id;
  });
}

function submitApproval(e) {
  e.preventDefault();
  if (state.busy) { return; }
  var desc = $('a-desc').value.trim();
  if (!desc) {
    setApprMsg('الوصف مطلوب — اكتب إيه اللي محتاج موافقة عليه.', true);
    return;
  }
  var costRaw = String($('a-cost').value || '').trim();
  var cost = costRaw === '' ? 0 : Number(costRaw);
  if (isNaN(cost) || cost < 0) {
    setApprMsg('التكلفة لازم تكون رقم ٠ أو أكتر.', true);
    return;
  }
  var job = {
    type: $('a-type').value,
    desc: desc,
    risk: $('a-risk').value.trim(),
    cost: cost,
    project: $('a-project').value.trim(),
    date: todayISO()
  };
  state.busy = true;
  state.writing = true;
  showRenew(false);
  setApprMsg('بيبعت الطلب…', false);

  function run() {
    if (!state.logTab) {
      throw soft('تاب «سجل-النشاط» مش موجود، ومش باسجل طلب من غير ما يتكتب. مفيش أي تغيير.');
    }
    return createApproval(job).then(function (res) {
      if (res.dup) { return res; }
      return verifyCreatedApproval(res.id, job.desc).then(function () { return res; });
    }).then(function (res) {
      if (res.dup) { return res; }
      return logRow('موافقة', res.id, 'طلب',
        'طلب جديد من التطبيق — ' + job.type + ': ' + job.desc +
        (job.cost ? ' — التكلفة التقديرية: ' + job.cost + ' ج.م' : '')).then(function () { return res; })
        .catch(function (er) {
          if (er && er.soft) { throw er; }
          throw soft('الطلب اتسجل بـ' + res.id + ' فعلًا، بس السطر ماتسجلش في سجل-النشاط: ' +
            ((er && (er.detail || er.reason)) || 'خطأ غير معروف') + '.');
        });
    });
  }

  ensureToken()
    .then(function () { return withAuth(run); })
    .then(function (res) {
      state.selfMoved[res.id] = Date.now();
      $('appr-form').reset();
      setApprMsg(res.dup
        ? ('الطلب ده كان اتسجل خلاص: ' + res.id + ' — مش هيتكرر.')
        : ('اتسجل طلب الموافقة: ' + res.id + ' — حالته «بانتظار القرار». ده طلب، مش قرار ولا تنفيذ.' + (res.fixed ? ' (اتصلح معرّف كان مكرر)' : '')), false);
    })
    .catch(function (err) {
      if (err && err.soft) { setApprMsg(err.text, true); return; }
      var info = explainWrite(err);
      setApprMsg(info.text, true);
      if (info.needAuth) { showRenew(true); }
      if (info.fileGone) { onFileLost(info.text); }
    })
    .then(function () {
      state.busy = false;
      state.writing = false;
      return loadData().catch(function () {});
    });
}

/* ---------- عميل ومشروع جديدين ---------- */

function nextIdIn(rows, prefix) {
  var max = 0;
  var re = new RegExp('^' + prefix + '-(\\d+)$');
  rows.forEach(function (r) {
    var m = (r && r[0]) ? String(r[0]).match(re) : null;
    if (m) { max = Math.max(max, parseInt(m[1], 10)); }
  });
  return prefix + '-' + String(max + 1).padStart(3, '0');
}

function verifyRow(tab, range, id, nameIndex, name) {
  return getValues(tab, range).then(function (rows) {
    var found = null;
    rows.forEach(function (r) { if (r && String(r[0] || '') === id) { found = r; } });
    if (!found) {
      throw soft('الصف اتبعت بس مش لاقيه في الشيت (' + id + '). افتح التاب واتأكد قبل ما تعتمد عليه.');
    }
    if (name && !sameValue(found[nameIndex], name)) {
      throw soft('الصف موجود بـ' + id + ' بس الاسم اللي في الشيت مش زي اللي كتبته. افتح الشيت واتأكد.');
    }
    return id;
  });
}

function createClient(job) {
  var tab = state.clientsTab;
  return getValues(tab, CONFIG.CLIENTS_RANGE).then(function (rows) {
    var body = rows.slice(1).filter(function (r) { return r && r[0]; });
    var last = body.length ? body[body.length - 1] : null;
    if (last && String(last[1] || '') === job.name && String(last[10] || '') === job.date) {
      return { id: String(last[0]), dup: true };
    }
    var id = nextIdIn(rows, 'CLI');
    var row = [id, job.name, job.activity, job.city, job.source, job.owner,
      job.status, job.contract, job.fee, job.cycle, job.date, job.notes,
      job.phone || '', job.email || ''];
    return appendRowLocated(tab, row).then(function (loc) {
      return ensureUniqueId(tab, CONFIG.CLIENTS_RANGE, id, loc.rowIndex, 'CLI', 'العملاء')
        .then(function (u) { return { id: u.id, dup: false, fixed: u.fixed }; });
    });
  });
}

function createProject(job) {
  var tab = state.projectsTab;
  function appendWithId(rows) {
    var body = rows.slice(1).filter(function (r) { return r && r[0]; });
    var last = body.length ? body[body.length - 1] : null;
    if (last && String(last[1] || '') === job.name && String(last[5] || '') === job.start) {
      return { id: String(last[0]), dup: true };
    }
    var id = nextIdIn(rows, 'PRJ');
    var row = [id, job.name, job.client, job.type, job.owner, job.start, job.due,
      job.state, 0, job.budget, 0, ''];
    return appendRowLocated(tab, row).then(function (loc) {
      return ensureUniqueId(tab, CONFIG.PROJECTS_RANGE, id, loc.rowIndex, 'PRJ', 'المشروعات')
        .then(function (u) { return { id: u.id, dup: false, fixed: u.fixed }; });
    });
  }
  if (!job.client) {
    return getValues(tab, CONFIG.PROJECTS_RANGE).then(appendWithId);
  }
  if (!state.clientsTab) {
    return Promise.reject(soft('تاب «العملاء» مش موجود في الملف، فمش هقدر أتأكد من معرّف العميل.'));
  }
  return getValues(state.clientsTab, CONFIG.CLIENTS_RANGE).then(function (cl) {
    var ids = cl.slice(1).filter(function (r) { return r && r[0]; }).map(function (r) { return String(r[0]); });
    if (ids.indexOf(job.client) === -1) {
      throw soft('مفيش عميل بالمعرّف «' + job.client + '». المعرّفات الموجودة: ' + (ids.slice(0, 8).join('، ') || 'مفيش') + '.');
    }
    return getValues(tab, CONFIG.PROJECTS_RANGE).then(appendWithId);
  });
}

/* مسار مشترك: إنشاء صف جديد + تأكيد بالقراءة + سطر في السجل. */
function createRowFlow(cfg) {
  if (state.busy) { return; }
  var job = cfg.build();
  if (job.error) { cfg.msg(job.error, true); return; }
  state.busy = true;
  state.writing = true;
  showRenew(false);
  cfg.msg('بيتسجل…', false);

  function run() {
    if (!state.logTab) {
      throw soft('تاب «سجل-النشاط» مش موجود، ومش باسجل من غير ما يتكتب. مفيش أي تغيير.');
    }
    return cfg.create(job).then(function (res) {
      if (res.dup) { return res; }
      return verifyRow(cfg.tab(), cfg.range, res.id, 1, job.name).then(function () { return res; });
    }).then(function (res) {
      if (res.dup) { return res; }
      return logRow(cfg.logType, res.id, 'إنشاء', cfg.detail(job)).then(function () { return res; })
        .catch(function (er) {
          if (er && er.soft) { throw er; }
          throw soft('اتسجل بـ' + res.id + ' فعلًا، بس السطر ماتسجلش في سجل-النشاط: ' +
            ((er && (er.detail || er.reason)) || 'خطأ غير معروف') + '.');
        });
    });
  }

  ensureToken()
    .then(function () { return withAuth(run); })
    .then(function (res) {
      cfg.done();
      cfg.msg(res.dup
        ? ('ده كان اتسجل خلاص: ' + res.id + ' — مش هيتكرر.')
        : ('اتسجل: ' + res.id + ' — ' + job.name + (res.fixed ? ' (اتصلح معرّف كان مكرر)' : '')), false);
    })
    .catch(function (err) {
      if (err && err.soft) { cfg.msg(err.text, true); return; }
      var info = explainWrite(err);
      cfg.msg(info.text, true);
      if (info.needAuth) { showRenew(true); }
      if (info.fileGone) { onFileLost(info.text); }
    })
    .then(function () {
      state.busy = false;
      state.writing = false;
      return loadData().catch(function () {});
    });
}

function submitClient(e) {
  e.preventDefault();
  createRowFlow({
    tab: function () { return state.clientsTab; },
    range: CONFIG.CLIENTS_RANGE,
    logType: 'عميل',
    msg: function (t, isErr) { setMsgEl('c-msg', t, isErr); },
    build: function () {
      var name = $('c-name').value.trim();
      if (!name) { return { error: 'اسم العميل مطلوب.' }; }
      var fee = numOr0($('c-fee').value);
      if (fee === null) { return { error: 'قيمة الاشتراك لازم تكون رقم ٠ أو أكتر.' }; }
      return {
        name: name,
        activity: $('c-activity').value.trim(),
        city: $('c-city').value.trim(),
        source: $('c-source').value.trim(),
        owner: $('c-owner').value.trim(),
        status: $('c-status').value.trim(),
        contract: $('c-contract').value.trim(),
        fee: fee,
        cycle: $('c-cycle').value.trim(),
        date: todayISO(),
        notes: $('c-notes').value.trim(),
        phone: $('c-phone') ? $('c-phone').value.trim() : '',
        email: $('c-email') ? $('c-email').value.trim() : ''
      };
    },
    create: createClient,
    detail: function (j) { return 'عميل جديد من التطبيق — ' + j.name + (j.city ? ' — ' + j.city : ''); },
    done: function () { $('cli-form').reset(); $('c-owner').value = 'مدير الوكالة'; }
  });
}

function submitProject(e) {
  e.preventDefault();
  createRowFlow({
    tab: function () { return state.projectsTab; },
    range: CONFIG.PROJECTS_RANGE,
    logType: 'مشروع',
    msg: function (t, isErr) { setMsgEl('p-msg', t, isErr); },
    build: function () {
      var name = $('p-name').value.trim();
      if (!name) { return { error: 'اسم المشروع مطلوب.' }; }
      var budget = numOr0($('p-budget').value);
      if (budget === null) { return { error: 'الميزانية لازم تكون رقم ٠ أو أكتر.' }; }
      return {
        name: name,
        client: $('p-client').value.trim(),
        type: $('p-type').value.trim(),
        owner: $('p-owner').value.trim(),
        start: $('p-start').value || todayISO(),
        due: $('p-due').value,
        state: $('p-state').value,
        budget: budget
      };
    },
    create: createProject,
    detail: function (j) { return 'مشروع جديد من التطبيق — ' + j.name + (j.client ? ' — العميل ' + j.client : ''); },
    done: function () { $('proj-form').reset(); $('p-owner').value = 'مدير الوكالة'; $('p-start').value = todayISO(); fillStates(); }
  });
}

function numOr0(raw) {
  var s = String(raw || '').trim();
  if (s === '') { return 0; }
  var n = Number(s);
  return (isNaN(n) || n < 0) ? null : n;
}

function setMsgEl(id, text, isError) {
  var el2 = $(id);
  if (!el2) { return; }
  el2.textContent = text;
  el2.className = isError ? 'muted err' : 'muted';
}

function fillStates() {
  var sel = $('p-state');
  if (!sel) { return; }
  var cur = sel.value;
  sel.textContent = '';
  PROJECT_STATES.forEach(function (s) {
    var o = document.createElement('option');
    o.textContent = s;
    sel.appendChild(o);
  });
  sel.value = (cur && PROJECT_STATES.indexOf(cur) !== -1) ? cur : 'مسودة';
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
    return getSheetTitles().then(function (titles) {
      var got = resolveTabs();
      var missing = [];
      if (!got.dash) { missing.push(CONFIG.DASH_TAB); }
      if (!got.tasks) { missing.push(CONFIG.TASKS_TAB); }
      if (missing.length) {
        show('board', false);
        show('pick', true);
        setState('الملف مش مطابق');
        banner('الملف اللي اخترته («' + (state.fileTitle || 'بدون اسم') + '») مفيهوش تاب ' +
          missing.map(function (m) { return '«' + m + '»'; }).join(' و') +
          '. التابات اللي فيه: ' + (titles.join('، ') || 'مفيش') + '. اختار جدول الوكالة الصح.', true);
        return;
      }
      show('board', true);
      showView('board');
      ensureTypes();
      return loadData().catch(fail);
    });
  }).catch(fail);
}

function boot() {
  loadStoredFile();
  loadSnapshot();
  renderNotifyState();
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
  var htmlV = (document.body && document.body.getAttribute) ? document.body.getAttribute('data-v') : null;
  if (htmlV && htmlV !== APP_V) {
    showAlert(['النسخة اللي اشتغلت في الصفحة قديمة (' + htmlV + ' / ' + APP_V + '). اقفل الصفحة وافتحها عشان التحديث يتحمل.']);
  }
}

document.addEventListener('DOMContentLoaded', function () {
  boot();

  $('btn-signin').addEventListener('click', signIn);
  $('btn-renew').addEventListener('click', signIn);
  $('btn-pick').addEventListener('click', openPicker);
  $('btn-out').addEventListener('click', signOut);
  var nb = $('btn-notify');
  if (nb) { nb.addEventListener('click', askNotify); }
  var renew2 = $('btn-renew2');
  if (renew2) { renew2.addEventListener('click', signIn); }
  var af = $('appr-form');
  if (af) { af.addEventListener('submit', submitApproval); }
  fillTypes();
  fillStates();
  var ps = $('p-start');
  if (ps && !ps.value) { ps.value = todayISO(); }
  var nav = $('tabs');
  if (nav) {
    Array.prototype.forEach.call(nav.querySelectorAll('button'), function (b) {
      b.addEventListener('click', function () { showView(b.getAttribute('data-view')); });
    });
  }
  var tf = $('task-filter');
  if (tf) {
    tf.addEventListener('change', function () {
      state.taskFilter = tf.value;
      renderTasks(state.tasksRows);
    });
  }
  var cf = $('cli-form');
  if (cf) { cf.addEventListener('submit', submitClient); }
  var pf = $('proj-form');
  if (pf) { pf.addEventListener('submit', submitProject); }

  $('form').addEventListener('submit', function (e) {
    e.preventDefault();
    if (state.busy) { return; }
    var title = $('f-title').value.trim();
    if (!title) { return; }
    state.busy = true;
    state.writing = true;
    showRenew(false);
    setFormMsg('بيتكتب…', false);
    var job = {
      title: title,
      role: $('f-role').value,
      out: $('f-out').value.trim(),
      stamp: nowStamp(),
      project: $('f-project') ? String($('f-project').value || '').trim() : ''
    };
    /* ensureToken لازم يتنادى هنا، جوّه لمسة المستخدم، قبل أي انتظار. */
    ensureToken()
      .then(function () {
        return withAuth(function () {
          /* نفس قاعدة كل كتابة تانية في التطبيق: مفيش صف جديد من غير سطر في سجل-النشاط. */
          if (!state.logTab) {
            throw soft('تاب «سجل-النشاط» مش موجود، ومش باضيف مهمة من غير ما تتسجل. مفيش أي تغيير.');
          }
          return createTask(job.title, job.role, job.out, job.stamp, job.project).then(function (res) {
            if (res.dup) { return res; }
            return verifyFields(state.tasksTab || CONFIG.TASKS_TAB, CONFIG.TASKS_RANGE, res.id, res.row, TASK_FIELDS, 'المهام')
              .then(function () { return res; });
          }).then(function (res) {
            if (res.dup) { return res; }
            return logRow('مهمة', res.id, 'إنشاء', taskCreatedDetail(job)).then(function () { return res; })
              .catch(function (er) {
                if (er && er.soft) { throw er; }
                throw soft('المهمة ' + res.id + ' اتضافت فعلًا، بس السطر ماتسجلش في سجل-النشاط: ' +
                  ((er && (er.detail || er.reason)) || 'خطأ غير معروف') + '.');
              });
          });
        });
      })
      .then(function (res) {
        $('form').reset();
        setFormMsg(res.dup ? ('الصف كان اتضاف خلاص: ' + res.id) : ('اتضافت: ' + res.id + ' — قريت الصف راجع وكل الخانات مطابقة، واتسجلت في سجل-النشاط.' + (res.fixed ? ' (اتصلح معرّف كان مكرر)' : '')), false);
        if ($('f-project')) { $('f-project').value = ''; }
        return loadData().catch(function () {});
      })
      .catch(function (err) {
        if (err && err.soft) { setFormMsg(err.text, true); return; }
        var info = explainWrite(err);
        setFormMsg(info.text, true);
        if (info.needAuth) { showRenew(true); }
        if (info.fileGone) { onFileLost(info.text); }
      })
      .then(function () { state.busy = false; state.writing = false; });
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


/* ---------- v0.9: الشاشات والربط بين العميل والمشروع والمهمة ---------- */

var VIEWS = ['board', 'tasks', 'projects', 'clients'];

function showView(name) {
  if (VIEWS.indexOf(name) === -1) { name = 'board'; }
  state.view = name;
  VIEWS.forEach(function (v) {
    var el = $('view-' + v);
    if (el) { el.hidden = (v !== name); }
  });
  var nav = $('tabs');
  if (nav) {
    Array.prototype.forEach.call(nav.querySelectorAll('button'), function (b) {
      b.className = (b.getAttribute('data-view') === name) ? 'tab on' : 'tab';
    });
  }
  if (name !== 'projects') { closeProjectDetail(); }
  if (name !== 'clients') { closeClientDetail(); }
}

/* صفوف التاب من غير صف العناوين ومن غير الصفوف الفاضية. index = رقم الصف الحقيقي في الشيت. */
function bodyRows(rows) {
  var out = [];
  (rows || []).forEach(function (r, i) {
    if (i === 0 || !r || !String(r[0] || '').trim()) { return; }
    out.push({ row: r, index: i + 1 });
  });
  return out;
}

function idMap(rows) {
  var m = {};
  (rows || []).forEach(function (r, i) {
    if (i === 0 || !r || !String(r[0] || '').trim()) { return; }
    m[String(r[0]).trim()] = r;
  });
  return m;
}

function projectName(id) {
  var raw = String(id || '').trim();
  if (!raw) { return ''; }
  var p = idMap(state.projects)[raw];
  return p ? String(p[1] || '') : '';
}

function projectLabel(id) {
  var raw = String(id || '').trim();
  if (!raw) { return { text: 'بدون مشروع', kind: 'none' }; }
  var name = projectName(raw);
  if (!name) { return { text: 'مشروع غير معروف (' + raw + ')', kind: 'unknown' }; }
  return { text: name + ' — ' + raw, kind: 'ok', id: raw };
}

function clientLabel(id) {
  var raw = String(id || '').trim();
  if (!raw) { return { text: 'بدون عميل', kind: 'none' }; }
  var c = idMap(state.clients)[raw];
  if (!c) { return { text: 'عميل غير معروف (' + raw + ')', kind: 'unknown' }; }
  return { text: String(c[1] || '') + ' — ' + raw, kind: 'ok', id: raw };
}

function tasksOfProject(pid) {
  return bodyRows(state.tasksRows).filter(function (t) {
    return String(t.row[1] || '').trim() === pid;
  });
}

function projectsOfClient(cid) {
  return bodyRows(state.projects).filter(function (p) {
    return String(p.row[2] || '').trim() === cid;
  });
}

function renderTaskFilter() {
  var sel = $('task-filter');
  if (!sel) { return; }
  var cur = state.taskFilter || '';
  sel.textContent = '';
  function mk(val, label) {
    var o = document.createElement('option');
    o.value = val;
    o.textContent = label;
    sel.appendChild(o);
  }
  mk('', 'كل المشاريع');
  bodyRows(state.projects).forEach(function (p) {
    var id = String(p.row[0]).trim();
    mk(id, String(p.row[1] || id) + ' — ' + id);
  });
  mk('__none__', 'بدون مشروع');
  sel.value = cur;
  if (sel.value !== cur) { sel.value = ''; state.taskFilter = ''; }
}

function fillProjectSelects() {
  ['f-project', 'a-project'].forEach(function (id) {
    var sel = $(id);
    if (!sel) { return; }
    var cur = sel.value;
    sel.textContent = '';
    var o0 = document.createElement('option');
    o0.value = '';
    o0.textContent = 'بدون مشروع';
    sel.appendChild(o0);
    bodyRows(state.projects).forEach(function (p) {
      var pid = String(p.row[0]).trim();
      var o = document.createElement('option');
      o.value = pid;
      o.textContent = String(p.row[1] || pid) + ' — ' + pid;
      sel.appendChild(o);
    });
    if (cur) { sel.value = cur; }
    if (!sel.value) { sel.value = ''; }
  });
}

/* ---------- شاشة المشروعات ---------- */

function renderProjects() {
  var box = $('projects');
  if (!box) { return; }
  box.textContent = '';
  var body = bodyRows(state.projects);
  var empty = $('projects-empty');
  if (empty) { empty.hidden = body.length > 0; }
  body.slice().reverse().forEach(function (item) {
    var r = item.row;
    var cl = clientLabel(r[2]);
    var card = document.createElement('button');
    card.type = 'button';
    card.className = 'row-card';
    card.appendChild(newNode('span', 'rc-t', String(r[1] || '(بدون اسم)')));
    card.appendChild(newNode('span', 'rc-s', 'الحالة: ' + (String(r[7] || '') || '—')));
    card.appendChild(newNode('span', 'rc-m', String(r[0]) + ' · العميل: ' + cl.text));
    var done = pctText(r[8]);
    card.appendChild(newNode('span', 'rc-m', 'التسليم: ' + (String(r[6] || '') || '—') + ' · الإنجاز: ' + done));
    card.addEventListener('click', function () { openProjectDetail(String(r[0]).trim()); });
    box.appendChild(card);
  });
}

function openProjectDetail(pid) {
  var p = idMap(state.projects)[pid];
  var d = $('project-detail');
  if (!p || !d) { return; }
  d.textContent = '';
  d.hidden = false;
  var wrap = $('projects-list-wrap');
  if (wrap) { wrap.hidden = true; }
  d.appendChild(newNode('h2', 'sub', String(p[1] || pid)));
  var fields = [
    ['المعرّف', p[0]],
    ['العميل', clientLabel(p[2]).text],
    ['النوع', p[3]],
    ['المسؤول', p[4]],
    ['تاريخ البداية', p[5]],
    ['تاريخ التسليم', p[6]],
    ['الحالة', p[7]],
    ['نسبة الإنجاز', pctText(p[8], '')],
    ['ميزانية مخططة', (p[9] === undefined || p[9] === null || p[9] === '') ? '' : (String(p[9]) + ' ج.م')],
    ['ميزانية منفقة', (p[10] === undefined || p[10] === null || p[10] === '') ? '' : (String(p[10]) + ' ج.م')],
    ['رابط المجلد', p[11]]
  ];
  var dl = document.createElement('dl');
  dl.className = 'dl';
  fields.forEach(function (f) {
    dl.appendChild(newNode('dt', '', f[0]));
    var v = (f[1] === undefined || f[1] === null || f[1] === '') ? '—' : String(f[1]);
    dl.appendChild(newNode('dd', '', v));
  });
  d.appendChild(dl);
  var ts = tasksOfProject(pid);
  var withOut = ts.filter(function (t) { return !!(state.tasksLinks && state.tasksLinks[t.index]); }).length;
  d.appendChild(newNode('h2', 'sub', 'مهام المشروع (' + ts.length + ')' + (ts.length ? ' — ' + withOut + ' بمخرج' : '')));
  if (!ts.length) {
    d.appendChild(newNode('p', 'muted', 'مفيش مهام مربوطة بالمشروع ده.'));
  } else {
    var ul = document.createElement('ul');
    ul.className = 'tasks';
    ts.slice().reverse().forEach(function (t) {
      var li = document.createElement('li');
      var sp = document.createElement('span');
      sp.className = 't';
      sp.textContent = String(t.row[3] || '(بدون عنوان)');
      var st = String(t.row[7] || '');
      var pill = document.createElement('span');
      pill.className = 'pill' + (st === 'مكتملة' ? ' done' : '');
      pill.textContent = st || '—';
      sp.appendChild(pill);
      li.appendChild(sp);
      li.appendChild(newNode('span', 'm', String(t.row[0]) + ' · ' + String(t.row[2] || '')));
      var tUrl = (state.tasksLinks && state.tasksLinks[t.index]) ? state.tasksLinks[t.index] : '';
      if (tUrl) {
        var tA = document.createElement('a');
        tA.className = 'out-link';
        tA.href = tUrl;
        tA.target = '_blank';
        tA.rel = 'noopener noreferrer';
        tA.textContent = 'فتح المخرج ↗';
        li.appendChild(tA);
      } else {
        li.appendChild(newNode('span', 'm out-plain', 'مفيش مخرج مسجل'));
      }
      ul.appendChild(li);
    });
    d.appendChild(ul);
  }
  var back = document.createElement('button');
  back.type = 'button';
  back.className = 'mini ghost';
  back.textContent = 'رجوع للمشروعات';
  back.addEventListener('click', closeProjectDetail);
  d.appendChild(back);
}

function closeProjectDetail() {
  var d = $('project-detail');
  if (d) { d.hidden = true; }
  var w = $('projects-list-wrap');
  if (w) { w.hidden = false; }
}

/* ---------- شاشة العملاء ---------- */

function clientStats(cid) {
  var prjs = projectsOfClient(cid);
  var open = 0;
  var total = 0;
  prjs.forEach(function (p) {
    var ts = tasksOfProject(String(p.row[0]).trim());
    total += ts.length;
    ts.forEach(function (t) { if (String(t.row[7] || '') !== 'مكتملة') { open++; } });
  });
  return { projects: prjs.length, tasks: total, open: open };
}

function renderClients() {
  var box = $('clients');
  if (!box) { return; }
  box.textContent = '';
  var body = bodyRows(state.clients);
  var empty = $('clients-empty');
  if (empty) { empty.hidden = body.length > 0; }
  body.slice().reverse().forEach(function (item) {
    var r = item.row;
    var cid = String(r[0]).trim();
    var st = clientStats(cid);
    var card = document.createElement('button');
    card.type = 'button';
    card.className = 'row-card';
    card.appendChild(newNode('span', 'rc-t', String(r[1] || '(بدون اسم)')));
    card.appendChild(newNode('span', 'rc-s', 'الحالة: ' + (String(r[6] || '') || '—')));
    card.appendChild(newNode('span', 'rc-m', cid + (r[3] ? ' · ' + String(r[3]) : '')));
    card.appendChild(newNode('span', 'rc-m', 'مشروعات: ' + st.projects + ' · مهام غير مكتملة: ' + st.open));
    card.addEventListener('click', function () { openClientDetail(cid); });
    box.appendChild(card);
  });
}

function openClientDetail(cid) {
  var c = idMap(state.clients)[cid];
  var d = $('client-detail');
  if (!c || !d) { return; }
  d.textContent = '';
  d.hidden = false;
  var wrap = $('clients-list-wrap');
  if (wrap) { wrap.hidden = true; }
  d.appendChild(newNode('h2', 'sub', String(c[1] || cid)));
  var fields = [
    ['المعرّف', c[0]],
    ['النشاط', c[2]],
    ['المدينة', c[3]],
    ['مصدر العميل', c[4]],
    ['المسؤول', c[5]],
    ['حالة العميل', c[6]],
    ['نوع التعاقد', c[7]],
    ['قيمة الاشتراك الشهري', (c[8] === undefined || c[8] === null || c[8] === '') ? '' : (String(c[8]) + ' ج.م')],
    ['دورة الفوترة', c[9]],
    ['تاريخ الإضافة', c[10]],
    ['ملاحظات', c[11]],
    ['التليفون', c[12]],
    ['الإيميل', c[13]]
  ];
  var dl = document.createElement('dl');
  dl.className = 'dl';
  fields.forEach(function (f) {
    dl.appendChild(newNode('dt', '', f[0]));
    var v = (f[1] === undefined || f[1] === null || f[1] === '') ? '—' : String(f[1]);
    dl.appendChild(newNode('dd', '', v));
  });
  d.appendChild(dl);
  var prjs = projectsOfClient(cid);
  d.appendChild(newNode('h2', 'sub', 'مشروعات العميل (' + prjs.length + ')'));
  if (!prjs.length) {
    d.appendChild(newNode('p', 'muted', 'مفيش مشروعات مسجلة للعميل ده.'));
  } else {
    prjs.forEach(function (p) {
      var pid = String(p.row[0]).trim();
      var ts = tasksOfProject(pid);
      var box = document.createElement('div');
      box.className = 'appr';
      box.appendChild(newNode('p', 'id', String(p.row[1] || pid) + ' — ' + pid));
      box.appendChild(newNode('p', 'risk', 'الحالة: ' + (String(p.row[7] || '') || '—') + ' · التسليم: ' + (String(p.row[6] || '') || '—')));
      box.appendChild(newNode('p', 'risk', 'مهام: ' + ts.length + ' · غير مكتملة: ' + ts.filter(function (t) { return String(t.row[7] || '') !== 'مكتملة'; }).length));
      d.appendChild(box);
    });
  }
  var edit = document.createElement('button');
  edit.type = 'button';
  edit.className = 'mini';
  edit.textContent = 'تعديل بيانات العميل';
  edit.addEventListener('click', function () { openClientEditor(cid); });
  d.appendChild(edit);
  var back = document.createElement('button');
  back.type = 'button';
  back.className = 'mini ghost';
  back.textContent = 'رجوع للعملاء';
  back.addEventListener('click', closeClientDetail);
  d.appendChild(back);
}

function closeClientDetail() {
  var d = $('client-detail');
  if (d) { d.hidden = true; }
  var w = $('clients-list-wrap');
  if (w) { w.hidden = false; }
}

/* ---------- تغيير مشروع مهمة موجودة: العمود B بس ---------- */

function openProjectEditor(li, item, btn) {
  if (li.querySelector('.proj-edit')) { return; }
  btn.hidden = true;
  var wrap = document.createElement('div');
  wrap.className = 'proj-edit';
  var sel = document.createElement('select');
  var o0 = document.createElement('option');
  o0.value = '';
  o0.textContent = 'بدون مشروع';
  sel.appendChild(o0);
  bodyRows(state.projects).forEach(function (p) {
    var pid = String(p.row[0]).trim();
    var o = document.createElement('option');
    o.value = pid;
    o.textContent = String(p.row[1] || pid) + ' — ' + pid;
    sel.appendChild(o);
  });
  sel.value = String(item.row[1] || '').trim();
  var save = document.createElement('button');
  save.type = 'button';
  save.className = 'mini';
  save.textContent = 'حفظ';
  var cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'mini ghost';
  cancel.textContent = 'إلغاء';
  var msg = newNode('p', 'muted', '');
  wrap.appendChild(sel);
  wrap.appendChild(save);
  wrap.appendChild(cancel);
  wrap.appendChild(msg);
  li.appendChild(wrap);
  cancel.addEventListener('click', function () {
    if (wrap.parentNode) { wrap.parentNode.removeChild(wrap); }
    btn.hidden = false;
  });
  save.addEventListener('click', function () {
    var next = String(sel.value || '').trim();
    var cur = String(item.row[1] || '').trim();
    if (next === cur) { msg.textContent = 'المشروع زي ما هو — مفيش حاجة اتكتبت.'; return; }
    save.disabled = true;
    cancel.disabled = true;
    msg.textContent = 'بيتكتب…';
    changeTaskProject(item.index, String(item.row[0]), cur, next).then(function (res) {
      setTaskMsg(res.text, false);
      return loadData().catch(function () {});
    }).catch(function (err) {
      save.disabled = false;
      cancel.disabled = false;
      var text = (err && err.soft) ? err.text : explainWrite(err).text;
      msg.textContent = text;
      setTaskMsg(text, true);
    });
  });
}

function changeTaskProject(rowIndex, taskId, expectedProject, nextProject) {
  if (state.busy) { return Promise.reject(soft('فيه عملية شغالة دلوقتي — استنى ثانية وجرب.')); }
  if (!state.logTab) { return Promise.reject(soft('تاب «سجل-النشاط» مش موجود، ومش بعدّل من غير ما أسجل. مفيش أي تغيير.')); }
  var tab = state.tasksTab || CONFIG.TASKS_TAB;
  var cell = 'B' + rowIndex;
  var shown = String(expectedProject || '').trim();
  var next = String(nextProject || '').trim();
  state.busy = true;
  state.writing = true;
  return ensureToken().then(function () {
    return withAuth(function () {
      return getValues(tab, 'A' + rowIndex + ':L' + rowIndex).then(function (rows) {
        var r = (rows && rows[0]) ? rows[0] : [];
        if (String(r[0] || '').trim() !== taskId) {
          throw soft('الصف اتغير — مش لاقي ' + taskId + ' في مكانه. حدّث الصفحة وشوف الشيت.');
        }
        if (!sameValue(r[1], shown)) {
          throw soft('مشروع ' + taskId + ' اتغير من مكان تاني (بقى «' +
            (String(r[1] || '').trim() || 'بدون مشروع') + '»). حدّث الصفحة وشوف قبل ما تعدّل. مفيش حاجة اتكتبت.');
        }
        return putCell(tab, cell, next);
      }).then(function () {
        return readCell(tab, cell);
      }).then(function (got) {
        if (!sameValue(got, next)) {
          throw soft('كتبت المشروع في ' + taskId + ' بس اللي رجع من الشيت «' + (got || 'فاضي') + '». مش هقول إنه نجح.');
        }
        return logRow('مهمة', taskId, 'تغيير المشروع',
          'من «' + (shown || 'بدون مشروع') + '» إلى «' + (next || 'بدون مشروع') + '»');
      }).then(function () {
        return { text: 'اتغير مشروع ' + taskId + ' لـ«' + (next ? (projectName(next) || next) : 'بدون مشروع') + '».' };
      });
    });
  }).then(function (res) {
    state.busy = false;
    state.writing = false;
    return res;
  }, function (err) {
    state.busy = false;
    state.writing = false;
    throw err;
  });
}


/* ---------- v0.9.2: تعديل بيانات عميل موجود ---------- */

/* الخانات القابلة للتعديل: العمود B → L. المعرّف في A مش هنا، فمستحيل يتغيّر. */
var CLIENT_FIELDS = [
  { i: 1, label: 'اسم العميل', type: 'text', max: 120, required: true },
  { i: 2, label: 'النشاط', type: 'text', max: 120 },
  { i: 3, label: 'المدينة', type: 'text', max: 60 },
  { i: 4, label: 'مصدر العميل', type: 'text', max: 60 },
  { i: 5, label: 'المسؤول', type: 'text', max: 60 },
  { i: 6, label: 'حالة العميل', type: 'text', max: 40 },
  { i: 7, label: 'نوع التعاقد', type: 'text', max: 60 },
  { i: 8, label: 'قيمة الاشتراك الشهري (ج.م)', type: 'number' },
  { i: 9, label: 'دورة الفوترة', type: 'text', max: 40 },
  { i: 10, label: 'تاريخ الإضافة', type: 'text', max: 20 },
  { i: 11, label: 'ملاحظات', type: 'text', max: 300 },
  { i: 12, label: 'التليفون', type: 'text', max: 40 },
  { i: 13, label: 'الإيميل', type: 'text', max: 120 }
];

function clientRowIndex(cid) {
  var body = bodyRows(state.clients);
  for (var k = 0; k < body.length; k++) {
    if (String(body[k].row[0]).trim() === cid) { return body[k].index; }
  }
  return 0;
}

function openClientEditor(cid) {
  var row = idMap(state.clients)[cid];
  var d = $('client-detail');
  if (!row || !d) { return; }
  banner('', false);
  var snapshot = row.slice();
  d.textContent = '';
  d.hidden = false;
  var wrap = $('clients-list-wrap');
  if (wrap) { wrap.hidden = true; }
  d.appendChild(newNode('h2', 'sub', 'تعديل بيانات العميل'));
  d.appendChild(newNode('p', 'muted', 'المعرّف: ' + cid + ' — مش قابل للتغيير.'));
  var inputs = [];
  CLIENT_FIELDS.forEach(function (f) {
    var lab = document.createElement('label');
    lab.textContent = f.label;
    var inp = document.createElement('input');
    inp.type = f.type === 'number' ? 'number' : 'text';
    if (f.type === 'number') { inp.min = '0'; inp.step = '1'; inp.inputMode = 'numeric'; }
    if (f.max) { inp.maxLength = f.max; }
    var cur = (snapshot[f.i] === undefined || snapshot[f.i] === null) ? '' : String(snapshot[f.i]);
    inp.value = cur;
    lab.appendChild(inp);
    d.appendChild(lab);
    inputs.push(inp);
  });
  var msg = newNode('p', 'muted', '');
  var save = document.createElement('button');
  save.type = 'button';
  save.className = 'primary';
  save.textContent = 'حفظ التعديل';
  var cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'mini ghost';
  cancel.textContent = 'إلغاء';
  d.appendChild(save);
  d.appendChild(cancel);
  d.appendChild(msg);
  cancel.addEventListener('click', function () { openClientDetail(cid); });
  save.addEventListener('click', function () {
    save.disabled = true;
    msg.className = 'muted';
    msg.textContent = 'بيتحفظ…';
    saveClientEdit(cid, snapshot, inputs).then(function (res) {
      /* رسالة النجاح تبان في شريط الصفحة: الشاشة بترجع لتفاصيل العميل، فلو حطيناها في فورم
         «عميل جديد» اللي في اللوحة مش هيشوفها. */
      banner(res.text, 'ok');
      setMsgEl('c-msg', res.text, false);
      return loadData().then(function () { openClientDetail(cid); });
    }).catch(function (err) {
      save.disabled = false;
      var text = (err && err.soft) ? err.text : explainWrite(err).text;
      msg.className = 'muted err';
      msg.textContent = text;
      setMsgEl('c-msg', text, true);
    });
  });
}

function saveClientEdit(cid, snapshot, inputs) {
  if (state.busy) { return Promise.reject(soft('فيه عملية شغالة دلوقتي — استنى ثانية وجرب.')); }
  if (!state.logTab) { return Promise.reject(soft('تاب «سجل-النشاط» مش موجود، ومش هعدّل من غير ما أسجل. مفيش أي تغيير.')); }
  var rowIndex = clientRowIndex(cid);
  if (!rowIndex) { return Promise.reject(soft('مش لاقي ' + cid + ' في القايمة اللي على الشاشة. حدّث الصفحة وجرب.')); }
  var tab = state.clientsTab || CONFIG.CLIENTS_TAB;

  var badFee = false;
  var want = CLIENT_FIELDS.map(function (f, k) {
    var raw = String(inputs[k].value || '').trim();
    if (f.type === 'number') {
      var n = numOr0(raw);
      if (n === null) { badFee = true; return 0; }
      return n;
    }
    return raw;
  });
  if (badFee) {
    return Promise.reject(soft('قيمة الاشتراك لازم تكون رقم ٠ أو أكتر. مفيش حاجة اتكتبت.'));
  }
  if (!String(want[0] || '').trim()) { return Promise.reject(soft('اسم العميل مطلوب.')); }

  var changed = [];
  CLIENT_FIELDS.forEach(function (f, k) {
    var before = (snapshot[f.i] === undefined || snapshot[f.i] === null) ? '' : String(snapshot[f.i]).trim();
    var after = String(want[k] === undefined || want[k] === null ? '' : want[k]).trim();
    if (before !== after) { changed.push(f.label); }
  });
  if (!changed.length) { return Promise.reject(soft('مفيش أي تغيير — مفيش حاجة اتكتبت.')); }

  state.busy = true;
  state.writing = true;
  return ensureToken().then(function () {
    return withAuth(function () {
      return getValues(tab, 'A' + rowIndex + ':N' + rowIndex).then(function (rows) {
        var r = (rows && rows[0]) ? rows[0] : [];
        if (String(r[0] || '').trim() !== cid) {
          throw soft('الصف اتغير — مش لاقي ' + cid + ' في مكانه. حدّث الصفحة وشوف الشيت.');
        }
        var moved = [];
        CLIENT_FIELDS.forEach(function (f) {
          var now = (r[f.i] === undefined || r[f.i] === null) ? '' : String(r[f.i]).trim();
          var seen = (snapshot[f.i] === undefined || snapshot[f.i] === null) ? '' : String(snapshot[f.i]).trim();
          if (!sameValue(now, seen)) { moved.push(f.label); }
        });
        if (moved.length) {
          throw soft('بيانات ' + cid + ' اتغيرت من مكان تاني (' + moved.join('، ') +
            '). مفيش أي حاجة اتكتبت — حدّث الصفحة وشوف قبل ما تعدّل.');
        }
        return writeRow(tab, 'B' + rowIndex + ':N' + rowIndex, want);
      }).then(function () {
        return getValues(tab, 'A' + rowIndex + ':N' + rowIndex);
      }).then(function (rows) {
        var r = (rows && rows[0]) ? rows[0] : [];
        var bad = [];
        CLIENT_FIELDS.forEach(function (f, k) {
          var got = (r[f.i] === undefined || r[f.i] === null) ? '' : String(r[f.i]).trim();
          var exp = (want[k] === undefined || want[k] === null) ? '' : String(want[k]).trim();
          if (!sameValue(got, exp)) { bad.push(f.label); }
        });
        if (bad.length) {
          throw soft('التعديل اتبعت بس مش مطابق في ' + bad.length + ' خانة (' + bad.join('، ') + '). مش هقول إنه نجح.');
        }
        return logRow('عميل', cid, 'تعديل', 'الخانات اللي اتغيرت: ' + changed.join('، '));
      }).then(function () {
        return { text: 'اتحفظ تعديل ' + cid + ' — ' + changed.length + ' خانة اتغيرت، والقيم اتقرأت راجعة مطابقة.' };
      });
    });
  }).then(function (res) {
    state.busy = false;
    state.writing = false;
    return res;
  }, function (err) {
    state.busy = false;
    state.writing = false;
    throw err;
  });
}


/* ---------- v0.9.4: مخرج المهمة من الموبايل ---------- */

/* خانات المخرج في صف المهمة: F = المخرج المطلوب، J = رابط المخرج. */
var OUT_OUT_INDEX = 5;
var OUT_LINK_INDEX = 9;

/* اللينك لازم يكون رابط ويب حقيقي: http/https + دومين فيه نقطة، ومن غير مسافات.
   ده بيتحقق قبل أي كتابة، ولو مش رابط بنقول للمستخدم ومش بنكتب حاجة. */
function isWebUrl(text) {
  var s = String(text === undefined || text === null ? '' : text).trim();
  if (!s) { return false; }
  if (!/^https?:\/\//i.test(s)) { return false; }
  if (/\s/.test(s)) { return false; }
  var host = s.replace(/^https?:\/\//i, '').split(/[\/?#]/)[0];
  if (!host || host.indexOf('.') === -1) { return false; }
  return true;
}

/* حجز حديث من جهاز تاني = ممنوع نكتب. نفس منطق moveTask. */
function claimBlocks(row, what) {
  var held = String(row[11] === undefined || row[11] === null ? '' : row[11]);
  var age = claimAge(held);
  var by = claimDevice(held);
  if (by && by !== deviceId() && age !== null && age >= 0 && age < 120000) {
    throw soft('حد تاني بيعدّل ' + what + ' دلوقتي (حجز من ' + by + ' قبل ' + Math.max(1, Math.round(age / 1000)) + ' ثانية). مفيش أي تغيير.');
  }
}

/* لوحة تعديل المخرج المطلوب واللينك، بتفتح جوه كارت المهمة. */
function openOutputEditor(li, item, btn) {
  if (li.querySelector('.out-edit')) { return; }
  btn.hidden = true;
  var snapshot = item.row.slice();
  var wrap = newNode('div', 'out-edit');
  wrap.appendChild(newNode('p', 'muted', 'المخرج المطلوب هو اللي المفروض يطلع من المهمة. واللينك هو مكان النتيجة نفسها (مستند، ملف، صورة).'));
  var l1 = document.createElement('label');
  l1.textContent = 'المخرج المطلوب';
  var i1 = document.createElement('input');
  i1.type = 'text';
  i1.maxLength = 200;
  i1.value = (snapshot[OUT_OUT_INDEX] === undefined || snapshot[OUT_OUT_INDEX] === null) ? '' : String(snapshot[OUT_OUT_INDEX]);
  l1.appendChild(i1);
  wrap.appendChild(l1);
  var l2 = document.createElement('label');
  l2.textContent = 'رابط المخرج (لينك)';
  var i2 = document.createElement('input');
  i2.type = 'url';
  i2.inputMode = 'url';
  i2.placeholder = 'https://';
  i2.maxLength = 500;
  i2.value = (snapshot[OUT_LINK_INDEX] === undefined || snapshot[OUT_LINK_INDEX] === null) ? '' : String(snapshot[OUT_LINK_INDEX]);
  l2.appendChild(i2);
  wrap.appendChild(l2);
  var save = document.createElement('button');
  save.type = 'button';
  save.className = 'mini';
  save.textContent = 'حفظ المخرج';
  var cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'mini ghost';
  cancel.textContent = 'إلغاء';
  var msg = newNode('p', 'muted', '');
  wrap.appendChild(save);
  wrap.appendChild(cancel);
  wrap.appendChild(msg);
  li.appendChild(wrap);
  cancel.addEventListener('click', function () {
    if (wrap.parentNode) { wrap.parentNode.removeChild(wrap); }
    btn.hidden = false;
  });
  save.addEventListener('click', function () {
    save.disabled = true;
    cancel.disabled = true;
    msg.className = 'muted';
    msg.textContent = 'بيتحفظ…';
    saveTaskOutput(item.index, snapshot, i1.value, i2.value).then(function (res) {
      setTaskMsg(res.text, false);
      return loadData().catch(function () {});
    }).catch(function (err) {
      save.disabled = false;
      cancel.disabled = false;
      var text = (err && err.soft) ? err.text : explainWrite(err).text;
      msg.className = 'muted err';
      msg.textContent = text;
      setTaskMsg(text, true);
    });
  });
}

/* لوحة «خلّصها»: الإكمال من غير رابط مخرج مش بيعدي في صمت.
   لو مفيش لينك ولا مخرج مسجل قبل كده، بيظهر تحذير صريح وبيتطلب تأكيد تاني،
   والسطر في سجل-النشاط بيقول إنها اتقفلت من غير مخرج. */
function openCompletePanel(li, item, btn) {
  if (li.querySelector('.out-edit')) { return; }
  btn.hidden = true;
  var snapshot = item.row.slice();
  var status = String(snapshot[7] || '');
  var existing = String(snapshot[OUT_LINK_INDEX] === undefined || snapshot[OUT_LINK_INDEX] === null ? '' : snapshot[OUT_LINK_INDEX]).trim();
  var wrap = newNode('div', 'out-edit');
  wrap.appendChild(newNode('p', 'muted', 'قفل المهمة معناه إن شغلها خلص. حط رابط المخرج (مستند، ملف، صورة، أو مكان النتيجة) — لو قفلتها من غير مخرج، مش هتلاقي حاجة تفتحها بعد كده.'));
  var l2 = document.createElement('label');
  l2.textContent = 'رابط المخرج';
  var i2 = document.createElement('input');
  i2.type = 'url';
  i2.inputMode = 'url';
  i2.placeholder = 'https://';
  i2.maxLength = 500;
  i2.value = existing;
  l2.appendChild(i2);
  wrap.appendChild(l2);
  if (existing) { wrap.appendChild(newNode('p', 'muted', 'المخرج المسجل حاليًا: ' + existing)); }
  var done = document.createElement('button');
  done.type = 'button';
  done.className = 'mini';
  done.textContent = 'خلّصها';
  var cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'mini ghost';
  cancel.textContent = 'إلغاء';
  var msg = newNode('p', 'muted', '');
  wrap.appendChild(done);
  wrap.appendChild(cancel);
  wrap.appendChild(msg);
  li.appendChild(wrap);

  function close() {
    if (wrap.parentNode) { wrap.parentNode.removeChild(wrap); }
    btn.hidden = false;
  }
  function go(link, confirmed) {
    done.disabled = true;
    cancel.disabled = true;
    msg.className = 'muted';
    msg.textContent = 'بتتقفل…';
    completeTask(item.index, String(snapshot[0] || ''), status, link, snapshot, confirmed).then(function (res) {
      setTaskMsg(res.text, false);
      return loadData().catch(function () {});
    }).catch(function (err) {
      done.disabled = false;
      cancel.disabled = false;
      var text = (err && err.soft) ? err.text : explainWrite(err).text;
      msg.className = 'muted err';
      msg.textContent = text;
      setTaskMsg(text, true);
    });
  }
  cancel.addEventListener('click', close);
  done.addEventListener('click', function () {
    var link = String(i2.value || '').trim();
    if (link || existing) { go(link || existing, false); return; }
    /* مفيش مخرج خالص: تحذير صريح وتأكيد تاني، مش إكمال صامت. */
    done.hidden = true;
    var warn = newNode('p', 'muted err', 'مفيش رابط مخرج. لو قفلتها كده، الشغل مش هيتسجل ومش هتلاقي حاجة تفتحها بعدين.');
    var yes = document.createElement('button');
    yes.type = 'button';
    yes.className = 'mini';
    yes.textContent = 'أيوه، اقفلها من غير مخرج';
    var back = document.createElement('button');
    back.type = 'button';
    back.className = 'mini ghost';
    back.textContent = 'رجوع';
    wrap.appendChild(warn);
    wrap.appendChild(yes);
    wrap.appendChild(back);
    back.addEventListener('click', function () {
      wrap.removeChild(warn); wrap.removeChild(yes); wrap.removeChild(back);
      done.hidden = false;
      msg.textContent = '';
    });
    yes.addEventListener('click', function () {
      wrap.removeChild(warn); wrap.removeChild(yes); wrap.removeChild(back);
      go('', true);
    });
  });
}

/* تعديل F وJ بس. قراءة حديثة ← تأكيد الهوية والقيم القديمة ← حجز ← كتابة الخانات المتغيرة
   ← قراءة راجعة ومقارنة ← سطر في السجل. أي حاجة مش مطابقة = فشل صريح. */
function saveTaskOutput(rowIndex, snapshot, wantOut, wantLink) {
  if (state.busy) { return Promise.reject(soft('فيه عملية شغالة دلوقتي — استنى ثانية وجرب.')); }
  var tab = state.tasksTab || CONFIG.TASKS_TAB;
  var taskId = String(snapshot[0] || '').trim();
  var out = String(wantOut === undefined || wantOut === null ? '' : wantOut).trim();
  var link = String(wantLink === undefined || wantLink === null ? '' : wantLink).trim();
  /* التحقق من اللينك قبل أي حاجة تانية: المستخدم لازم يعرف إن اللينك غلط،
     مش إن فيه مشكلة في الشيت. */
  if (link && !isWebUrl(link)) {
    return Promise.reject(soft('«' + link + '» مش رابط ويب كامل. لازم يكون فيه دومين، زي https://drive.google.com/… . مفيش أي حاجة اتكتبت.'));
  }
  if (!state.logTab) { return Promise.reject(soft('تاب «سجل-النشاط» مش موجود، ومش هعدّل من غير ما أسجل. مفيش أي تغيير.')); }
  var beforeOut = String(snapshot[OUT_OUT_INDEX] === undefined || snapshot[OUT_OUT_INDEX] === null ? '' : snapshot[OUT_OUT_INDEX]).trim();
  var beforeLink = String(snapshot[OUT_LINK_INDEX] === undefined || snapshot[OUT_LINK_INDEX] === null ? '' : snapshot[OUT_LINK_INDEX]).trim();
  var changed = [];
  if (!sameValue(out, beforeOut)) { changed.push('المخرج المطلوب'); }
  if (!sameValue(link, beforeLink)) { changed.push('رابط المخرج'); }
  if (!changed.length) { return Promise.reject(soft('مفيش أي تغيير — مفيش حاجة اتكتبت.')); }
  var claim = CONFIG.CLAIM_PREFIX + claimStamp() + ' · ' + deviceId();
  state.busy = true;
  state.writing = true;
  return ensureToken().then(function () {
    return withAuth(function () {
      return getValues(tab, 'A' + rowIndex + ':L' + rowIndex).then(function (rows) {
        var r = (rows && rows[0]) ? rows[0] : [];
        if (String(r[0] || '').trim() !== taskId) {
          throw soft('الصف اتغير — مش لاقي ' + taskId + ' في مكانه. حدّث الصفحة وشوف الشيت.');
        }
        if (!sameValue(r[OUT_OUT_INDEX], snapshot[OUT_OUT_INDEX]) || !sameValue(r[OUT_LINK_INDEX], snapshot[OUT_LINK_INDEX])) {
          throw soft('مخرج ' + taskId + ' اتغير من مكان تاني. مفيش أي حاجة اتكتبت — حدّث الصفحة وشوف قبل ما تعدّل.');
        }
        claimBlocks(r, taskId);
        return putCell(tab, CONFIG.CLAIM_COL + rowIndex, claim);
      }).then(function () {
        return readCell(tab, CONFIG.CLAIM_COL + rowIndex).then(function (got) {
          if (got !== claim) { throw soft('الحجز ماتأكدش — حد تاني حجز الصف في نفس اللحظة. المخرج ماتغيّرش.'); }
          return changed.indexOf('المخرج المطلوب') !== -1 ? putCell(tab, 'F' + rowIndex, out) : null;
        });
      }).then(function () {
        return changed.indexOf('رابط المخرج') !== -1 ? putCell(tab, 'J' + rowIndex, link) : null;
      }).then(function () {
        /* F..L: [0]=F المخرج، [4]=J اللينك، [6]=L الحجز */
        return getValues(tab, 'F' + rowIndex + ':L' + rowIndex);
      }).then(function (rows) {
        var r = (rows && rows[0]) ? rows[0] : [];
        var gotOut = (r[0] === undefined || r[0] === null) ? '' : String(r[0]).trim();
        var gotLink = (r[4] === undefined || r[4] === null) ? '' : String(r[4]).trim();
        var heldNow = (r[6] === undefined || r[6] === null) ? '' : String(r[6]).trim();
        var bad = [];
        if (!sameValue(gotOut, out)) { bad.push('المخرج المطلوب'); }
        if (!sameValue(gotLink, link)) { bad.push('رابط المخرج'); }
        if (bad.length) {
          throw soft('التعديل اتبعت بس مش مطابق في ' + bad.join('، ') + '. مش هقول إنه نجح — افتح الشيت وشوف.');
        }
        if (heldNow !== claim) {
          throw soft('الخانات اتكتبت، بس حد تاني حجز الصف بعدك — افتح الشيت واتأكد.');
        }
        return logRow('مهمة', taskId, 'تعديل', 'الخانات اللي اتغيرت: ' + changed.join('، ')).catch(function (e) {
          if (e && e.soft) { throw e; }
          throw soft('مخرج ' + taskId + ' اتكتب فعلًا، بس السطر ماتسجلش في سجل-النشاط: ' +
            ((e && (e.detail || e.reason)) || 'خطأ غير معروف') + '.');
        });
      }).then(function () {
        return { text: 'اتحفظ مخرج ' + taskId + ' — ' + changed.join('، ') + '، والقيم اتقرأت راجعة مطابقة.' };
      });
    });
  }).then(function (res) {
    state.busy = false;
    state.writing = false;
    return res;
  }, function (err) {
    state.busy = false;
    state.writing = false;
    throw err;
  });
}

/* إكمال المهمة، ولو فيه لينك بيتكتب في نفس الخطوة. اللينك اختياري تمامًا:
   لو فاضي، العمود J ما بيتلمسش (مش بيتمسح). */
function completeTask(rowIndex, taskId, expected, link, snapshot, noLinkConfirmed) {
  if (state.busy) { return Promise.reject(soft('فيه عملية شغالة دلوقتي — استنى ثانية وجرب.')); }
  var tab = state.tasksTab || CONFIG.TASKS_TAB;
  var wantLink = String(link === undefined || link === null ? '' : link).trim();
  /* نفس الترتيب: اللينك الغلط بيتقال عليه قبل أي كلام عن الشيت. */
  if (wantLink && !isWebUrl(wantLink)) {
    return Promise.reject(soft('«' + wantLink + '» مش رابط ويب كامل. لازم يكون فيه دومين، زي https://drive.google.com/… . الحالة ماتغيّرتش ومفيش أي حاجة اتكتبت.'));
  }
  if (!state.logTab) { return Promise.reject(soft('تاب «سجل-النشاط» مش موجود، ومش باغيّر حالة من غير ما تتسجل. مفيش أي تغيير.')); }
  var claim = CONFIG.CLAIM_PREFIX + claimStamp() + ' · ' + deviceId();
  var statusCell = CONFIG.STATUS_COL + rowIndex;
  var claimCell = CONFIG.CLAIM_COL + rowIndex;
  var hadLink = String(snapshot && snapshot[OUT_LINK_INDEX] ? snapshot[OUT_LINK_INDEX] : '').trim();
  /* مفيش لينك جديد ومفيش مخرج قديم ومفيش تأكيد صريح = مفيش إكمال. */
  if (!wantLink && !hadLink && !noLinkConfirmed) {
    return Promise.reject(soft('مش هقفل ' + taskId + ' من غير رابط مخرج. حط اللينك، أو أكّد إنك عايز تقفلها من غير مخرج. الحالة ماتغيّرتش ومفيش أي حاجة اتكتبت.'));
  }
  state.busy = true;
  state.writing = true;
  return ensureToken().then(function () {
    return withAuth(function () {
      return getValues(tab, 'A' + rowIndex + ':L' + rowIndex).then(function (rows) {
        var r = (rows && rows[0]) ? rows[0] : [];
        if (String(r[0] || '').trim() !== taskId) {
          throw soft('الصف اتغير — مش لاقي ' + taskId + ' في مكانه. حدّث الصفحة وشوف الشيت.');
        }
        var now = String(r[7] || '');
        if (!sameValue(now, expected)) {
          throw soft('الحالة اتغيّرت قبل ما أكتب: بقت «' + (now || 'فاضية') + '» مش «' + expected + '». مفيش أي تغيير.');
        }
        claimBlocks(r, taskId);
        return putCell(tab, claimCell, claim);
      }).then(function () {
        return readCell(tab, claimCell).then(function (got) {
          if (got !== claim) { throw soft('الحجز ماتأكدش — حد تاني حجز الصف في نفس اللحظة. الحالة ماتغيّرتش.'); }
          /* اللينك الأول، وبعده الحالة — عشان مايبقاش فيه لحظة مهمة «مكتملة» من غير مخرجها. */
          return wantLink ? putCell(tab, 'J' + rowIndex, wantLink) : null;
        });
      }).then(function () {
        return putCell(tab, statusCell, 'مكتملة');
      }).then(function () {
        /* H..L: [0]=الحالة، [2]=J اللينك، [4]=L الحجز */
        return getValues(tab, statusCell + ':L' + rowIndex);
      }).then(function (rows) {
        var r = (rows && rows[0]) ? rows[0] : [];
        var got = (r[0] === undefined || r[0] === null) ? '' : String(r[0]);
        var gotLink = (r[2] === undefined || r[2] === null) ? '' : String(r[2]).trim();
        var heldNow = (r[4] === undefined || r[4] === null) ? '' : String(r[4]);
        if (!sameValue(got, 'مكتملة')) {
          throw soft('كتبت «مكتملة» بس الشيت رجّع «' + (got || 'فاضي') + '». مش متأكد إنها اتسجلت — افتح الشيت واتأكد.');
        }
        if (wantLink && !sameValue(gotLink, wantLink)) {
          throw soft('الحالة بقت «مكتملة»، بس رابط المخرج مش مطابق (اللي رجع «' + (gotLink || 'فاضي') + '»). افتح الشيت واتأكد.');
        }
        if (!wantLink && hadLink && !sameValue(gotLink, hadLink)) {
          throw soft('الحالة بقت «مكتملة»، بس اللينك القديم اتغيّر من غير ما أطلبه. افتح الشيت وبص.');
        }
        if (heldNow !== claim) {
          throw soft('الحالة اتكتبت «مكتملة»، بس حد تاني حجز الصف بعدك — افتح الشيت وبص على الحالة الحالية.');
        }
        var detail = 'من «' + expected + '» إلى «مكتملة»' + (wantLink ? ' · رابط المخرج: ' + wantLink : (hadLink ? ' · المخرج المسجل زي ما هو' : ' · من غير رابط مخرج (بتأكيد)'));
        return logRow('مهمة', taskId, 'إكمال', detail).catch(function (e) {
          if (e && e.soft) { throw e; }
          throw soft('المهمة بقت «مكتملة» فعلًا، بس السطر ماتسجلش في سجل-النشاط: ' +
            ((e && (e.detail || e.reason)) || 'خطأ غير معروف') + '.');
        });
      }).then(function () {
        return { text: taskId + ' اتقفلت «مكتملة»' + (wantLink ? ' — ومخرجها اتسجل: ' + wantLink : (hadLink ? ' — ومخرجها المسجل زي ما هو.' : ' — من غير مخرج، وده مسجل في سجل-النشاط.')) };
      });
    });
  }).then(function (res) {
    state.busy = false;
    state.writing = false;
    return res;
  }, function (err) {
    state.busy = false;
    state.writing = false;
    throw err;
  });
}

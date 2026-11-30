import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut }
  from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, doc, onSnapshot, setDoc, getDoc }
  from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig } from "./config.js";
import { DEFAULT_SETTINGS, pad, dateKey, monthKey, fmtMin, dayPlan, compute, normalizeName } from "./logic.js";

const $ = id => document.getElementById(id);
const show = (id, on=true) => $(id).classList.toggle('hidden', !on);
const screens = ['screenLoading','screenSetup','screenLogin','screenApp'];
const showScreen = id => screens.forEach(s => show(s, s===id));
const esc = s => String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmtTime = ts => new Date(ts).toLocaleTimeString('ar-EG',{hour:'numeric',minute:'2-digit'});
const monthName = k => { const [y,m]=k.split('-'); return new Date(y,m-1,1).toLocaleDateString('ar-EG',{month:'long',year:'numeric'}); };
const uid = () => Date.now().toString(36)+Math.random().toString(36).slice(2,6);
function msg(id, text, kind='bad'){ $(id).innerHTML = text ? `<div class="alert ${kind}">${text}</div>` : ''; }

/* ---------------- service worker + install banner ---------------- */
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(()=>{});

let deferredPrompt = null;
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1);

const inAppBrowser = /FBAN|FBAV|Instagram|Line\/|WhatsApp|Telegram|Snapchat|GSA\//i.test(navigator.userAgent);
const iosOtherBrowser = isIOS && /CriOS|FxiOS|EdgiOS|OPiOS/i.test(navigator.userAgent);

function setupInstallBanner(){
  if (isStandalone()) return;
  show('installBanner');
  if (isIOS) {
    show('btnInstall'); $('btnInstall').textContent = 'إزاي؟';
    $('installHow').textContent = 'على الآيفون التثبيت بيتعمل من Safari. دوس «إزاي؟» وهقولك.';
  } else {
    $('installHow').textContent = 'من قايمة المتصفح ⋮ اختار «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».';
  }
}
function showIOSSteps(){
  const steps = inAppBrowser
    ? ['انت فاتح الصفحة من جوه تطبيق تاني (واتساب، فيسبوك…)، ومن هنا مينفعش تتثبت.',
       'دوس على ⋯ أو أيقونة البوصلة واختار «فتح في Safari».',
       'وبعدين اعمل الخطوات اللي هتظهرلك هناك.']
    : [ iosOtherBrowser ? 'دوس زرار المشاركة ⬆️ اللي جنب شريط العنوان فوق.' : 'دوس زرار المشاركة ⬆️ اللي تحت في نص الشاشة.',
       'انزل في القايمة واختار «إضافة إلى الشاشة الرئيسية».',
       'دوس «إضافة» فوق على اليمين.',
       'افتح التطبيق من الأيقونة الجديدة على الشاشة الرئيسية.'];
  $('dlgText').innerHTML = '<strong>تثبيت على الآيفون</strong><ol style="padding-inline-start:20px;margin:8px 0 0">'
    + steps.map(x => `<li>${x}</li>`).join('') + '</ol>';
  show('dlgNo', false); $('dlgYes').textContent = 'تمام'; $('dlgYes').className = '';
  show('dlg');
  $('dlgYes').onclick = () => { show('dlg', false); show('dlgNo'); $('dlgYes').textContent = 'أيوه'; $('dlgYes').className = 'danger'; };
}
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault(); deferredPrompt = e;
  $('installHow').textContent = 'يفتح بسرعة من الشاشة الرئيسية زي أي تطبيق.';
  show('btnInstall');
});
$('btnInstall').onclick = async () => {
  if (isIOS) return showIOSSteps();
  if (!deferredPrompt) return;
  deferredPrompt.prompt();
  const { outcome } = await deferredPrompt.userChoice;
  deferredPrompt = null; show('btnInstall', false);
  if (outcome === 'accepted') show('installBanner', false);
};
$('btnInstallClose').onclick = () => show('installBanner', false);   // hidden for this visit only
window.addEventListener('appinstalled', () => show('installBanner', false));
setupInstallBanner();

/* ---------------- in-page confirm ---------------- */
function ask(text){
  return new Promise(res => {
    $('dlgText').textContent = text; show('dlg');
    const done = v => { show('dlg', false); $('dlgYes').onclick = $('dlgNo').onclick = null; res(v); };
    $('dlgYes').onclick = () => done(true); $('dlgNo').onclick = () => done(false);
  });
}

/* ---------------- Firebase ---------------- */
if (!firebaseConfig.apiKey || firebaseConfig.apiKey === 'PASTE_HERE') {
  showScreen('screenSetup');
  throw new Error('Firebase config missing');
}
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const fs = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });

// name + 4-digit PIN → a hidden Firebase email/password account
async function credsFor(name, pin){
  const bytes = new TextEncoder().encode(normalizeName(name));
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(b=>b.toString(16).padStart(2,'0')).join('').slice(0,32);
  return { email: `u${hash}@hr-tracker.app`, password: `hr-${pin}-pin` };
}

let db = null;          // the user's document
let userRef = null;
let unsub = null;
let viewMonth = monthKey(new Date());
let pending = null;     // { name, emp, oldData } while registering
let busy = false;       // ignore auth events while moving an old account

// The account is the employee number: one Firebase login per number, so nobody can register a number twice.
const empCreds = (emp, pin) => ({ email: `emp${emp}@hr-tracker.app`, password: `hr-${pin}-pin` });

// Remember the login on this device so the app signs in by itself next time
// (iPhone clears website sessions that weren't opened for a while).
// Old format {name, pin} = account made before employee numbers; it is moved on the next sign-up.
const CRED_KEY = 'hr-saved-login';
const saveCred = (emp, pin) => { try { localStorage.setItem(CRED_KEY, JSON.stringify({ emp, pin })); } catch {} };
const loadCred = () => { try { return JSON.parse(localStorage.getItem(CRED_KEY)); } catch { return null; } };
const clearCred = () => { try { localStorage.removeItem(CRED_KEY); } catch {} };
let autoTried = false;

function errText(code){
  return ({
    'auth/too-many-requests':'محاولات كتير. استنى شوية وجرب تاني.',
    'auth/network-request-failed':'مفيش نت. اتأكد من الاتصال وجرب تاني.',
    'auth/operation-not-allowed':'تسجيل الدخول بالإيميل مش مفعّل في Firebase (راجع README).',
  })[code] || `حصل خطأ (${code || 'غير معروف'}).`;
}
const badCred = code => ['auth/invalid-credential','auth/user-not-found','auth/wrong-password'].includes(code);

function readLoginForm(){
  const emp = $('lEmp').value.trim(), pin = $('lPin').value.trim();
  if (!/^\d{3}$/.test(emp)) { msg('loginMsg','الرقم الوظيفي لازم يكون 3 أرقام.'); return null; }
  if (!/^\d{4}$/.test(pin)) { msg('loginMsg','الرقم السري لازم يكون 4 أرقام.'); return null; }
  return { emp, pin };
}

$('loginForm').onsubmit = async e => {
  e.preventDefault();
  const f = readLoginForm(); if (!f) return;
  msg('loginMsg',''); show('newUserBox', false); $('btnLogin').disabled = true;
  const c = empCreds(f.emp, f.pin);
  try { await signInWithEmailAndPassword(auth, c.email, c.password); saveCred(f.emp, f.pin); }
  catch (err) {
    if (badCred(err.code)) {
      msg('loginMsg','الرقم الوظيفي ده مش متسجل، أو الرقم السري غلط. لو دي أول مرة ليك، اكتب اسمك وسجّل.','warn');
      const old = loadCred(); if (old?.name && !$('lName').value) $('lName').value = old.name;
      show('newUserBox');
    } else msg('loginMsg', errText(err.code));
  }
  $('btnLogin').disabled = false;
};

$('btnCreate').onclick = async () => {
  const f = readLoginForm(); if (!f) return;
  const name = $('lName').value.trim().replace(/\s+/g,' ');
  if (!normalizeName(name)) return msg('loginMsg','اكتب اسمك.');
  $('btnCreate').disabled = true; busy = true;
  try {
    // An account made with the old name login on this phone? Read its data so it moves over.
    let oldData = null;
    const old = loadCred();
    if (old?.name && old?.pin) {
      try {
        const oc = await credsFor(old.name, old.pin);
        const u = (await signInWithEmailAndPassword(auth, oc.email, oc.password)).user;
        const snap = await getDoc(doc(fs, 'users', u.uid));
        if (snap.exists()) oldData = snap.data();
        await signOut(auth);
      } catch {}
    }
    pending = { name, emp: f.emp, oldData };
    const c = empCreds(f.emp, f.pin);
    busy = false;
    await createUserWithEmailAndPassword(auth, c.email, c.password);
    saveCred(f.emp, f.pin); show('newUserBox', false);
  } catch (err) {
    busy = false; pending = null;
    if (err.code === 'auth/email-already-in-use') {
      msg('loginMsg','الرقم الوظيفي ده متسجل بالفعل باسم حد، والرقم السري اللي كتبته غلط. لو ده رقمك ومش انت اللي سجلته، كلّم المسؤول عن التطبيق.');
      show('newUserBox', false);
    } else msg('loginMsg', errText(err.code));
    if (!auth.currentUser) showScreen('screenLogin');
  }
  $('btnCreate').disabled = false;
};
$('btnLogout').onclick = async () => { if (await ask('تخرج من حسابك على الجهاز ده؟')) { clearCred(); signOut(auth); } };

function showLogin(){
  const saved = loadCred();
  if (saved?.emp) $('lEmp').value = saved.emp;
  if (saved?.name && !saved?.emp) {
    $('loginIntro').textContent = 'الدخول بقى بالرقم الوظيفي. اكتب رقمك الوظيفي ورقم سري، واكتب اسمك وسجّل، وبياناتك القديمة هتتنقل معاك.';
    $('lName').value = saved.name;
  }
  showScreen('screenLogin');
}

onAuthStateChanged(auth, user => {
  if (busy) return;
  if (unsub) { unsub(); unsub = null; }
  if (!user) {
    db = null;
    const saved = loadCred();
    if (saved?.emp && !autoTried) {            // silent sign-in with the saved employee number + PIN
      autoTried = true; showScreen('screenLoading');
      const c = empCreds(saved.emp, saved.pin);
      signInWithEmailAndPassword(auth, c.email, c.password).catch(err => {
        if (badCred(err.code)) clearCred();
        showLogin();
        if (!badCred(err.code)) msg('loginMsg', errText(err.code));
      });
      return;
    }
    showLogin(); return;
  }
  showScreen('screenLoading');
  userRef = doc(fs, 'users', user.uid);
  unsub = onSnapshot(userRef, snap => {
    if (!snap.exists()) {
      if (snap.metadata.fromCache) return;   // first open on this device: wait for the server answer
      const p = pending || {};
      const base = p.oldData || { settings: {...DEFAULT_SETTINGS}, entries: [], session: null };
      db = { ...base, name: p.name || 'بدون اسم', empId: p.emp || '', createdAt: Date.now() };
      if (p.oldData) setTimeout(() => toast('بياناتك القديمة اتنقلت لرقمك الوظيفي ✔'), 300);
      pending = null;
      save();
    } else {
      const d = snap.data();
      db = { ...d, settings: {...DEFAULT_SETTINGS, ...d.settings}, entries: d.entries || [], session: d.session || null };
    }
    showScreen('screenApp'); fillSettings(); render();
  }, err => { showLogin(); msg('loginMsg', 'مش قادر أقرا بياناتك: ' + esc(err.code)); });
});

function save(){
  db.updatedAt = Date.now();
  setDoc(userRef, JSON.parse(JSON.stringify(db))).catch(err => toast('ماتحفظش: ' + esc(err.code), 'bad'));
}
function toast(text, kind='ok'){ $('toast').innerHTML = `<div class="alert ${kind}" style="margin:0 0 16px">${text}</div>`; setTimeout(()=>{$('toast').innerHTML='';}, 5000); }

/* ---------------- rendering ---------------- */
const S = () => db.settings;
const stats = month => compute(db.entries, month, S());

function renderBalance(){
  const s = S(), st = stats(viewMonth);
  const pct = (v,t) => t ? Math.max(0, Math.min(100, v/t*100)) : 0;
  const color = p => p>50 ? 'var(--accent)' : p>20 ? 'var(--warn)' : 'var(--bad)';
  const bar = (v,t) => `<div class="bar"><span style="width:${pct(v,t)}%;background:${color(pct(v,t))}"></span></div>`;
  let html = `<div class="stat"><div class="label">سماحية التأخير</div>
    <div class="value">${fmtMin(st.allowanceLeft)}</div><div class="muted">من ${fmtMin(s.allowance)}</div>${bar(st.allowanceLeft,s.allowance)}</div>`;
  st.perms.forEach((p,i) => {
    const tag = p.state==='intact' ? '<span class="tag">كامل</span>'
              : p.state==='broken' ? '<span class="tag warn">مكسور</span>' : '<span class="tag bad">خلص</span>';
    html += `<div class="stat"><div class="label">إذن ${i+1} ${tag}</div>
      <div class="value">${fmtMin(p.left)}</div><div class="muted">من ${fmtMin(s.permMinutes)}</div>${bar(p.left,s.permMinutes)}</div>`;
  });
  html += `<div class="stat total"><div class="label">إجمالي الباقي</div>
    <div class="value">${fmtMin(st.totalLeft)}</div><div class="muted">أذونات كاملة متاحة: ${st.intactCount}</div></div>`;
  $('balance').innerHTML = html;

  let a = '';
  if (st.overdraft>0) a = `<div class="alert bad">⚠ عديت الرصيد بـ <strong>${fmtMin(st.overdraft)}</strong>، وده ممكن يتخصم من المرتب.</div>`;
  else if (st.allowanceLeft===0 && s.allowance>0) a = `<div class="alert warn">السماحية خلصت. أي تأخير جاي هيتخصم من الأذونات.</div>`;
  $('balanceAlert').innerHTML = a;

  const rows = st.rows.slice().reverse();
  show('logEmpty', rows.length===0); show('logTable', rows.length>0);
  const typeName = {late:'تأخير', early:'انصراف مبكر', permission:'إذن كامل'};
  $('logBody').innerHTML = rows.map(r => `<tr>
    <td>${new Date(r.date+'T12:00').toLocaleDateString('ar-EG',{weekday:'short',day:'numeric',month:'short'})}</td>
    <td>${typeName[r.type]}${r.note?`<div class="muted">${esc(r.note)}</div>`:''}</td>
    <td>${fmtMin(r.minutes)}</td>
    <td class="muted">${r.used}</td>
    <td><button class="secondary" data-del="${esc(r.id)}">حذف</button></td></tr>`).join('');
  $('monthLabel').textContent = monthName(viewMonth);
}

function phase(p){ ['Idle','Working','Early','Done'].forEach(x => show('state'+x, x===p)); }

function renderSession(){
  $('helloName').textContent = `أهلاً ${db.name}`;
  $('whoName').textContent = db.name;
  $('whoEmp').textContent = db.empId || '—';
  $('shiftHint').textContent = `الساعة المرنة ${S().flexFrom} – ${S().flexTo} · الشيفت ${S().hours} ساعات`;
  const s = db.session;
  if (s && s.date !== dateKey(new Date())) {
    if (s.phase !== 'done') toast(`يوم ${s.date} اتقفل من غير Punch Out. لو مشيت بدري ضيفه من «إضافة يدوية».`, 'warn');
    db.session = null; save();
  }
  if (!db.session) return phase('Idle');
  const x = db.session;
  if (x.phase==='working'){
    phase('Working'); $('inTime').textContent = fmtTime(x.inTs); $('outTime').textContent = fmtTime(dayPlan(x.inTs,S()).end);
    $('lateInfo').innerHTML = x.lateMin>0
      ? `<div class="alert warn">اتأخرت <strong>${fmtMin(x.lateMin)}</strong> بعد ${S().flexTo}، واتخصمت من رصيدك.</div>`
      : `<div class="alert ok">وصلت في الميعاد ✔ مفيش تأخير.</div>`;
  } else if (x.phase==='early'){
    phase('Early');
    const st = stats(monthKey(new Date(x.inTs)));
    $('btnEarlyPerm').disabled = st.intactCount===0;
    $('earlyHint').textContent = st.intactCount===0
      ? `مفيش إذن كامل متاح. رصيدك الباقي ${fmtMin(st.totalLeft)}.`
      : `رصيدك الباقي ${fmtMin(st.totalLeft)} · أذونات كاملة: ${st.intactCount}`;
  } else {
    phase('Done'); $('doneIn').textContent = fmtTime(x.inTs); $('doneOut').textContent = fmtTime(x.outTs);
    $('doneDur').textContent = fmtMin((x.outTs-x.inTs)/6e4);
  }
}

function tick(){
  $('todayLabel').textContent = new Date().toLocaleDateString('ar-EG',{weekday:'long',day:'numeric',month:'long'});
  const s = db?.session; if (!s || s.phase!=='working') return;
  const {start,end} = dayPlan(s.inTs,S()), left = end-Date.now(), abs = Math.abs(left);
  $('countdown').textContent = (left<0?'+':'') + `${pad(Math.floor(abs/3.6e6))}:${pad(Math.floor(abs%3.6e6/6e4))}:${pad(Math.floor(abs%6e4/1000))}`;
  $('ring').style.setProperty('--p', Math.max(0,Math.min(100,(Date.now()-start)/(end-start)*100)).toFixed(2));
  $('ring').classList.toggle('done', left<=0);
  $('ringLabel').textContent = left<=0 ? 'وقت إضافي' : 'متبقي';
  $('btnOut').textContent = left<=0 ? 'Punch Out ✔ خلصت ساعاتك' : 'Punch Out';
  $('btnOut').classList.toggle('ok', left<=0);
  if (left<=0 && !s.notified) { s.notified = true; save(); notifyDone(); }
}

function render(){ if (!db) return; renderBalance(); renderSession(); tick(); }
setInterval(tick, 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });

/* ---------------- actions ---------------- */
function addEntry(date, type, minutes, note){
  const e = { id:uid(), date, type, minutes:Math.round(minutes), note:note||'', ts:Date.now() };
  db.entries.push(e); return e.id;
}

$('btnIn').onclick = () => {
  const now = Date.now(), { lateMin } = dayPlan(now, S());
  db.session = { date: dateKey(new Date(now)), inTs: now, lateMin, phase: 'working' };
  if (lateMin>0) db.session.lateEntryId = addEntry(db.session.date, 'late', lateMin, `حضور ${fmtTime(now)}`);
  viewMonth = monthKey(new Date(now)); save(); render();
};
$('btnOut').onclick = () => {
  const s = db.session, left = Math.round((dayPlan(s.inTs,S()).end - Date.now())/6e4);
  if (left>0) { s.phase='early'; $('earlyMin').value=left; $('earlyMinLbl').textContent=left; save(); render(); }
  else finish(null);
};
function finish(entryId){ Object.assign(db.session, { outTs: Date.now(), phase: 'done', outEntryId: entryId }); save(); render(); }
$('btnEarlyMinutes').onclick = () => {
  const v = Math.max(0, Number($('earlyMin').value)||0);
  finish(v>0 ? addEntry(db.session.date,'early',v,`انصراف ${fmtTime(Date.now())}`) : null);
};
$('btnEarlyPerm').onclick = () => finish(addEntry(db.session.date,'permission',Math.max(0,Number($('earlyMin').value)||0),`انصراف ${fmtTime(Date.now())}`));
$('btnEarlyCancel').onclick = () => { db.session.phase='working'; save(); render(); };
$('btnUndoOut').onclick = () => {
  const s = db.session;
  if (s.outEntryId) db.entries = db.entries.filter(e => e.id !== s.outEntryId);
  delete s.outTs; delete s.outEntryId; s.phase='working'; save(); render();
};

$('mType').onchange = () => { $('mMin').placeholder = $('mType').value==='permission' ? `لحد ${S().permMinutes}` : 'مثلاً 15'; };
$('btnAdd').onclick = async () => {
  const date = $('mDate').value, type = $('mType').value, min = Number($('mMin').value);
  if (!date) return msg('addMsg','اختار التاريخ.');
  if (type!=='permission' && !(min>0)) return msg('addMsg','اكتب عدد الدقائق.');
  if (type==='permission' && stats(date.slice(0,7)).intactCount===0 && !(await ask('مفيش إذن كامل متاح الشهر ده. تسجله برضه؟'))) return;
  addEntry(date, type, min>0 ? min : S().permMinutes, $('mNote').value.trim());
  $('mMin').value=''; $('mNote').value=''; msg('addMsg','اتضاف ✔','ok'); setTimeout(()=>msg('addMsg',''),2500);
  viewMonth = date.slice(0,7); save(); render();
};
$('logBody').onclick = async e => {
  const id = e.target.dataset.del; if (!id) return;
  if (!(await ask('تحذف التسجيل ده؟'))) return;
  db.entries = db.entries.filter(x => x.id !== id); save(); render();
};
function shiftMonth(d){ const [y,m] = viewMonth.split('-').map(Number); viewMonth = monthKey(new Date(y,m-1+d,1)); render(); }
$('prevMonth').onclick = () => shiftMonth(-1);
$('nextMonth').onclick = () => shiftMonth(1);

function fillSettings(){
  const s = S();
  $('sFlexFrom').value=s.flexFrom; $('sFlexTo').value=s.flexTo; $('sHours').value=s.hours;
  $('sAllow').value=s.allowance; $('sPermCount').value=s.permCount; $('sPermMin').value=s.permMinutes;
}
$('btnSaveSettings').onclick = () => {
  db.settings = {
    flexFrom: $('sFlexFrom').value || DEFAULT_SETTINGS.flexFrom, flexTo: $('sFlexTo').value || DEFAULT_SETTINGS.flexTo,
    hours: Number($('sHours').value) || DEFAULT_SETTINGS.hours,
    allowance: Math.max(0, Number($('sAllow').value)||0),
    permCount: Math.max(0, Math.floor(Number($('sPermCount').value)||0)),
    permMinutes: Math.max(0, Number($('sPermMin').value)||0),
  };
  save(); render(); msg('settingsMsg','اتحفظ ✔','ok'); setTimeout(()=>msg('settingsMsg',''),2500);
};

/* ---------------- notification when the shift ends (only while the app is open or in recent background) ---------------- */
$('btnNotify').onclick = async () => {
  if (!('Notification' in window)) return msg('settingsMsg','الموبايل ده مش بيدعم التنبيهات من المتصفح. على الآيفون لازم تثبت التطبيق الأول.','warn');
  const p = await Notification.requestPermission();
  msg('settingsMsg', p==='granted' ? 'تمام ✔ هيجيلك تنبيه لما تكمّل ساعاتك والتطبيق مفتوح.' : 'التنبيهات مقفولة من إعدادات المتصفح.', p==='granted'?'ok':'warn');
};
async function notifyDone(){
  if (!('Notification' in window) || Notification.permission!=='granted') return;
  try { const reg = await navigator.serviceWorker?.ready; reg?.showNotification('خلصت ساعاتك ✔', { body:'تقدر تعمل Punch Out دلوقتي.', icon:'icons/icon-192.png', lang:'ar', dir:'rtl' }); }
  catch {}
}

$('mDate').value = dateKey(new Date());

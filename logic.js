// Pure rules — no DOM, no Firebase. Tested separately.

export const DEFAULT_SETTINGS = { flexFrom:'08:30', flexTo:'09:30', hours:7, allowance:60, permCount:2, permMinutes:120 };

export const pad = n => String(n).padStart(2,'0');
export const dateKey = d => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
export const monthKey = d => `${d.getFullYear()}-${pad(d.getMonth()+1)}`;

export function fmtMin(m){
  m = Math.round(m);
  if (m < 60) return `${m} د`;
  const h = Math.floor(m/60), r = m%60;
  return r ? `${h} س ${r} د` : `${h} س`;
}

function atTime(ts, hhmm){ const d=new Date(ts); const [h,m]=hhmm.split(':').map(Number); d.setHours(h,m,0,0); return d.getTime(); }

/* Flexible hour: arriving before flexFrom counts as flexFrom; between flexFrom and flexTo
   there is no lateness; after flexTo the minutes are lateness and the day ends at flexTo + hours. */
export function dayPlan(inTs, s){
  const from = atTime(inTs, s.flexFrom), to = atTime(inTs, s.flexTo);
  const start = Math.min(Math.max(inTs, from), to);
  return { start, end: start + s.hours*3.6e6, lateMin: Math.max(0, Math.round((inTs-to)/6e4)) };
}

/* Deduction order for late / early minutes:
     1) the monthly allowance
     2) a permission already broken (partly used)
     3) an intact permission, which becomes broken and can no longer be taken as a full permission.
   A "permission" entry uses one intact permission entirely (covering up to permMinutes);
   any minutes beyond that go through the order above.                                       */
export function compute(entries, month, s){
  const st = { allowanceLeft:s.allowance, perms:[], overdraft:0, rows:[] };
  for (let i=0;i<s.permCount;i++) st.perms.push({left:s.permMinutes, state:'intact'});
  const list = entries.filter(e=>e.date.startsWith(month))
    .sort((a,b)=>a.date.localeCompare(b.date) || a.ts-b.ts);

  for (const e of list){
    const used = [];
    let m = e.minutes;
    if (e.type==='permission'){
      const p = st.perms.find(p=>p.state==='intact');
      if (p){ p.left=0; p.state='used'; used.push(`إذن ${st.perms.indexOf(p)+1} كامل`); m = Math.max(0, m - s.permMinutes); }
      else used.push('مفيش إذن كامل متاح ⚠');
    }
    if (m>0){
      const fromA = Math.min(m, st.allowanceLeft);
      if (fromA>0){ st.allowanceLeft-=fromA; m-=fromA; used.push(`السماحية ${fmtMin(fromA)}`); }
      const order = [...st.perms.filter(p=>p.state==='broken'), ...st.perms.filter(p=>p.state==='intact')];
      for (const p of order){
        if (m<=0) break;
        const take = Math.min(m, p.left);
        if (take<=0) continue;
        p.left-=take; m-=take; p.state = p.left>0 ? 'broken' : 'used';
        used.push(`إذن ${st.perms.indexOf(p)+1}: ${fmtMin(take)}`);
      }
      if (m>0){ st.overdraft+=m; used.push(`زيادة ${fmtMin(m)} ⚠`); }
    }
    st.rows.push({...e, used:used.join(' + ')});
  }
  st.totalLeft = st.allowanceLeft + st.perms.reduce((a,p)=>a+p.left,0);
  st.intactCount = st.perms.filter(p=>p.state==='intact').length;
  return st;
}

/* "أحمد" / "احمد" / "  أحمد  " are the same person. */
export function normalizeName(s){
  return s.normalize('NFC').trim().replace(/\s+/g,' ')
    .replace(/[ً-ْـ]/g,'')   // tashkeel + tatweel
    .replace(/[أإآٱ]/g,'ا').replace(/ة/g,'ه').replace(/ى/g,'ي')
    .toLowerCase();
}

import './lifeos-sdk-2.57.0.js';
const {createClient}=globalThis.supabase;
import { supabaseUrl, supabasePublishableKey } from "./supabase-config.js";

const supabase = createClient(supabaseUrl, supabasePublishableKey);
let ownerSession=null,visitAt=0,visitPending=null;
function resetPanel(){
  ownerSession=null;visitAt=0;visitPending=null;
  document.getElementById('ownerEntry')?.remove();
  const panel=document.getElementById('ownerPanel');
  if(panel){panel.close();panel.remove()}
}
async function recordVisit(){
  const uid=state?.id,epoch=generation;
  if(!uid||uid!==window.lifeosUser?.id||document.hidden||!navigator.onLine||visitPending||Date.now()-visitAt<600000)return;
  visitAt=Date.now();
  const req={};visitPending=req;
  try{
    const {data:owner,error}=await supabase.rpc('lifeos_app_visit');
    if(epoch!==generation||uid!==state?.id||req!==visitPending)return;
    if(error)throw error;
    ownerSession=owner===true?uid:null;
    if(!ownerSession)document.getElementById('ownerPanel')?.close();
    window.mountOwnerEntry?.();
  }catch{if(epoch===generation)visitAt=Date.now()-540000}
  finally{if(visitPending===req)visitPending=null}
}
window.mayViewStats=()=>Boolean(ownerSession&&ownerSession===state?.id&&ownerSession===window.lifeosUser?.id&&navigator.onLine);
window.readProviderMeters=async()=>{
  const epoch=generation;
  if(!window.mayViewStats())throw Error('session');
  const {data,error}=await supabase.functions.invoke("lifeos-ai",{body:{kind:"owner_meters"}});
  if(epoch!==generation||!window.mayViewStats())throw Error('session');
  if(error||!data?.meters){
    if([401,403].includes(error?.context?.status))resetPanel();
    throw Error('meters');
  }
  return data;
};
window.readOwnerStats=async()=>{
  const epoch=generation;
  if(!window.mayViewStats())throw Error('session');
  const {data,error,status}=await supabase.rpc('lifeos_owner_stats');
  if(epoch!==generation||!window.mayViewStats())throw Error('session');
  if(status===403||status===401)resetPanel();
  if(error||!data)throw Error('stats');
  return data;
};
window.addEventListener('offline',resetPanel);
window.addEventListener('online',recordVisit);
document.addEventListener('visibilitychange',recordVisit);
document.addEventListener('pointerdown',recordVisit,{passive:true});
document.addEventListener('keydown',recordVisit);
window.lifeosTelegramPrefs=async(uid,values)=>{
  if(!uid||window.lifeosUser?.id!==uid)throw Error('session');
  const table=supabase.from('lifeos_telegram_preferences');
  const {data,error}=await (values?table.upsert({...values,user_id:uid},{onConflict:'user_id'}).select().single():table.select().eq('user_id',uid).maybeSingle());
  if(error||window.lifeosUser?.id!==uid)throw error||Error('session');
  return data;
};
window.lifeosBulletins=async (uid,action,payload)=>{
  if(!uid||uid!==window.lifeosUser?.id)throw Error('session');
  const table=supabase.from('lifeos_bulletins');
  const result=await (action==='publish'?table.insert({body:payload.body,days:payload.days}):
    action==='withdraw'?table.update({withdrawn:true}).eq('id',payload).select('id').single():
    supabase.rpc('lifeos_bell'));
  if(result.error)throw result.error;
  return result.data;
};
const gate = document.getElementById("authGate");
const form = document.getElementById("authForm");
const errorBox = document.getElementById("authError");
const nameField = document.getElementById("authNameField");
const nameInput = document.getElementById("authName");
let saveTimer;
const emptyDashboard = () => ({ tasks: [], notes: [], events: [], reminders: [], activity: [] });

const appleDevice=/iPhone|iPad|iPod/i.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
const homeApp=()=>navigator.standalone===true||matchMedia('(display-mode: standalone)').matches;
async function pushCall(action,subscription){
  const {data,error}=await supabase.functions.invoke('lifeos-push',{body:{action,subscription:subscription?.toJSON()}});
  if(error||!data)throw Error('push');
  return data;
}
async function removeApplePush(){
  if(!appleDevice||!homeApp()||!('serviceWorker' in navigator))return;
  const reg=await navigator.serviceWorker.getRegistration();
  const sub=await reg?.pushManager?.getSubscription();
  if(sub)await sub.unsubscribe();
  const notes=await reg?.getNotifications?.();
  notes?.forEach(n=>n.close());
}
const iphoneOnly=/iPhone/i.test(navigator.userAgent)&&!/Android/i.test(navigator.userAgent);
if(iphoneOnly){
  const style=document.createElement('style');
  style.textContent=`
  #iphoneWelcome{margin:auto;inset:0;padding:24px 18px;max-width:390px;text-align:center;max-height:88dvh;overflow:auto;background:radial-gradient(ellipse at 50% 0%,#393578,transparent 58%),linear-gradient(148deg,#191d4e,#0c1031);color:#f3f5ff}
  #iphoneWelcome::backdrop{background:#030621c9;backdrop-filter:blur(6px)}
  #iphoneWelcome h2{font-size:20px;margin:12px 0}
  #iphoneWelcome .iphone-bell{display:grid;place-items:center;margin:auto;width:64px;height:64px;background:linear-gradient(135deg,#40569c,#613fc7);border:1px solid #939dff75;border-radius:22px;box-shadow:0 6px 25px #735aff50}
  #iphoneWelcome .later{margin-top:14px;width:100%;color:#d5dcff}
  #iphoneWelcome small{display:block;color:#aabbe1;margin-top:12px;line-height:1.9}
  .iphone-push [role=status]{border:1px solid #81baff38;border-radius:15px;background:#627bff14;padding:12px;margin:12px 0;color:#aedfff;font-size:13px;line-height:1.9}
  .iphone-push[data-mode=on] [role=status]{background:#55e3c00d;color:#81f1d2;border-color:#55e3c04a}
  .iphone-push[data-mode=warn] [role=status]{color:#ffcf9f;border-color:#ffc18645;background:#ffb0660b}
  .iphone-push .form-actions{display:grid;grid-template-columns:1fr;gap:8px}
  .iphone-push .btn{width:100%;justify-content:center}
  .iphone-push .note-small{color:#c3caeb;line-height:1.85}
  `;
  document.head.append(style);
  const review=()=>{
    const el=document.querySelector('#osAlerts.iphone-push');
    if(el&&el.closest('details')?.open&&!el.querySelector('button:disabled')&&!document.hidden)void window.bindApplePush(el);
  };
  document.addEventListener('visibilitychange',review);window.addEventListener('online',review);window.addEventListener('offline',review);
}
async function welcomeIphone(){
  const uid=window.lifeosUser?.id;
  if(!iphoneOnly||!uid||!homeApp()||document.hidden||!navigator.onLine||!('serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window))return;
  const seen='lifeos:iphone-intro:'+uid;
  try{if(localStorage.getItem(seen))return}catch{}
  if(Notification.permission!=='default'||document.querySelector('dialog[open]'))return;
  const d=document.createElement('dialog');d.className='modal';d.id='iphoneWelcome';d.setAttribute('aria-labelledby','iphoneWelcomeTitle');
  d.innerHTML='<div class="iphone-bell"><svg width="35" height="35" viewBox="0 0 24 24" fill="none" stroke="#adf4ff" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M5 10a7 7 0 0 1 14 0c0 5 2 5 2 7H3c0-2 2-2 2-7M10 20q2 3 4 0"/><circle cx="18" cy="5" r="3" fill="#ffb772" stroke="#4b439d"/></svg></div><h2 id="iphoneWelcomeTitle">به‌موقع باخبر شو</h2><div class="iphone-push"></div><button type="button" class="btn btn-ghost later">فعلاً نه</button><small>بعداً از پروفایل ← مدیریت اعلان‌ها ← گوشی می‌توانی این گزینه را تغییر بدهی.</small>';
  d.querySelector('.later').onclick=()=>d.close();
  d.onclose=()=>d.remove();document.body.append(d);d.showModal();
  try{localStorage.setItem(seen,'1')}catch{}
  await window.bindApplePush(d.querySelector('.iphone-push'));
}
window.bindApplePush=async box=>{
  if(iphoneOnly&&box){
    box.classList.add('iphone-push');
    box.dataset.mode='check';
    if(homeApp()&&!navigator.onLine){
      box.dataset.mode='warn';box.innerHTML='<p role="status">اینترنت قطع است. بعد از اتصال، وضعیت اعلان را دوباره بررسی می‌کنیم.</p>';return;
    }
  }
  if(!box||!appleDevice)return;
  const seq=box._check=(box._check||0)+1;
  const uid=window.lifeosUser?.id,valid=()=>uid&&box.isConnected&&uid===window.lifeosUser?.id&&seq===box._check;
  if(!homeApp()){
    box.innerHTML='<p>برای دریافت اعلان در آیفون، LIFEOS را با Safari به صفحهٔ اصلی اضافه کن و از آیکون آن باز کن.</p><a class="btn btn-ghost" href="./ios/">راهنمای نصب آیفون</a>';
    return;
  }
  if(!('serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window)){
    box.textContent='اعلان وب به iOS یا iPadOS نسخهٔ ۱۶.۴ یا جدیدتر و نصب روی صفحهٔ اصلی نیاز دارد.';return;
  }
  box.innerHTML='<p class="note-small">اعلان رویداد و یادآور در زمان ثبت‌شده، حتی وقتی برنامه بسته است. برای دریافت اعلان، اتصال اینترنت و همگام‌سازی برنامه لازم است.</p><p role="status">بررسی وضعیت اعلان…</p><div class="form-actions" style="flex-wrap:wrap"></div>';
  const msg=box.querySelector('[role=status]'),buttons=box.querySelector('.form-actions');
  const popup=box.closest('#iphoneWelcome');
  const later=popup?.querySelector('.later');
  if(iphoneOnly){
    box.querySelector('.note-small').textContent=popup?'حتی وقتی LIFEOS بسته است، یادآورها و رویدادهای همگام‌شده را با اتصال اینترنت روی آیفونت دریافت کن.':'برای دریافت به‌موقع، آیفون باید به اینترنت وصل باشد و برنامه‌هایت همگام شده باشند.';
  }
  let reg,keyBytes;
  function button(label,fn,primary=false){
    const b=document.createElement('button');b.type='button';b.className='btn '+(primary?'btn-primary':'btn-ghost');b.textContent=label;buttons.append(b);
    b.onclick=async()=>{
      if(!valid())return;
      [...buttons.children].forEach(x=>x.disabled=true);
      try{await fn()}catch{if(valid())failed()}
      finally{[...buttons.children].forEach(x=>x.disabled=false)}
    };
  }
  function failed(){
    if(Notification.permission==='denied')return blocked();
    if(iphoneOnly)box.dataset.mode='warn';
    buttons.replaceChildren();msg.textContent='ارتباط با سرویس اعلان برقرار نشد. اینترنت را بررسی کن.';
    button('تلاش دوباره',()=>window.bindApplePush(box));
  }
  function blocked(){
    buttons.replaceChildren();msg.textContent='در تنظیمات آیفون به Notifications ← LIFEOS برو و Allow Notifications را روشن کن.';
    if(iphoneOnly){
      box.dataset.mode='warn';
      msg.innerHTML='مجوز اعلان در آیفون بسته است. در تنظیمات گوشی مسیر <bdi>Settings → Notifications → LIFEOS</bdi> را باز کن و <bdi>Allow Notifications</bdi> را روشن کن.';
    }
    button('بررسی دوباره',()=>window.bindApplePush(box));
  }
  function display(on){
    if(!valid())return;
    buttons.replaceChildren();
    if(Notification.permission==='denied')return blocked();
    msg.textContent=on?'اعلان رویدادها و یادآورها روی این دستگاه فعال است.':'اعلان روی این دستگاه غیرفعال است.';
    if(iphoneOnly){
      box.dataset.mode=on?'on':'off';
      msg.textContent=on?'✓ اعلان‌ها فعال‌اند. اگر پیامی نمی‌بینی، تنظیمات Focus و نمایش اعلان روی صفحهٔ قفل را بررسی کن.':Notification.permission==='granted'?'مجوز آیفون روشن است، اما این دستگاه هنوز به اعلان‌های حسابت وصل نیست. برای اتصال دوباره دکمهٔ زیر را بزن.':'هنوز اجازهٔ اعلان نداده‌ای. دکمهٔ زیر را بزن و در پیام آیفون گزینهٔ Allow را انتخاب کن.';
      if(later)later.textContent=on?'تمام':'فعلاً نه';
    }
    if(!on){
      button(iphoneOnly?'فعال کردن اعلان‌ها':'فعال کردن اعلان آیفون',async()=>{
        const permit=Notification.permission==='granted'?'granted':await Notification.requestPermission();
        if(!valid())return;
        if(permit!=='granted')return display(false);
        msg.textContent='در حال فعال‌سازی…';
        const sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:keyBytes});
        if(!valid())return;
        const result=await pushCall('enable',sub);display(result.enabled);
      },true);
      return;
    }
    button('آزمایش اعلان',async()=>{
      msg.textContent='در حال ارسال اعلان آزمایشی…';
      const r=await pushCall('test');
      if(r.expired||r.missing)return display(false);
      msg.textContent=r.sent?'درخواست ارسال پذیرفته شد. اعلان‌های آیفون را بررسی کن.':r.wait?'برای آزمایش دوباره ۳۰ ثانیه صبر کن.':'ارسال موفق نبود. دوباره تلاش کن.';
    },true);
    if(popup)return;
    button('غیرفعال کردن',async()=>{
      await pushCall('disable');await removeApplePush().catch(()=>{});display(false);
    });
  }
  try{
    if(Notification.permission==='denied')return blocked();
    const [registration,key]=await Promise.all([Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>setTimeout(reject,12000))]),pushCall('key')]);
    reg=registration;
    keyBytes=Uint8Array.from(atob(key.publicKey.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
    const sub=await reg.pushManager.getSubscription();
    if(!valid())return;
    const on=sub&&Notification.permission==='granted'&&(await pushCall('status',sub)).enabled;
    if(!on&&sub&&valid()&&!iphoneOnly)await sub.unsubscribe();
    display(!!on);
  }catch{if(valid())failed()}
};
window.lifeosSignOut = async () => {
  if(state?.pending){
    if(!navigator.onLine)throw Error('برای خروج، ابتدا به اینترنت وصل شو تا تغییرات ذخیره شوند.');
    await flush(state);
    if(state?.pending)throw Error('هنوز تغییر ذخیره‌نشده داری.')
  }
  await removeApplePush().catch(()=>{});
  const { error } = await supabase.auth.signOut({scope:'local'});
  if (error) {
    errorBox.textContent = error.message;
    throw error;
  }
};

window.lifeosUpdateName = async (value) => {
  const fullName = String(value ?? "").trim().slice(0, 60);
  if (!fullName) throw new Error("نام نمایشی را وارد کن.");
  if (!window.lifeosUser) throw new Error("برای ذخیرهٔ نام، ابتدا وارد حساب شو.");
  const { data, error } = await supabase.auth.updateUser({ data: { full_name: fullName, name: fullName } });
  if (error) throw error;
  window.lifeosUser = data.user;
  window.lifeosDisplayName = fullName;
  window.lifeosSetDisplayName?.(fullName);
  return fullName;
};

window.createLifeosTelegramLink = async () => {
  const { data, error } = await supabase.functions.invoke("telegram-bot", { body: { action: "link" } });
  if (error || !data?.link) throw new Error(data?.error || error?.message || "ساخت لینک اتصال تلگرام ناموفق بود.");
  return data.link;
};

window.connectLifeosTelegram = async () => {
  const out = document.getElementById("telegramStatus");
  if (!out) return;
  out.hidden = false;
  out.textContent = "در حال آماده‌کردن اتصال امن…";
  try {
    const link = await window.createLifeosTelegramLink();
    out.replaceChildren();
    const p = document.createElement("p");
    p.textContent = "لینک زیر را باز کن و در ربات Start را بزن تا حساب LIFEOS وصل شود. لینک تا ۱۰ دقیقه معتبر است.";
    const a = document.createElement("a");
    a.href = link;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.className = "btn btn-primary";
    a.textContent = "بازکردن @MassistantNbot";
    out.append(p, a);
  } catch (err) {
    out.textContent = err.message;
  }
};

window.askOpenRouter = async (prompt, options = {}) => {
  const { data, error } = await supabase.functions.invoke("lifeos-ai", {
    body: { prompt, webSearch: options.webSearch === true, ...(options.stats?{kind:"daily_suggestion",stats:options.stats}:{}) },
  });
  if (error || data?.error) throw new Error(data?.error || error?.message || "ارتباط با OpenRouter برقرار نشد.");
  return { answer: data.answer, model:data.model, sources: Array.isArray(data.sources) ? data.sources : [] };
};

let state=null, generation=0;
const fields=Object.keys(emptyDashboard());
const key=id=>'lifeos-v2:'+id;
const clone=x=>JSON.parse(JSON.stringify(x));
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
window.lifeosSyncInfo=()=>state&&state.id===window.lifeosUser?.id?{at:state.at,pending:!!state.pending}:null;
const announceSync=()=>window.dispatchEvent(new Event('lifeos-sync'));
function snapshot(s){
  if(state!==s)return;
  try{
    s.revision=Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
    localStorage.setItem(key(s.id),JSON.stringify({data:s.base,versions:s.versions,at:s.at,pending:s.pending||null,revision:s.revision}));
    s.full=false;
  }catch{s.full=true}
}
function valid(d){return fields.every(k=>Array.isArray(d?.[k]))}
function readLocal(id){
  try{
    const c=JSON.parse(localStorage.getItem(key(id)));
    if(c?.versions&&valid(c.data)&&(!c.pending||valid(c.pending)))return c
  }catch{}
  return null
}
function notice(s){
  if(state!==s)return;
  let box=document.getElementById('lifeosSaveNotice');
  const msg=s?.full?'فضای دستگاه کافی نیست. تا ذخیره در سرور برنامه را نبند.':
    s?.conflict?'تغییر هم‌زمان پیدا شد. موارد متفاوت حفظ شدند. برای بستن بزن.':
    s?.error?'همگام‌سازی انجام نشد. برای تلاش دوباره بزن.':
    s&&(!navigator.onLine||s.offline)?(s.pending?'آفلاین · تغییرات روی گوشی ذخیره شد':'آفلاین · نمایش آخرین اطلاعات دستگاه'):'';
  if(!msg){box?.remove();return}
  if(!box){
    box=document.createElement('button');box.id='lifeosSaveNotice';
    box.setAttribute('role','status');
    box.style.cssText='position:fixed;bottom:calc(82px + env(safe-area-inset-bottom));left:50%;transform:translateX(-50%);width:max-content;max-width:90%;padding:8px 14px;background:#232c53;color:#defaff;border:1px solid #7588c6;border-radius:16px;z-index:9999;font:inherit;font-size:12px';
    document.body.append(box)
  }
  box.textContent=msg;
  box.onclick=()=>{if(s.conflict){s.conflict=false;notice(s)}else resumeSync()}
}
async function sync(id,known,patch={}){
  const {data,error}=await supabase.rpc('lifeos_sync',{p_user:id,p_known:known,p_patch:patch});
  if(error)throw error;
  return data;
}
function mergeOffline(s,base,local,remote){
  const out={...remote};
  for(const k of fields){
    if(equal(base[k],local[k]))continue;
    if(equal(base[k],remote[k])){out[k]=local[k];continue}
    const index=rows=>new Map(rows.map(x=>[String(x.id),x]));
    const old=index(base[k]),mine=index(local[k]),server=index(remote[k]);
    const rows=[];
    for(const [id,x] of mine){
      const o=old.get(id),r=server.get(id);
      if(equal(x,r)||equal(o,r)){rows.push(x);continue}
      if(equal(x,o)){if(r)rows.push(r);continue}
      if(k==='activity'){rows.push(x);continue}
      if(o&&r){
        const merged={...r};let clash=false;
        for(const f of new Set([...Object.keys(x),...Object.keys(o)])){
          if(equal(x[f],o[f]))continue;
          if(!equal(r[f],o[f])&&!equal(x[f],r[f])){clash=true;break}
          if(f in x)merged[f]=x[f];else delete merged[f]
        }
        if(!clash){rows.push(merged);continue}
      }
      if(r)rows.push(r);
      rows.push({...x,id:Date.now()+Math.floor(Math.random()*1000000),title:(x.title||'')+' (نسخهٔ آفلاین)'});
      s.conflict=true
    }
    for(const [id,r] of server){
      if(mine.has(id))continue;
      if(!old.has(id)||!equal(old.get(id),r)){
        rows.push(r);if(old.has(id)&&k!=='activity')s.conflict=true
      }
    }
    out[k]=k==='activity'?rows.sort((a,b)=>b.ts-a.ts).slice(0,30):rows
  }
  return out
}
function reconcile(s,result){
  const remote={...s.base,...result.changes};
  const shown=s.pending||s.base;
  const merged=s.pending?mergeOffline(s,s.base,s.pending,remote):remote;
  s.base=remote;s.versions=result.versions;s.pending=equal(merged,remote)?null:merged;
  s.at=Date.now();s.offline=false;s.error=false;
  snapshot(s);
  if(!equal(shown,merged))window.applyLifeosCloudData?.(clone(merged))
}
// A headless Android job may commit the same snapshot while the app is suspended.
function acceptBackground(s){
  if(!s||s!==state)return;
  const c=readLocal(s.id);
  if(!c?.background||c.pending||c.from!==s.revision||s.backgroundAt===c.at)return;
  const shown=s.pending||s.base;
  s.base=c.data;s.versions=c.versions;s.pending=null;s.at=c.at;s.backgroundAt=c.at;
  s.offline=false;s.error=false;s.conflict=!!c.conflict;
  if(!equal(shown,s.base))window.applyLifeosCloudData?.(clone(s.base));
  notice(s);announceSync()
}
window.addEventListener('storage',e=>{
  if(state&&e.key===key(state.id)&&!state.saving)acceptBackground(state)
});
let retryTimer;
function flush(s,refresh=false){
  if(!s||s!==state)return Promise.resolve();
  clearTimeout(saveTimer);
  if(s.saving)return s.saving;
  if(!navigator.onLine){s.offline=true;notice(s);return Promise.resolve()}
  clearTimeout(retryTimer);
  const write=async()=>{
    if(s!==state)return;
    acceptBackground(s);
    let conflicts=0;
    while(state===s){
      if(refresh||s.offline){
        const result=await sync(s.id,s.versions);
        if(state!==s)return;
        reconcile(s,result);refresh=false
      }
      const next=s.pending;
      if(!next)break;
      const patch=Object.fromEntries(fields.filter(k=>!equal(next[k],s.base[k])).map(k=>[k,next[k]]));
      if(Object.keys(patch).length){
        let result;
        try{result=await sync(s.id,s.versions,patch)}
        catch(err){
          if(err.message?.includes('lifeos_conflict')&&conflicts++<2){refresh=true;continue}
          throw err
        }
        if(state!==s)return;
        Object.assign(s.versions,result.versions);
        Object.assign(s.base,clone(patch));s.at=Date.now()
      }
      if(next===s.pending)s.pending=null;
      snapshot(s)
    }
    if(state===s){s.error=false;s.retry=0;notice(s);announceSync()}
  };
  s.saving=(navigator.locks?navigator.locks.request('lifeos-write',write):write()).catch(err=>{
    if(state===s){
      s.offline=true;s.error=navigator.onLine;notice(s);
      s.retry=Math.min(120000,(s.retry||2500)*2);
      retryTimer=setTimeout(()=>{if(state===s)resumeSync()},s.retry)
    }
    throw err
  }).finally(()=>{s.saving=null});
  return s.saving
}
window.persistLifeosCloud=dashboardData=>{
  const s=state;
  if(!s||s.id!==window.lifeosUser?.id)return;
  s.pending=clone(dashboardData);snapshot(s);notice(s);announceSync();
  clearTimeout(saveTimer);
  saveTimer=setTimeout(()=>flush(s).catch(()=>{}),250)
};
function resumeSync(){if(state&&navigator.onLine)flush(state,true).catch(()=>{})}
window.addEventListener('online',resumeSync);
window.addEventListener('offline',()=>{if(state){state.offline=true;state.error=false;notice(state)}});
document.addEventListener('visibilitychange',()=>{
  if(document.hidden){if(state?.pending)flush(state).catch(()=>{})}
  else {acceptBackground(state);if(state?.pending||state?.offline)resumeSync()}
});
async function loadUser(user) {
  const app = document.querySelector(".app");
  if(user && state?.id===user.id){window.lifeosUser=user;return}
  const ticket=++generation;
  if(state&&!state.pending){try{localStorage.removeItem(key(state.id))}catch{}}
  state=null;clearTimeout(saveTimer);clearTimeout(retryTimer);notice(null);
  resetPanel();
  window.lifeosUser = user;
  if (!user) {
    window.lifePhase('login');
    document.querySelectorAll('dialog[open]').forEach(d=>d.close());
    window.lifeosResetView?.();
    window.lifeosDisplayName = "";
    gate.hidden = false;
    if (app) app.style.visibility = "hidden";
    window.applyLifeosCloudData?.(emptyDashboard());
    return;
  }

  window.lifePhase('boot');
  // Keep the previous account's dashboard hidden until the new user's data is loaded.
  gate.hidden = true;
  if (app) app.style.visibility = "hidden";
  errorBox.textContent = "";
  try {
    const cached=readLocal(user.id);
    let result=null;
    if(navigator.onLine){
      try{result=await sync(user.id,cached?.versions||{})}
      catch(err){
        if(!cached||(!/fetch|network|timeout|load failed|aborted/i.test(err.message)&&navigator.onLine))throw err
      }
    }
    if(ticket!==generation)return;
    if(!result&&!cached)throw Error('برای اولین ورود به اینترنت وصل شو.');
    state={id:user.id,base:cached?.data||emptyDashboard(),versions:cached?.versions||{},at:cached?.at||null,pending:cached?.pending||null,offline:!result,revision:cached?.revision,conflict:!!cached?.conflict};
    if(result){
      const remote={...state.base,...result.changes};
      const merged=state.pending?mergeOffline(state,state.base,state.pending,remote):remote;
      state.base=remote;state.versions=result.versions;state.pending=equal(merged,remote)?null:merged;state.at=Date.now();
      snapshot(state)
    }
    const base=state.pending||state.base;
    notice(state);
    announceSync();
    if(state.pending||state.offline)saveTimer=setTimeout(()=>flush(state).catch(()=>{}),500);
    const displayName = String(user.user_metadata?.full_name || user.user_metadata?.name || user.email?.split("@")[0] || "دوست").trim();
    window.lifeosDisplayName = displayName;
    window.lifeosSetDisplayName?.(displayName);
    // A first-time account starts with blank, ready-to-use lists; no demo/local data is copied.
    window.applyLifeosCloudData?.(clone(base));
    gate.hidden = true;
    if (app) app.style.visibility = "visible";
    window.lifePhase('ready');
    if(iphoneOnly)setTimeout(()=>{if(ticket===generation)void welcomeIphone()},550);
    setTimeout(recordVisit,0);
    byId('authPassword').value='';
  } catch (err) {
    if(ticket!==generation)return;
    state=null;
    window.lifePhase('login');
    errorBox.textContent = "خطای اتصال به دیتابیس: " + err.message;
    gate.hidden = false;
    if (app) app.style.visibility = "hidden";
  }
}

const nameHelp = document.getElementById("authHelp");
form.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-mode]");
  if (!button) return;
  const signingUp = button.dataset.mode === "signup";
  nameField.hidden = !signingUp;
  nameInput.required = signingUp;
  if (nameHelp) nameHelp.textContent = signingUp
    ? "برای ساخت حساب، نامت را هم وارد کن تا در داشبورد با همان نام به تو سلام کنم."
    : "برای ادامه، وارد حساب خود شوید یا حساب جدید بسازید.";
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const mode = event.submitter?.dataset.mode || "login";
  const email = document.getElementById("authEmail").value.trim();
  const password = document.getElementById("authPassword").value;
  const fullName = nameInput.value.trim();
  errorBox.textContent = "";
  if (mode === "signup" && !fullName) {
    nameField.hidden = false;
    nameInput.required = true;
    nameInput.focus();
    errorBox.textContent = "نامت را وارد کن تا حسابت ساخته شود.";
    return;
  }

  const buttons = [...form.querySelectorAll("button[data-mode]")];
  buttons.forEach((button) => { button.disabled = true; });
  try {
    const redirectTo = new URL(window.location.pathname, window.location.origin).href;
    const result = mode === "signup"
      ? await supabase.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: redirectTo, data: { full_name: fullName, name: fullName } },
        })
      : await supabase.auth.signInWithPassword({ email, password });
    if (result.error) throw result.error;
    if (mode === "signup" && !result.data.session) {
      errorBox.textContent = "حساب ساخته شد؛ برای ورود، پیام تأیید ارسال‌شده به ایمیلت را بررسی کن.";
    }
  } catch (err) {
    errorBox.textContent = /email rate limit exceeded/i.test(err.message)
      ? "محدودیت موقت ارسال ایمیل Supabase فعال است؛ کمی بعد دوباره تلاش کن."
      : err.message;
  } finally {
    buttons.forEach((button) => { button.disabled = false; });
  }
});

const byId=id=>document.getElementById(id);
const recoverForm=byId('recoverForm'),resetDialog=byId('resetDialog');
let route='telegram',verifying=false,resetUser=null,changing=false;
let recovering=location.hash.includes('type=recovery')&&location.hash.includes('access_token=');
const brokenLink=/[?#&](?:error_code|error)=/.test(location.hash+location.search);
function switchRoute(value){
  route=value;
  const tg=value==='telegram';
  byId('telegramStep').hidden=!tg;byId('mailStep').hidden=tg;
  byId('recoverOtp').disabled=!tg;
  byId('recoverSend').textContent=tg?'تأیید کد':'ارسال لینک بازیابی';
  byId('recoveryMsg').textContent='';
  recoverForm.querySelectorAll('[data-route]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.route===route)));
}
function clearLogin(){
  form.reset();nameField.hidden=true;nameInput.required=false;
  byId('authPassword').type='password';
  byId('togglePassword').setAttribute('aria-pressed','false');
  byId('togglePassword').setAttribute('aria-label','نمایش گذرواژه');
  byId('authHelp').textContent='برای ادامه، وارد حساب خود شوید یا حساب جدید بسازید.';
  errorBox.textContent='';recoverForm.reset();recoverForm.hidden=true;form.hidden=false;
}
byId('forgotPass').onclick=()=>{
  byId('recoverEmail').value=byId('authEmail').value.trim();
  byId('authPassword').value='';form.hidden=true;recoverForm.hidden=false;
  switchRoute('telegram');byId('recoverEmail').focus();
};
byId('returnLogin').onclick=()=>{
  if(verifying)return;
  byId('authEmail').value=byId('recoverEmail').value;
  recoverForm.reset();recoverForm.hidden=true;form.hidden=false;
  errorBox.textContent='';byId('authEmail').focus();
};
recoverForm.querySelectorAll('[data-route]').forEach(b=>b.onclick=()=>{if(!verifying)switchRoute(b.dataset.route)});
function openReset(user,fromRecovery){
  if(!user)return;
  recovering=fromRecovery;resetUser=user.id;
  if(fromRecovery){
    ++generation;clearTimeout(saveTimer);
    state=null;gate.hidden=true;window.lifePhase('reset');
    document.querySelectorAll('dialog[open]').forEach(d=>{if(d!==resetDialog)d.close()});
    try{sessionStorage.setItem('lifeReset',user.id)}catch{}
  }
  byId('resetHint').textContent='حساب '+user.email+' • این تغییر فقط برای ورود به LifeOS است.';
  byId('resetForm').reset();byId('resetMsg').textContent='';
  if(!resetDialog.open)resetDialog.showModal();
}
document.addEventListener('click',e=>{if(e.target.closest('[data-change-password]'))openReset(window.lifeosUser,false)});
recoverForm.onsubmit=async e=>{
  e.preventDefault();if(verifying)return;
  const email=byId('recoverEmail').value.trim(),msg=byId('recoveryMsg');
  const token=byId('recoverOtp').value.trim().replace(/[۰-۹٠-٩]/g,d=>String(d.charCodeAt(0)%16));
  if(route==='telegram'&&!/^\d{6,10}$/.test(token)){msg.textContent='کد عددی ربات را وارد کن.';return}
  verifying=true;byId('recoverSend').disabled=true;msg.textContent='در حال بررسی…';
  try{
    if(route==='email'){
      const {error}=await supabase.auth.resetPasswordForEmail(email,{redirectTo:new URL(location.pathname,location.origin).href});
      if(error)throw error;
      msg.textContent='اگر این آدرس امکان دریافت لینک داشته باشد، ایمیل برایت ارسال می‌شود. پوشهٔ هرزنامه را هم بررسی کن.';
    }else{
      const {data,error}=await supabase.auth.verifyOtp({email,token,type:'recovery'});
      if(error||!data?.session)throw error||Error();
      byId('recoverOtp').value='';openReset(data.session.user,true);
    }
  }catch(err){
    msg.textContent=err?.status===429?'کمی صبر کن و دوباره تلاش کن.':route==='email'?'ارسال ایمیل در دسترس نیست. اگر تلگرام را قبلاً وصل کرده‌ای، از آن استفاده کن.':'ایمیل یا کد معتبر نیست یا کد منقضی شده. اتصال اینترنت را هم بررسی کن.';
  }finally{verifying=false;byId('recoverSend').disabled=false}
};
function endReset(){
  try{sessionStorage.removeItem('lifeReset')}catch{}
  recovering=false;resetUser=null;byId('resetForm').reset();resetDialog.close();
}
async function cancelReset(){
  if(changing)return;
  if(recovering){
    const {error}=await supabase.auth.signOut({scope:'local'});
    if(error){byId('resetMsg').textContent='خروج انجام نشد. دوباره تلاش کن.';return}
  }
  endReset();
}
resetDialog.oncancel=e=>{e.preventDefault();void cancelReset()};
byId('resetCancel').onclick=cancelReset;
byId('resetForm').onsubmit=async e=>{
  e.preventDefault();if(changing)return;
  const password=byId('nextPassword').value,msg=byId('resetMsg');
  if(password!==byId('repeatPassword').value){msg.textContent='دو گذرواژه یکسان نیستند.';return}
  changing=true;byId('resetSave').disabled=true;msg.textContent='در حال ذخیره…';
  try{
    const {data:{session}}=await supabase.auth.getSession();
    if(!session||session.user.id!==resetUser)throw Error();
    const {data,error}=await supabase.auth.updateUser({password});
    if(error)throw error;
    const go=recovering;endReset();clearLogin();
    if(go)await loadUser(data.user);
    const t=byId('toast');t.textContent='گذرواژهٔ LifeOS تغییر کرد.';t.classList.add('show');setTimeout(()=>t.classList.remove('show'),3000);
  }catch(err){
    msg.textContent=err?.code==='same_password'?'رمز جدید باید با رمز قبلی متفاوت باشد.':'رمز ذخیره نشد. رمز قوی‌تری انتخاب کن یا دوباره وارد حساب شو.';
  }finally{changing=false;byId('resetSave').disabled=false}
};
// An expired session may wait for a token refresh. Only reopen an existing local dashboard offline.
if(!navigator.onLine&&!recovering&&!brokenLink){
  try{
    const authKey='sb-'+new URL(supabaseUrl).hostname.split('.')[0]+'-auth-token';
    const u=JSON.parse(localStorage.getItem(authKey))?.user;
    if(u?.id&&readLocal(u.id)&&!sessionStorage.getItem('lifeReset'))void loadUser(u)
  }catch{}
}
supabase.auth.onAuthStateChange((event,session)=>{
  const user=session?.user;
  if(event==='SIGNED_OUT'){
    endReset();clearLogin();void loadUser(null);return;
  }
  if(verifying&&user)return;
  if(event==='INITIAL_SESSION'&&!user&&!navigator.onLine&&state?.offline)return;
  if(!user){
    if(recovering&&event==='INITIAL_SESSION')recovering=false;
    void loadUser(null);
    if(brokenLink)errorBox.textContent='لینک معتبر نیست یا منقضی شده است. دوباره درخواست بده.';
    return;
  }
  let pending=false;
  try{pending=sessionStorage.getItem('lifeReset')===user.id}catch{}
  if(event==='PASSWORD_RECOVERY'||pending||recovering){
    if(!changing&&!resetDialog.open)openReset(user,true);
    return;
  }
  if(!changing)void loadUser(user);
});
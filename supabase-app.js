import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.0";
import { supabaseUrl, supabasePublishableKey } from "./supabase-config.js";

const supabase = createClient(supabaseUrl, supabasePublishableKey);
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

window.lifeosSignOut = async () => {
  await flush(state);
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
    body: { prompt, webSearch: options.webSearch === true },
  });
  if (error || data?.error) throw new Error(data?.error || error?.message || "ارتباط با OpenRouter برقرار نشد.");
  return { answer: data.answer, sources: Array.isArray(data.sources) ? data.sources : [] };
};

let state=null, generation=0;
const fields=Object.keys(emptyDashboard());
const key=id=>'lifeos-v2:'+id;
const clone=x=>JSON.parse(JSON.stringify(x));
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
window.lifeosSyncInfo=()=>state&&state.id===window.lifeosUser?.id?{at:state.at,pending:!!state.pending}:null;
const announceSync=()=>window.dispatchEvent(new Event('lifeos-sync'));
function cache(s){
  if(state!==s)return;
  try {localStorage.setItem(key(s.id),JSON.stringify({data:s.base,versions:s.versions}));} catch {}
}
async function sync(id,known,patch={}){
  const {data,error}=await supabase.rpc('lifeos_sync',{p_user:id,p_known:known,p_patch:patch});
  if(error)throw error;
  return data;
}
function saveNotice(s,err){
  let box=document.getElementById('lifeosSaveNotice');
  if(!err){box?.remove();return}
  if(!box){
    box=document.createElement('button');box.id='lifeosSaveNotice';
    box.style.cssText='position:fixed;bottom:80px;right:5%;max-width:90%;padding:12px;background:#502641;color:white;z-index:99999;border-radius:12px';
    document.body.append(box);
  }
  box.textContent=err.message?.includes('lifeos_conflict')?
    'این بخش در دستگاه دیگری تغییر کرده. تغییرات این صفحه ذخیره نشد. قبل از باز کردن دوباره، تغییراتت را کپی کن.':
    'ذخیره انجام نشد. برای تلاش دوباره بزن.';
  box.onclick=()=>flush(s).catch(()=>{});
}
function flush(s){
  if(!s||s!==state)return Promise.resolve();
  clearTimeout(saveTimer);
  if(s.saving)return s.saving;
  if(!s.pending)return Promise.resolve();
  s.saving=(async()=>{
    while(s===state && s.pending){
      const next=s.pending;
      const patch=Object.fromEntries(fields.filter(k=>!equal(next[k],s.base[k])).map(k=>[k,next[k]]));
      if(Object.keys(patch).length){
        let result;
        try{result=await sync(s.id,s.versions,patch)}
        catch(err){
          if(!err.message?.includes("lifeos_conflict")||!patch.activity)throw err;
          const fresh=await sync(s.id,s.versions);
          if(!fresh.changes.activity||Object.keys(patch).some(k=>k!=="activity"&&fresh.changes[k]))throw err;
          const oldIds=new Set(s.base.activity.map(x=>String(x.id)));
          const added=patch.activity.filter(x=>!oldIds.has(String(x.id)));
          const ids=new Set(added.map(x=>String(x.id)));
          patch.activity=[...added,...fresh.changes.activity.filter(x=>!ids.has(String(x.id)))].slice(0,30);
          result=await sync(s.id,{...s.versions,activity:fresh.versions.activity},patch);
          s.extra=patch.activity;
        }
        if(s!==state)return;
        Object.assign(s.versions,result.versions);
        Object.assign(s.base,clone(patch));
        s.at=Date.now();cache(s);
      }
      if(next===s.pending)s.pending=null;
      announceSync();
      saveNotice(s,null);
    }
  })().catch(err=>{if(s===state)saveNotice(s,err);throw err}).finally(()=>{s.saving=null});
  return s.saving;
}
window.persistLifeosCloud = dashboardData=>{
  const s=state;
  if(!s||s.id!==window.lifeosUser?.id)return;
  const copy=clone(dashboardData);
  if(s.extra){const ids=new Set(copy.activity.map(x=>String(x.id)));copy.activity=[...copy.activity,...s.extra.filter(x=>!ids.has(String(x.id)))].sort((a,b)=>b.ts-a.ts).slice(0,30)}
  s.pending=copy;announceSync();
  clearTimeout(saveTimer);
  saveTimer=setTimeout(()=>flush(s).catch(()=>{}),250);
};
window.addEventListener('online',()=>flush(state).catch(()=>{}));
document.addEventListener('visibilitychange',()=>{if(document.hidden)flush(state).catch(()=>{})});
async function loadUser(user) {
  const app = document.querySelector(".app");
  if(user && state?.id===user.id){window.lifeosUser=user;return}
  const ticket=++generation;
  if(state){try{localStorage.removeItem(key(state.id))}catch{}}
  state=null;clearTimeout(saveTimer);saveNotice(null,null);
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
    let cached;
    try{cached=JSON.parse(localStorage.getItem(key(user.id)))}catch{}
    if(!cached?.versions||!fields.every(k=>Array.isArray(cached?.data?.[k])))cached=null;
    const result=await sync(user.id,cached?.versions||{});
    if(ticket!==generation)return;
    const base={...emptyDashboard(),...cached?.data,...result.changes};
    state={id:user.id,base,versions:result.versions,at:Date.now()};
    cache(state);
    const displayName = String(user.user_metadata?.full_name || user.user_metadata?.name || user.email?.split("@")[0] || "دوست").trim();
    window.lifeosDisplayName = displayName;
    window.lifeosSetDisplayName?.(displayName);
    // A first-time account starts with blank, ready-to-use lists; no demo/local data is copied.
    window.applyLifeosCloudData?.(clone(base));
    gate.hidden = true;
    if (app) app.style.visibility = "visible";
    window.lifePhase('ready');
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
supabase.auth.onAuthStateChange((event,session)=>{
  const user=session?.user;
  if(event==='SIGNED_OUT'){
    endReset();clearLogin();void loadUser(null);return;
  }
  if(verifying&&user)return;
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
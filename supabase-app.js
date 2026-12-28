import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.0";
import { supabaseUrl, supabasePublishableKey } from "./supabase-config.js";

const supabase = createClient(supabaseUrl, supabasePublishableKey);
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
  const { error } = await supabase.auth.signOut();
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
        cache(s);
      }
      if(next===s.pending)s.pending=null;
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
  s.pending=copy;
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
    window.lifeosDisplayName = "";
    gate.hidden = false;
    if (app) app.style.visibility = "hidden";
    window.applyLifeosCloudData?.(emptyDashboard());
    return;
  }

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
    state={id:user.id,base,versions:result.versions};
    cache(state);
    const displayName = String(user.user_metadata?.full_name || user.user_metadata?.name || user.email?.split("@")[0] || "دوست").trim();
    window.lifeosDisplayName = displayName;
    window.lifeosSetDisplayName?.(displayName);
    // A first-time account starts with blank, ready-to-use lists; no demo/local data is copied.
    window.applyLifeosCloudData?.(clone(base));
    gate.hidden = true;
    if (app) app.style.visibility = "visible";
  } catch (err) {
    if(ticket!==generation)return;
    state=null;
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

supabase.auth.onAuthStateChange((_event, session) => { void loadUser(session?.user || null); });


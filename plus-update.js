(()=>{
  const tag=new URLSearchParams(location.search).get('appVersion')||'';
  const legacy=tag==='20261130-settings-order';
  const match=/^alerts-([0-9]+)$/.exec(tag);
  if((!legacy&&!match)||!/Android/i.test(navigator.userAgent))return;
  const installed=legacy?1:Number(match[1]),app=document.querySelector('.app');
  const dialog=document.createElement('dialog');
  dialog.id='plusUpdate';
  dialog.dir='rtl';
  dialog.setAttribute('aria-labelledby','plusHeading');
  dialog.innerHTML=`<style>
  #plusUpdate{margin:auto;padding:24px;width:min(360px,90vw);border:1px solid #474578;border-radius:22px;background:radial-gradient(ellipse at 85% 0%,#243876 0%,#141939 65%);color:#fff;font:inherit;text-align:right;box-shadow:0 20px 70px #03051f80}
  #plusUpdate::backdrop{background:#020518b8}
  #plusUpdate h3{margin:12px 0 6px;font-size:18px}
  #plusUpdate p{font-size:13px;line-height:2;color:#c2cbed;margin:10px 0 18px}
  #plusUpdate b{color:#66e8f9;letter-spacing:1px;font:700 14px sans-serif}
  #plusUpdate footer{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
  #plusUpdate a{text-decoration:none;flex:1}
  #plusUpdate [hidden]{display:none}
  </style><b dir="ltr">LIFEOS +</b><h3 id="plusHeading"></h3><p></p><footer><a class="btn btn-primary">دانلود نسخهٔ جدید</a><button type="button" class="btn btn-ghost">بعداً</button></footer>`;
  document.body.append(dialog);
  const title=dialog.querySelector('h3'),desc=dialog.querySelector('p'),link=dialog.querySelector('a'),later=dialog.querySelector('button');
  let active=0,checking=false,last=0;
  function show(heading,body,url){
    title.textContent=heading;desc.textContent=body;
    link.hidden=!url;link.href=url||'#';later.textContent=url?'بعداً':'بستن';
    if(!dialog.open)dialog.showModal();
  }
  function postpone(){
    if(active)try{localStorage.setItem('plus-later-'+active,String(Date.now()+86400000))}catch{}
    dialog.close();
  }
  later.onclick=postpone;
  dialog.oncancel=postpone;
  link.onclick=()=>dialog.close();
  async function check(manual=false){
    if(checking||document.hidden||app.style.visibility==='hidden'||dialog.open)return;
    if(!manual && (Date.now()-last<300000||document.querySelector('dialog[open]')))return;
    checking=true;last=Date.now();
    const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),10000);
    try{
      const res=await fetch('./downloads/latest.json?t='+Math.floor(last/300000),{cache:'no-store',signal:ctrl.signal});
      if(!res.ok)throw Error();
      const {code,version,commit,notes}=await res.json();
      if(!Number.isSafeInteger(code)||!/^\d+\.\d+\.\d+$/.test(version)||!/^([a-f0-9]{40})$/.test(commit))throw Error();
      if(document.hidden||app.style.visibility==='hidden'||document.querySelector('dialog[open]'))return;
      active=0;
      if(code<=installed){if(manual)show('برنامه به‌روز است','نسخهٔ جدیدتری برای نصب وجود ندارد.');return}
      let until=0;try{until=Number(localStorage.getItem('plus-later-'+code))}catch{}
      if(!manual && Date.now()<until)return;
      active=code;
      if(legacy)link.textContent='دانلود LIFEOS+';
      show(legacy?'نصب LIFEOS+ نسخهٔ '+version:'نسخهٔ '+version+' آماده است',legacy?'نسخهٔ جدید کنار برنامهٔ فعلی نصب می‌شود. فایل را باز کن و «نصب» را بزن. با همان حساب وارد LIFEOS+ شو و قبل از حذف برنامهٔ قبلی، اطلاعاتت را بررسی کن.':notes+' پس از دانلود، فایل را باز کن و «به‌روزرسانی» را بزن.',
       'https://raw.githubusercontent.com/mohsennabavi82-cyber/Assistant-/'+commit+'/downloads/LIFEOS-Plus-'+version+'.apk');
    }catch{if(manual)show('بررسی انجام نشد','اتصال اینترنت را بررسی کن و دوباره تلاش کن.');else last=0}
    finally{clearTimeout(timer);checking=false}
  }
  document.addEventListener('click',e=>{if(e.target.closest('[data-check-update]'))check(true)});
  new MutationObserver(()=>check()).observe(app,{attributes:true,attributeFilter:['style']});
  document.addEventListener('visibilitychange',()=>check());
  window.addEventListener('online',()=>check());
  setInterval(()=>check(),3600000);
  check();
})();
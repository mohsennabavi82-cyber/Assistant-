// Cache only public LIFEOS assets. Session responses and user data never go here.
const name='lifeos-shell-3';
const base=self.registration.scope;
const page=new URL('LIFEOS-dark2.html',base);
const files=['LIFEOS-dark2.html','supabase-app.js?offline=1&stats=3&push=1','lifeos.webmanifest','apple-touch-icon.png','ios/','lifeos-sdk-2.57.0.js','supabase-config.js','plus-update.js'].map(x=>new URL(x,base).href);
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const shell=await caches.open(name);
  await shell.addAll(files.map(url=>new Request(url,{cache:'reload'})));
  await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const key of await caches.keys())if(key.startsWith('lifeos-shell-')&&key!==name)await caches.delete(key);
  await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
  const req=event.request,u=new URL(req.url);
  if(req.method!=='GET'||u.origin!==page.origin)return;
  const key=u.pathname===page.pathname&&req.mode==='navigate'?page.href:u.href;
  if(!files.includes(key))return;
  event.respondWith((async()=>{
    const shell=await caches.open(name);
    const cached=await shell.match(key);
    if(cached&&self.navigator.onLine===false)return cached;
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),cached?5000:20000);
    try{
      const r=await fetch(key,{cache:'no-cache',signal:controller.signal});
      if(!r.ok||r.redirected)return cached||r;
      try{await shell.put(key,r.clone())}catch{}
      return r
    }catch(err){if(cached)return cached;throw err}
    finally{clearTimeout(timer)}
  })());
});
self.addEventListener('push',event=>{
  let msg={};
  try{msg=event.data?.json()||{}}catch{}
  event.waitUntil(self.registration.showNotification(String(msg.title||'LIFEOS'),{
    body:String(msg.body||'برنامه‌ات را بررسی کن.'),tag:String(msg.tag||'lifeos'),
    icon:new URL('apple-touch-icon.png',base).href,lang:'fa',dir:'rtl'
  }));
});
self.addEventListener('notificationclick',event=>{
  event.notification.close();
  event.waitUntil((async()=>{
    const tabs=await self.clients.matchAll({type:'window',includeUncontrolled:true});
    const app=tabs.find(c=>new URL(c.url).origin===page.origin&&new URL(c.url).pathname===page.pathname);
    if(app)return app.focus();
    return self.clients.openWindow(page.href);
  })());
});
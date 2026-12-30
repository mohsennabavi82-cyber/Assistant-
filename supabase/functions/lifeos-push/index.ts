import webpush from "npm:web-push@3.6.7";
const url=Deno.env.get("SUPABASE_URL")!,key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const headers={"Content-Type":"application/json","Cache-Control":"no-store","Access-Control-Allow-Origin":"https://mohsennabavi82-cyber.github.io","Access-Control-Allow-Headers":"authorization, apikey, x-client-info, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
function reply(body:unknown,status=200){return new Response(JSON.stringify(body),{headers,status})}
async function rpc(name:string,args:any={}){
 const r=await fetch(url+"/rest/v1/rpc/"+name,{method:"POST",headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json"},body:JSON.stringify(args),signal:AbortSignal.timeout(6000)});
 if(!r.ok)throw Error("rpc "+name+" "+r.status);
 const t=await r.text();return t?JSON.parse(t):null;
}
let cache:any;
async function credentials(){
 if(!cache){
  cache=await rpc("lifeos_push_keys",{p_seed:null});
  if(!cache)cache=await rpc("lifeos_push_keys",{p_seed:webpush.generateVAPIDKeys()});
 }
 return cache;
}
function apple(s:any){
 return typeof s?.endpoint==="string"&&s.endpoint.length<=1600&&/^https:\/\/web\.push\.apple\.com\/[A-Za-z0-9_~./%+=-]+$/.test(s.endpoint)&&
 /^[\w-]{87}$/.test(s.keys?.p256dh)&&/^[\w-]{22}$/.test(s.keys?.auth);
}
function prepare(s:any,keys:any,test:boolean){
 if(!apple(s))throw Error("invalid subscription");
 const title=test?"LIFEOS":s.kind==="event"?"رویداد":"یادآوری";
 const body=test?"اعلان آزمایشی آیفون با موفقیت رسید.":s.reminder_time+" · "+s.title;
 const payload=JSON.stringify({title,body,tag:test?"test":s.kind+"-"+s.item_id+"-"+s.due_at});
 return webpush.generateRequestDetails({endpoint:s.endpoint,keys:s.keys},payload,{TTL:test?60:300,urgency:"high",vapidDetails:{subject:"https://mohsennabavi82-cyber.github.io/Assistant-/",...keys}});
}
async function deliver(s:any,keys:any,test=false){
 let status=0;
 try{
  const req=prepare(s,keys,test);
  const h=new Headers(req.headers);
  h.delete("content-length");
  const r=await fetch(s.endpoint,{method:"POST",headers:h,body:new Uint8Array(req.body),redirect:"error",signal:AbortSignal.timeout(6500)});
  status=r.status;await r.body?.cancel();
 }catch{console.warn("webpush delivery unavailable")}
 return {id:s.id,kind:s.kind,item:s.item_id,due:s.due_at,status};
}
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return reply({});
 if(req.method!=="POST")return reply({},405);
 try{
  const token=req.headers.get("x-lifeos-cron-token");
  if(token){
   if(!await rpc("validate_lifeos_reminder_cron",{p_token:token}))return reply({},401);
   const due=await rpc("lifeos_claim_webpush");
   if(!due.length)return reply({sent:0});
   const keys=await credentials();let sent=0;
   while(due.length){
    const results=await Promise.all(due.splice(0,10).map((s:any)=>deliver(s,keys)));
    await rpc("lifeos_finish_webpush",{p_results:results});
    sent+=results.filter(x=>x.status>=200&&x.status<300).length;
   }
   return reply({sent});
  }
  const authorization=req.headers.get("authorization")||"";
  if(!authorization.startsWith("Bearer "))return reply({},401);
  const auth=await fetch(url+"/auth/v1/user",{headers:{apikey:key,Authorization:authorization},signal:AbortSignal.timeout(6000)});
  if(!auth.ok)return reply({},401);
  const {id}=await auth.json();
  const part=authorization.split(".")[1].replace(/-/g,"+").replace(/_/g,"/");
  const claims=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(part),c=>c.charCodeAt(0))));
  if(claims.sub!==id||!claims.session_id)return reply({},401);
  const {action,subscription}=await req.json();
  if(action==="key")return reply({publicKey:(await credentials()).publicKey});
  if(!["status","enable","disable","test"].includes(action))return reply({},400);
  const sub=subscription?{endpoint:subscription.endpoint,keys:{auth:subscription.keys?.auth,p256dh:subscription.keys?.p256dh}}:null;
  if(action==="enable"){
    if(!apple(sub))return reply({error:"invalid"},400);
    try{prepare(sub,await credentials(),true)}catch{return reply({error:"subscription"},400)}
  }
  const result=await rpc("lifeos_push_device",{p_user:id,p_sid:claims.session_id,p_action:action,p_sub:sub});
  if(action!=="test")return reply({enabled:result.enabled===true});
  if(result.wait)return reply({wait:true});
  if(!result.id)return reply({missing:true});
  const delivery=await deliver(result,await credentials(),true);
  if([404,410].includes(delivery.status))await rpc("lifeos_finish_webpush",{p_results:[delivery]});
  return reply({sent:delivery.status>=200&&delivery.status<300,expired:[404,410].includes(delivery.status)});
 }catch(e){console.warn("push request failed",e instanceof Error?e.name:"error");return reply({error:"unavailable"},503)}
});
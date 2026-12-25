// Household sync (firebase-sync.js): several phones and page frames against one fake server.
// Run: node budget/tests/firebase-sync-merge.cjs
const vm=require('vm'),fs=require('fs'),assert=require('assert');
const file=process.argv[2]||require('path').join(__dirname,'../firebase-sync.js');const src=fs.readFileSync(file,'utf8');
const server={};const refs=[];const wait=ms=>new Promise(r=>setTimeout(r,ms));
function notify(k){refs.filter(r=>r.key===k&&r.dev.online).forEach(r=>setTimeout(()=>r.cb(snap(server[k])),5));}
const snap=v=>({exists:()=>v!=null,val:()=>v??null});
function phone(){return {ls:new Map(),online:true,frames:[]};}
function open(dev,path='/budget/budget.html',active=true){
 class Storage{getItem(k){return dev.ls.has(k)?dev.ls.get(k):null;}setItem(k,v){const old=dev.ls.get(k)??null;v=String(v);if(dev.full)throw Error('quota');dev.ls.set(k,v);if(old!==v)dev.frames.forEach(f=>{if(f.ls!==this&&!f.closed)setTimeout(()=>f.fire('storage',{key:k,newValue:v,oldValue:old,storageArea:f.ls}),1);});}removeItem(k){dev.ls.delete(k);}}
 const ls=new Storage(),h={},dh={},f={ls,closed:false,typing:false,events:[]};
 f.fire=(t,e={})=>{if(!f.closed)(h[t]||[]).slice().forEach(x=>x({type:t,...e}));};
 const db={ref:key=>({
  get:async()=>{await wait(10);if(!dev.online)throw Error('offline');return snap(server[key]);},
  on:(e,cb)=>{if(key==='.info/connected'){f.conn=cb;setTimeout(()=>cb({val:()=>dev.online}),2);return;}const r={key,cb,dev,f};refs.push(r);if(server[key]!=null)setTimeout(()=>cb(snap(server[key])),5);},
  set:async v=>{if(!dev.online)await new Promise(()=>{});await wait(10);server[key]=v;notify(key);},
  transaction:async fn=>{fn(null);if(!dev.online)throw Error('disconnect');await wait(10);if(f.closed)return new Promise(()=>{});if(!dev.online)throw Error('disconnect');const v=fn(server[key]??null);await wait(5);const v2=fn(server[key]??null);server[key]=v2;notify(key);return {committed:true,snapshot:snap(v2)};}
 })};
 const doc={hidden:false,get activeElement(){return f.typing?{tagName:'INPUT',type:'text'}:{tagName:'BODY'};},hasFocus:()=>true,addEventListener:(t,x)=>(dh[t]=dh[t]||[]).push(x),querySelector:()=>null,getElementById:()=>null,createElement:()=>({}),head:{appendChild(){}}};
 f.dfire=t=>(dh[t]||[]).forEach(x=>x({}));
 const w={localStorage:ls,Storage,document:doc,location:{pathname:path,search:'',href:'https://x'+path},navigator:{userActivation:{hasBeenActive:active}},console:{log(){},warn(){}},setTimeout:(fn,ms)=>setTimeout(()=>f.closed||fn(),ms),clearTimeout,setInterval:(fn,ms)=>{const i=setInterval(()=>f.closed?clearInterval(i):fn(),ms);i.unref();return i;},clearInterval,URL,URLSearchParams,structuredClone,JSON,Date,
  Event:class{constructor(t){this.type=t;}},CustomEvent:class{constructor(t,o){this.type=t;this.detail=o.detail;}},
  addEventListener:(t,x)=>(h[t]=h[t]||[]).push(x),dispatchEvent:e=>{f.events.push(e.detail?.key||e.type);(h[e.type]||[]).forEach(x=>x(e));},
  firebase:{apps:[1],app:()=>({}),database:()=>db}};
 w.window=w;f.w=w;vm.createContext(w);vm.runInContext(src,w);
 dev.frames.push(f);f.boot=()=>f.dfire('DOMContentLoaded');f.close=()=>{f.closed=true;};
 f.get=k=>JSON.parse(ls.getItem(k));f.set=(k,v)=>ls.setItem(k,JSON.stringify(v));f.blur=()=>{f.typing=false;f.dfire('focusout');};
 return f;}
const BOOT=Number(process.argv[3]||80);const J=JSON.stringify,S=k=>JSON.parse(server[k]);let n=0,bad=0;
async function t(name,fn){for(const k in server)delete server[k];refs.length=0;try{await fn();n++;console.log('ok  ',name);}catch(e){bad++;console.log('FAIL',name,'\n     ',String(e.message).split('\n').slice(0,12).join('\n      '));}}
(async()=>{
const L=(...a)=>a.map(([id,x])=>({id,x}));
await t('vanlig ändring sparas',async()=>{server.sh_lists=J(L([1,'a']));const p=phone(),f=open(p);f.boot();await wait(BOOT);const v=f.get('sh_lists');v.push({id:2,x:'b'});f.set('sh_lists',v);await wait(700);assert.deepEqual(S('sh_lists').map(x=>x.id),[1,2]);assert(![...p.ls.keys()].some(k=>k.startsWith('fb_pending')));});
await t('ändring utan nät överlever stängd app',async()=>{server.ex_wk=J(L([1,'a']));const p=phone();let f=open(p,'/budget/exercise.html');f.boot();await wait(BOOT);p.online=false;const v=f.get('ex_wk');v.push({id:2,x:'pass'});f.set('ex_wk',v);await wait(700);f.close();server.ex_wk=J(L([1,'a'],[3,'annan']));p.online=true;f=open(p,'/budget/exercise.html');f.boot();await wait(800);assert.deepEqual(S('ex_wk').map(x=>x.id).sort(),[1,2,3]);assert.deepEqual(f.get('ex_wk').map(x=>x.id).sort(),[1,2,3]);});
await t('app stängs direkt efter ändring',async()=>{server.sh_lists=J(L([1,'a']));const p=phone();let f=open(p);f.boot();await wait(BOOT);const v=f.get('sh_lists');v.push({id:2});f.set('sh_lists',v);f.close();f=open(p);f.boot();await wait(800);assert.deepEqual(S('sh_lists').map(x=>x.id),[1,2]);});
await t('två telefoner samtidigt',async()=>{server.sh_lists=J([{id:1,items:L([1,'a'])}]);const a=open(phone()),b=open(phone());a.boot();b.boot();await wait(BOOT);const va=a.get('sh_lists'),vb=b.get('sh_lists');va[0].items.push({id:2});vb[0].items.push({id:3});a.set('sh_lists',va);b.set('sh_lists',vb);await wait(1200);for(const v of [S('sh_lists'),a.get('sh_lists'),b.get('sh_lists')])assert.deepEqual(v[0].items.map(x=>x.id).sort(),[1,2,3]);});
await t('ändring medan första läsningen pågår',async()=>{const p=phone();p.ls.set('sh_lists',J(L([1,'gammal'])));server.sh_lists=J(L([1,'ny'],[9,'z']));const f=open(p);f.boot();const v=f.get('sh_lists');v.push({id:2});f.set('sh_lists',v);await wait(900);const r=S('sh_lists');assert.deepEqual(r.map(x=>x.id).sort(),[1,2,9]);assert.equal(r.find(x=>x.id===1).x,'ny');});
await t('startvärden på ny telefon skriver inte över',async()=>{server.sh_lists=J(L([1,'riktig']));const f=open(phone(),'/budget/budget.html',false);f.get('sh_lists');f.set('sh_lists',L([-101,'tom']));f.boot();await wait(900);assert.deepEqual(S('sh_lists'),L([1,'riktig']));assert.deepEqual(f.get('sh_lists'),L([1,'riktig']));});
await t('automatisk skrivning före läsning skickas inte',async()=>{const p=phone();p.ls.set('budgetTracker',J({monthlyData:{a:1}}));server.budgetTracker=J({monthlyData:{a:2,b:5}});const f=open(p,'/budget/budget.html',false);f.get('budgetTracker');f.set('budgetTracker',{monthlyData:{a:1,b:0}});f.boot();await wait(800);assert.deepEqual(S('budgetTracker'),{monthlyData:{a:2,b:5}});});
await t('radering består',async()=>{server.sh_lists=J(L([1,'a'],[2,'b']));const a=open(phone()),b=open(phone());a.boot();b.boot();await wait(BOOT);a.set('sh_lists',a.get('sh_lists').filter(x=>x.id!==1));await wait(800);assert.deepEqual(S('sh_lists').map(x=>x.id),[2]);assert.deepEqual(b.get('sh_lists').map(x=>x.id),[2]);});
await t('fjärruppdatering väntar medan man skriver',async()=>{server.budgetTracker=J({m:{a:1,b:1}});const f=open(phone()),g=open(phone());f.boot();g.boot();await wait(BOOT);const model=f.get('budgetTracker');f.typing=true;f.events.length=0;const o=g.get('budgetTracker');o.m.b=7;g.set('budgetTracker',o);await wait(800);assert(!f.events.includes('budgetTracker'));assert.equal(f.get('budgetTracker').m.b,1);model.m.a=5;f.set('budgetTracker',model);f.blur();await wait(900);assert.deepEqual(S('budgetTracker').m,{a:5,b:7});assert.deepEqual(f.get('budgetTracker').m,{a:5,b:7});assert(f.events.includes('budgetTracker'));});
await t('sida med gammal modell raderar inte andras ändring',async()=>{server.budgetTracker=J({m:{a:1,b:1}});const p=phone(),home=open(p,'/budget/home.html'),f=open(p);home.boot();f.boot();await wait(BOOT);const model=f.get('budgetTracker');const o=home.get('budgetTracker');o.m.b=7;home.set('budgetTracker',o);model.m.a=5;f.set('budgetTracker',model);await wait(1300);assert.deepEqual(S('budgetTracker').m,{a:5,b:7});assert.deepEqual(home.get('budgetTracker').m,{a:5,b:7});});
await t('nätfel försöks igen',async()=>{server.sh_lists=J(L([1,'a']));const p=phone(),f=open(p);f.boot();await wait(BOOT);p.online=false;f.set('sh_lists',L([1,'a'],[2,'b']));await wait(700);assert.equal(S('sh_lists').length,1);p.online=true;f.conn({val:()=>false});f.conn({val:()=>true});await wait(800);assert.equal(S('sh_lists').length,2);});
await t('fullt minne tappar inte ändringen',async()=>{server.sh_lists=J(L([1,'a']));const p=phone(),f=open(p);f.boot();await wait(BOOT);p.full=true;f.set('sh_lists',L([1,'a'],[2,'b']));assert.equal(f.get('sh_lists').length,2);await wait(2600);assert.equal(S('sh_lists').length,2);});
await t('två köp på samma post',async()=>{const x=(a,p)=>({monthlyData:{m:{sections:[{key:'k',items:[{name:'Mat',budget:9,actual:a,payments:p}]}]}}});server.budgetTracker=J(x(100,[{id:1}]));const a=open(phone()),b=open(phone());a.boot();b.boot();await wait(BOOT);a.get('budgetTracker');b.get('budgetTracker');a.set('budgetTracker',x(150,[{id:1},{id:2}]));b.set('budgetTracker',x(130,[{id:1},{id:3}]));await wait(1200);const it=S('budgetTracker').monthlyData.m.sections[0].items[0];assert.equal(it.actual,180);assert.equal(it.payments.length,3);});
await t('inbäddad passbyggare utan egen synk',async()=>{server.ex_wk=J(L([1,'a']));const p=phone(),f=open(p,'/budget/exercise.html');f.boot();await wait(BOOT);const old=p.ls.get('ex_wk'),v=J(L([1,'a'],[2,'nytt']));p.ls.set('ex_wk',v);f.fire('storage',{key:'ex_wk',newValue:v,oldValue:old,storageArea:f.ls});await wait(700);assert(S('ex_wk').some(w=>w.id===2));});
await t('ingen evighetsloop mellan ramar',async()=>{server.sh_lists=J(L([1,'a']));const p=phone(),a=open(p,'/budget/home.html'),b=open(p,'/budget/shopping.html');a.boot();b.boot();await wait(BOOT);a.get('sh_lists');b.set('sh_lists',L([1,'a'],[2,'b']));await wait(1500);a.events.length=b.events.length=0;await wait(2500);assert.equal(a.events.length+b.events.length,0);assert.equal(a.get('sh_lists').length,2);});
console.log(n,'ok',bad,'fel');process.exit(bad?1:0);
})();

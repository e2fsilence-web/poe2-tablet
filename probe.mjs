import "./lib/core.cjs";const P=PTM,H="https://poe.kakaogames.com/api/trade2/",L=encodeURIComponent("Conquerors of Wraeclast"),lim=new P.Limiter();
async function call(k,p,b){await P.sleep(lim.wait(k));lim.hit(k);const r=await fetch(H+p,{method:b?"POST":"GET",redirect:"manual",headers:{Accept:"application/json","User-Agent":"poe2-tablet-site/1.0 (personal price table)",...(b&&{"Content-Type":"application/json"})},body:b&&JSON.stringify(b)});lim.sync(k,r.headers,r.status);if(r.status!==200){console.log("FAIL",r.status,(await r.text()).slice(0,200));return null}return r.json()}
const it=(await(await fetch(H+"data/items")).json()).result;for(const g of it)for(const e of g.entries)if(/서판|감독관/.test(e.type+(e.text||"")+(e.name||"")))console.log("ITEM",g.id,JSON.stringify(e));
const R={exalted:1,chaos:12.1,divine:300};
async function show(name,query,n=30,brief){const s=await call("search","search/poe2/"+L,{query,sort:{price:"asc"}});if(!s)return;const out=[];for(let i=0;i<n&&i<s.result.length;i+=10){const j=await call("fetch",`fetch/${s.result.slice(i,Math.min(n,i+10)).join(",")}?query=${s.id}&realm=poe2`);if(j)out.push(...j.result.filter(Boolean))}
const v=out.map(r=>r.listing.price.amount*(R[r.listing.price.currency]||NaN)/12.1).filter(x=>x>0);
console.log("##",name,"총",s.total,"중앙",P.median(v)?.toFixed(2),out.slice(0,brief||30).map(r=>`${r.item.baseType||r.item.typeLine}|f${r.item.frameType}|${r.listing.price.amount}${r.listing.price.currency.slice(0,4)}|잔${P.usesLeft(r.item)}|${((Date.now()-new Date(r.listing.indexed))/36e5).toFixed(1)}h`).join(" "))}
const st=[{type:"and",filters:[]}],cat=(o)=>({status:{option:"securable"},stats:st,filters:{type_filters:{filters:{category:{option:"map.tablet"},...o}}}});
const T="감독관 서판",ty=(f,s="securable")=>({status:{option:s},type:T,stats:st,filters:f||{}});
await show("감독관 term 일반",{...cat({rarity:{option:"normal"}}),term:"감독관"},10);
await show("감독관 희귀도무관",ty(),10);
await show("감독관 마법",ty({type_filters:{filters:{rarity:{option:"magic"}}}}),10);
await show("감독관 일반 available",ty({type_filters:{filters:{rarity:{option:"normal"}}}},"available"),10);
await show("감독관 일반 any 판매형식 모두",{...ty({type_filters:{filters:{rarity:{option:"normal"}}},trade_filters:{filters:{sale_type:{option:"any"}}}},"any")},10);
for(const t of ["환영 서판","의식 서판","심연 서판","방사능 노출 서판","탐험 서판","사원 서판","균열 서판"])for(const w of ["3hours","1day",null]){const q=P.query({type:t,rarity:"normal",uses:10,since:w,collapse:true}).query;await show(t+" "+(w||"전체"),q,20,20)}

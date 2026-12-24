import "./lib/core.cjs";const P=PTM,H="https://poe.kakaogames.com/api/trade2/",L=encodeURIComponent("Conquerors of Wraeclast"),lim=new P.Limiter();
async function call(k,p,b){await P.sleep(lim.wait(k));lim.hit(k);const r=await fetch(H+p,{method:b?"POST":"GET",redirect:"manual",headers:{Accept:"application/json","User-Agent":"poe2-tablet-site/1.0 (personal price table)",...(b&&{"Content-Type":"application/json"})},body:b&&JSON.stringify(b)});lim.sync(k,r.headers,r.status);if(r.status!==200){console.log("FAIL",r.status,(await r.text()).slice(0,200));return null}return r.json()}
async function show(name,q,n=50){const s=await call("search","search/poe2/"+L,q);if(!s)return;const out=[];for(let i=0;i<n&&i<s.result.length;i+=10){const j=await call("fetch",`fetch/${s.result.slice(i,Math.min(n,i+10)).join(",")}?query=${s.id}&realm=poe2`);if(j)out.push(...j.result.filter(Boolean))}
console.log("##",name,"총",s.total,out.map(r=>`${r.listing.price.amount}${r.listing.price.currency}/${((Date.now()-new Date(r.listing.indexed))/6e4).toFixed(0)}m`).join(" "))}
const base=(t,since,extra)=>{const q=P.query({type:t,rarity:"normal",uses:10,since,collapse:true,...extra});return q};
await show("탐험 3h",base("탐험 서판","3hours"));
await show("탐험 1h",base("탐험 서판","1hour"));
for(const [c,mn] of [["chaos",1],["exalted",1]]){const q=base("탐험 서판","3hours");q.query.filters.trade_filters.filters.price={option:c,min:mn};await show("탐험 3h "+c,q,40)}
await show("탐험 3h 2.5카~",base("탐험 서판","3hours",{min:30}),20);
{const q=base("탐험 서판",null);await show("탐험 전체기간",q,30)}

import "./lib/core.cjs";const P=PTM,H="https://poe.kakaogames.com/api/trade2/",lim=new P.Limiter();
async function call(k,p,b){await P.sleep(lim.wait(k));lim.hit(k);const r=await fetch(H+p,{method:b?"POST":"GET",redirect:"manual",headers:{Accept:"application/json","User-Agent":"poe2-tablet-site/1.0 (personal price table)",...(b&&{"Content-Type":"application/json"})},body:b&&JSON.stringify(b)});lim.sync(k,r.headers,r.status);const t=await r.text();if(r.status!==200){console.log("FAIL",r.status,t.slice(0,200));return null}return JSON.parse(t)}
const f=JSON.parse(await(await fetch(H+"data/filters")).text());for(const g of f.result)if(g.id==="trade_filters")console.log("FILTERS",JSON.stringify(g));
const L=encodeURIComponent("Conquerors of Wraeclast");let first=1;
for(const [t,rar] of [["탐험 서판","normal"],["균열 서판","normal"],["의식 서판","normal"]])for(const ix of [null,"1hour","3hours","1day"]){
 const q=P.query({type:t,rarity:rar,uses:10});if(ix)q.query.filters.trade_filters={filters:{indexed:{option:ix}}};
 const s=await call("search","search/poe2/"+L,q);if(!s)continue;const out=[];
 for(let i=0;i<30&&i<s.result.length;i+=10){const j=await call("fetch",`fetch/${s.result.slice(i,i+10).join(",")}?query=${s.id}&realm=poe2`);if(j)out.push(...j.result.filter(Boolean))}
 if(first){first=0;console.log("SAMPLE",JSON.stringify({listing:{...out[0].listing,account:undefined,hideout_token:undefined},item:{...out[0].item,icon:undefined}}).slice(0,1800))}
 const who=new Map();console.log("##",t,ix||"전체","총",s.total,out.map(r=>{const a=r.listing.account.name;if(!who.has(a))who.set(a,who.size);const h=(Date.now()-new Date(r.listing.indexed))/36e5;return`${r.listing.price.amount}${r.listing.price.currency.slice(0,3)}/s${who.get(a)}/${h.toFixed(1)}h/${r.item.ilvl}`}).join(" "))}

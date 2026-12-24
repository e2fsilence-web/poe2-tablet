import{readFileSync}from"node:fs";const D=JSON.parse(readFileSync("/tmp/d.json")),O=JSON.parse(readFileSync("site/data.json"));
const id=Object.values(D.price["의식 서판"]||D.price[D.bases[0]])[0].id;const r=await fetch("https://poe.kakaogames.com/api/trade2/search/poe2/Conquerors%20of%20Wraeclast/"+id);console.log("LINK",r.status,(await r.text()).slice(0,300));
for(const t of D.bases)for(const h in D.price[t]){const a=D.price[t][h],b=O.price[t]?.[h],k=x=>x?.med!=null?+(x.med/x.cr).toFixed(1):null;if(k(a)>=5||k(b)>=5)console.log("CMP",t,D.cat[t][h].text,"예전",k(b),"새",k(a),a.sample,a.w)}

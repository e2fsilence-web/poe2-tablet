import{readFileSync}from"node:fs";const D=JSON.parse(readFileSync("/tmp/d.json")),O=JSON.parse(readFileSync("site/data.json"));
const n=Object.values(D.price).flatMap(b=>Object.values(b));console.log("LINK 없음",n.filter(x=>!x.id).length,"전체",n.length,"오래된",n.filter(x=>Date.now()-x.at>3e6).length);
for(const t of D.bases)for(const h in D.price[t]){const a=D.price[t][h],b=O.price[t]?.[h],k=x=>x?.med!=null?+(x.med/x.cr).toFixed(1):null;if(k(a)>=5||k(b)>=5)console.log("CMP",t,D.cat[t][h].text,"예전",k(b),"새",k(a),a.sample,a.w)}

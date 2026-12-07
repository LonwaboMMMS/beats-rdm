const COOKIE="rb_session";
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"private, no-store"}});
const sha256=async value=>[...new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value)))].map(x=>x.toString(16).padStart(2,"0")).join("");
const tokenFrom=request=>{const part=(request.headers.get("Cookie")||"").split(";").map(x=>x.trim()).find(x=>x.startsWith(COOKIE+"="));return part?part.slice(COOKIE.length+1):"";};
async function isAdmin(request,env){
 const token=tokenFrom(request);if(!token||!env.DB||!env.ADMIN_EMAIL)return false;
 const user=await env.DB.prepare("SELECT users.id,users.email,users.is_admin FROM sessions JOIN users ON users.id=sessions.user_id WHERE sessions.token_hash=? AND sessions.expires_at>?").bind(await sha256(token),Date.now()).first();
 if(!user)return false;
 const allowed=user.email.toLowerCase()===env.ADMIN_EMAIL.trim().toLowerCase()||user.is_admin===1;
 if(allowed&&user.is_admin!==1)await env.DB.prepare("UPDATE users SET is_admin=1 WHERE id=?").bind(user.id).run();
 return allowed;
}
export async function onRequestGet({request,env}){
 if(!await isAdmin(request,env))return json({error:"Administrator access required."},403);
 try{
  const result=await env.DB.prepare(`
   SELECT i.beat_id AS beatId,i.beat_title AS title,i.producer,
          i.licence,i.format,o.status,COUNT(*) AS purchaseCount,
          SUM(i.unit_price_cents) AS revenueCents,
          MAX(COALESCE(o.paid_at,o.created_at)) AS lastPurchased
   FROM beat_order_items i
   JOIN beat_orders o ON o.id=i.order_id
   GROUP BY i.beat_id,i.beat_title,i.producer,i.licence,i.format,o.status
   ORDER BY CASE o.status WHEN 'paid' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END,
            purchaseCount DESC,revenueCents DESC,i.beat_title COLLATE NOCASE ASC
  `).all();
  const rows=(result.results||[]).map(row=>({...row,previewUrl:"/api/admin/preview/"+encodeURIComponent(row.beatId)}));
  const totals=rows.reduce((acc,row)=>{if(row.status==="paid"){acc.units+=Number(row.purchaseCount||0);acc.revenueCents+=Number(row.revenueCents||0);}if(row.status==="pending")acc.pending+=Number(row.purchaseCount||0);return acc;},{units:0,revenueCents:0,pending:0});
  return json({purchases:rows,totals});
 }catch(error){console.error("[admin/purchases]",error?.message||error);return json({error:"Could not load purchase analytics. Confirm PayFast order migrations 0006 are applied."},500);}
}

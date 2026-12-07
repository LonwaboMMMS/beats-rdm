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
   WITH order_lines AS (
    SELECT DISTINCT o.id AS orderId,i.beat_id AS beatId,i.beat_title AS title,
           i.producer,i.licence,i.format,i.unit_price_cents AS unitPriceCents,
           o.status,o.paid_at AS paidAt,o.created_at AS createdAt
    FROM beat_order_items i
    JOIN beat_orders o ON o.id=i.order_id
   )
   SELECT l.beatId,l.title,l.producer,l.licence,l.format,l.status,
          COUNT(*) AS purchaseCount,
          SUM(l.unitPriceCents) AS revenueCents,
          MAX(COALESCE(l.paidAt,l.createdAt)) AS lastPurchased,
          MAX(CASE WHEN f.object_key IS NOT NULL THEN 1 ELSE 0 END) AS previewAvailable
   FROM order_lines l
   LEFT JOIN beat_files f ON f.beat_id=l.beatId AND f.format='preview'
   GROUP BY l.beatId,l.title,l.producer,l.licence,l.format,l.status
   ORDER BY CASE l.status WHEN 'paid' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END,
            purchaseCount DESC,revenueCents DESC,l.title COLLATE NOCASE ASC
  `).all();
  const rows=(result.results||[]).map(row=>({...row,previewUrl:row.previewAvailable?"/api/admin/preview/"+encodeURIComponent(row.beatId):null}));
  const totals=rows.reduce((acc,row)=>{if(row.status==="paid"){acc.units+=Number(row.purchaseCount||0);acc.revenueCents+=Number(row.revenueCents||0);}if(row.status==="pending")acc.pending+=Number(row.purchaseCount||0);return acc;},{units:0,revenueCents:0,pending:0});
  return json({purchases:rows,totals});
 }catch(error){console.error("[admin/purchases]",error?.message||error);return json({error:"Could not load purchase analytics. Confirm PayFast order migrations 0006 are applied."},500);}
}

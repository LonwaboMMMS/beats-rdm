const COOKIE="rb_session";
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
export async function onRequestGet({request,params,env}){
 if(!await isAdmin(request,env))return new Response("Administrator access required.",{status:403});
 if(!env.MEDIA||!env.DB)return new Response("Media storage is unavailable.",{status:503});
 const beatId=String(params.beatId||"");
 if(!/^[a-f0-9-]{36}$/i.test(beatId))return new Response("Preview not found.",{status:404});
 const file=await env.DB.prepare("SELECT object_key FROM beat_files WHERE beat_id=? AND format='preview'").bind(beatId).first();
 if(!file?.object_key)return new Response("No preview audio is available for this beat.",{status:404});
 const object=await env.MEDIA.get(file.object_key);if(!object)return new Response("Preview audio not found.",{status:404});
 const headers=new Headers();object.writeHttpMetadata(headers);headers.set("Cache-Control","private, no-store");headers.set("X-Content-Type-Options","nosniff");headers.set("Content-Disposition",'inline; filename="beat-preview"');
 return new Response(object.body,{headers});
}

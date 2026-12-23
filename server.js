const {DatabaseSync}=require('node:sqlite'),http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const db=new DatabaseSync(process.env.DB||'./bp.db');
db.exec(`CREATE TABLE IF NOT EXISTS readings(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL DEFAULT 1,ts TEXT NOT NULL,sys INTEGER NOT NULL,dia INTEGER NOT NULL,pulse INTEGER,note TEXT NOT NULL DEFAULT '');CREATE INDEX IF NOT EXISTS ix ON readings(user_id,ts);
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,username TEXT NOT NULL UNIQUE COLLATE NOCASE,salt TEXT NOT NULL,hash TEXT NOT NULL,is_admin INTEGER NOT NULL DEFAULT 0,created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id INTEGER NOT NULL,exp INTEGER NOT NULL);CREATE INDEX IF NOT EXISTS ixs ON sessions(user_id);
CREATE TABLE IF NOT EXISTS filters(user_id INTEGER PRIMARY KEY,data TEXT NOT NULL)`);
const pub=path.join(__dirname,'public'),T={'.html':'text/html','.svg':'image/svg+xml','.js':'text/javascript','.webmanifest':'application/manifest+json'};
const q=(s,...a)=>db.prepare(s).all(...a);
const NAME_RE=/^[A-Za-z0-9._-]{3,32}$/,SESS=90*864e5,WIN=10*60e3,DUMMY='00'.repeat(16);

/* ---- passwords: scrypt with a per-user random salt ---- */
const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
const scrypt=(pw,salt)=>new Promise((ok,no)=>crypto.scrypt(pw,salt,64,(e,k)=>e?no(e):ok(k)));
const mkPw=async pw=>{const salt=crypto.randomBytes(16).toString('hex');return{salt,hash:(await scrypt(pw,salt)).toString('hex')}};
const chkPw=async(pw,u)=>{const k=await scrypt(pw,u?u.salt:DUMMY); // still hashes when the user doesn't exist, so timing doesn't reveal valid usernames
  return !!u&&crypto.timingSafeEqual(k,Buffer.from(u.hash,'hex'))};
const pubUser=u=>({id:u.id,username:u.username,admin:!!(u.admin??u.is_admin)});
const pwOk=p=>typeof p=='string'&&p.length>=8&&p.length<=200;

/* ---- login throttling (in memory; restarting the container clears it) ---- */
const fails=new Map();
const blocked=(k,max)=>{const f=fails.get(k);return !!f&&f.n>=max&&Date.now()-f.t<WIN};
const bump=k=>{const f=fails.get(k),now=Date.now();if(fails.size>2000)fails.clear();if(!f||now-f.t>=WIN)fails.set(k,{n:1,t:now});else{f.n++;f.t=now}};

/* ---- admin account comes from ADMIN_USER / ADMIN_PASSWORD (set in .env / docker-compose.yml) and is re-applied on every start ---- */
async function init(){
  const name=(process.env.ADMIN_USER||'admin').trim(),pw=process.env.ADMIN_PASSWORD||'';
  if(!NAME_RE.test(name))throw new Error('ADMIN_USER must be 3-32 characters: letters, numbers, . _ -');
  if(pw.length<8||pw=='change-me-please')throw new Error('Set ADMIN_PASSWORD in your .env file (copy .env.example; at least 8 characters, not the placeholder). The admin account is re-applied from it on every start.');
  if(db.prepare('SELECT 1 FROM users WHERE username=? AND id<>1').get(name))throw new Error(`A regular user named "${name}" already exists. Pick a different ADMIN_USER, or delete that user first.`);
  const cur=db.prepare('SELECT * FROM users WHERE id=1').get();
  if(!cur){const h=await mkPw(pw);db.prepare('INSERT INTO users(id,username,salt,hash,is_admin) VALUES(1,?,?,?,1)').run(name,h.salt,h.hash);console.log(`Created admin user "${name}"`)}
  else if(!await chkPw(pw,cur)){const h=await mkPw(pw);db.prepare('UPDATE users SET username=?,salt=?,hash=?,is_admin=1 WHERE id=1').run(name,h.salt,h.hash);db.prepare('DELETE FROM sessions WHERE user_id=1').run();console.log(`Admin "${name}" password reset from ADMIN_PASSWORD`)}
  else if(cur.username!=name||!cur.is_admin)db.prepare('UPDATE users SET username=?,is_admin=1 WHERE id=1').run(name);
  db.prepare('DELETE FROM sessions WHERE exp<?').run(Date.now());
}

const server=http.createServer(async(req,res)=>{
  const send=(c,b,t='application/json',x={})=>{const h={'content-type':t,'x-content-type-options':'nosniff',...x};if(t=='application/json')h['cache-control']='no-store';res.writeHead(c,h);res.end(Buffer.isBuffer(b)||typeof b=='string'?b:JSON.stringify(b))};
  const bad=(code,msg)=>Object.assign(new Error(msg),{code});
  const body=async()=>{let b='';for await(const c of req){b+=c;if(b.length>20000)throw bad(413,'Request too large')}try{const j=JSON.parse(b||'{}');if(!j||typeof j!='object')throw 0;return j}catch{throw bad(400,'Bad JSON')}};
  try{
    const u=new URL(req.url,'http://x'),p=u.pathname,M=req.method;
    const cookie=n=>{for(const c of(req.headers.cookie||'').split(';')){const i=c.indexOf('=');if(i>0&&c.slice(0,i).trim()==n)return c.slice(i+1).trim()}return''};
    const secure=req.headers['x-forwarded-proto']=='https'||process.env.COOKIE_SECURE=='1';
    const setCk=(v,age)=>`sid=${v}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${age}${secure?'; Secure':''}`;

    if(p.startsWith('/api/')){
      const tok=cookie('sid');
      if(p=='/api/login'&&M=='POST'){
        const b=await body(),name=String(b.username||'').trim().slice(0,64),pw=String(b.password||'').slice(0,200);
        const ku='u:'+name.toLowerCase(),ki='ip:'+(req.socket.remoteAddress||'?');
        if(blocked(ku,5)||blocked(ki,20))return send(429,{error:'Too many failed attempts. Try again in a few minutes.'});
        const usr=db.prepare('SELECT * FROM users WHERE username=?').get(name);
        if(!await chkPw(pw,usr)){bump(ku);bump(ki);return send(401,{error:'Wrong username or password'})}
        fails.delete(ku);
        const t=crypto.randomBytes(32).toString('hex');
        db.prepare('INSERT INTO sessions(token,user_id,exp) VALUES(?,?,?)').run(sha(t),usr.id,Date.now()+SESS);
        db.prepare('DELETE FROM sessions WHERE exp<?').run(Date.now());
        return send(200,{user:pubUser(usr)},undefined,{'set-cookie':setCk(t,SESS/1000)});
      }
      if(p=='/api/logout'&&M=='POST'){if(tok)db.prepare('DELETE FROM sessions WHERE token=?').run(sha(tok));return send(200,{ok:1},undefined,{'set-cookie':setCk('',0)})}

      // everything below needs a valid session; the user always comes from the session, never from the request
      const me=tok?db.prepare('SELECT u.id,u.username,u.is_admin AS admin FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.exp>?').get(sha(tok),Date.now()):null;
      if(!me)return send(401,{error:'Not signed in'});
      const uid=me.id;
      if(p=='/api/me'&&M=='GET')return send(200,{user:pubUser(me)});

      if(p=='/api/readings'&&M=='GET')return send(200,q('SELECT id,ts,sys,dia,pulse,note FROM readings WHERE user_id=? ORDER BY ts',uid));
      if(p=='/api/readings'&&M=='POST'){
        const{sys,dia,pulse,ts,note}=await body();
        if(![sys,dia].every(Number.isInteger)||!ts||isNaN(Date.parse(ts)))return send(400,{error:'bad input'});
        db.prepare('INSERT INTO readings(user_id,ts,sys,dia,pulse,note) VALUES(?,?,?,?,?,?)').run(uid,ts,sys,dia,Number.isInteger(pulse)?pulse:null,String(note||'').slice(0,500));
        return send(201,{ok:1});
      }
      const m=p.match(/^\/api\/readings\/(\d+)$/);
      if(m&&M=='DELETE'){db.prepare('DELETE FROM readings WHERE id=? AND user_id=?').run(+m[1],uid);return send(200,{ok:1})}
      if(p=='/api/export.csv'){
        const esc=v=>`"${String(v??'').replace(/"/g,'""')}"`;
        const rows=q('SELECT ts,sys,dia,pulse,note FROM readings WHERE user_id=? ORDER BY ts',uid);
        // client sends its local time as ?stamp=YYYY-MM-DD_HH-mm; fall back to server (UTC) time
        const st=u.searchParams.get('stamp')||'',stamp=/^\d{4}-\d\d-\d\d_\d\d-\d\d$/.test(st)?st:new Date().toISOString().slice(0,16).replace('T','_').replace(':','-');
        res.writeHead(200,{'content-type':'text/csv','cache-control':'no-store','content-disposition':`attachment; filename="bp-readings-${stamp}.csv"`});
        return res.end('timestamp,systolic,diastolic,pulse,note\n'+rows.map(r=>[r.ts,r.sys,r.dia,r.pulse,esc(r.note)].join(',')).join('\n'));
      }

      // per-user session filters, stored as one JSON list
      if(p=='/api/filters'&&M=='GET'){const r=db.prepare('SELECT data FROM filters WHERE user_id=?').get(uid);return send(200,{filters:r?JSON.parse(r.data):null})}
      if(p=='/api/filters'&&M=='PUT'){
        const{filters:F}=await body(),int=(v,a,b)=>Number.isInteger(v)&&v>=a&&v<=b;
        const ok=Array.isArray(F)&&F.length<=40&&F.every(f=>f&&/^[a-z0-9]{1,16}$/.test(f.id)&&f.id!='0'&&typeof f.name=='string'&&f.name.trim()&&f.name.length<=60&&int(f.win,1,1440)&&int(f.skip,0,20)&&int(f.n,1,50)&&int(f.min,1,50)&&['all','low','high'].includes(f.keep)&&['s','d','t'].includes(f.by)&&['each','mean','median'].includes(f.comb));
        if(!ok)return send(400,{error:'Invalid filter'});
        db.prepare('INSERT OR REPLACE INTO filters(user_id,data) VALUES(?,?)').run(uid,JSON.stringify(F));return send(200,{ok:1});
      }

      // change own password (the admin's is set via ADMIN_PASSWORD)
      if(p=='/api/password'&&M=='POST'){
        if(me.admin)return send(400,{error:'The admin password is set by ADMIN_PASSWORD in your .env file'});
        const b=await body();
        if(!await chkPw(String(b.current||'').slice(0,200),db.prepare('SELECT * FROM users WHERE id=?').get(uid)))return send(400,{error:'Current password is incorrect'});
        if(!pwOk(b.password))return send(400,{error:'New password must be 8–200 characters'});
        const h=await mkPw(b.password);
        db.prepare('UPDATE users SET salt=?,hash=? WHERE id=?').run(h.salt,h.hash,uid);
        db.prepare('DELETE FROM sessions WHERE user_id=? AND token<>?').run(uid,sha(tok)); // sign out other devices
        return send(200,{ok:1});
      }

      // user management (admin only)
      if(p=='/api/users'){
        if(!me.admin)return send(403,{error:'Admin only'});
        if(M=='GET')return send(200,q('SELECT u.id,u.username,u.is_admin AS admin,(SELECT COUNT(*) FROM readings r WHERE r.user_id=u.id) AS readings FROM users u ORDER BY u.id'));
        if(M=='POST'){
          const b=await body(),name=String(b.username||'').trim();
          if(!NAME_RE.test(name))return send(400,{error:'Username must be 3–32 characters: letters, numbers, . _ -'});
          if(!pwOk(b.password))return send(400,{error:'Password must be 8–200 characters'});
          if(db.prepare('SELECT 1 FROM users WHERE username=?').get(name))return send(409,{error:'That username is taken'});
          const h=await mkPw(b.password);
          try{db.prepare('INSERT INTO users(username,salt,hash) VALUES(?,?,?)').run(name,h.salt,h.hash)}catch{return send(409,{error:'That username is taken'})}
          return send(201,{ok:1});
        }
      }
      const um=p.match(/^\/api\/users\/(\d+)(\/password)?$/);
      if(um){
        if(!me.admin)return send(403,{error:'Admin only'});
        const id=+um[1];
        if(id==1)return send(400,{error:'The admin account is managed through ADMIN_USER / ADMIN_PASSWORD in your .env file'});
        if(!db.prepare('SELECT 1 FROM users WHERE id=?').get(id))return send(404,{error:'No such user'});
        if(um[2]&&M=='POST'){
          const b=await body();if(!pwOk(b.password))return send(400,{error:'Password must be 8–200 characters'});
          const h=await mkPw(b.password);
          db.prepare('UPDATE users SET salt=?,hash=? WHERE id=?').run(h.salt,h.hash,id);
          db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);
          return send(200,{ok:1});
        }
        if(!um[2]&&M=='DELETE'){
          db.exec('BEGIN');
          try{for(const t of['readings','sessions','filters'])db.prepare(`DELETE FROM ${t} WHERE user_id=?`).run(id);db.prepare('DELETE FROM users WHERE id=?').run(id);db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}
          return send(200,{ok:1});
        }
      }
      return send(404,{error:'Not found'});
    }

    const f=path.join(pub,p=='/'?'index.html':p);
    if(!f.startsWith(pub+path.sep)||!fs.existsSync(f)||fs.statSync(f).isDirectory())return send(404,'Not found','text/plain');
    send(200,fs.readFileSync(f),T[path.extname(f)]||'application/octet-stream');
  }catch(e){
    if(e.code==400||e.code==413)return send(e.code,{error:e.message});
    console.error(e);send(500,{error:'Server error'});
  }
});
init().then(()=>server.listen(process.env.PORT||3000,()=>console.log('BP tracker on :'+(process.env.PORT||3000)))).catch(e=>{console.error('\n[bp-tracker] '+e.message+'\n');process.exit(1)});

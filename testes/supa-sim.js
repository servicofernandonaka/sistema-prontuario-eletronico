// Simulador mínimo do Supabase (PostgREST + auth) para testes com Playwright.
const iso=d=>{const x=new Date(d);return x.getFullYear()+'-'+String(x.getMonth()+1).padStart(2,'0')+'-'+String(x.getDate()).padStart(2,'0');};
const dia=n=>iso(Date.now()+n*864e5);
const USER={id:'00000000-0000-4000-8000-000000000001',email:'medico@teste.local',aud:'authenticated',role:'authenticated',app_metadata:{provider:'email'},user_metadata:{}};
function criarDB(){
  return {
    pep_pacientes:[{id:'p1',nome:'Maria Aparecida Souza',telefone:'(11) 98888-7777',data_nascimento:'1960-05-01',sexo:'F',cpf:'123.456.789-09'}],
    pep_profissional:[{user_id:USER.id,nome:'Dr. Teste',crm:'1',uf_crm:'SP'}],
    pep_agenda:[
      {id:'a1',profissional_id:USER.id,nome:'João Pedido',telefone:'11977776666',data:dia(2),hora:'09:00',duracao_min:30,status:'solicitada',origem:'publico',observacao:'Dor nas costas'},
      {id:'a2',profissional_id:USER.id,nome:'Ana Pedido',telefone:'11955554444',data:dia(3),hora:'10:30',duracao_min:30,status:'solicitada',origem:'publico',observacao:null},
      {id:'a3',profissional_id:USER.id,paciente_id:'p1',nome:null,telefone:null,data:dia(1),hora:'08:00',duracao_min:30,status:'marcada',origem:'manual'},
      {id:'a4',profissional_id:USER.id,nome:'Carlos Avulso',telefone:'11933332222',data:dia(1),hora:'14:00',duracao_min:45,status:'confirmada',origem:'publico'},
      {id:'a5',profissional_id:USER.id,nome:'Velho Pedido',telefone:'11911112222',data:dia(-2),hora:'09:00',duracao_min:30,status:'solicitada',origem:'publico'},
      {id:'a6',profissional_id:USER.id,paciente_id:'p1',data:dia(0),hora:'11:00',duracao_min:30,status:'marcada',origem:'manual'}]};
}
function filtrar(rows,params){
  for(const [k,v] of params) if(k==='or'){ const conds=v.replace(/^\(|\)$/g,'').split(',').map(c=>{ const i=c.indexOf('.'); return [c.slice(0,i),c.slice(i+1)]; });
    rows=rows.filter(r=>conds.some(([ck,cv])=>filtrar([r],[[ck,cv]]).length)); }
  for(const [k,v] of params){ if(k==='or') continue;
    if(['select','order','limit','offset','on_conflict','columns'].includes(k)) continue;
    const m=/^(not\.)?(eq|neq|gt|gte|lt|lte|in|ilike|like|is)\.(.*)$/s.exec(v); if(!m) continue;
    const [,neg,op,val]=m;
    const t=r=>{const x=r[k];switch(op){
      case 'eq':return String(x)===val; case 'neq':return String(x)!==val;
      case 'gt':return x!=null&&x>val; case 'gte':return x!=null&&x>=val; case 'lt':return x!=null&&x<val; case 'lte':return x!=null&&x<=val;
      case 'in':return val.replace(/^\(|\)$/g,'').split(',').map(s=>s.replace(/^"|"$/g,'')).includes(String(x));
      case 'ilike':case 'like':{const re=new RegExp('^'+val.replace(/[.+?^${}()|[\]\\]/g,'\\$&').replace(/[%*]/g,'.*')+'$','i');return re.test(String(x??''));}
      case 'is':return val==='null'?x==null:String(x)===val;}};
    rows=rows.filter(r=>neg?!t(r):t(r));
  }
  return rows;
}
function ordenar(rows,order){ if(!order) return rows; const ks=order.split(',').map(s=>s.split('.'));
  return rows.slice().sort((a,b)=>{for(const [k,dir] of ks){const x=a[k]??'',y=b[k]??''; if(x<y) return dir==='desc'?1:-1; if(x>y) return dir==='desc'?-1:1;} return 0;}); }
async function instalar(page,{db=criarDB(),log=[]}={}){
  await page.addInitScript(([u])=>{ const s={access_token:'fake.jwt.token',token_type:'bearer',expires_in:36000,expires_at:Math.floor(Date.now()/1000)+36000,refresh_token:'r',user:u};
    localStorage.setItem('sb-joygodczajayygjxerno-auth-token',JSON.stringify(s)); },[USER]);
  await page.route('**/joygodczajayygjxerno.supabase.co/**',async route=>{
    const req=route.request(), url=new URL(req.url()), meth=req.method();
    const cors={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'*','access-control-expose-headers':'content-range'};
    const J=(st,b,h={})=>route.fulfill({status:st,headers:{...cors,'content-type':'application/json',...h},body:JSON.stringify(b)});
    if(meth==='OPTIONS') return route.fulfill({status:204,headers:cors});
    if(url.pathname.startsWith('/auth/v1/user')) return J(200,USER);
    if(url.pathname.startsWith('/auth/v1/')) return J(200,{});
    if(url.pathname.startsWith('/storage/')){ log.push({storage:meth,path:url.pathname}); (db._storage=db._storage||[]).push(url.pathname);
      return J(200,meth==='POST'?{Key:url.pathname.replace('/storage/v1/object/',''),Id:'x'}:[]); }
    if(url.pathname.startsWith('/functions/')){ const b=req.postData()?JSON.parse(req.postData()):{}; log.push({fn:b});
      if(b.acao==='horarios') return J(200,{ok:true,dias:{[dia(1)]:['08:00','08:30','09:00','09:30'],[dia(2)]:['14:00']}});
      return J(200,{ok:true}); }
    const m=/^\/rest\/v1\/(rpc\/)?([^/?]+)/.exec(url.pathname); if(!m) return J(404,{});
    if(m[1]&&m[2]==='pep_papel'){ if(db._papel===undefined) return J(404,{code:'PGRST202',message:'Could not find the function public.pep_papel without parameters'}); return J(200,db._papel); }
    if(m[1]&&m[2]==='pep_equipe_salvar'){ const b=JSON.parse(req.postData()||'{}'); log.push({rpc:m[2],b}); db.pep_equipe=db.pep_equipe||[];
      if(db._papel!=='mestre') return J(400,{code:'P0001',message:'Só o mestre pode alterar a equipe.'});
      const e=String(b.p_email).toLowerCase().trim(); if(!(db._contas||[]).includes(e)) return J(400,{code:'P0001',message:'Não existe conta com o e-mail '+e+'.'});
      let r=db.pep_equipe.find(x=>x.email===e); if(!r){ r={user_id:'u-'+e,email:e,criado_em:new Date().toISOString()}; db.pep_equipe.push(r); }
      Object.assign(r,{papel:b.p_papel,ativo:b.p_ativo!==false},b.p_nome?{nome:b.p_nome}:{}); return J(200,{ok:true}); }
    if(m[1]&&m[2]==='pep_mesclar_pacientes'){ const b=JSON.parse(req.postData()||'{}'); log.push({rpc:m[2],b});
      const A=db.pep_pacientes.find(x=>x.id===b.p_manter), B=db.pep_pacientes.find(x=>x.id===b.p_remover);
      if(!A||!B||A===B) return J(400,{code:'P0001',message:'Cadastro não encontrado (ou sem permissão).'});
      const movidos={}; for(const t of Object.keys(db)) if(Array.isArray(db[t])&&t!=='pep_pacientes') db[t].forEach(r=>{ if(r&&r.paciente_id===B.id){ r.paciente_id=A.id; movidos[t]=(movidos[t]||0)+1; } });
      const campos=[]; for(const k of Object.keys(B)) if(!['id','criado_em'].includes(k)&&(A[k]==null||A[k]==='')&&B[k]!=null&&B[k]!==''){ A[k]=B[k]; campos.push(k); }
      db.pep_pacientes=db.pep_pacientes.filter(x=>x!==B); return J(200,{movidos,campos_completados:campos}); }
    if(m[1]) return J(200,[]);
    const tb=m[2]; db[tb]=db[tb]||[]; const p=[...url.searchParams];
    const body=req.postData()?JSON.parse(req.postData()):null;
    const umSo=/vnd\.pgrst\.object/.test(req.headers()['accept']||'');
    const J0=J; const Jr=(st,b,h)=>J0(st,umSo&&Array.isArray(b)?(b[0]||null):b,h);
    log.push({meth,tb,q:url.search,body});
    if(meth==='GET'||meth==='HEAD'){
      let rows=ordenar(filtrar(db[tb],p),url.searchParams.get('order'));
      const total=rows.length, lim=+url.searchParams.get('limit')||0; if(lim) rows=rows.slice(0,lim);
      const single=/vnd\.pgrst\.object/.test(req.headers()['accept']||'');
      const h={'content-range':(rows.length?'0-'+(rows.length-1):'*')+'/'+total};
      if(meth==='HEAD') return route.fulfill({status:200,headers:{...cors,...h}});
      return J(200,single?(rows[0]||null):rows,h);
    }
    if(meth==='PATCH'){ const rows=filtrar(db[tb],p); rows.forEach(r=>Object.assign(r,body)); return Jr(200,rows); }
    if(meth==='DELETE'){ const rows=filtrar(db[tb],p); db[tb]=db[tb].filter(r=>!rows.includes(r)); return J(200,rows); }
    if(meth==='POST'&&url.searchParams.get('on_conflict')){ const k=url.searchParams.get('on_conflict'); const out=[];
      for(const r of (Array.isArray(body)?body:[body])){ const ex=db[tb].find(x=>x[k]===r[k]); if(ex){ Object.assign(ex,r); out.push(ex);} else { db[tb].push(r); out.push(r);} } return J(201,out); }
    if(meth==='POST'){ const comDono=['pep_portal_convites','pep_portal_docs','pep_agenda','pep_agenda_config'].includes(tb);
      const arr=(Array.isArray(body)?body:[body]).map(r=>({id:'n'+Math.random().toString(36).slice(2,8),criado_em:new Date().toISOString(),...(comDono&&tb==='pep_agenda'?{profissional_id:USER.id}:comDono?{owner_id:USER.id}:{}),...r}));
      if(tb==='pep_recibos') arr.forEach(r=>{ const mx=db[tb].filter(x=>x.profissional_id===r.profissional_id).reduce((m,x)=>Math.max(m,x.numero||0),0);
        r.numero=mx+1; r.emitido_por=USER.id; r.emitido_em=new Date().toISOString(); r.cancelado=false; });
      if(tb==='pep_portal_convites') arr.forEach(r=>{ r.expira_em=r.expira_em||new Date(Date.now()+7*864e5).toISOString(); r.tentativas=0; r.bloqueado=false; r.usado_em=null; });
      db[tb].push(...arr); return Jr(201,arr); }
    return J(200,[]);
  });
  return {db,log};
}
module.exports={instalar,criarDB,dia,USER};

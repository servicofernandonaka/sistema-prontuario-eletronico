// Portal (paciente): informe anual, renovação de receita e lista de espera, com a lógica real da função portal-paciente.
const {chromium}=require('playwright');
const http=require('http'),fs=require('fs'),path=require('path'),os=require('os'),{execSync}=require('child_process'),crypto=require('crypto');
const ROOT=path.resolve(__dirname,'..');
const srv=http.createServer((q,r)=>{let f=path.join(ROOT,decodeURIComponent(q.url.split(/[?#]/)[0]));if(f.endsWith('/'))f+='index.html';
  fs.readFile(f,(e,d)=>{if(e){r.writeHead(404);return r.end();}r.writeHead(200,{'content-type':f.endsWith('.html')?'text/html':f.endsWith('.js')?'text/javascript':'application/octet-stream'});r.end(d);});}).listen(8780);
const ok=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m); if(!c) process.exitCode=1;};
const sha=t=>crypto.createHash('sha256').update(t).digest('hex');
(async()=>{
  const out=path.join(fs.mkdtempSync(path.join(os.tmpdir(),'fn-')),'p.mjs');
  execSync(`npx -y esbuild@0.24.0 "${path.join(ROOT,'supabase/functions/portal-paciente/handler.ts')}" --bundle --format=esm --platform=neutral --outfile="${out}" --log-level=warning`);
  const {handle}=await import('file://'+out);
  const DR='dr1', DRA='dra2', TOK='sessaoDeTesteDaMariaNoPortal_000000001';
  const db={pac:{id:'p1',nome:'Maria Souza',cpf:'12345678909',data_nascimento:'1960-05-01',telefone:'11988887777'},
    sessoes:[{id:'s1',owner_id:DR,paciente_id:'p1',token_hash:sha(TOK),expira_em:'2099-01-01T00:00:00Z',ultimo_uso:new Date().toISOString(),revogada:false}],
    log:[], recibos:[
      {id:'r1',profissional_id:DR,numero:1,data:'2026-03-10',valor:'400.00',referente:'consulta médica particular',paciente_id:'p1',paciente_nome:'Maria Souza',paciente_cpf:'12345678909',pagador_nome:null,pagador_cpf:null,prof_nome:'Dr. Teste',prof_cpf:'11144477735',prof_crm:'123',prof_uf_crm:'SP',cancelado:false},
      {id:'r2',profissional_id:DRA,numero:1,data:'2026-05-10',valor:'250.00',referente:'consulta pediátrica',paciente_id:'p1',paciente_nome:'Maria Souza',paciente_cpf:'12345678909',pagador_nome:'João Filho',pagador_cpf:'52998224725',prof_nome:'Dra. Outra',prof_cpf:'52998224725',prof_crm:'9',prof_uf_crm:'SP',cancelado:false}],
    pedidos:[], espera:[]};
  let seq=0;
  const deps={env:{},agora:()=>Date.now(),aleatorio:n=>crypto.randomBytes(n),
    convitePorHash:async()=>null,atualizarConvite:async()=>{},paciente:async id=>id==='p1'?db.pac:null,criarSessao:async()=>'x',
    sessaoPorHash:async h=>db.sessoes.find(s=>s.token_hash===h)||null,atualizarSessao:async(id,p)=>Object.assign(db.sessoes[0],p),
    registrar:async r=>db.log.push({em:new Date().toISOString(),...r}),ultimoLog:async()=>null,
    consultas:async()=>[],atualizarConsulta:async()=>{},documentos:async()=>[],marcarBaixado:async()=>{},urlAssinada:async()=>null,
    acessos:async()=>db.log.slice().reverse(),agendasAtivas:async()=>[],nomesProfissionais:async()=>({}),ocupados:async()=>[],inserirConsulta:async()=>({ok:true}),
    recibosDoPaciente:async(pac,ano)=>db.recibos.filter(r=>r.paciente_id===pac&&!r.cancelado&&(!ano||r.data.startsWith(String(ano)))),
    profissionaisClinica:async()=>[{id:DR,nome:'Dr. Teste'},{id:DRA,nome:'Dra. Outra'}],
    pedidosReceita:async pac=>db.pedidos.filter(x=>x.paciente_id===pac).slice().reverse(),
    inserirPedidoReceita:async r=>{ db.pedidos.push({id:'pr'+ ++seq,resposta:null,...r}); },
    esperaDoPaciente:async pac=>db.espera.filter(x=>x.paciente_id===pac),
    inserirEspera:async r=>{ db.espera.push({id:'e'+ ++seq,...r}); },
    atualizarEspera:async(id,p)=>Object.assign(db.espera.find(x=>x.id===id),p),
    pacientesPorNascimento:async()=>[],ownerPadrao:async()=>DR,contarCodigos:async()=>0,salvarCodigo:async()=>{},ultimoCodigo:async()=>null,atualizarCodigo:async()=>{},enviarEmail:async()=>'ok'};
  const b=await chromium.launch(); const ctx=await b.newContext({serviceWorkers:'block',viewport:{width:390,height:844}}); const errs=[];
  await ctx.addInitScript(t=>{ localStorage.setItem('pep_portal_sessao',t); window.confirm=()=>true; window.alert=m=>{(window._al=window._al||[]).push(m);};
    window.open=()=>{ const w={html:'',document:{write:h=>{w.html+=h;},open:()=>{w.html='';},close:()=>{}},print:()=>{},close:()=>{}}; window._win=w; return w; }; },TOK);
  await ctx.route('**/functions/v1/portal-paciente',async route=>{ const rq=route.request();
    const r=await handle(new Request('https://x/',{method:rq.method(),headers:{'user-agent':'teste'},body:rq.method()==='POST'?rq.postData():undefined}),deps);
    route.fulfill({status:r.status,headers:Object.fromEntries(r.headers),body:await r.text()}); });
  const pg=await ctx.newPage(); pg.on('pageerror',e=>errs.push(e.message));
  await pg.goto('http://localhost:8780/portal.html'); await pg.waitForTimeout(900);
  ok((await pg.textContent('#t1')).includes('Olá, Maria')&&(await pg.$$('.abas button')).length===5,'portal aberto com 5 abas');
  // informe anual
  await pg.click('[data-aba="documentos"]'); await pg.waitForTimeout(200);
  ok((await pg.textContent('#bd')).includes('Informe para o Imposto de Renda'),'documentos: caixa do informe (há recibos)');
  await pg.click('button:has-text("Gerar informe")'); await pg.waitForTimeout(900);
  const html=await pg.evaluate(()=>window._win&&window._win.html||'');
  ok(html.includes('Informe de pagamentos — 2026')&&html.includes('R$ 400,00')&&html.includes('R$ 250,00')&&html.includes('João Filho (CPF 529.982.247-25)')&&html.includes('Dra. Outra'),'informe: um bloco por profissional, totais e quem pagou');
  ok(db.log.some(l=>l.acao==='gerou o informe de pagamentos'&&l.detalhe==='2026'),'informe registrado no histórico');
  // renovação de receita
  await pg.click('[data-aba="receitas"]'); await pg.waitForTimeout(200);
  await pg.click('button:has-text("Pedir renovação")'); ok((await pg.textContent('.msg')).includes('quais remédios'),'pede para escrever os remédios');
  await pg.selectOption('select.f',DRA); await pg.fill('textarea.f','Losartana 50 mg, 1 de manhã'); await pg.click('button:has-text("Pedir renovação")'); await pg.waitForTimeout(900);
  ok(db.pedidos.length===1&&db.pedidos[0].profissional_id===DRA&&db.pedidos[0].status==='pendente','pedido de renovação gravado para a profissional escolhida');
  const rx=await pg.textContent('#bd');
  ok(rx.includes('Aguardando o profissional')&&rx.includes('já tem um pedido aguardando'),'paciente acompanha o pedido e não repete enquanto aguarda');
  await pg.screenshot({path:path.join(os.tmpdir(),'portal-receitas.png'),fullPage:true});
  // lista de espera
  await pg.click('[data-aba="marcar"]'); await pg.waitForTimeout(400);
  ok((await pg.textContent('#bd')).includes('Quer ser avisado se abrir um horário antes?'),'marcar: oferece a lista de espera');
  await pg.fill('.caixa input.f','manhãs'); await pg.click('button:has-text("Entrar na lista de espera")'); await pg.waitForTimeout(900);
  ok(db.espera.length===1&&db.espera[0].origem==='portal'&&db.espera[0].preferencia==='manhãs','entra na lista de espera');
  await pg.click('[data-aba="marcar"]'); await pg.waitForTimeout(400);
  ok((await pg.textContent('#bd')).includes('Você está na lista de espera'),'mostra que está na lista');
  await pg.click('button:has-text("Sair da lista de espera")'); await pg.waitForTimeout(900);
  ok(db.espera[0].status==='removido','sai da lista');
  ok(await pg.evaluate(()=>document.documentElement.scrollWidth)<=390,'sem rolagem horizontal no celular');
  console.log('erros:',errs); await b.close(); srv.close();
})();

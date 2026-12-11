// Etapa 4 (equipe): renovação de receita, vagas por desmarcação e lista de espera em "Pedidos e lembretes".
const {chromium}=require('playwright'); const {instalar,USER,dia}=require('./supa-sim.js');
const http=require('http'),fs=require('fs'),path=require('path'),os=require('os');
const ROOT=path.resolve(__dirname,'..');
const srv=http.createServer((q,r)=>{let f=path.join(ROOT,decodeURIComponent(q.url.split(/[?#]/)[0]));if(f.endsWith('/'))f+='index.html';
  fs.readFile(f,(e,d)=>{if(e){r.writeHead(404);return r.end();}r.writeHead(200,{'content-type':f.endsWith('.html')?'text/html':f.endsWith('.js')?'text/javascript':'application/octet-stream'});r.end(d);});}).listen(8779);
const ok=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m); if(!c) process.exitCode=1;};
const COL='99999999-0000-0000-0000-000000000002';
async function abrir(b,papel,prep){ const ctx=await b.newContext({serviceWorkers:'block',viewport:{width:1280,height:900}}); const pg=await ctx.newPage(); const errs=[];
  pg.on('pageerror',e=>errs.push(e.message));
  await pg.addInitScript(()=>{ window._cf=[]; window.confirm=m=>{ window._cf.push(m); return true; }; window.open=u=>{(window._ab=window._ab||[]).push(u);return null;}; });
  const sim=await instalar(pg); const db=sim.db; db._papel=papel;
  db.pep_equipe=[{user_id:USER.id,email:'eu@x.com',papel,ativo:true},{user_id:COL,email:'col@x.com',papel:'profissional',ativo:true}];
  db.pep_profissional.push({user_id:COL,nome:'Dra. Colega'});
  if(prep) prep(db);
  await pg.goto('http://localhost:8779/index.html'); await pg.waitForTimeout(1800); return {pg,ctx,errs,...sim}; }
(async()=>{
  const b=await chromium.launch(); const E=[];
  const dados=db=>{
    db.pep_pedidos_receita=[{id:'rx1',paciente_id:'p1',profissional_id:USER.id,medicamentos:'Losartana 50 mg\nMetformina 850 mg',observacao:'acabando',status:'pendente',criado_em:new Date().toISOString(),pep_pacientes:{nome:'Maria Aparecida Souza'}},
      {id:'rx2',paciente_id:'p1',profissional_id:COL,medicamentos:'Sertralina 50 mg',status:'pendente',criado_em:new Date().toISOString(),pep_pacientes:{nome:'Maria Aparecida Souza'}}];
    db.pep_lista_espera=[{id:'le1',paciente_id:'p1',telefone:'11988887777',profissional_id:COL,preferencia:'manhãs',status:'aguardando',origem:'portal',criado_em:'2026-12-01T10:00:00Z',pep_pacientes:{nome:'Maria Aparecida Souza',telefone:'11988887777'}},
      {id:'le2',nome:'Sem Cadastro',telefone:'11955554444',profissional_id:null,status:'aguardando',origem:'manual',criado_em:'2026-12-02T10:00:00Z'}];
    db.pep_agenda.push({id:'cx1',profissional_id:COL,nome:'Desistiu',data:dia(2),hora:'10:00',duracao_min:30,status:'cancelada',origem:'manual'},
      {id:'cx2',profissional_id:COL,nome:'Desistiu 2',data:dia(2),hora:'11:00',duracao_min:30,status:'cancelada',origem:'manual'},
      {id:'oc2',profissional_id:COL,nome:'Já ocupou',data:dia(2),hora:'11:00',duracao_min:30,status:'marcada',origem:'manual'}); };
  // ---- mestre (profissional) ----
  let t=await abrir(b,'mestre',dados);
  ok((await t.pg.textContent('#ped-n'))==='4','contador soma pedidos de horário (2 futuros) e de receita (2) — mestre vê todos');
  await t.pg.click('#btn-pedidos'); await t.pg.waitForTimeout(1200);
  let tx=await t.pg.textContent('#pd-corpo');
  ok(tx.includes('Renovação de receita')&&tx.includes('Metformina 850 mg')&&tx.includes('Sertralina'),'mestre vê os pedidos de renovação');
  ok(tx.includes('Vagas abertas por desmarcação')&&(await t.pg.$$('[data-vaga]')).length===1,'vaga aberta aparece (a já reocupada não)');
  ok(tx.includes('Lista de espera')&&tx.includes('Sem Cadastro')&&tx.includes('com Dra. Colega'),'lista de espera com preferência de profissional');
  await t.pg.screenshot({path:path.join(os.tmpdir(),'pedidos-etapa4.png'),fullPage:true});
  await t.pg.evaluate(()=>{ window.prompt=(m,d)=>d; }); await t.pg.click('[data-rxok="rx1"]'); await t.pg.waitForTimeout(800);
  ok(t.db.pep_pedidos_receita[0].status==='atendido'&&t.db.pep_pedidos_receita[0].resposta==='Receita disponível em Documentos.'&&t.db.pep_pedidos_receita[0].resolvido_por===USER.id,'marca o pedido como atendido com mensagem ao paciente');
  await t.pg.click('[data-rxno="rx2"]'); await t.pg.waitForTimeout(800);
  ok(t.db.pep_pedidos_receita[1].status==='recusado'&&/nova consulta/.test(t.db.pep_pedidos_receita[1].resposta),'recusa com motivo');
  // oferecer a vaga e encaixar
  await t.pg.click('[data-vaga="cx1"]'); await t.pg.waitForTimeout(300);
  const vg=await t.pg.textContent('#vg-lista');
  ok(vg.includes('Maria Aparecida Souza')&&vg.includes('Sem Cadastro'),'oferecer: mostra quem combina (da profissional e "qualquer")');
  await t.pg.click('[data-vgw="le1"]'); const wa=decodeURIComponent((await t.pg.evaluate(()=>window._ab||[])).pop()||'');
  ok(wa.includes('Abriu um horário')&&wa.includes('10:00')&&wa.includes('Dra. Colega'),'avisar pelo WhatsApp com o horário da vaga');
  await t.pg.click('[data-vge="le1"]'); await t.pg.waitForTimeout(400);
  ok(await t.pg.inputValue('#ag-cdata')===dia(2)&&await t.pg.inputValue('#ag-hora')==='10:00'&&await t.pg.inputValue('#ag-prof')===COL,'encaixar: Nova consulta já com dia, hora e profissional da vaga');
  await t.pg.click('#ag-salvar'); await t.pg.waitForTimeout(1200);
  const nova=t.db.pep_agenda.find(x=>x.paciente_id==='p1'&&x.data===dia(2)&&x.hora==='10:00'&&x.status!=='cancelada');
  ok(nova&&t.db.pep_lista_espera[0].status==='encaixado'&&t.db.pep_lista_espera[0].agenda_id===nova.id,'consulta marcada e o paciente sai da lista como encaixado');
  ok((await t.pg.$$('[data-vaga]')).length===0,'a vaga some depois do encaixe');
  E.push(...t.errs); await t.ctx.close();
  // ---- secretária ----
  t=await abrir(b,'secretaria',dados);
  await t.pg.click('#btn-pedidos'); await t.pg.waitForTimeout(1200); tx=await t.pg.textContent('#pd-corpo');
  ok(!tx.includes('Renovação de receita')&&!t.log.some(l=>l.tb==='pep_pedidos_receita')&&tx.includes('Lista de espera'),'secretária: sem pedidos de receita (nem consulta ao banco), com lista de espera');
  await t.pg.click('#le-novo'); await t.pg.waitForTimeout(300); await t.pg.check('#le-avulso'); await t.pg.fill('#le-nome','Novo Na Fila'); await t.pg.fill('#le-tel','11933334444');
  await t.pg.selectOption('#le-prof',COL); await t.pg.fill('#le-pref','tardes'); await t.pg.click('#le-salvar'); await t.pg.waitForTimeout(900);
  const ln=t.db.pep_lista_espera.find(x=>x.nome==='Novo Na Fila');
  ok(ln&&ln.profissional_id===COL&&ln.preferencia==='tardes'&&ln.origem==='manual'&&ln.criado_por===USER.id,'secretária inclui na lista de espera');
  await t.pg.click('[data-lex="le2"]'); await t.pg.waitForTimeout(700);
  ok(t.db.pep_lista_espera.find(x=>x.id==='le2').status==='removido','remove da lista');
  E.push(...t.errs); await t.ctx.close();
  // ---- profissional: só os pedidos de receita dele ----
  t=await abrir(b,'profissional',dados);
  await t.pg.click('#btn-pedidos'); await t.pg.waitForTimeout(1200); tx=await t.pg.textContent('#pd-corpo');
  ok(tx.includes('Metformina')&&!tx.includes('Sertralina'),'profissional: vê só os pedidos de receita feitos para ele');
  E.push(...t.errs); await t.ctx.close();
  console.log('erros:',E); await b.close(); srv.close();
})();

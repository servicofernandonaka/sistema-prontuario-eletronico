// Agenda por profissional: seletor, nome nas linhas, profissional na nova consulta e nas mensagens.
const {chromium}=require('playwright'); const {instalar,USER,dia}=require('./supa-sim.js');
const http=require('http'),fs=require('fs'),path=require('path'),os=require('os');
const ROOT=path.resolve(__dirname,'..');
const srv=http.createServer((q,r)=>{let f=path.join(ROOT,decodeURIComponent(q.url.split(/[?#]/)[0]));if(f.endsWith('/'))f+='index.html';
  fs.readFile(f,(e,d)=>{if(e){r.writeHead(404);return r.end();}r.writeHead(200,{'content-type':f.endsWith('.html')?'text/html':f.endsWith('.js')?'text/javascript':'application/octet-stream'});r.end(d);});}).listen(8775);
const ok=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m); if(!c) process.exitCode=1;};
const COL='99999999-0000-0000-0000-000000000002';
function preparar(db,papel){ db._papel=papel;
  db.pep_equipe=[{user_id:USER.id,email:'eu@x.com',nome:'Eu',papel:papel==='secretaria'?'secretaria':papel,ativo:true},{user_id:'m1',email:'m@x.com',papel:'mestre',ativo:true},{user_id:COL,email:'colega@x.com',papel:'profissional',ativo:true}];
  if(papel==='secretaria') db.pep_equipe[1].user_id=db.pep_profissional[0].user_id='m1';
  db.pep_profissional.push({user_id:COL,nome:'Dra. Colega'});
  db.pep_agenda.push({id:'c1',profissional_id:COL,paciente_id:'p1',data:dia(0),hora:'15:00',duracao_min:30,status:'marcada',origem:'manual'},
    {id:'c2',profissional_id:COL,nome:'Pedro Pedido',telefone:'11955550000',data:dia(3),hora:'10:00',duracao_min:30,status:'solicitada',origem:'publico'}); }
async function abrir(b,papel){ const ctx=await b.newContext({serviceWorkers:'block',viewport:{width:1280,height:900}}); const pg=await ctx.newPage(); const errs=[];
  pg.on('pageerror',e=>errs.push(e.message)); await pg.addInitScript(()=>{ window.confirm=()=>true; window.open=u=>{(window._ab=window._ab||[]).push(u);return null;}; });
  const sim=await instalar(pg); preparar(sim.db,papel); await pg.goto('http://localhost:8775/index.html'); await pg.waitForTimeout(1800); return {pg,ctx,errs,...sim}; }
(async()=>{
  const b=await chromium.launch(); const E=[];
  // mestre: vê todos, com o nome de cada profissional
  let t=await abrir(b,'mestre');
  await t.pg.click('#btn-agconsultas'); await t.pg.click('#ag-hoje'); await t.pg.waitForTimeout(800);
  let tx=await t.pg.textContent('#ag-corpo');
  ok(await t.pg.isVisible('#ag-de')&&tx.includes('Dra. Colega')&&tx.includes('Maria Aparecida Souza'),'mestre: agenda de todos com o nome do profissional');
  await t.pg.selectOption('#ag-de',COL); await t.pg.waitForTimeout(700);
  ok((await t.pg.textContent('#ag-corpo')).includes('15:00')&&!(await t.pg.textContent('#ag-corpo')).includes('11:00'),'filtra a agenda de um profissional');
  await t.pg.screenshot({path:path.join(os.tmpdir(),'agenda-prof.png')});
  await t.pg.click('#ag-nova'); await t.pg.waitForTimeout(300);
  ok(await t.pg.isVisible('#ag-prof')&&await t.pg.inputValue('#ag-prof')===COL,'nova consulta já vem com o profissional da agenda aberta');
  await t.pg.check('#ag-avulso'); await t.pg.fill('#ag-nome','Visitante'); await t.pg.fill('#ag-hora','16:00'); await t.pg.click('#ag-salvar'); await t.pg.waitForTimeout(700);
  ok(t.db.pep_agenda.some(x=>x.nome==='Visitante'&&x.profissional_id===COL),'consulta marcada para o profissional escolhido');
  E.push(...t.errs); await t.ctx.close();
  // secretária: aprova o pedido da colega e a mensagem leva o nome DELA
  t=await abrir(b,'secretaria');
  await t.pg.click('#btn-pedidos'); await t.pg.waitForTimeout(900);
  ok((await t.pg.textContent('#pd-corpo')).includes('Dra. Colega'),'pedidos mostram de qual profissional é');
  await t.pg.click('[data-aprovar="c2"]'); await t.pg.waitForTimeout(1200);
  const msg=decodeURIComponent(((await t.pg.evaluate(()=>window._ab||[])).pop()||'').split('text=')[1]||'');
  ok(msg.includes('com Dra. Colega')&&!msg.includes('Dr. Teste'),'WhatsApp da aprovação leva o nome do profissional da consulta');
  E.push(...t.errs); await t.ctx.close();
  // profissional: começa na própria agenda
  t=await abrir(b,'profissional');
  { const hm=await t.pg.textContent('#hm-tl'); ok(hm.includes('11:00')&&!hm.includes('15:00'),'painel inicial: agenda de hoje só do profissional'); }
  await t.pg.click('#btn-agconsultas'); await t.pg.click('#ag-hoje'); await t.pg.waitForTimeout(800);
  tx=await t.pg.textContent('#ag-corpo');
  ok(await t.pg.inputValue('#ag-de')===USER.id&&tx.includes('11:00')&&!tx.includes('15:00'),'profissional: abre na própria agenda');
  E.push(...t.errs); await t.ctx.close();
  console.log('erros:',E); await b.close(); srv.close();
})();

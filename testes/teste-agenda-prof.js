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
    {id:'c2',profissional_id:COL,nome:'Pedro Pedido',telefone:'11955550000',data:dia(3),hora:'10:00',duracao_min:30,status:'solicitada',origem:'publico'});
  const todos={}; for(let i=0;i<7;i++) todos[i]=[['08:00','18:00']];
  const soManha={}; for(let i=0;i<7;i++) soManha[i]=i===0?[]:[['08:00','12:00']];
  db.pep_agenda_config=[{owner_id:db.pep_profissional[0].user_id,slug:'slugEu0000001',config:{ativo:true,nome_publico:'Dr. Teste',dias:todos,bloqueios:[]}},
    {owner_id:COL,slug:'slugColega001',config:{ativo:true,nome_publico:'Dra. Colega',dias:soManha,bloqueios:[{de:dia(5),ate:dia(6)}]}}]; }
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
  // profissional: a tela Agendamento online abre a PRÓPRIA configuração (havia duas no banco)
  t=await abrir(b,'profissional'); await t.pg.click('#btn-agonline'); await t.pg.waitForTimeout(900);
  ok(!(await t.pg.isVisible('#ao-de'))&&(await t.pg.inputValue('#ao-nome'))==='Dr. Teste'&&!(await t.pg.textContent('#ao-corpo')).includes('Não consegui'),'profissional: abre a própria agenda online, sem seletor');
  E.push(...t.errs); await t.ctx.close();
  // secretária ajusta a agenda online da colega
  t=await abrir(b,'secretaria'); await t.pg.click('#btn-agonline'); await t.pg.waitForTimeout(900);
  ok(await t.pg.isVisible('#ao-de'),'secretária: tem o seletor "Agenda de:"');
  await t.pg.selectOption('#ao-de',COL); await t.pg.waitForTimeout(900);
  ok((await t.pg.inputValue('#ao-nome'))==='Dra. Colega'&&(await t.pg.textContent('#ao-bls')).includes('🚫'),'carrega a agenda da colega (com o bloqueio dela)');
  await t.pg.fill('#ao-bde',dia(10)); await t.pg.click('#ao-badd'); await t.pg.click('#ao-salvar'); await t.pg.waitForTimeout(900);
  const cfgCol=t.db.pep_agenda_config.find(x=>x.owner_id===COL);
  ok(cfgCol.config.bloqueios.some(x=>x.de===dia(10))&&cfgCol.atualizado_por===USER.id&&t.db.pep_agenda_config.length===2,'salva na agenda da colega e registra quem alterou');
  await t.pg.screenshot({path:path.join(os.tmpdir(),'agonline-secretaria.png')});
  // faixa de dia bloqueado e avisos ao marcar
  await t.pg.click('#btn-agconsultas'); await t.pg.waitForTimeout(400); await t.pg.selectOption('#ag-de',COL); await t.pg.waitForTimeout(500);
  await t.pg.fill('#ag-data',dia(5)); await t.pg.dispatchEvent('#ag-data','change'); await t.pg.waitForTimeout(900);
  ok((await t.pg.textContent('#ag-corpo')).includes('Dia bloqueado na agenda de Dra. Colega'),'agenda do dia: faixa de dia bloqueado');
  await t.pg.screenshot({path:path.join(os.tmpdir(),'agenda-bloqueado.png')});
  await t.pg.evaluate(()=>{ window._cf=[]; window.confirm=m=>{ window._cf.push(m); return false; }; });
  const naoDomingo=n=>{ for(let k=n;;k++){ const d=dia(k); if(new Date(d+'T12:00:00').getDay()!==0&&d!==dia(5)&&d!==dia(6)&&d!==dia(10)) return d; } };
  const du1=naoDomingo(1), du2=naoDomingo(new Date(du1+'T12:00:00')>new Date()?Math.round((new Date(du1+'T12:00:00')-new Date(dia(0)+'T12:00:00'))/864e5)+1:2);
  const marcar=async(data,hora)=>{ await t.pg.click('#ag-nova'); await t.pg.waitForTimeout(200); await t.pg.check('#ag-avulso'); await t.pg.fill('#ag-nome','Teste Aviso');
    await t.pg.fill('#ag-cdata',data); await t.pg.fill('#ag-hora',hora); await t.pg.click('#ag-salvar'); await t.pg.waitForTimeout(700); return t.pg.evaluate(()=>window._cf.pop()||''); };
  let m=await marcar(dia(5),'09:00'); ok(m.includes('Dia bloqueado')&&!t.db.pep_agenda.some(x=>x.nome==='Teste Aviso'),'avisa dia bloqueado e não marca se cancelar');
  await t.pg.evaluate(()=>closeM('m-consulta'));
  m=await marcar(du1,'15:00'); ok(m.includes('Fora do horário de atendimento de Dra. Colega (08:00–12:00)'),'avisa fora do expediente');
  await t.pg.evaluate(()=>closeM('m-consulta'));
  m=await marcar(dia(0),'15:15'); ok(m.includes('Já existe consulta às 15:00'),'avisa choque com outra consulta da mesma profissional');
  await t.pg.evaluate(()=>{ closeM('m-consulta'); window.confirm=m=>{ window._cf.push(m); return true; }; });
  m=await marcar(du1,'15:00'); ok(t.db.pep_agenda.some(x=>x.nome==='Teste Aviso'&&x.profissional_id===COL),'"Marcar mesmo assim" marca');
  await t.pg.evaluate(()=>{ window.confirm=()=>{ window._cf.push('X'); return false; }; });
  m=await marcar(du2,'09:00'); ok(m==='','horário livre no expediente: marca sem perguntar');
  E.push(...t.errs); await t.ctx.close();
  console.log('erros:',E); await b.close(); srv.close();
})();

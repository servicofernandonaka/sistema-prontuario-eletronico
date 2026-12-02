// Papéis no app: banco antigo (sem equipe), secretária, mestre e conta não liberada.
const {chromium}=require('playwright'); const {instalar,USER}=require('./supa-sim.js');
const http=require('http'),fs=require('fs'),path=require('path'),os=require('os');
const ROOT=path.resolve(__dirname,'..');
const srv=http.createServer((q,r)=>{let f=path.join(ROOT,decodeURIComponent(q.url.split(/[?#]/)[0]));if(f.endsWith('/'))f+='index.html';
  fs.readFile(f,(e,d)=>{if(e){r.writeHead(404);return r.end();}r.writeHead(200,{'content-type':f.endsWith('.html')?'text/html':f.endsWith('.js')?'text/javascript':'application/octet-stream'});r.end(d);});}).listen(8774);
const ok=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m); if(!c) process.exitCode=1;};
const visivel=(pg,s)=>pg.evaluate(s=>{ const e=document.querySelector(s); return !!e&&e.offsetParent!==null; },s);
async function abrir(b,papel,extra){ const ctx=await b.newContext({serviceWorkers:'block',viewport:{width:1280,height:900}}); const pg=await ctx.newPage(); const errs=[];
  pg.on('pageerror',e=>errs.push(e.message)); await pg.addInitScript(()=>{ window.confirm=()=>true; });
  const sim=await instalar(pg); if(papel!=='__legado') sim.db._papel=papel; if(extra) extra(sim.db);
  await pg.goto('http://localhost:8774/index.html'); await pg.waitForTimeout(1800); return {pg,ctx,errs,...sim}; }
(async()=>{
  const b=await chromium.launch(); const todosErros=[];
  // 1) banco antigo: tudo como antes
  let t=await abrir(b,'__legado');
  ok(await visivel(t.pg,'#btn-agonline')&&await visivel(t.pg,'#btn-painel')&&!(await visivel(t.pg,'#btn-equipe')),'banco sem equipe: menus como antes, sem a tela Equipe');
  await t.pg.evaluate(()=>abrirPacientePorId('p1',false)); await t.pg.waitForTimeout(800);
  ok((await t.pg.textContent('#main-content')).includes('Novo atendimento'),'banco sem equipe: ficha clínica normal'); todosErros.push(...t.errs); await t.ctx.close();
  // 2) secretária
  t=await abrir(b,'secretaria');
  ok(!(await visivel(t.pg,'#btn-agonline'))&&!(await visivel(t.pg,'#btn-painel'))&&!(await visivel(t.pg,'#btn-agenda'))&&!(await visivel(t.pg,'#btn-busca')),'secretária: sem agendamento online, painel, retornos e busca ativa');
  ok(await visivel(t.pg,'#btn-agconsultas')&&await visivel(t.pg,'#btn-pedidos')&&await visivel(t.pg,'#btn-novo-pac'),'secretária: agenda, pedidos e novo paciente');
  ok(!(await visivel(t.pg,'.acao[data-a="retornos"]'))&&!(await visivel(t.pg,'.acao[data-a="painel"]'))&&await visivel(t.pg,'.acao[data-a="agenda"]'),'secretária: atalhos clínicos somem do painel inicial');
  await t.pg.evaluate(()=>abrirPacientePorId('p1',false)); await t.pg.waitForTimeout(900);
  const fic=await t.pg.textContent('#main-content');
  ok(fic.includes('Dados do cadastro')&&fic.includes('123.456.789-09')&&!fic.includes('Novo atendimento')&&!fic.includes('Problemas e condições')&&!fic.includes('Alergias'),'secretária: ficha só com dados do cadastro');
  await t.pg.screenshot({path:path.join(os.tmpdir(),'ficha-secretaria.png')});
  await t.pg.click('#btn-agconsultas'); await t.pg.click('#ag-hoje'); await t.pg.waitForTimeout(700);
  ok(!(await t.pg.isVisible('[data-atend]')),'secretária: sem botão Atender na agenda');
  await t.pg.keyboard.press('Control+k'); await t.pg.fill('#cmdk-q','busca'); await t.pg.waitForTimeout(200);
  ok(!(await t.pg.textContent('#cmdk-l')).includes('Busca ativa'),'secretária: Ctrl+K não oferece telas clínicas'); todosErros.push(...t.errs); await t.ctx.close();
  // 3) mestre
  t=await abrir(b,'mestre',db=>{ db._contas=['medico@x.com','ana@x.com']; db.pep_equipe=[{user_id:USER.id,email:'medico@x.com',nome:'Dr. Teste',papel:'mestre',ativo:true}]; });
  ok(await visivel(t.pg,'#btn-equipe'),'mestre: vê "Equipe e papéis"');
  await t.pg.evaluate(()=>abrirTela('equipe')); await t.pg.waitForTimeout(700);
  ok((await t.pg.textContent('#eq-corpo')).includes('(você)'),'mestre: lista a equipe');
  await t.pg.fill('#eq-email','naoexiste@x.com'); await t.pg.click('#eq-add'); await t.pg.waitForTimeout(400);
  ok(!t.db.pep_equipe.some(x=>x.email==='naoexiste@x.com'),'e-mail sem conta não entra');
  await t.pg.fill('#eq-email','ANA@x.com'); await t.pg.fill('#eq-nome','Ana Recepção'); await t.pg.selectOption('#eq-papel','secretaria'); await t.pg.click('#eq-add'); await t.pg.waitForTimeout(800);
  ok(t.db.pep_equipe.some(x=>x.email==='ana@x.com'&&x.papel==='secretaria'&&x.ativo),'inclui a secretária pelo e-mail');
  ok((await t.pg.textContent('#eq-corpo')).includes('Ana Recepção'),'aparece na lista');
  await t.pg.screenshot({path:path.join(os.tmpdir(),'equipe.png'),fullPage:true});
  await t.pg.click('[data-eqa="ana@x.com"]'); await t.pg.waitForTimeout(700);
  ok(t.db.pep_equipe.find(x=>x.email==='ana@x.com').ativo===false,'desativa'); 
  await t.pg.selectOption('[data-eqp="ana@x.com"]','profissional'); await t.pg.waitForTimeout(700);
  ok(t.db.pep_equipe.find(x=>x.email==='ana@x.com').papel==='profissional','troca o papel');
  await t.pg.evaluate(()=>abrirPacientePorId('p1',false)); await t.pg.waitForTimeout(800);
  ok((await t.pg.textContent('#main-content')).includes('Juntar duplicado'),'mestre: pode juntar cadastros'); todosErros.push(...t.errs); await t.ctx.close();
  // 4) profissional não junta cadastros nem vê a Equipe
  t=await abrir(b,'profissional',db=>{ db.pep_profissional.push({user_id:'colega',nome:'Dra. Colega',crm:'999',uf_crm:'SP'});
    db.pep_atendimentos=[{id:'at-colega',paciente_id:'p1',profissional_id:'colega',data_atendimento:'2026-11-20',tipo_atendimento:'agendada',subjetivo:'Queixa registrada pela colega'},
      {id:'at-meu',paciente_id:'p1',profissional_id:USER.id,data_atendimento:'2026-11-21',tipo_atendimento:'agendada',subjetivo:'Meu registro'}]; });
  ok((await t.pg.textContent('#who')).includes('Dr. Teste'),'com dois profissionais cadastrados, o nome do topo continua o meu');
  await t.pg.evaluate(()=>abrirPacientePorId('p1',false)); await t.pg.waitForTimeout(600);
  await t.pg.evaluate(()=>{ atendAtual={id:'at-colega'}; renderMain(); }); await t.pg.waitForTimeout(900);
  const atc=await t.pg.textContent('#main-content');
  ok(atc.includes('Queixa registrada pela colega')&&atc.includes('Registrado por Dra. Colega (CRM 999/SP)')&&!atc.includes('Editar atendimento')&&!atc.includes('Imprimir'),'atendimento da colega: leitura, sem editar nem reimprimir com meu nome');
  await t.pg.evaluate(()=>{ atendAtual={id:'at-meu'}; renderMain(); }); await t.pg.waitForTimeout(900);
  ok((await t.pg.textContent('#main-content')).includes('Editar atendimento'),'meu atendimento: pode editar');
  await t.pg.evaluate(()=>{ atendAtual=null; abrirPacientePorId('p1',false); }); await t.pg.waitForTimeout(800);
  ok(!(await visivel(t.pg,'#btn-equipe'))&&!(await t.pg.textContent('#main-content')).includes('Juntar duplicado')&&(await t.pg.textContent('#main-content')).includes('Novo atendimento'),'profissional: ficha clínica, sem Equipe nem Juntar');
  todosErros.push(...t.errs); await t.ctx.close();
  // 5) conta não liberada
  t=await abrir(b,null);
  ok(await t.pg.isVisible('#login-card')&&(await t.pg.textContent('#cfg')).includes('ainda não foi liberada')&&!(await visivel(t.pg,'#view-app')),'conta fora da equipe: não entra e recebe o aviso');
  todosErros.push(...t.errs); await t.ctx.close();
  console.log('erros:',todosErros); await b.close(); srv.close();
})();

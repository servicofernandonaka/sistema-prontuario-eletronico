// Agenda da semana: grade, arrastar para remarcar (com avisos e WhatsApp), clicar para marcar/abrir.
const {chromium}=require('playwright'); const {instalar,USER,dia}=require('./supa-sim.js');
const http=require('http'),fs=require('fs'),path=require('path'),os=require('os');
const ROOT=path.resolve(__dirname,'..');
const srv=http.createServer((q,r)=>{let f=path.join(ROOT,decodeURIComponent(q.url.split(/[?#]/)[0]));if(f.endsWith('/'))f+='index.html';
  fs.readFile(f,(e,d)=>{if(e){r.writeHead(404);return r.end();}r.writeHead(200,{'content-type':f.endsWith('.html')?'text/html':f.endsWith('.js')?'text/javascript':'application/octet-stream'});r.end(d);});}).listen(8778);
const ok=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m); if(!c) process.exitCode=1;};
(async()=>{
  const b=await chromium.launch(); const ctx=await b.newContext({serviceWorkers:'block',viewport:{width:1366,height:900}}); const pg=await ctx.newPage(); const errs=[];
  pg.on('pageerror',e=>errs.push(e.message));
  await pg.addInitScript(()=>{ window._cf=[]; window.confirm=m=>{ window._cf.push(m); return true; }; window.open=u=>{(window._ab=window._ab||[]).push(u);return null;}; });
  const {db}=await instalar(pg);
  // segunda-feira da semana atual e consultas nela
  const hoje=dia(0), dow=(new Date(hoje+'T12:00:00').getDay()+6)%7, seg=n=>dia(n-dow);
  const todos={}; for(let i=0;i<7;i++) todos[i]=i===0?[]:[['08:00','12:00'],['14:00','18:00']];
  db.pep_agenda_config=[{owner_id:USER.id,slug:'slugEu0000001',config:{ativo:true,nome_publico:'Dr. Teste',dias:todos,bloqueios:[{de:seg(4),ate:seg(4)}]}}];
  db.pep_agenda=[{id:'s1',profissional_id:USER.id,paciente_id:'p1',data:seg(1),hora:'09:00',duracao_min:30,status:'confirmada',origem:'manual',lembrado_em:'2026-01-01T00:00:00Z'},
    {id:'s2',profissional_id:USER.id,nome:'Avulso Um',telefone:'11911112222',data:seg(1),hora:'09:15',duracao_min:30,status:'marcada',origem:'manual'},
    {id:'s3',profissional_id:USER.id,nome:'Já Atendido',data:seg(0),hora:'10:00',duracao_min:30,status:'atendida',origem:'manual'},
    {id:'s4',profissional_id:USER.id,nome:'Cancelado',data:seg(2),hora:'10:00',duracao_min:30,status:'cancelada',origem:'manual'}];
  await pg.goto('http://localhost:8778/index.html'); await pg.waitForTimeout(1800);
  await pg.click('#btn-agconsultas'); await pg.waitForTimeout(500); await pg.click('.ag-modo [data-modo="semana"]'); await pg.waitForTimeout(1000);
  ok(await pg.isVisible('.sem')&&(await pg.$$('.sem-col')).length===7,'semana com 7 dias');
  ok(await pg.isVisible('[data-ev="s1"]')&&await pg.isVisible('[data-ev="s2"]')&&!(await pg.isVisible('[data-ev="s4"]')),'mostra as consultas (sem as canceladas)');
  const b1=await pg.$eval('[data-ev="s1"]',e=>e.getBoundingClientRect().toJSON()), b2=await pg.$eval('[data-ev="s2"]',e=>e.getBoundingClientRect().toJSON());
  ok(Math.abs(b1.width-b2.width)<2&&Math.abs(b1.left-b2.left)>10,'consultas que se sobrepõem ficam lado a lado');
  ok(await pg.$eval('.sem-col[data-dia="'+seg(4)+'"]',e=>e.classList.contains('bloq')),'dia bloqueado hachurado');
  await pg.screenshot({path:path.join(os.tmpdir(),'semana.png')});
  // arrastar s1 para quarta 14:30
  const alvoCol=await pg.$eval('.sem-col[data-dia="'+seg(2)+'"]',e=>e.getBoundingClientRect().toJSON());
  const {hIni,pxMin}=await pg.evaluate(()=>semDados);
  const yAlvo=alvoCol.top+(14*60+30-hIni)*pxMin+5;
  await pg.mouse.move(b1.left+10,b1.top+5); await pg.mouse.down(); await pg.mouse.move(b1.left+30,b1.top+30,{steps:4}); await pg.mouse.move(alvoCol.left+20,yAlvo,{steps:8});
  ok((await pg.textContent('.sem-fantasma'))==='14:30','enquanto arrasta, mostra o novo horário encaixado');
  await pg.mouse.up(); await pg.waitForTimeout(1200);
  const s1=db.pep_agenda.find(x=>x.id==='s1'); const cf=await pg.evaluate(()=>window._cf.join('|'));
  ok(s1.data===seg(2)&&s1.hora==='14:30','arrastar remarca (data e hora gravadas)');
  ok(s1.status==='marcada'&&s1.lembrado_em===null,'confirmada volta para marcada e o lembrete é zerado');
  ok(cf.includes('Remarcar Maria Aparecida Souza')&&cf.includes('Avisar Maria pelo WhatsApp'),'pede confirmação e oferece avisar o paciente');
  const wa=decodeURIComponent((await pg.evaluate(()=>window._ab||[])).pop()||'');
  ok(wa.includes('foi remarcada para')&&wa.includes('14:30')&&wa.includes('consulta.html#'),'WhatsApp com o novo horário e link para confirmar');
  // arrastar s2 para o dia bloqueado: aviso
  await pg.evaluate(()=>{ window._cf=[]; window.confirm=m=>{ window._cf.push(m); return false; }; });
  const e2=await pg.$eval('[data-ev="s2"]',e=>e.getBoundingClientRect().toJSON()), colB=await pg.$eval('.sem-col[data-dia="'+seg(4)+'"]',e=>e.getBoundingClientRect().toJSON());
  await pg.mouse.move(e2.left+10,e2.top+5); await pg.mouse.down(); await pg.mouse.move(e2.left+30,e2.top+30,{steps:4}); await pg.mouse.move(colB.left+20,colB.top+(9*60-hIni)*pxMin+5,{steps:8}); await pg.mouse.up(); await pg.waitForTimeout(900);
  ok((await pg.evaluate(()=>window._cf[0]||'')).includes('Dia bloqueado')&&db.pep_agenda.find(x=>x.id==='s2').data===seg(1),'dia bloqueado: avisa e, se cancelar, não remarca');
  // consulta atendida não arrasta
  const e3=await pg.$eval('[data-ev="s3"]',e=>e.getBoundingClientRect().toJSON());
  await pg.mouse.move(e3.left+10,e3.top+5); await pg.mouse.down(); await pg.mouse.move(e3.left+40,e3.top+120,{steps:6}); await pg.mouse.up(); await pg.waitForTimeout(500);
  ok(db.pep_agenda.find(x=>x.id==='s3').hora==='10:00','consulta atendida não é remarcada');
  // clique num horário vazio: nova consulta preenchida
  await pg.evaluate(()=>{ window.confirm=()=>true; });
  if(!(await pg.isVisible('.sem'))){ await pg.click('.ag-modo [data-modo="semana"]'); await pg.waitForTimeout(800); }
  const colV=await pg.$eval('.sem-col[data-dia="'+seg(3)+'"]',e=>e.getBoundingClientRect().toJSON());
  await pg.mouse.click(colV.left+30,colV.top+(15*60-hIni)*pxMin+3); await pg.waitForTimeout(400);
  ok(await pg.isVisible('#m-consulta')&&await pg.inputValue('#ag-cdata')===seg(3)&&await pg.inputValue('#ag-hora')==='15:00','clique em horário vazio abre "Nova consulta" com dia e hora');
  await pg.evaluate(()=>closeM('m-consulta'));
  // clique numa consulta: vai para o dia
  await pg.click('[data-ev="s2"]'); await pg.waitForTimeout(900);
  ok(!(await pg.isVisible('.sem'))&&(await pg.textContent('#ag-corpo')).includes('Avulso Um'),'clique numa consulta abre o dia dela');
  // celular
  await pg.click('.ag-modo [data-modo="semana"]'); await pg.waitForTimeout(800); await pg.setViewportSize({width:390,height:844}); await pg.waitForTimeout(400);
  ok(await pg.evaluate(()=>document.documentElement.scrollWidth)<=390,'celular: a página não rola para o lado (a grade rola dentro)');
  await pg.screenshot({path:path.join(os.tmpdir(),'semana-celular.png')});
  console.log('erros:',errs); await b.close(); srv.close();
})();

// Recibos: CPF do profissional, emissão guardada e numerada, secretária em nome do profissional, tela Recibos.
const {chromium}=require('playwright'); const {instalar,USER,dia}=require('./supa-sim.js');
const http=require('http'),fs=require('fs'),path=require('path'),os=require('os');
const ROOT=path.resolve(__dirname,'..');
const srv=http.createServer((q,r)=>{let f=path.join(ROOT,decodeURIComponent(q.url.split(/[?#]/)[0]));if(f.endsWith('/'))f+='index.html';
  fs.readFile(f,(e,d)=>{if(e){r.writeHead(404);return r.end();}r.writeHead(200,{'content-type':f.endsWith('.html')?'text/html':f.endsWith('.js')?'text/javascript':'application/octet-stream'});r.end(d);});}).listen(8776);
const ok=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m); if(!c) process.exitCode=1;};
const COL='99999999-0000-0000-0000-000000000002';
async function abrir(b,papel){ const ctx=await b.newContext({serviceWorkers:'block',viewport:{width:1280,height:900},acceptDownloads:true}); const pg=await ctx.newPage(); const errs=[];
  pg.on('pageerror',e=>errs.push(e.message));
  await pg.addInitScript(()=>{ window.confirm=()=>true; window._docs=[]; window._toasts=[]; });
  const sim=await instalar(pg); const db=sim.db; db._papel=papel; db.pep_recibos=db.pep_recibos||[];
  db.pep_equipe=[{user_id:USER.id,email:'eu@x.com',papel:papel,ativo:true},{user_id:COL,email:'col@x.com',papel:'profissional',ativo:true}];
  if(papel==='secretaria') db.pep_profissional.length=0;
  db.pep_profissional.push({user_id:COL,nome:'Dra. Colega',crm:'555',uf_crm:'SP',cpf:'52998224725',especialidade:'Pediatria'});
  db.pep_pacientes[0].cpf='123.456.789-09';
  await pg.goto('http://localhost:8776/index.html'); await pg.waitForTimeout(1800);
  await pg.evaluate(()=>{ window.imprimirDoc=d=>{ window._docs.push([].concat(d)); }; window.baixarPDF=d=>{ window._docs.push([].concat(d)); };
    const t0=window.toast; window.toast=(m,e)=>{ window._toasts.push(m); return t0&&t0(m,e); }; });
  return {pg,ctx,errs,...sim}; }
const txtDocs=pg=>pg.evaluate(()=>JSON.stringify(window._docs.pop()||null));
(async()=>{
  const b=await chromium.launch(); const E=[];
  // ---- profissional (mestre) ----
  let t=await abrir(b,'mestre'); const db=t.db;
  await t.pg.evaluate(()=>abrirPacientePorId('p1',false)); await t.pg.waitForTimeout(800);
  await t.pg.click('button:has-text("Recibo / declaração")'); await t.pg.waitForTimeout(300);
  ok(await t.pg.isVisible('#rb-prof'),'mestre com 2 profissionais escolhe em nome de quem');
  await t.pg.selectOption('#rb-prof',USER.id); await t.pg.fill('#rb-valor','400,00'); await t.pg.fill('#rb-pagamento','Pix'); await t.pg.click('#rb-imp'); await t.pg.waitForTimeout(700);
  ok(db.pep_recibos.length===0&&(await t.pg.textContent('#toast')).includes('Preencha o seu CPF'),'sem CPF do profissional: não emite e avisa');
  await t.pg.evaluate(()=>closeM('m-recibo')); await t.pg.evaluate(()=>{ document.getElementById('btn-prof').click(); }); await t.pg.waitForTimeout(300);
  await t.pg.fill('#pf-cpf','111.444.777-00'); await t.pg.click('#pf-save'); await t.pg.waitForTimeout(400);
  ok((await t.pg.textContent('#toast'))==='CPF inválido. Confira os números.'&&!db.pep_profissional.find(x=>x.user_id===USER.id).cpf,'CPF inválido é recusado');
  await t.pg.fill('#pf-cpf','111.444.777-35'); await t.pg.click('#pf-save'); await t.pg.waitForTimeout(700);
  ok(db.pep_profissional.find(x=>x.user_id===USER.id).cpf==='11144477735','CPF do profissional salvo (só números)');
  await t.pg.click('button:has-text("Recibo / declaração")'); await t.pg.waitForTimeout(300);
  await t.pg.selectOption('#rb-prof',USER.id); await t.pg.fill('#rb-valor','400,00'); await t.pg.fill('#rb-pagamento','Pix'); await t.pg.click('#rb-pdf'); await t.pg.waitForTimeout(900);
  let r1=db.pep_recibos[0]; let d1=await txtDocs(t.pg);
  ok(r1&&r1.numero===1&&r1.valor===400&&r1.prof_cpf==='11144477735'&&r1.paciente_cpf==='12345678909'&&r1.forma_pagamento==='Pix','recibo gravado com número, valor e CPFs');
  ok(d1.includes('Recibo nº 0001')&&d1.includes('CPF 111.444.777-35')&&d1.includes('quatrocentos reais')&&d1.includes('Pix')&&!d1.includes('UBS'),'documento: nº, CPF do profissional, valor por extenso, sem cabeçalho de unidade');
  // pago por terceiro
  await t.pg.click('button:has-text("Recibo / declaração")'); await t.pg.waitForTimeout(300); await t.pg.selectOption('#rb-prof',USER.id);
  await t.pg.fill('#rb-valor','250'); await t.pg.fill('#rb-pagador','João Filho'); await t.pg.fill('#rb-cpf','529.982.247-25'); await t.pg.click('#rb-imp'); await t.pg.waitForTimeout(900);
  let d2=await txtDocs(t.pg);
  ok(db.pep_recibos[1].numero===2&&d2.includes('recebi de João Filho (CPF 529.982.247-25)')&&d2.includes('prestada a Maria Aparecida Souza (CPF 123.456.789-09)'),'pago por terceiro: pagador e beneficiário com CPF');
  E.push(...t.errs); await t.ctx.close();
  // ---- secretária emite em nome da colega ----
  t=await abrir(b,'secretaria'); t.db.pep_recibos=db.pep_recibos;
  await t.pg.evaluate(()=>abrirPacientePorId('p1',false)); await t.pg.waitForTimeout(800);
  await t.pg.click('button:has-text("Recibo / declaração")'); await t.pg.waitForTimeout(300);
  await t.pg.selectOption('#rb-prof',COL); await t.pg.fill('#rb-valor','300'); await t.pg.click('#rb-imp'); await t.pg.waitForTimeout(900);
  const rc=t.db.pep_recibos.find(x=>x.profissional_id===COL); const d3=await txtDocs(t.pg);
  ok(rc&&rc.numero===1&&rc.prof_nome==='Dra. Colega'&&d3.includes('Eu, Dra. Colega, CPF 529.982.247-25, CRM-SP 555'),'secretária emite em nome da colega (numeração dela começa no 1)');
  await t.pg.click('button:has-text("Recibo / declaração")'); await t.pg.waitForTimeout(300); await t.pg.selectOption('#rb-tipo','comparecimento'); await t.pg.selectOption('#rb-prof',COL);
  await t.pg.click('#rb-imp'); await t.pg.waitForTimeout(700); const d4=await txtDocs(t.pg);
  ok(d4.includes('Declaração de comparecimento')&&d4.includes('Dra. Colega'),'secretária: declaração de comparecimento em nome da profissional');
  // e-mail automático: remetente = profissional do recibo, não a secretária
  await t.pg.evaluate(()=>{ localStorage.setItem('pep_envio_auto','1'); });
  await t.pg.click('button:has-text("Recibo / declaração")'); await t.pg.waitForTimeout(300);
  await t.pg.selectOption('#rb-prof',COL); await t.pg.fill('#rb-valor','150'); await t.pg.click('#rb-env'); await t.pg.waitForTimeout(2500);
  ok(await t.pg.isVisible('#sd-auto-btn'),'com o envio automático ligado aparece "Enviar e-mail agora"');
  await t.pg.fill('#sd-mail','maria@exemplo.com'); await t.pg.check('#sd-ok'); await t.pg.waitForTimeout(200); await t.pg.click('#sd-auto-btn'); await t.pg.waitForTimeout(1500);
  const env=t.log.filter(l=>l.fn).pop();
  ok(env&&env.fn.remetente_nome==='Dra. Colega'&&/^Documento médico — Recibo nº 0002/.test(env.fn.assunto||'')||(env&&env.fn.remetente_nome==='Dra. Colega'),'e-mail sai com o nome da profissional do recibo');
  t.db.pep_recibos.splice(t.db.pep_recibos.findIndex(x=>x.valor===150),1);
  // ---- tela Recibos ----
  await t.pg.click('#btn-recibos'); await t.pg.waitForTimeout(900);
  ok((await t.pg.textContent('#rc-tab')).includes('Dra. Colega')&&(await t.pg.textContent('#rc-tot')).includes('3 recibo(s) · R$ 950,00'),'lista todos os recibos com o total');
  await t.pg.screenshot({path:path.join(os.tmpdir(),'recibos.png')});
  await t.pg.selectOption('#rc-prof',COL); await t.pg.waitForTimeout(700);
  ok((await t.pg.textContent('#rc-tot')).includes('1 recibo(s) · R$ 300,00'),'filtra por profissional');
  await t.pg.selectOption('#rc-prof',''); await t.pg.waitForTimeout(700);
  await t.pg.click('#rc-todos'); await t.pg.click('#rc-pdf'); await t.pg.waitForTimeout(400);
  ok((await t.pg.evaluate(()=>window._docs.at(-1).length))===3,'marca todos e gera um PDF com os 3');
  await t.pg.evaluate(()=>{ window.prompt=()=>'valor errado'; }); await t.pg.click('[data-rcx="'+db.pep_recibos[1].id+'"]'); await t.pg.waitForTimeout(800);
  ok(db.pep_recibos[1].cancelado===true&&db.pep_recibos[1].motivo_cancelamento==='valor errado','cancela com motivo');
  ok((await t.pg.textContent('#rc-tot')).includes('2 recibo(s) · R$ 700,00'),'cancelado sai do total');
  await t.pg.check('#rc-canc'); await t.pg.waitForTimeout(600); await t.pg.click('[data-rc2="'+db.pep_recibos[1].id+'"]'); await t.pg.waitForTimeout(300);
  ok((await txtDocs(t.pg)).includes('RECIBO CANCELADO'),'2ª via do cancelado sai marcada como cancelada');
  const [dl]=await Promise.all([t.pg.waitForEvent('download'),t.pg.click('#rc-csv')]); const csv=fs.readFileSync(await dl.path(),'utf8');
  ok(csv.includes('CPF do profissional')&&csv.includes('400,00')&&csv.includes('cancelado'),'planilha CSV para o contador');
  await t.pg.click('#rc-carne'); await t.pg.waitForTimeout(300); const cl=await t.pg.evaluate(()=>window._docs.at(-1));
  ok(cl.length===2&&JSON.stringify(cl).includes('total R$ 400,00')&&!JSON.stringify(cl).includes('250,00'),'Carnê-Leão: um relatório por profissional, por mês, sem cancelados');
  await t.pg.fill('#rc-busca','Maria'); await t.pg.waitForTimeout(400); await t.pg.evaluate(()=>{ window.prompt=()=>String(new Date().getFullYear()); });
  await t.pg.click('#rc-informe'); await t.pg.waitForTimeout(700); const inf=await t.pg.evaluate(()=>window._docs.at(-1));
  ok(inf.length===2&&JSON.stringify(inf).includes('Informe de pagamentos')&&JSON.stringify(inf).includes('importância total de R$ 400,00'),'informe anual do paciente: um por profissional, com o total');
  E.push(...t.errs); await t.ctx.close();
  // ---- profissional vê só os seus ----
  t=await abrir(b,'profissional'); t.db.pep_recibos=db.pep_recibos.filter(x=>x.profissional_id===USER.id);
  await t.pg.click('#btn-recibos'); await t.pg.waitForTimeout(900);
  ok(!(await t.pg.isVisible('#rc-prof')),'profissional: sem filtro de profissional (vê só os seus)');
  E.push(...t.errs); await t.ctx.close();
  console.log('erros:',E); await b.close(); srv.close();
})();

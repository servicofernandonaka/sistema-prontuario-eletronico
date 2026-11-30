// Página pública de agendamento (agendar.html) com a lógica real da função agenda-publica.
const {chromium}=require('playwright');
const http=require('http'),fs=require('fs'),path=require('path'),os=require('os'),{execSync}=require('child_process'),crypto=require('crypto');
const ROOT=path.resolve(__dirname,'..');
const srv=http.createServer((q,r)=>{let f=path.join(ROOT,decodeURIComponent(q.url.split(/[?#]/)[0]));if(f.endsWith('/'))f+='index.html';
  fs.readFile(f,(e,d)=>{if(e){r.writeHead(404);return r.end();}r.writeHead(200,{'content-type':f.endsWith('.html')?'text/html':f.endsWith('.js')?'text/javascript':'application/octet-stream'});r.end(d);});}).listen(8773);
const ok=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m); if(!c) process.exitCode=1;};
(async()=>{
  const out=path.join(fs.mkdtempSync(path.join(os.tmpdir(),'fn-')),'a.mjs');
  execSync(`npx -y esbuild@0.24.0 "${path.join(ROOT,'supabase/functions/agenda-publica/handler.ts')}" --format=esm --outfile="${out}" --log-level=warning`);
  const {handle}=await import('file://'+out);
  const todos={}; for(let i=0;i<7;i++) todos[i]=[['00:00','23:59']];
  const inseridos=[];
  const deps={env:{},agora:()=>Date.now(),aleatorio:n=>crypto.randomBytes(n),
    configPorSlug:async()=>({owner_id:'dr',config:{ativo:true,nome_publico:'Dr. Teste',antecedencia_horas:0,janela_dias:14,duracao_min:30,dias:todos}}),
    configPorOwner:async()=>null,ocupados:async()=>[],contarPendentes:async()=>0,contarAtivosTelefone:async()=>0,
    inserir:async r=>{inseridos.push(r);return{ok:true};},porHash:async()=>null,atualizar:async()=>{}};
  const b=await chromium.launch(); const pg=await b.newPage({viewport:{width:390,height:844}}); const errs=[]; pg.on('pageerror',e=>errs.push(e.message));
  await pg.route('**/functions/v1/agenda-publica',async route=>{ const rq=route.request();
    const r=await handle(new Request('https://x/',{method:rq.method(),body:rq.method()==='POST'?rq.postData():undefined}),deps);
    route.fulfill({status:r.status,headers:Object.fromEntries(r.headers),body:await r.text()}); });
  await pg.goto('http://localhost:8773/agendar.html?m=slugteste01'); await pg.waitForTimeout(800);
  await pg.click('.dias button >> nth=1'); await pg.click('.horas button >> nth=0');
  await pg.fill('#nome','Joana Lima'); await pg.fill('#tel','11977776666');
  await pg.check('#aceite'); await pg.click('#enviar'); await pg.waitForTimeout(300);
  ok(await pg.evaluate(()=>document.getElementById('nasc').validity.valueMissing)&&inseridos.length===0,'sem data de nascimento o pedido não sai (aviso do navegador)');
  await pg.fill('#nasc','20071985'); ok(await pg.inputValue('#nasc')==='20/07/1985','máscara da data');
  await pg.fill('#cpf','12345678900'); ok(await pg.inputValue('#cpf')==='123.456.789-00','máscara do CPF');
  await pg.click('#enviar'); await pg.waitForTimeout(500); ok((await pg.textContent('#msg')).includes('CPF não é válido')&&inseridos.length===0,'CPF inválido é recusado');
  await pg.fill('#cpf','529.982.247-25'); await pg.fill('#email','Joana@Exemplo.com');
  await pg.screenshot({path:path.join(os.tmpdir(),'agendar-form.png'),fullPage:true});
  await pg.click('#enviar'); await pg.waitForTimeout(800);
  const r=inseridos[0];
  ok(r&&r.dados_paciente.nascimento==='1985-07-20'&&r.dados_paciente.cpf==='52998224725'&&r.dados_paciente.email==='joana@exemplo.com','pedido leva nascimento, CPF e e-mail');
  ok(await pg.isVisible('#sucesso')&&await pg.isVisible('#sucesso a[href="./"]'),'tela de sucesso com volta à página inicial');
  console.log('erros:',errs); await b.close(); srv.close();
})();

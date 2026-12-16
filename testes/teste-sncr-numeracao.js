const {abrir}=require('/home/claude/jt/harness.js') /* harness local do jsdom */;
(async()=>{
  const {w,d,erros,espera}=await abrir();
  const ok=(c,m)=>console.log((c?'PASS ':'FAIL ')+m);
  w.eval("pacienteSel={id:'p1',nome:'Paciente Teste',cpf:'12345678900'}");
  let docs=w.eval("docReceita([{medicamento:'Sertralina 50 mg',quantidade:'30 comprimidos'},{medicamento:'Losartana 50 mg',quantidade:'30'}],'2026-12-16',null,{separar:false})");
  ok(Array.isArray(docs),'docReceita devolve lista: '+(docs&&docs.length));
  const rce=docs?docs.filter(x=>x.rce):[];
  ok(rce.length===2,'duas vias marcadas como RCE');
  // imprimir: deve abrir o diálogo
  w.print=()=>{ w.__impresso=true; };
  const p=w.eval("(async()=>{ window.__docs=docReceita([{medicamento:'Sertralina 50 mg',quantidade:'30 comprimidos'}],'2026-12-16',null,{separar:false}); await imprimirDoc(window.__docs); })()");
  await espera(200);
  ok(d.getElementById('m-sncr').classList.contains('open'),'diálogo SNCR abre');
  const a=d.getElementById('sncr-link'); ok(a.href==='https://sncr.anvisa.gov.br/'&&a.target==='_blank','link oficial em nova aba');
  const inp=d.querySelector('#sncr-campos input'); ok(!!inp,'campo do número');
  inp.value='  1234.5-67.8901234 '; d.getElementById('sncr-ok').click();
  await p; await espera(200);
  ok(!d.getElementById('m-sncr').classList.contains('open'),'diálogo fecha');
  ok(w.__impresso===true,'imprimiu');
  const html=d.getElementById('print-area').innerHTML;
  ok((html.match(/1234\.5-67\.8901234/g)||[]).length===2,'número nas duas vias');
  ok(/Numeração SNCR/.test(html),'rótulo impresso');
  // reimprimir a mesma receita: não pergunta de novo
  w.__impresso=false;
  const p2=w.eval("(async()=>{ await imprimirDoc(docReceita([{medicamento:'Sertralina 50 mg',quantidade:'30 comprimidos'}],'2026-12-16',null,{separar:false})); })()");
  await espera(200); ok(!d.getElementById('m-sncr').classList.contains('open'),'reimpressão não pergunta'); await p2;
  ok(w.__impresso===true&&/1234\.5-67/.test(d.getElementById('print-area').innerHTML),'reimpressão mantém número');
  // cancelar não imprime
  w.__impresso=false;
  const p3=w.eval("(async()=>{ await imprimirDoc(docReceita([{medicamento:'Clonazepam? não',quantidade:'1'},{medicamento:'Fluoxetina 20 mg',quantidade:'30'}],'2026-12-17',null,{separar:false})); })()");
  await espera(200); ok(d.getElementById('m-sncr').classList.contains('open'),'novo diálogo para outra receita');
  d.querySelector('#m-sncr [data-close]').click(); await p3; await espera(100);
  ok(w.__impresso===false,'cancelar não imprime');
  // seguir sem número
  const p4=w.eval("(async()=>{ await imprimirDoc(docReceita([{medicamento:'Fluoxetina 20 mg',quantidade:'30'}],'2026-12-18',null,{separar:false})); })()");
  await espera(200); d.getElementById('sncr-sem').click(); await p4; await espera(100);
  ok(w.__impresso===true&&!/Numeração SNCR/.test(d.getElementById('print-area').innerHTML),'seguir sem número imprime sem o quadro');
  // receita comum não pergunta
  w.__impresso=false;
  const p5=w.eval("(async()=>{ await imprimirDoc(docReceita([{medicamento:'Losartana 50 mg',quantidade:'30'}],'2026-12-18',null,{})); })()");
  await espera(200); ok(!d.getElementById('m-sncr').classList.contains('open'),'receita comum não pergunta'); await p5;
  ok(w.__impresso===true,'receita comum imprime');
  // nome do remédio não vira HTML
  const p6=w.eval("(async()=>{ await imprimirDoc(docReceita([{medicamento:'Sertralina <img src=x onerror=alert(1)>',quantidade:'1'}],'2026-12-19',null,{separar:false})); })()");
  await espera(200); ok(!d.querySelector('#sncr-campos img'),'nome no rótulo é só texto'); d.getElementById('sncr-sem').click(); await p6;
  console.log('erros:',erros.filter(e=>!/alert:/.test(e)));
  process.exit(0);
})();

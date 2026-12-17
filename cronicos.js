// PEP Clínico — exames de controle e retorno de doenças crônicas
// ---------------------------------------------------------------------------------------------
// Diz, para cada condição crônica ativa na lista de problemas, quais exames de controle estão
// sem registro ou vencidos, e quando o paciente deveria voltar à consulta. Usado na ficha do
// paciente ("Pendências deste paciente"), na folha de rosto, na Busca ativa, em Retornos e no
// quadro Retorno da consulta.
//
// COMO AJUSTAR OS PRAZOS
//   • Pelo sistema: Busca ativa > "Prazos dos exames" (fica na sua conta, tabela pep_prazos_cronicos).
//   • Ou aqui no código: mude "prazo" (em dias) nas REGRAS abaixo. "prazoForaMeta" é o prazo
//     menor usado quando o último valor está fora da meta (ex.: HbA1c ≥ 7%).
// Prazos são apoio à memória, não conduta: individualize (idoso frágil, fim de vida etc.).
// ---------------------------------------------------------------------------------------------
(function(){
'use strict';

const LIPIDIOS=['ldl','colesterol','hdl','triglicerides'];
const FUNCAO_RENAL=['creatinina','tfg'];

// KDIGO 2024 (Figura 13): vezes por ano para medir TFG e albuminúria, por estágio G e categoria A.
//                A1  A2  A3
const KDIGO_VEZES={G12:[1,1,2], G3a:[1,2,3], G3b:[2,3,3], G4:[3,3,4], G5:[4,4,4]};

const REGRAS=[
 {chave:'dm', nome:'Diabetes', cid:/^E1[0-4]/, txt:/diabet|\bdm ?[12]?\b/, exames:[
   {chave:'retorno', consulta:true, rotulo:'Retorno (consulta)', analitos:['hba1c'], prazo:180, prazoForaMeta:90, metaMax:7,
    fonte:'Indicador C4 do Ministério da Saúde (APS): consulta e PA nos últimos 6 meses. Fora da meta, a cada 3 meses, junto com a HbA1c '+
          '(ADA Standards of Care 2026, rec. 6.2).'},
   {chave:'hba1c', rotulo:'HbA1c', analitos:['hba1c'], prazo:180, prazoForaMeta:90, metaMax:7,
    fonte:'ADA Standards of Care 2026, rec. 6.2: pelo menos 2 vezes ao ano em quem está na meta; a cada 3 meses fora da meta ou após mudar o tratamento. '+
          'O indicador C4 do Ministério da Saúde (APS) conta HbA1c registrada nos últimos 12 meses.'},
   {chave:'albuminuria', rotulo:'Albuminúria (relação albumina/creatinina)', analitos:['microalb'], prazo:365,
    fonte:'ADA Standards of Care 2026, seção 11, e KDIGO 2024 (ponto de prática 2.1.1): albuminúria e TFG pelo menos uma vez ao ano.'},
   {chave:'renal', rotulo:'Creatinina / TFG', analitos:FUNCAO_RENAL, prazo:365,
    fonte:'ADA Standards of Care 2026, seção 11, e KDIGO 2024 (ponto de prática 2.1.1): TFG pelo menos uma vez ao ano.'},
   {chave:'lipidios', rotulo:'Perfil lipídico', analitos:LIPIDIOS, prazo:365,
    fonte:'ADA Standards of Care 2026, rec. 10.17: perfil lipídico ao iniciar estatina, 4 a 12 semanas depois de iniciar ou mudar a dose, e depois anual.'}
 ]},
 {chave:'has', nome:'Hipertensão', cid:/^I1[0-5]/, txt:/hipertens|\bhas\b/, exames:[
   {chave:'retorno', consulta:true, pa:true, rotulo:'Retorno (consulta)', analitos:[], prazo:180, prazoForaMeta:30,
    fonte:'Indicador C5 do Ministério da Saúde (APS): consulta e PA nos últimos 6 meses. Com a última PA em 140/90 ou mais, reavaliar em 1 mês '+
          '(PCDT de Hipertensão Arterial Sistêmica do Ministério da Saúde, Portaria SECTICS/MS nº 49/2025: avaliar adesão e controle em 1 mês).'},
   {chave:'renal', rotulo:'Creatinina / TFG', analitos:FUNCAO_RENAL, prazo:365,
    fonte:'Prazo anual é a prática usual (o mesmo que o PEP já usava). As fontes oficiais que li não fixam prazo para exames na hipertensão; '+
          'o indicador C5 do Ministério da Saúde cobra consulta e PA a cada 6 meses (a PA segue na Busca ativa).'},
   {chave:'potassio', rotulo:'Potássio', analitos:['potassio'], prazo:365,
    fonte:'Prazo anual é a prática usual, sobretudo em quem usa IECA/BRA, diurético ou espironolactona. Sem prazo fixo nas fontes oficiais que li.'}
 ]},
 {chave:'drc', nome:'Doença renal crônica', cid:/^N18/, txt:/renal cronica|\bdrc\b/, exames:[
   {chave:'retorno', consulta:true, kdigo:true, rotulo:'Retorno (consulta)', analitos:[], prazo:180,
    fonte:'A cada 6 meses no máximo, encurtado pelo estágio: nos estágios avançados, junto com a TFG e a albuminúria da KDIGO 2024 (Figura 13), '+
          'por exemplo a cada 4 meses em G4 e a cada 3 meses em G5.'},
   {chave:'renal', rotulo:'Creatinina / TFG', analitos:FUNCAO_RENAL, prazo:365, kdigo:true,
    fonte:'KDIGO 2024 (Figura 13): de 1 a 4 vezes ao ano conforme a TFG e a albuminúria. O prazo sai da última TFG (CKD-EPI 2021) e da última albuminúria; '+
          'sem albuminúria registrada, conta como A1. O valor aqui é o prazo mínimo (estágios G1–G3a com A1).'},
   {chave:'albuminuria', rotulo:'Albuminúria (relação albumina/creatinina)', analitos:['microalb'], prazo:365, kdigo:true,
    fonte:'KDIGO 2024 (ponto de prática 2.1.1 e Figura 13): albuminúria pelo menos uma vez ao ano, mais vezes nos estágios avançados.'}
 ]},
 {chave:'dlp', nome:'Dislipidemia', cid:/^E78/, txt:/dislipidem|hipercolesterol|hipertriglicer|colesterol alto/, exames:[
   {chave:'retorno', consulta:true, rotulo:'Retorno (consulta)', analitos:[], prazo:365,
    fonte:'Anual, para ver o perfil lipídico do ano (ADA Standards of Care 2026, rec. 10.17). Após iniciar ou mudar a estatina, marque o retorno de 4 a 12 semanas na consulta.'},
   {chave:'lipidios', rotulo:'Perfil lipídico', analitos:LIPIDIOS, prazo:365,
    fonte:'ADA Standards of Care 2026, rec. 10.17 (4 a 12 semanas após iniciar ou mudar a estatina, depois anual). '+
          'Atenção: o PCDT de Dislipidemia do Ministério da Saúde dispensa repetir o perfil em quem só usa estatina; desligue se preferir essa conduta.'}
 ]},
 {chave:'hipotireo', nome:'Hipotireoidismo', cid:/^(E0[23]|E89\.?0)/, txt:/hipotireo/, exames:[
   {chave:'retorno', consulta:true, rotulo:'Retorno (consulta)', analitos:[], prazo:365,
    fonte:'Estável, a cada 6 a 12 meses (protocolo de hipotireoidismo da SMS, BVS 2023–24). Após ajustar a levotiroxina, marque o retorno de 6 a 8 semanas na consulta.'},
   {chave:'tsh', rotulo:'TSH', analitos:['tsh'], prazo:365,
    fonte:'Protocolo de hipotireoidismo da SMS (BVS, 2023–24): TSH 6 a 8 semanas após iniciar ou ajustar a levotiroxina; estável, a cada 6 a 12 meses.'}
 ]}
];

// ---------- prazos ajustados pelo usuário ----------
// Guardados na tabela pep_prazos_cronicos (uma linha por profissional, valem em todos os aparelhos),
// com cópia no aparelho para funcionar sem internet.
const CHAVE_LS='pep_prazos_cronicos';
let cliente=null;
function lerAjustes(){ try{ return JSON.parse(localStorage.getItem(CHAVE_LS)||'{}')||{}; }catch(e){ return {}; } }
function gravarLocal(a){ try{ localStorage.setItem(CHAVE_LS,JSON.stringify(a||{})); return true; }catch(e){ return false; } }
async function usuario(sb){ try{ const {data}=await sb.auth.getSession(); return data&&data.session&&data.session.user&&data.session.user.id; }catch(e){ return null; } }
// Traz os prazos do banco. Se o banco ainda não tem e o aparelho tem ajustes antigos, sobe esses ajustes.
async function sincronizar(sb){
  if(sb) cliente=sb; if(!cliente) return false;
  try{ const {data,error}=await cliente.from('pep_prazos_cronicos').select('config').maybeSingle();
    if(error) return false;
    if(data&&data.config){ gravarLocal(data.config); return true; }
    const loc=lerAjustes(); if(Object.keys(loc).length) await salvarBanco(loc);
    return true; }catch(e){ return false; }
}
async function salvarBanco(a){
  if(!cliente) return false; const uid=await usuario(cliente); if(!uid) return false;
  try{ const {error}=await cliente.from('pep_prazos_cronicos').upsert({owner_id:uid,config:a||{},atualizado_em:new Date().toISOString()},{onConflict:'owner_id'});
    return !error; }catch(e){ return false; }
}
async function gravarAjustes(a){ gravarLocal(a); return salvarBanco(a); }
// Regras com os ajustes aplicados. Ajuste: {"dm.hba1c":{prazo:180,prazoForaMeta:90,metaMax:7,desligado:false}}
function regras(ajustes){
  const aj=ajustes||lerAjustes();
  return REGRAS.map(c=>({...c, exames:c.exames.map(x=>{ const a=aj[c.chave+'.'+x.chave]||{}; const y={...x};
    ['prazo','prazoForaMeta','metaMax'].forEach(k=>{ const v=Number(a[k]); if(a[k]!=null&&a[k]!==''&&isFinite(v)&&v>0) y[k]=v; });
    y.desligado=!!a.desligado; y.padrao=x; return y; })}));
}

// ---------- utilidades ----------
const semAcento=s=>String(s||'').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase();
function condicoes(problemas){
  const out={};
  for(const c of REGRAS) out[c.chave]=(problemas||[]).some(p=>p&&p.situacao!=='resolvido'&&p.situacao!=='inativo'&&
    (c.cid.test(String(p.cid10||'').toUpperCase().replace(/\s/g,''))||c.txt.test(semAcento(p.descricao))));
  return out;
}
function diasEntre(iso,hoje){ if(!iso) return null; const a=Date.parse(String(iso).slice(0,10)+'T12:00:00'), b=Date.parse(hoje+'T12:00:00');
  return isFinite(a)?Math.round((b-a)/86400000):null; }
function hojeLocal(){ const d=new Date(); return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); }
function meses(d){ return d<60?d+' dias':Math.round(d/30.4)+' meses'; }
// último resultado de qualquer um dos analitos; res: [{analito,data_coleta,valor}]
function ultimo(res,analitos){ let u=null;
  for(const r of res||[]) if(r&&analitos.includes(r.analito)&&r.data_coleta&&(!u||String(r.data_coleta)>String(u.data_coleta))) u=r;
  return u; }
function ultimoNum(res,analito){ let u=null;
  for(const r of res||[]) if(r&&r.analito===analito&&r.valor!=null&&r.valor!==''&&isFinite(Number(r.valor))&&(!u||String(r.data_coleta)>String(u.data_coleta))) u=r;
  return u; }
// TFG mais recente: a lançada como TFG ou a calculada pela creatinina (CKD-EPI 2021), a que for mais nova
function ultimaTFG(res,ctx){
  const t=ultimoNum(res,'tfg'), c=ultimoNum(res,'creatinina');
  let tc=null;
  if(c&&ctx&&ctx.anos!=null&&ctx.fem!=null&&typeof ctx.ckdEpi==='function'){ const v=Number(ctx.ckdEpi(Number(c.valor),ctx.anos,ctx.fem)); if(isFinite(v)) tc={valor:v,data_coleta:c.data_coleta}; }
  if(t&&(!tc||String(t.data_coleta)>=String(tc.data_coleta))) return {valor:Number(t.valor),data_coleta:t.data_coleta};
  return tc;
}
function estagioKDIGO(tfg,rac){
  const G=tfg==null?null:tfg>=60?'G12':tfg>=45?'G3a':tfg>=30?'G3b':tfg>=15?'G4':'G5';
  const A=rac==null?0:rac<30?0:rac<=300?1:2;
  return {G,A};
}
function prazoKDIGO(tfg,rac,minimo){
  const {G,A}=estagioKDIGO(tfg,rac); if(!G) return {prazo:minimo,rot:''};
  const vezes=KDIGO_VEZES[G][A]; const rotG={G12:'G1–G2',G3a:'G3a',G3b:'G3b',G4:'G4',G5:'G5'}[G];
  return {prazo:Math.min(minimo,Math.round(365/vezes)), rot:rotG+' A'+(A+1)+', '+vezes+'x/ano'};
}

// ---------- pendências ----------
// problemas: lista de problemas do paciente; res: resultados do paciente ({analito,data_coleta,valor});
// ctx: {anos, fem, ckdEpi, hoje, ajustes}
// Devolve [{cond, condNome, exame, rotulo, dias, prazo, ultimo, motivo, txt}]
function pendencias(problemas,res,ctx){
  ctx=ctx||{}; const hoje=ctx.hoje||hojeLocal(), cond=condicoes(problemas), out=[], vistos={};
  for(const c of regras(ctx.ajustes)){ if(!cond[c.chave]) continue;
    for(const x of c.exames){ if(x.desligado||x.consulta) continue;
      let prazo=x.prazo, motivo='';
      if(x.metaMax){ const u=ultimoNum(res,x.analitos[0]); if(u&&Number(u.valor)>=x.metaMax&&x.prazoForaMeta){ prazo=Math.min(prazo,x.prazoForaMeta); motivo='última '+String(u.valor).replace('.',',')+(x.chave==='hba1c'?'%':'')+', fora da meta'; } }
      if(x.kdigo){ const tfg=ultimaTFG(res,ctx), rac=ultimoNum(res,'microalb'); const k=prazoKDIGO(tfg?tfg.valor:null,rac?Number(rac.valor):null,x.prazo);
        if(k.prazo<prazo){ prazo=k.prazo; } if(k.rot) motivo=k.rot; }
      const u=ultimo(res,x.analitos), dias=u?diasEntre(u.data_coleta,hoje):null;
      // o mesmo exame pedido por duas condições: fica o prazo mais curto
      const k=x.chave, item={cond:c.chave,condNome:c.nome,exame:x.chave,rotulo:x.rotulo,dias,prazo,ultimo:u?String(u.data_coleta).slice(0,10):null,motivo};
      if(vistos[k]){ const a=vistos[k]; if(!a.conds.includes(c.nome)) a.conds.push(c.nome); if(prazo<a.prazo){ a.prazo=prazo; a.motivo=motivo; } continue; }
      item.conds=[c.nome]; vistos[k]=item; out.push(item);
    } }
  return out.filter(i=>i.dias==null||i.dias>i.prazo).map(i=>{ i.condNome=i.conds.join(', ');
    i.txt=i.rotulo+': '+(i.dias==null?'sem registro':'último exame há '+meses(i.dias))+' ('+i.condNome+'; prazo '+meses(i.prazo)+(i.motivo?'; '+i.motivo:'')+')';
    i.curto=i.rotulo.split(' (')[0]+(i.dias==null?' sem registro':' há '+meses(i.dias)); return i; });
}

// ---------- retorno sugerido ----------
// ctx: {ultCons (data da última consulta), pa:[sistólica,diastólica] da última aferição, anos, fem, ckdEpi, hoje, ajustes}
// Devolve null se não há condição crônica com retorno ligado; senão
// {prazo, motivo, conds, ultCons, data (prevista), dias (desde a última consulta), faltam, vencido, txt}
function somaDias(iso,n){ const d=new Date(String(iso).slice(0,10)+'T12:00:00'); d.setDate(d.getDate()+n);
  return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); }
function retorno(problemas,res,ctx){
  ctx=ctx||{}; const hoje=ctx.hoje||hojeLocal(), cond=condicoes(problemas);
  let melhor=null; const conds=[];
  for(const c of regras(ctx.ajustes)){ if(!cond[c.chave]) continue;
    const x=c.exames.find(e=>e.consulta); if(!x||x.desligado) continue;
    let prazo=x.prazo, motivo='';
    if(x.metaMax&&x.prazoForaMeta){ const u=ultimoNum(res,x.analitos[0]);
      if(u&&Number(u.valor)>=x.metaMax){ prazo=Math.min(prazo,x.prazoForaMeta); motivo='HbA1c '+String(u.valor).replace('.',',')+'%, fora da meta'; } }
    if(x.pa&&x.prazoForaMeta&&ctx.pa&&(Number(ctx.pa[0])>=140||Number(ctx.pa[1])>=90)){ prazo=Math.min(prazo,x.prazoForaMeta); motivo='última PA '+ctx.pa[0]+'/'+ctx.pa[1]; }
    if(x.kdigo){ const tfg=ultimaTFG(res,ctx), rac=ultimoNum(res,'microalb'); const k=prazoKDIGO(tfg?tfg.valor:null,rac?Number(rac.valor):null,x.prazo);
      if(k.prazo<prazo){ prazo=k.prazo; motivo='DRC '+k.rot.split(',')[0]; } }
    conds.push(c.nome);
    if(!melhor||prazo<melhor.prazo) melhor={prazo,motivo};
  }
  if(!melhor) return null;
  const ult=ctx.ultCons?String(ctx.ultCons).slice(0,10):null, dias=ult?diasEntre(ult,hoje):null;
  const data=ult?somaDias(ult,melhor.prazo):null, faltam=data?diasEntre(hoje,data):null;
  const r={prazo:melhor.prazo,motivo:melhor.motivo,conds,ultCons:ult,data,dias,faltam,vencido:!ult||faltam<0};
  r.txt=(ult?'última consulta há '+meses(dias):'sem consulta registrada')+' ('+conds.join(', ')+'; retorno a cada '+meses(r.prazo)+(r.motivo?'; '+r.motivo:'')+')';
  return r;
}

// ---------- tela de prazos ----------
function abrirConfig(aoSalvar){
  const esc=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  let ov=document.getElementById('m-prazos-cron');
  if(!ov){ ov=document.createElement('div'); ov.className='overlay'; ov.id='m-prazos-cron'; document.body.appendChild(ov);
    ov.addEventListener('click',e=>{ if(e.target===ov) ov.classList.remove('open'); }); }
  const R=regras(), aj=lerAjustes();
  const campo=(id,v,pad,min)=>'<input class="f" style="width:78px" type="number" min="'+(min||1)+'" step="1" data-k="'+id+'" value="'+esc(v)+'" placeholder="'+esc(pad)+'">';
  ov.innerHTML='<div class="modal" style="max-width:820px"><div class="mh"><span>Prazos de exames e retornos dos crônicos</span><button class="x" data-fechar>✕</button></div>'+
    '<div class="mb"><div class="muted" style="margin-bottom:10px;line-height:1.5">Prazos em dias. Ficam guardados na sua conta e valem em todos os aparelhos. '+
    'Cada condição vem da lista de problemas ativos (CID-10 ou descrição); o exame conta quando há resultado lançado com o analito certo. '+
    'Desmarque "usar" para não cobrar aquele exame ou retorno. Um retorno marcado na consulta vale mais que o sugerido aqui.</div>'+
    R.map(c=>'<h3 class="sec-title" style="margin:14px 0 6px">'+esc(c.nome)+'</h3><table style="width:100%"><thead><tr><th>Exame ou retorno</th><th>Usar</th><th>Prazo</th><th>Fora da meta</th><th>Fonte</th></tr></thead><tbody>'+
      c.exames.map(x=>{ const id=c.chave+'.'+x.chave;
        return '<tr><td style="vertical-align:top;font-weight:600">'+esc(x.rotulo)+'</td>'+
          '<td style="vertical-align:top"><input type="checkbox" style="width:auto" data-k="'+id+'.usar"'+(x.desligado?'':' checked')+'></td>'+
          '<td style="vertical-align:top">'+campo(id+'.prazo',x.prazo,x.padrao.prazo)+'</td>'+
          '<td style="vertical-align:top">'+(x.padrao.prazoForaMeta?campo(id+'.prazoForaMeta',x.prazoForaMeta,x.padrao.prazoForaMeta)+
            (x.pa?'<div class="muted" style="font-size:12px;margin-top:4px">se a última PA for 140/90 ou mais</div>':
            '<div class="muted" style="font-size:12px;margin-top:4px">meta: abaixo de '+campo(id+'.metaMax',x.metaMax,x.padrao.metaMax)+'</div>'):(x.kdigo?'<span class="muted" style="font-size:12px">pelo estágio (KDIGO)</span>':''))+'</td>'+
          '<td class="muted" style="font-size:12px;line-height:1.45;vertical-align:top">'+esc(x.padrao.fonte)+'</td></tr>'; }).join('')+'</tbody></table>').join('')+
    '</div><div class="mf"><button class="btn ghost" data-padrao>Voltar ao padrão</button><span style="flex:1"></span><button class="btn ghost" data-fechar>Cancelar</button><button class="btn primary" data-salvar>Salvar</button></div></div>';
  ov.querySelectorAll('[data-fechar]').forEach(b=>b.onclick=()=>ov.classList.remove('open'));
  ov.querySelector('[data-padrao]').onclick=async()=>{ const ok=await gravarAjustes({}); ov.classList.remove('open'); if(aoSalvar) aoSalvar(ok); };
  ov.querySelector('[data-salvar]').onclick=async()=>{
    const novo={};
    for(const c of REGRAS) for(const x of c.exames){ const id=c.chave+'.'+x.chave, a={};
      const usar=ov.querySelector('[data-k="'+id+'.usar"]'); if(usar&&!usar.checked) a.desligado=true;
      ['prazo','prazoForaMeta','metaMax'].forEach(k=>{ const i=ov.querySelector('[data-k="'+id+'.'+k+'"]'); if(!i) return; const v=Number(String(i.value).replace(',','.'));
        if(i.value!==''&&isFinite(v)&&v>0&&v!==x[k]) a[k]=v; });
      if(Object.keys(a).length) novo[id]=a; }
    const ok=await gravarAjustes(novo); ov.classList.remove('open'); if(aoSalvar) aoSalvar(ok); };
  ov.classList.add('open');
}

const API={REGRAS,regras,condicoes,pendencias,retorno,prazoKDIGO,estagioKDIGO,ultimaTFG,lerAjustes,gravarAjustes,sincronizar,abrirConfig};
if(typeof window!=='undefined') window.CRONICOS=API;
if(typeof module!=='undefined'&&module.exports) module.exports=API;
})();

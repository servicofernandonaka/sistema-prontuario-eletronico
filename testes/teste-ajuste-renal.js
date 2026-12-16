// Apoio à prescrição: ClCr (Cockcroft-Gault + CKD-EPI), regras renais com fonte e interações. Roda só com node, sem navegador.
const fs=require('fs'),vm=require('vm');
const s=fs.readFileSync(process.argv[2]||require('path').join(__dirname,'..','index.html'),'utf8');
const cut=(a,b)=>{const i=s.indexOf(a),j=s.indexOf(b,i);if(i<0||j<0)throw new Error('cut '+a);return s.slice(i,j);};
const src=[
 cut('function anosCompletos','\n'), cut('function dataBRsimples','\n'),
 cut('// ---------- apoio à prescrição','// ---------- prescrição ----------'),
 cut('const diasDesde=','\n'),
 cut('function ckdepi2021','function estadioDRC'),
 cut('const CL={','const NIVEL_REV'),
].join('\n');
const campos={};
const ctx={console,Math,Date,String,Number,parseFloat,isFinite,Set,Object,RegExp,Array,
 $:id=>campos[id]||null, esc:x=>String(x), toast:()=>{}, renderRevisao:()=>{},
 pacienteSel:null, atendAtual:null, resultados:[], alergias:[], prescItens:[], problemas:[], sb:null};
vm.createContext(ctx);
vm.runInContext(src+'\n;this.__t={renderClCr,renderAvisosRx,calcClCr,avisosPara,revisarPrescricao,set:(k,v)=>{eval(k+"=v")}};',ctx);
const T=ctx.__t; let falhas=0;
const ok=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m); if(!c) falhas++;};
const campo=(id,v,ds)=>campos[id]={value:v,dataset:ds||{}};
// idosa 85 anos, 55 kg, Cr 1,4 → CG = (140-85)*55/(72*1,4)*0,85 = 25,5
T.set('pacienteSel',{id:'p1',data_nascimento:'1941-01-10',sexo:'F'});
campo('f-creat','1.4',{data:'2026-11-01',origem:'creatinina de 01/11/2026'}); campo('f-peso','55'); campo('f-alt','');
let c=T.calcClCr(); ok(c&&c.valor===26&&c.tfg>0,'CG idosa: '+(c&&c.valor)+' mL/min, CKD-EPI '+(c&&c.tfg));
T.set('alertasMed',[{padrao:'metformina',tipo:'renal',clcr_max:45,mensagem:'Contraindicada com ClCr < 30.'}]);
let av=T.avisosPara('Metformina 850 mg'); ok(av.length===1&&/tabela|Contraindicada/.test(av[0].m),'regra da tabela vale e não duplica');
av=T.avisosPara('Apixabana 5 mg'); ok(av.length===1&&/Fonte: bula da apixabana/.test(av[0].m),'apixabana curada com fonte');
av=T.avisosPara('Sitagliptina 100 mg'); ok(av.length===1,'sitagliptina com ClCr 26');
av=T.avisosPara('Losartana 50 mg'); ok(av.length===0,'losartana sem regra (tabela vazia p/ ela neste teste)');
// peso do último registro quando o campo está vazio
campo('f-peso',''); T.set('medidasAnt',{pac:'p1',peso:{valor:55,data:'2026-06-01'},altura:{valor:150,data:'2026-06-01'}});
c=T.calcClCr(); ok(c&&c.valor===26&&/peso de/.test(c.pesoOrigem),'usa peso anterior com origem: '+c.pesoOrigem);
// obeso: 120 kg 170 cm homem 60a Cr 1,0
T.set('pacienteSel',{id:'p2',data_nascimento:'1966-01-01',sexo:'M'}); T.set('medidasAnt',{pac:null});
campo('f-peso','120'); campo('f-alt','170'); campo('f-creat','1.0');
c=T.calcClCr(); ok(c.pesoAjustado&&c.valor<c.valorReal,'obeso usa peso ajustado: '+c.valor+' vs real '+c.valorReal+' (aj '+c.pesoAjustado+' kg)');
// função normal → sem aviso
campo('f-peso','70'); campo('f-alt','');
ok(T.avisosPara('Apixabana 5 mg').length===0,'ClCr normal: sem aviso renal');
// interações novas
const r=T.revisarPrescricao([{medicamento:'Colchicina 0,5 mg'},{medicamento:'Claritromicina 500 mg'},{medicamento:'Tizanidina 2 mg'},{medicamento:'Ciprofloxacino 500 mg'},{medicamento:'Prednisona 20 mg'}],{anos:70,clcr:40,probs:[]});
const tit=r.itens.map(x=>x.titulo).join(' | ');
ok(/Colchicina \+ claritromicina/.test(tit)&&/Tizanidina/.test(tit)&&/Quinolona \+ corticoide/.test(tit),'interações novas aparecem');
const r2=T.revisarPrescricao([{medicamento:'Varfarina 5 mg'},{medicamento:'Ibuprofeno 600 mg'}],{anos:70,clcr:40,probs:[]});
ok(r2.itens.some(x=>/Anticoagulante \+ AINE/.test(x.titulo)),'interação antiga continua');
process.exitCode=falhas?1:0;
campos['o-clcr']={innerHTML:''}; campos['rx-avisos']={innerHTML:''};
T.set('pacienteSel',{id:'p1',data_nascimento:'1941-01-10',sexo:''}); campo('f-peso',''); campo('f-alt','');
campo('f-creat','1.4',{data:'2025-06-01',origem:'creatinina de 01/06/2025'});
T.set('medidasAnt',{pac:'p1',peso:{valor:55,data:'2026-01-01'},altura:null});
T.renderClCr(); const h=campos['o-clcr'].innerHTML;
ok(/Cockcroft-Gault/.test(h)&&/CKD-EPI 2021/.test(h)&&/mais de um ano/.test(h)&&/mais de 6 meses/.test(h)&&/não informado/.test(h),'painel mostra fórmula, dados e alertas de dado velho');
console.log(h.replace(/<[^>]+>/g,''));
T.set('alertasErro',null); T.set('prescItens',[{medicamento:'Apixabana 5 mg'}]); T.renderAvisosRx();
ok(/não bloqueia/.test(campos['rx-avisos'].innerHTML),'aviso diz que não bloqueia');

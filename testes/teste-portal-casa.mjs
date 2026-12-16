// Testa telemonitoramento e conferência de remédios na função portal-paciente (handler.ts), com banco falso.
import { execSync } from "node:child_process"; import { mkdtempSync } from "node:fs"; import { join, dirname } from "node:path";
import { tmpdir } from "node:os"; import { fileURLToPath, pathToFileURL } from "node:url"; import { createHash } from "node:crypto";
const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(mkdtempSync(join(tmpdir(), "fn-")), "portal.mjs");
execSync(`npx -y esbuild@0.24.0 "${join(raiz, "supabase/functions/portal-paciente/handler.ts")}" --bundle --format=esm --platform=neutral --outfile="${out}" --log-level=warning`, { stdio: "inherit" });
const { handle, avaliarMedida, listaRemedios } = await import(pathToFileURL(out).href);
let falhas = 0; const ok = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) falhas++; };
let AGORA = Date.parse("2026-12-16T15:00:00Z");
const sha = (s) => createHash("sha256").update(s).digest("hex");
const DR = "dr1"; let seq = 0;
const db = { pac: { p1: { id: "p1", nome: "Maria Aparecida", data_nascimento: "1950-05-01", cpf: "12345678909", telefone: "11988887777" },
                    p2: { id: "p2", nome: "José", data_nascimento: "1950-01-01", cpf: "98765432100", telefone: "11" } },
  sessoes: [], log: [], medidas: [], conc: [],
  agenda: [{ id: "g1", profissional_id: DR, paciente_id: "p1", data: "2026-12-20", hora: "09:00", duracao_min: 30, status: "marcada", tipo: "Consulta", preconsulta_em: null },
           { id: "g2", profissional_id: DR, paciente_id: "p2", data: "2026-12-21", hora: "09:00", duracao_min: 30, status: "marcada", tipo: "Consulta", preconsulta_em: null }],
  presc: { p1: [{ medicamento: "Losartana", concentracao: "50 mg", dose: "1 comp", frequencia: "12/12h", data: "2026-06-01" },
                { medicamento: "Losartana", concentracao: "50 mg", dose: "1 comp", frequencia: "1x/dia", data: "2026-11-01" },
                { medicamento: "Metformina", concentracao: "850 mg", dose: "1 comp", frequencia: "após almoço", data: "2026-11-01" }], p2: [] } };
const deps = { env: {}, agora: () => AGORA, aleatorio: (n) => new Uint8Array(n).map(() => Math.floor(Math.random() * 256)),
  paciente: async (id) => db.pac[id] || null,
  sessaoPorHash: async (h) => db.sessoes.find((s) => s.token_hash === h) || null,
  atualizarSessao: async (id, p) => Object.assign(db.sessoes.find((s) => s.id === id), p),
  registrar: async (r) => db.log.push({ em: new Date(AGORA).toISOString(), ...r }),
  consultas: async (pac) => db.agenda.filter((x) => x.paciente_id === pac),
  agendasAtivas: async () => [], nomesProfissionais: async (ids) => Object.fromEntries(ids.map((i) => [i, "Dr. Teste"])),
  medidasDoPaciente: async (pac, desde) => db.medidas.filter((m) => m.paciente_id === pac && m.medido_em >= desde).sort((a, z) => z.medido_em.localeCompare(a.medido_em)),
  contarMedidas: async (pac, desde) => db.medidas.filter((m) => m.paciente_id === pac && m.criado_em >= desde).length,
  inserirMedida: async (row) => { db.medidas.push({ id: "m" + ++seq, sistolica: null, diastolica: null, fc: null, glicemia: null, momento: null, peso_kg: null, ...row }); },
  remediosContinuos: async (pac) => db.presc[pac] || [],
  conciliacoesDoPaciente: async (pac) => db.conc.filter((c) => c.paciente_id === pac).reverse(),
  inserirConciliacao: async (row) => { db.conc.push({ id: "c" + ++seq, ...row }); } };
const nova = (pac) => { const tok = "TOKEN_" + pac + "_".repeat(30); db.sessoes.push({ id: "s" + ++seq, owner_id: DR, paciente_id: pac, token_hash: sha(tok), expira_em: "2027-03-01T00:00:00Z", ultimo_uso: new Date(AGORA).toISOString(), revogada: false }); return tok; };
const S1 = nova("p1"), S2 = nova("p2");
const chamar = async (c) => { const r = await handle(new Request("https://x/", { method: "POST", body: JSON.stringify(c) }), deps); return { s: r.status, j: await r.json() }; };

// regras de alerta
ok(avaliarMedida({ tipo: "pa", sistolica: 182, diastolica: 95 }).nivel === "urgente", "PA 182/95: urgente, com alerta para a equipe");
ok(avaliarMedida({ tipo: "pa", sistolica: 150, diastolica: 112 }).alerta, "PA 150/112: alerta pela mínima");
ok(avaliarMedida({ tipo: "pa", sistolica: 145, diastolica: 85 }).alerta === null && avaliarMedida({ tipo: "pa", sistolica: 145, diastolica: 85 }).nivel === "atencao", "PA 145/85: aviso ao paciente, sem alerta");
ok(avaliarMedida({ tipo: "pa", sistolica: 85, diastolica: 50 }).alerta, "PA 85/50: alerta de pressão baixa");
ok(avaliarMedida({ tipo: "pa", sistolica: 80, diastolica: 90 }).erro, "mínima maior que a máxima: recusa");
ok(avaliarMedida({ tipo: "pa", sistolica: "abc", diastolica: 80 }).erro, "valor que não é número: recusa");
ok(avaliarMedida({ tipo: "glicemia", glicemia: 62 }).nivel === "urgente", "glicemia 62: urgente");
ok(avaliarMedida({ tipo: "glicemia", glicemia: 320, momento: "jejum" }).alerta, "glicemia 320: alerta");
ok(avaliarMedida({ tipo: "glicemia", glicemia: 135, momento: "jejum" }).alerta === null, "glicemia 135 em jejum: só aviso");
ok(avaliarMedida({ tipo: "peso", peso_kg: "72,5" }, { peso_kg: 70, medido_em: "x" }).alerta, "ganho de 2,5 kg em poucos dias: alerta");
ok(avaliarMedida({ tipo: "peso", peso_kg: 500 }).erro, "peso absurdo: recusa");

// registrar pelo portal
let r = await chamar({ acao: "medida", sessao: S1, tipo: "pa", sistolica: 130, diastolica: 80, fc: 70 });
ok(r.s === 200 && r.j.nivel === "ok" && db.medidas.length === 1 && db.medidas[0].alerta === null, "registra pressão normal");
r = await chamar({ acao: "medida", sessao: S1, tipo: "pa", sistolica: 190, diastolica: 100, observacao: "dor de cabeça" });
ok(r.s === 200 && r.j.nivel === "urgente" && /192/.test(r.j.mensagem) && db.medidas[1].alerta, "pressão muito alta: orienta o paciente e grava alerta");
ok(db.log.some((l) => l.acao === "registrou pressão em casa" && l.detalhe), "fica no registro de acessos");
r = await chamar({ acao: "medida", sessao: S1, tipo: "pa", sistolica: 120, diastolica: 80, medido_em: "2026-12-20T10:00:00Z" });
ok(r.s === 400 && r.j.erro === "data_invalida", "medida com data no futuro: recusa");
r = await chamar({ acao: "medida", sessao: S1, tipo: "peso", peso_kg: 70, medido_em: "2026-12-12T10:00:00Z" });
r = await chamar({ acao: "medida", sessao: S1, tipo: "peso", peso_kg: 72.4 });
ok(r.j.alerta === true, "peso sobe 2,4 kg em 4 dias: alerta");
r = await chamar({ acao: "medidas", sessao: S1 });
ok(r.s === 200 && r.j.medidas.length === 4 && typeof r.j.medidas[0].alerta === "boolean", "paciente vê o histórico dele");
r = await chamar({ acao: "medidas", sessao: S2 });
ok(r.j.medidas.length === 0, "outro paciente não vê as medidas da Maria");
for (let i = 0; i < 17; i++) await chamar({ acao: "medida", sessao: S1, tipo: "glicemia", glicemia: 100 });
r = await chamar({ acao: "medida", sessao: S1, tipo: "glicemia", glicemia: 100 });
ok(r.s === 429, "no máximo 20 medidas por dia");
r = await chamar({ acao: "medida", sessao: "x".repeat(40), tipo: "glicemia", glicemia: 100 });
ok(r.s === 401, "sem sessão válida não grava");

// conferência de remédios
const lr = listaRemedios(db.presc.p1);
ok(lr.length === 2 && lr.find((x) => x.nome === "Losartana 50 mg").como.includes("1x/dia"), "lista sem repetir, com a prescrição mais recente");
r = await chamar({ acao: "conciliacao", sessao: S1 });
ok(r.s === 200 && r.j.remedios.length === 2 && r.j.proxima?.id === "g1" && r.j.ja_enviou_para_proxima === false, "mostra os remédios e a próxima consulta");
r = await chamar({ acao: "conciliacao_enviar", sessao: S1, agenda_id: "g1", itens: [{ nome: "Losartana 50 mg", status: "igual" }, { nome: "Metformina 850 mg", status: "parou", obs: "dor de barriga" }, { nome: "Inventado", status: "igual" }], outros: "Vitamina D" });
ok(r.s === 200 && db.conc.length === 1 && db.conc[0].itens.length === 2 && db.conc[0].agenda_id === "g1" && db.conc[0].outros === "Vitamina D", "envia a conferência; ignora remédio que não está na lista");
r = await chamar({ acao: "conciliacao", sessao: S1 });
ok(r.j.ja_enviou_para_proxima === true, "sabe que já enviou para essa consulta");
r = await chamar({ acao: "conciliacao_enviar", sessao: S1, agenda_id: "g2", itens: [{ nome: "Losartana 50 mg", status: "igual" }] });
ok(r.s === 200 && db.conc[1].agenda_id === null, "não liga a conferência à consulta de outro paciente");
r = await chamar({ acao: "conciliacao_enviar", sessao: S1, itens: [] });
ok(r.s === 400, "envio vazio: recusa");
await chamar({ acao: "conciliacao_enviar", sessao: S1, outros: "nada" });
r = await chamar({ acao: "conciliacao_enviar", sessao: S1, outros: "de novo" });
ok(r.s === 429, "no máximo 3 envios por dia");
r = await chamar({ acao: "conciliacao", sessao: S2 });
ok(r.s === 200 && r.j.remedios.length === 0, "paciente sem receita: lista vazia");
console.log(falhas ? falhas + " FALHA(S)" : "tudo certo"); process.exit(falhas ? 1 : 0);

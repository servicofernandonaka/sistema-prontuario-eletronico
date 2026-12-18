// Testa a lógica da função portal-paciente (handler.ts) no Node, com banco falso.
import { execSync } from "node:child_process"; import { mkdtempSync } from "node:fs"; import { join, dirname } from "node:path";
import { tmpdir } from "node:os"; import { fileURLToPath, pathToFileURL } from "node:url"; import { createHash } from "node:crypto";
const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(mkdtempSync(join(tmpdir(), "fn-")), "portal.mjs");
execSync(`npx -y esbuild@0.24.0 "${join(raiz, "supabase/functions/portal-paciente/handler.ts")}" --bundle --format=esm --platform=neutral --outfile="${out}" --log-level=warning`, { stdio: "inherit" });
const { handle, resumoAparelho } = await import(pathToFileURL(out).href);
let falhas = 0; const ok = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) falhas++; };
let AGORA = Date.parse("2026-11-27T15:00:00Z");      // 12:00 em São Paulo (sexta)
const sha = (s) => createHash("sha256").update(s).digest("hex");
const DR = "dr1", OUTRO = "dr2";
const db = {
  pacientes: { p1: { id: "p1", nome: "Maria Aparecida", data_nascimento: "1960-05-01", cpf: "123.456.789-09", telefone: "11988887777" },
               p2: { id: "p2", nome: "José", data_nascimento: "1950-01-01", cpf: "98765432100", telefone: "11" } },
  convites: [{ id: "c1", owner_id: DR, paciente_id: "p1", token_hash: sha("CONVITE_DA_MARIA_123456"), expira_em: "2026-12-01T00:00:00Z", usado_em: null, tentativas: 0, bloqueado: false },
             { id: "c2", owner_id: DR, paciente_id: "p2", token_hash: sha("CONVITE_DO_JOSE_9876543"), expira_em: "2026-12-01T00:00:00Z", usado_em: null, tentativas: 0, bloqueado: false },
             { id: "c3", owner_id: DR, paciente_id: "p1", token_hash: sha("CONVITE_VENCIDO_0000000"), expira_em: "2026-11-01T00:00:00Z", usado_em: null, tentativas: 0, bloqueado: false }],
  sessoes: [], log: [],
  agenda: [
    { id: "g1", profissional_id: DR, paciente_id: "p1", data: "2026-11-30", hora: "09:00", duracao_min: 30, status: "marcada", tipo: "Consulta", preconsulta_em: null },
    { id: "g2", profissional_id: DR, paciente_id: "p1", data: "2026-10-10", hora: "09:00", duracao_min: 30, status: "atendida", tipo: "Consulta", preconsulta_em: null },
    { id: "g3", profissional_id: DR, paciente_id: "p2", data: "2026-12-01", hora: "10:00", duracao_min: 30, status: "marcada", tipo: "Consulta", preconsulta_em: null },
    { id: "g4", profissional_id: OUTRO, paciente_id: "p1", data: "2026-12-02", hora: "10:00", duracao_min: 30, status: "marcada", tipo: "Outro médico", preconsulta_em: null }],
  docs: [{ id: "d1", paciente_id: "p1", titulo: "Receita", criado_em: "2026-11-20T10:00:00Z", baixado_em: null, storage_path: "dr1/p1/r.pdf", nome_arquivo: "receita.pdf" },
         { id: "d2", paciente_id: "p2", titulo: "Receita do José", criado_em: "2026-11-20T10:00:00Z", baixado_em: null, storage_path: "dr1/p2/r.pdf", nome_arquivo: "r.pdf" }],
};
const cfg = { ativo: true, nome_publico: "Dr. Teste", modo: "aprovar", duracao_min: 30, antecedencia_horas: 2, janela_dias: 14, dias: { 1: [["08:00", "10:00"]], 2: [["08:00", "10:00"]] } };
let seq = 0;
let agendasTeste = [{ owner_id: DR, slug: "slugDrTeste01", config: cfg }];
const deps = { env: {}, agora: () => AGORA, aleatorio: (n) => new Uint8Array(n).map(() => Math.floor(Math.random() * 256)),
  convitePorHash: async (h) => db.convites.find((c) => c.token_hash === h) || null,
  atualizarConvite: async (id, p) => Object.assign(db.convites.find((c) => c.id === id), p),
  paciente: async (id) => db.pacientes[id] || null,
  criarSessao: async (r) => { const id = "s" + ++seq; db.sessoes.push({ id, revogada: false, ...r }); return id; },
  sessaoPorHash: async (h) => db.sessoes.find((s) => s.token_hash === h) || null,
  atualizarSessao: async (id, p) => Object.assign(db.sessoes.find((s) => s.id === id), p),
  registrar: async (r) => db.log.push({ em: new Date(AGORA).toISOString(), ...r }),
  ultimoLog: async (sid, a) => [...db.log].reverse().find((l) => l.sessao_id === sid && l.acao === a)?.em ?? null,
  consultas: async (pac) => db.agenda.filter((x) => x.paciente_id === pac),
  atualizarConsulta: async (id, p) => Object.assign(db.agenda.find((x) => x.id === id), p),
  documentos: async (pac) => db.docs.filter((x) => x.paciente_id === pac),
  marcarBaixado: async (id) => { db.docs.find((x) => x.id === id).baixado_em = "agora"; },
  urlAssinada: async (path) => "https://assinado/" + path,
  acessos: async (pac) => db.log.filter((l) => l.paciente_id === pac).reverse().map(({ em, acao, detalhe }) => ({ em, acao, detalhe: detalhe ?? null })),
  agendasAtivas: async () => agendasTeste,
  nomesProfissionais: async (ids) => Object.fromEntries(ids.filter((i) => i === OUTRO).map((i) => [i, "Dra. Outra"])),
  ocupados: async (o, de, ate) => db.agenda.filter((x) => x.profissional_id === o && x.data >= de && x.data <= ate && x.status !== "cancelada"),
  inserirConsulta: async (r) => { db.agenda.push({ id: "n" + ++seq, preconsulta_em: null, ...r }); return { ok: true }; },
  examesDoPaciente: async (pac) => { if (db.semColunaOrigem) throw new Error("column origem does not exist");
    return (db.anexos || []).filter((x) => x.paciente_id === pac && x.origem === "portal").map(({ id, agenda_id, nome_arquivo, tipo, criado_em }) => ({ id, agenda_id, nome_arquivo, tipo, criado_em })); },
  inserirAnexo: async (r) => { const id = "ax" + ++seq; (db.anexos ||= []).push({ id, ...r }); return id; },
  removerAnexo: async (id, pac) => { const i = (db.anexos || []).findIndex((x) => x.id === id && x.paciente_id === pac && x.origem === "portal"); if (i < 0) return false; db.anexos.splice(i, 1); return true; } };
const UA = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36";
const chamar = async (corpo) => { const r = await handle(new Request("https://x/", { method: "POST", headers: { "user-agent": UA }, body: JSON.stringify(corpo) }), deps); return { s: r.status, j: await r.json() }; };

// entrada
let r = await chamar({ acao: "entrar", convite: "CONVITE_DA_MARIA_123456", nascimento: "1960-05-01", cpf4: "0000" });
ok(r.s === 401 && r.j.restantes === 4, "CPF errado: recusa e informa tentativas restantes");
r = await chamar({ acao: "entrar", convite: "CONVITE_DA_MARIA_123456", nascimento: "1961-05-01", cpf4: "8909" });
ok(r.s === 401, "data errada com CPF certo: recusa (precisa dos dois)");
r = await chamar({ acao: "entrar", convite: "CONVITE_VENCIDO_0000000", nascimento: "1960-05-01", cpf4: "8909" });
ok(r.s === 404, "convite vencido não entra");
r = await chamar({ acao: "entrar", convite: "CONVITE_DA_MARIA_123456", nascimento: "1960-05-01", cpf4: "8909" });
ok(r.s === 200 && r.j.sessao && r.j.nome === "Maria", "dados certos: entra e recebe sessão");
const S = r.j.sessao;
ok(db.sessoes[0].aparelho === "Android · Chrome" && !db.sessoes[0].token_hash.includes(S), "guarda só o hash e o resumo do aparelho");
r = await chamar({ acao: "entrar", convite: "CONVITE_DA_MARIA_123456", nascimento: "1960-05-01", cpf4: "8909" });
ok(r.s === 404, "convite é de uso único");
for (let i = 0; i < 5; i++) r = await chamar({ acao: "entrar", convite: "CONVITE_DO_JOSE_9876543", nascimento: "1950-01-01", cpf4: "1111" });
ok(r.s === 423 && db.convites[1].bloqueado, "5 erros bloqueiam o convite");
r = await chamar({ acao: "entrar", convite: "CONVITE_DO_JOSE_9876543", nascimento: "1950-01-01", cpf4: "2100" });
ok(r.s === 404, "bloqueado não entra nem com dados certos");

// início
r = await chamar({ acao: "inicio", sessao: S });
ok(r.s === 200 && r.j.proximas.map((x) => x.id).join() === "g1,g4" && r.j.anteriores.length === 1, "vê as próprias consultas com todos os profissionais da clínica");
ok(r.j.proximas.find((x) => x.id === "g1").medico === "Dr. Teste" && r.j.proximas.find((x) => x.id === "g4").medico === "Dra. Outra", "cada consulta com o nome do profissional");
ok(!r.j.proximas.some((x) => x.id === "g3"), "não vê consulta de outro paciente");
ok(r.j.documentos.length === 1 && r.j.documentos[0].id === "d1" && !("storage_path" in r.j.documentos[0]), "vê só os próprios documentos, sem caminho interno");
ok(r.j.acessos.some((a) => a.acao === "conectou um aparelho") && r.j.agendamento === true, "histórico de acessos e agendamento");
const nAbriu = () => db.log.filter((l) => l.acao === "abriu o portal").length;
await chamar({ acao: "inicio", sessao: S }); ok(nAbriu() === 1, "'abriu o portal' não repete dentro de 30 min");
AGORA += 31 * 60_000; await chamar({ acao: "inicio", sessao: S }); ok(nAbriu() === 2, "registra de novo depois de 30 min");

// consultas de outros
r = await chamar({ acao: "consulta", sessao: S, id: "g3", op: "cancelar" }); ok(r.s === 404 && db.agenda[2].status === "marcada", "não mexe em consulta de outro paciente");
r = await chamar({ acao: "consulta", sessao: S, id: "g4", op: "confirmar" }); ok(r.s === 200 && db.agenda[3].status === "confirmada" && r.j.consulta.medico === "Dra. Outra", "confirma a consulta com outro profissional da clínica");
r = await chamar({ acao: "consulta", sessao: S, id: "g2", op: "cancelar" }); ok(r.s === 409, "não mexe em consulta passada");
r = await chamar({ acao: "consulta", sessao: S, id: "g1", op: "confirmar" }); ok(r.s === 200 && db.agenda[0].status === "confirmada", "confirma a própria consulta");
r = await chamar({ acao: "preconsulta", sessao: S, id: "g1", aceite: true, respostas: { motivo: "Dor" } });
ok(r.s === 200 && db.agenda[0].preconsulta.motivo === "Dor" && r.j.consulta.preconsulta === true, "pré-consulta pelo portal");

// documentos
r = await chamar({ acao: "documento", sessao: S, id: "d2" }); ok(r.s === 404, "não baixa documento de outro paciente");
r = await chamar({ acao: "documento", sessao: S, id: "d1" }); ok(r.s === 200 && r.j.url.endsWith("dr1/p1/r.pdf") && db.docs[0].baixado_em, "baixa o próprio documento e marca como baixado");

// marcar
db.agenda[3].status = "atendida";   // a consulta com a outra profissional já passou: não conta no limite de 2
r = await chamar({ acao: "horarios", sessao: S }); const dias = Object.keys(r.j.dias || {});
ok(r.s === 200 && dias.includes("2026-12-01") && !r.j.dias["2026-11-30"]?.includes("09:00"), "horários livres sem o já ocupado");
r = await chamar({ acao: "marcar", sessao: S, data: "2026-11-30", hora: "09:00" }); ok(r.s === 409, "não marca horário ocupado");
r = await chamar({ acao: "marcar", sessao: S, data: "2026-12-01", hora: "08:00", motivo: "Retorno" });
const nova = db.agenda[db.agenda.length - 1];
ok(r.s === 200 && r.j.status === "solicitada" && nova.paciente_id === "p1" && nova.origem === "portal" && nova.telefone === "11988887777", "pede consulta já vinculada ao paciente");
r = await chamar({ acao: "marcar", sessao: S, data: "2026-12-01", hora: "08:30" }); ok(r.s === 429, "limite de 2 consultas futuras");

// log e sessão
const acoes = db.log.filter((l) => l.paciente_id === "p1").map((l) => l.acao);
ok(["confirmou a consulta", "respondeu a pré-consulta", "baixou um documento", "pediu uma consulta"].every((a) => acoes.includes(a)), "tudo registrado no histórico");
ok(!JSON.stringify(db.log).includes("Dor"), "o histórico não guarda conteúdo clínico");
r = await chamar({ acao: "sair", sessao: S }); r = await chamar({ acao: "inicio", sessao: S }); ok(r.s === 401, "depois de sair, a sessão não vale mais");
r = await chamar({ acao: "inicio", sessao: "x".repeat(40) }); ok(r.s === 401, "sessão inventada é recusada");
ok(resumoAparelho("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Version/17.0 Mobile/15E148 Safari/604.1") === "iPhone/iPad · Safari", "resumo do aparelho (iPhone)");
// ---------- entrada pela página aberta (código por e-mail) ----------
db.pacientes.p1.email = "maria.souza@exemplo.com"; db.codigos = []; const emails = [];
let emailResultado = "ok";
Object.assign(deps, {
  pacientesPorNascimento: async (n) => Object.values(db.pacientes).filter((p) => p.data_nascimento === n).map((p) => ({ ...p, owner: null })),
  ownerPadrao: async () => DR,
  contarCodigos: async (pid, desde) => db.codigos.filter((c) => c.paciente_id === pid && c.criado_em >= desde).length,
  salvarCodigo: async (r) => db.codigos.push({ id: "k" + ++seq, tentativas: 0, usado_em: null, ...r }),
  ultimoCodigo: async (pid) => [...db.codigos].reverse().find((c) => c.paciente_id === pid) || null,
  atualizarCodigo: async (id, p) => Object.assign(db.codigos.find((c) => c.id === id), p),
  enviarEmail: async (para, assunto, texto) => { if (emailResultado === "ok") emails.push({ para, assunto, texto }); return emailResultado; },
});
r = await chamar({ acao: "agenda_link" }); ok(r.j.slug === "slugDrTeste01" && r.j.agendas.length === 1, "página de entrada: um profissional, link direto");
r = await chamar({ acao: "codigo_pedir", cpf: "123.456.789-09", nascimento: "1960-05-02" }); ok(r.s === 404, "CPF certo com data errada: não acha");
r = await chamar({ acao: "codigo_pedir", cpf: "98765432100", nascimento: "1950-01-01" }); ok(r.s === 422 && r.j.erro === "sem_email", "sem e-mail no cadastro: avisa");
emailResultado = "nao_configurado"; r = await chamar({ acao: "codigo_pedir", cpf: "12345678909", nascimento: "1960-05-01" });
ok(r.s === 503 && r.j.erro === "email_nao_configurado", "Brevo não configurada: avisa"); emailResultado = "ok"; db.codigos = [];
r = await chamar({ acao: "codigo_pedir", cpf: "12345678909", nascimento: "1960-05-01" });
const cod = (emails.at(-1)?.texto.match(/\b(\d{6})\b/) || [])[1];
ok(r.s === 200 && r.j.email === "ma******@exemplo.com" && cod && emails.at(-1).para === "maria.souza@exemplo.com", "envia código de 6 dígitos e mostra o e-mail mascarado");
ok(!JSON.stringify(db.codigos).includes(cod), "o código não fica guardado em texto");
r = await chamar({ acao: "codigo_entrar", cpf: "12345678909", nascimento: "1960-05-01", codigo: cod === "000000" ? "111111" : "000000" });
ok(r.s === 401 && r.j.restantes === 4, "código errado: avisa tentativas restantes");
r = await chamar({ acao: "codigo_entrar", cpf: "12345678909", nascimento: "1960-05-01", codigo: cod });
ok(r.s === 200 && r.j.sessao && db.sessoes.at(-1).owner_id === DR, "código certo: entra (sessão do médico da clínica)");
const S2 = r.j.sessao; r = await chamar({ acao: "inicio", sessao: S2 }); ok(r.s === 200 && r.j.nome === "Maria", "a sessão aberta pelo código funciona");
r = await chamar({ acao: "codigo_entrar", cpf: "12345678909", nascimento: "1960-05-01", codigo: cod }); ok(r.s === 401 && r.j.erro === "codigo_expirado", "código só vale uma vez");
await chamar({ acao: "codigo_pedir", cpf: "12345678909", nascimento: "1960-05-01" }); await chamar({ acao: "codigo_pedir", cpf: "12345678909", nascimento: "1960-05-01" });
r = await chamar({ acao: "codigo_pedir", cpf: "12345678909", nascimento: "1960-05-01" }); ok(r.s === 429, "no máximo 3 códigos por hora");
for (let i = 0; i < 5; i++) r = await chamar({ acao: "codigo_entrar", cpf: "12345678909", nascimento: "1960-05-01", codigo: "999999" });
const codOk = (emails.at(-1).texto.match(/\b(\d{6})\b/) || [])[1];
r = await chamar({ acao: "codigo_entrar", cpf: "12345678909", nascimento: "1960-05-01", codigo: codOk }); ok(r.s === 401, "depois de 5 erros, nem o código certo entra");
AGORA += 11 * 60_000; db.codigos = []; await chamar({ acao: "codigo_pedir", cpf: "12345678909", nascimento: "1960-05-01" }); const c3 = (emails.at(-1).texto.match(/\b(\d{6})\b/) || [])[1];
AGORA += 11 * 60_000; r = await chamar({ acao: "codigo_entrar", cpf: "12345678909", nascimento: "1960-05-01", codigo: c3 }); ok(r.s === 401, "código vence em 10 minutos");
db.pacientes.p3 = { id: "p3", nome: "Duplicada", data_nascimento: "1960-05-01", cpf: "12345678909", email: "x@y.com" };
r = await chamar({ acao: "codigo_pedir", cpf: "12345678909", nascimento: "1960-05-01" }); ok(r.s === 409, "cadastro duplicado não entra (evita abrir o paciente errado)");
// ---------- clínica com dois profissionais ----------
delete db.pacientes.p3;   // tira o cadastro duplicado criado no teste anterior
agendasTeste = [{ owner_id: DR, slug: "slugDrTeste01", config: cfg }, { owner_id: OUTRO, slug: "slugOutra0001", config: { ...cfg, nome_publico: "Dra. Outra", modo: "confirmar" } },
  { owner_id: "inativo", slug: "slugInativo01", config: { ...cfg, ativo: false, nome_publico: "Desligado" } }];
r = await chamar({ acao: "agenda_link" });
ok(r.j.slug === null && r.j.agendas.map((a) => a.medico).join() === "Dr. Teste,Dra. Outra", "página de entrada: lista os profissionais com agenda ligada (sem os desligados)");
r = await chamar({ acao: "codigo_entrar", cpf: "12345678909", nascimento: "1960-05-01", codigo: "000000" }); // só para não depender de agenda única
r = await chamar({ acao: "codigo_pedir", cpf: "12345678909", nascimento: "1960-05-01" }); ok(r.s !== 503, "login por código não depende de existir só uma agenda");
db.codigos = []; emails.length = 0;
r = await chamar({ acao: "codigo_pedir", cpf: "12345678909", nascimento: "1960-05-01" }); const c9 = (emails.at(-1)?.texto.match(/\b(\d{6})\b/) || [])[1];
r = await chamar({ acao: "codigo_entrar", cpf: "12345678909", nascimento: "1960-05-01", codigo: c9 }); const S9 = r.j.sessao;
db.agenda.filter((x) => x.paciente_id === "p1" && ["solicitada", "marcada", "confirmada"].includes(x.status)).forEach((x) => { x.status = "atendida"; });
r = await chamar({ acao: "inicio", sessao: S9 }); ok(r.j.agendas.length === 2 && r.j.medico === "", "portal: oferece os dois profissionais para marcar");
r = await chamar({ acao: "marcar", sessao: S9, data: "2026-12-08", hora: "08:00" }); ok(r.s === 400 && r.j.erro === "escolha_profissional", "marcar sem escolher profissional: pede a escolha");
r = await chamar({ acao: "horarios", sessao: S9, slug: "slugOutra0001" }); ok(r.s === 200 && Object.keys(r.j.dias).length > 0, "horários da profissional escolhida");
r = await chamar({ acao: "marcar", sessao: S9, slug: "slugOutra0001", data: "2026-12-08", hora: "08:00" });
const nv = db.agenda.at(-1); ok(r.s === 200 && r.j.status === "marcada" && nv.profissional_id === OUTRO && r.j.medico === "Dra. Outra", "marca com a profissional escolhida (e no modo dela)");
r = await chamar({ acao: "marcar", sessao: S9, slug: "slugInativo01", data: "2026-12-08", hora: "09:00" }); ok(r.s === 404, "não marca em agenda desligada");
// ---------- informe anual, renovação de receita e lista de espera ----------
db.recibos = [{ id: "r1", profissional_id: DR, numero: 1, data: "2026-03-10", valor: "400.00", referente: "consulta", paciente_id: "p1", paciente_nome: "Maria Aparecida", paciente_cpf: "12345678909", pagador_nome: null, pagador_cpf: null, prof_nome: "Dr. Teste", prof_cpf: "11144477735", prof_crm: "1", prof_uf_crm: "SP", cancelado: false },
  { id: "r2", profissional_id: DR, numero: 2, data: "2026-06-10", valor: "300.00", referente: "consulta", paciente_id: "p1", paciente_nome: "Maria Aparecida", paciente_cpf: "12345678909", pagador_nome: "Filho", pagador_cpf: "52998224725", prof_nome: "Dr. Teste", prof_cpf: "11144477735", prof_crm: "1", prof_uf_crm: "SP", cancelado: false },
  { id: "r3", profissional_id: DR, numero: 3, data: "2026-07-10", valor: "999.00", referente: "consulta", paciente_id: "p1", paciente_nome: "Maria Aparecida", paciente_cpf: "12345678909", pagador_nome: null, pagador_cpf: null, prof_nome: "Dr. Teste", prof_cpf: "11144477735", prof_crm: "1", prof_uf_crm: "SP", cancelado: true },
  { id: "r4", profissional_id: OUTRO, numero: 1, data: "2026-05-01", valor: "250.00", referente: "consulta", paciente_id: "p1", paciente_nome: "Maria Aparecida", paciente_cpf: "12345678909", pagador_nome: null, pagador_cpf: null, prof_nome: "Dra. Outra", prof_cpf: "52998224725", prof_crm: "2", prof_uf_crm: "SP", cancelado: false },
  { id: "r5", profissional_id: DR, numero: 4, data: "2025-12-01", valor: "100.00", referente: "consulta", paciente_id: "p1", paciente_nome: "Maria Aparecida", paciente_cpf: "12345678909", pagador_nome: null, pagador_cpf: null, prof_nome: "Dr. Teste", prof_cpf: "11144477735", prof_crm: "1", prof_uf_crm: "SP", cancelado: false },
  { id: "r6", profissional_id: DR, numero: 5, data: "2026-02-01", valor: "500.00", referente: "consulta", paciente_id: "p2", paciente_nome: "José", paciente_cpf: null, pagador_nome: null, pagador_cpf: null, prof_nome: "Dr. Teste", prof_cpf: "11144477735", prof_crm: "1", prof_uf_crm: "SP", cancelado: false }];
db.pedidosRec = []; db.espera = [];
Object.assign(deps, {
  recibosDoPaciente: async (pac, ano) => db.recibos.filter((r) => r.paciente_id === pac && !r.cancelado && (!ano || r.data.startsWith(String(ano)))),
  profissionaisClinica: async () => [{ id: DR, nome: "Dr. Teste" }, { id: OUTRO, nome: "Dra. Outra" }],
  pedidosReceita: async (pac) => db.pedidosRec.filter((x) => x.paciente_id === pac).slice().reverse(),
  inserirPedidoReceita: async (row) => { db.pedidosRec.push({ id: "pr" + ++seq, resposta: null, ...row }); },
  esperaDoPaciente: async (pac) => db.espera.filter((x) => x.paciente_id === pac),
  inserirEspera: async (row) => { db.espera.push({ id: "e" + ++seq, ...row }); },
  atualizarEspera: async (id, patch) => Object.assign(db.espera.find((x) => x.id === id), patch) });
r = await chamar({ acao: "inicio", sessao: S9 });
ok(r.j.recibos_anos.join() === "2026,2025" && r.j.profissionais.length === 2, "início traz os anos com recibos e os profissionais");
r = await chamar({ acao: "informe", sessao: S9, ano: 2026 });
const infDr = r.j.informes?.find((x) => x.prof_nome === "Dr. Teste");
ok(r.s === 200 && r.j.informes.length === 2 && infDr.total === 700 && infDr.itens.length === 2 && infDr.itens[1].pagador_nome === "Filho", "informe 2026: um por profissional, sem cancelados, com quem pagou");
ok(!JSON.stringify(r.j).includes("José"), "informe não traz recibo de outro paciente");
ok(db.log.at(-1).acao === "gerou o informe de pagamentos", "informe registrado no histórico");
r = await chamar({ acao: "informe", sessao: S9, ano: 2019 }); ok(r.s === 404, "ano sem recibos: avisa");
r = await chamar({ acao: "informe", sessao: S9, ano: 2099 }); ok(r.s === 400, "ano inválido");
r = await chamar({ acao: "receita", sessao: S9, profissional_id: "intruso", medicamentos: "Losartana" }); ok(r.s === 400, "receita: profissional precisa ser da clínica");
r = await chamar({ acao: "receita", sessao: S9, profissional_id: DR, medicamentos: "" }); ok(r.s === 400 && r.j.erro === "medicamentos_obrigatorio", "receita: precisa dizer os remédios");
r = await chamar({ acao: "receita", sessao: S9, profissional_id: DR, medicamentos: "Losartana 50 mg\nMetformina 850 mg", observacao: "acabando" });
ok(r.s === 200 && db.pedidosRec[0].status === "pendente" && db.pedidosRec[0].profissional_id === DR && db.pedidosRec[0].medicamentos.includes("Metformina"), "pede renovação de receita");
r = await chamar({ acao: "receita", sessao: S9, profissional_id: DR, medicamentos: "Outro" }); ok(r.s === 409, "um pedido pendente por vez");
db.pedidosRec[0].status = "atendido"; await chamar({ acao: "receita", sessao: S9, profissional_id: DR, medicamentos: "Remédio B" }); db.pedidosRec.at(-1).status = "recusado";
r = await chamar({ acao: "receita", sessao: S9, profissional_id: OUTRO, medicamentos: "Remédio C" }); db.pedidosRec.at(-1).status = "atendido";
r = await chamar({ acao: "receita", sessao: S9, profissional_id: DR, medicamentos: "Remédio D" }); ok(r.s === 429, "no máximo 3 pedidos em 30 dias");
r = await chamar({ acao: "inicio", sessao: S9 }); ok(r.j.pedidos_receita.length === 3 && r.j.pedidos_receita[0].medico, "paciente acompanha os pedidos com o nome do profissional");
r = await chamar({ acao: "espera_entrar", sessao: S9, profissional_id: OUTRO, preferencia: "manhãs" });
ok(r.s === 200 && db.espera[0].origem === "portal" && db.espera[0].profissional_id === OUTRO && db.espera[0].status === "aguardando", "entra na lista de espera pelo portal");
r = await chamar({ acao: "espera_entrar", sessao: S9 }); ok(r.s === 409, "não entra duas vezes");
r = await chamar({ acao: "inicio", sessao: S9 }); ok(r.j.espera.length === 1 && r.j.espera[0].medico === "Dra. Outra", "vê que está na lista");
r = await chamar({ acao: "espera_sair", sessao: S9, id: db.espera[0].id }); ok(r.s === 200 && db.espera[0].status === "removido", "sai da lista");

// pré-consulta: exames enviados pelo paciente
{
  db.agenda.push({ id: "gx", profissional_id: DR, paciente_id: "p1", data: "2027-03-10", hora: "09:00", duracao_min: 30, status: "marcada", tipo: "Consulta", preconsulta_em: null },
                 { id: "gy", profissional_id: DR, paciente_id: "p2", data: "2027-03-10", hora: "10:00", duracao_min: 30, status: "marcada", tipo: "Consulta", preconsulta_em: null },
                 { id: "gz", profissional_id: DR, paciente_id: "p1", data: "2026-01-10", hora: "10:00", duracao_min: 30, status: "atendida", tipo: "Consulta", preconsulta_em: null });
  const pdf = "data:application/pdf;base64," + Buffer.from("%PDF-1.4\n" + "x".repeat(200)).toString("base64");
  const jpg = "data:image/jpeg;base64," + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 1)]).toString("base64");
  db.semColunaOrigem = true;
  r = await chamar({ acao: "inicio", sessao: S9 }); ok(r.s === 200 && r.j.exames_ok === false && !("exames" in r.j.proximas[0]), "exames: sem a migração o portal abre normal e esconde o envio");
  r = await chamar({ acao: "exame_enviar", sessao: S9, id: "gx", nome: "hemograma.pdf", conteudo: pdf }); ok(r.s === 503, "exames: sem a migração recusa sem quebrar");
  db.semColunaOrigem = false;
  r = await chamar({ acao: "exame_enviar", sessao: S9, id: "gx", nome: "C:\\fotos\\hemograma.pdf", tipo: "exame_lab", conteudo: pdf });
  const ax = db.anexos[0];
  ok(r.s === 200 && ax.origem === "portal" && ax.agenda_id === "gx" && ax.paciente_id === "p1" && ax.nome_arquivo === "hemograma.pdf" && ax.mime === "application/pdf" && ax.conteudo === pdf && ax.atendimento_id === null,
    "exames: PDF vai para os anexos da ficha, ligado à consulta, sem o caminho do aparelho");
  ok(db.log.at(-1).acao === "enviou um exame" && db.log.at(-1).detalhe.includes("10/03"), "exames: fica no histórico do portal");
  r = await chamar({ acao: "exame_enviar", sessao: S9, id: "gx", nome: "foto", tipo: "laudo", conteudo: jpg }); ok(r.s === 200 && db.anexos[1].nome_arquivo === "foto.jpg" && db.anexos[1].tipo === "laudo", "exames: foto JPEG aceita, com extensão certa");
  r = await chamar({ acao: "exame_enviar", sessao: S9, id: "gx", nome: "x.pdf", tipo: "qualquer", conteudo: pdf }); ok(r.s === 200 && db.anexos[2].tipo === "exame_lab", "exames: tipo desconhecido vira exame de laboratório");
  r = await chamar({ acao: "exame_enviar", sessao: S9, id: "gx", nome: "falso.pdf", conteudo: "data:application/pdf;base64," + Buffer.from("<html>" + "x".repeat(200)).toString("base64") });
  ok(r.s === 400 && r.j.erro === "tipo_de_arquivo", "exames: recusa arquivo que diz ser PDF mas não é");
  r = await chamar({ acao: "exame_enviar", sessao: S9, id: "gx", nome: "v.html", conteudo: "data:text/html;base64,PGh0bWw+" }); ok(r.s === 400, "exames: só PDF e imagem");
  const grande = "data:application/pdf;base64," + Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(5 * 1024 * 1024)]).toString("base64");
  r = await chamar({ acao: "exame_enviar", sessao: S9, id: "gx", nome: "g.pdf", conteudo: grande }); ok(r.s === 400 && r.j.erro === "arquivo_grande", "exames: limite de 5 MB");
  r = await chamar({ acao: "exame_enviar", sessao: S9, id: "gy", nome: "a.pdf", conteudo: pdf }); ok(r.s === 404, "exames: não envia para consulta de outro paciente");
  r = await chamar({ acao: "exame_enviar", sessao: S9, id: "gz", nome: "a.pdf", conteudo: pdf }); ok(r.s === 409, "exames: não envia para consulta que já passou");
  for (let i = 0; i < 7; i++) await chamar({ acao: "exame_enviar", sessao: S9, id: "gx", nome: "e" + i + ".pdf", conteudo: pdf });
  r = await chamar({ acao: "exame_enviar", sessao: S9, id: "gx", nome: "11.pdf", conteudo: pdf }); ok(r.s === 429 && db.anexos.length === 10, "exames: até 10 arquivos por consulta");
  r = await chamar({ acao: "inicio", sessao: S9 }); const cx = r.j.proximas.find((c) => c.id === "gx");
  ok(r.j.exames_ok === true && cx.exames.length === 10 && cx.exames[0].nome && !("conteudo" in cx.exames[0]), "exames: paciente vê a lista (nome e data), sem o conteúdo");
  r = await chamar({ acao: "exame_remover", sessao: S9, exame_id: db.anexos[1].id }); ok(r.s === 200 && db.anexos.length === 9, "exames: tira um que enviou por engano");
  db.anexos.push({ id: "axd", paciente_id: "p1", origem: null, agenda_id: null, nome_arquivo: "do médico.pdf", tipo: "laudo", criado_em: "2026-01-01" });
  r = await chamar({ acao: "exame_remover", sessao: S9, exame_id: "axd" }); ok(r.s === 404 && db.anexos.some((x) => x.id === "axd"), "exames: não apaga anexo posto pela equipe");
  db.anexos.push({ id: "axv", paciente_id: "p1", origem: "portal", agenda_id: "gz", nome_arquivo: "antigo.pdf", tipo: "exame_lab", criado_em: "2026-01-05" });
  r = await chamar({ acao: "exame_remover", sessao: S9, exame_id: "axv" }); ok(r.s === 409, "exames: depois da consulta o exame fica no prontuário");
}
// ---------- Pix no portal (mesma regra do link de agendamento) ----------
{
  const SP = "SESSAO_PIX_PORTAL_0123456789abcdef";
  db.sessoes.push({ id: "spix", owner_id: DR, paciente_id: "p2", token_hash: sha(SP), revogada: false, criado_em: new Date(AGORA).toISOString(), ultimo_uso: new Date(AGORA).toISOString(), expira_em: "2027-12-01T00:00:00Z" });
  db.agenda.filter((x) => x.paciente_id === "p2").forEach((x) => { x.status = "atendida"; });
  agendasTeste = [{ owner_id: DR, slug: "slugDrTeste01", config: { ...cfg, modo: "confirmar", teleconsulta: true, valor_presencial: "300,00", pix_presencial: "opcional", valor_teleconsulta: 200 } }];
  let r = await chamar({ acao: "inicio", sessao: SP });
  ok(r.j.agendas[0].modalidades.length === 2 && r.j.agendas[0].modalidades[1].pix === "obrigatorio", "portal: mostra presencial e teleconsulta com o valor");
  r = await chamar({ acao: "marcar", sessao: SP, data: "2026-12-08", hora: "08:00" }); let nv = db.agenda.at(-1);
  ok(r.s === 200 && r.j.pix === "opcional" && r.j.token && nv.valor === 300 && nv.pagamento_status === "opcional" && nv.modalidade === "presencial" && nv.token_hash === sha(r.j.token), "portal: presencial com valor marca com Pix opcional e link");
  r = await chamar({ acao: "marcar", sessao: SP, data: "2026-12-08", hora: "08:30", modalidade: "teleconsulta" }); const tele = db.agenda.at(-1);
  ok(r.s === 200 && r.j.pix === "obrigatorio" && tele.pagamento_status === "aguardando" && tele.valor === 200 && /Teleconsulta/.test(tele.tipo), "portal: teleconsulta com valor fica aguardando o Pix");
  r = await chamar({ acao: "inicio", sessao: SP }); const vt = r.j.proximas.find((x) => x.id === tele.id);
  ok(vt && vt.pode_pagar && vt.valor === 200 && vt.modalidade === "teleconsulta", "portal: a consulta mostra o Pix a pagar");
  const antes = tele.token_hash; r = await chamar({ acao: "pagar", sessao: SP, id: tele.id });
  ok(r.s === 200 && r.j.token && tele.token_hash === sha(r.j.token) && tele.token_hash !== antes, "portal: Pagar gera link novo da consulta");
  r = await chamar({ acao: "pagar", sessao: SP, id: "g1" }); ok(r.s === 404, "portal: não abre pagamento de consulta de outro paciente");
  agendasTeste = [{ owner_id: DR, slug: "slugDrTeste01", config: { ...cfg, modo: "confirmar" } }];
  tele.status = "cancelada"; db.agenda.at(-2).status = "cancelada";
  r = await chamar({ acao: "marcar", sessao: SP, data: "2026-12-08", hora: "09:00" }); nv = db.agenda.at(-1);
  ok(r.s === 200 && !r.j.token && nv.valor === null && nv.pagamento_status === null, "portal: sem valor cadastrado, marca sem cobrança");
  r = await chamar({ acao: "pagar", sessao: SP, id: nv.id }); ok(r.s === 409, "portal: sem valor não há pagamento");
}
console.log(falhas ? falhas + " falha(s)" : "tudo certo"); process.exit(falhas ? 1 : 0);

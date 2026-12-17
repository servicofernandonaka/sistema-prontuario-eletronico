// Testa a função teleconsulta (handler.ts) no Node, com banco falso. Uso: node testes/teste-teleconsulta.mjs
import { execSync } from "node:child_process"; import { mkdtempSync } from "node:fs"; import { join, dirname } from "node:path";
import { tmpdir } from "node:os"; import { fileURLToPath, pathToFileURL } from "node:url"; import { createHash } from "node:crypto";
const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(mkdtempSync(join(tmpdir(), "fn-")), "handler.mjs");
execSync(`npx -y esbuild@0.24.0 "${join(raiz, "supabase/functions/teleconsulta/handler.ts")}" --format=esm --outfile="${out}" --log-level=warning`, { stdio: "inherit" });
const { handle } = await import(pathToFileURL(out).href);
let falhas = 0; const ok = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) falhas++; };
const sha = (s) => createHash("sha256").update(s).digest("hex");
let AGORA = Date.parse("2026-12-17T12:50:00Z");             // 09:50 em SP; consulta às 10:00
const TOK = "tokenDaConsultaDoPaciente_123", ID = "11111111-1111-4111-8111-111111111111", ID2 = "22222222-2222-4222-8222-222222222222";
const agendas = {
  [ID]: { id: ID, profissional_id: "dr", nome: "Maria Souza", data: "2026-12-17", hora: "10:00", duracao_min: 30, status: "confirmada", token_hash: sha(TOK) },
  [ID2]: { id: ID2, profissional_id: "outro", nome: "José", data: "2026-12-17", hora: "11:00", duracao_min: 30, status: "marcada", token_hash: sha("tokenDoOutroPaciente_999999") },
};
const regs = {}; const sinais = []; let seq = 0;
const deps = { env: { TURN_URLS: "turn:t.example:3478", TURN_USER: "u", TURN_PASS: "p" }, agora: () => AGORA, aleatorio: (n) => new Uint8Array(n).fill(9),
  usuario: async (j) => ({ jwtdr: "dr", jwtsec: "sec", jwtmestre: "m" })[j] ?? null,
  papel: async (u) => ({ dr: "profissional", sec: "secretaria", m: "mestre" })[u] ?? null,
  agenda: async (id) => agendas[id] ?? null, agendaPorHash: async (h) => Object.values(agendas).find((a) => a.token_hash === h) ?? null,
  agendaDoDia: async (uid) => Object.values(agendas).filter((a) => !uid || a.profissional_id === uid),
  registro: async (id) => regs[id] ?? null, registroPorHash: async (h) => Object.values(regs).find((r) => r.token_paciente_hash === h) ?? null,
  salvarRegistro: async (r) => { regs[r.agenda_id] = { ...r }; },
  enviarSinal: async (sala, de, tipo, dado) => { sinais.push({ id: ++seq, sala, de, tipo, dado, em: AGORA }); return seq; },
  lerSinais: async (sala, desde, de) => sinais.filter((s) => s.sala === sala && s.de === de && s.id > desde),
  ultimoSinal: async (sala) => Math.max(0, ...sinais.filter((s) => s.sala === sala).map((s) => s.id)),
  contarSinaisRecentes: async (sala, de, desde) => sinais.filter((s) => s.sala === sala && s.de === de && s.em >= Date.parse(desde)).length,
  limparSinais: async () => {} };
const chamar = async (corpo, jwt) => { const r = await handle(new Request("https://x/", { method: "POST", headers: jwt ? { authorization: "Bearer " + jwt } : {}, body: JSON.stringify(corpo) }), deps); return { s: r.status, j: await r.json() }; };

let r = await chamar({ acao: "minhas" }); ok(r.s === 401, "médico sem login é recusado");
r = await chamar({ acao: "minhas" }, "jwtsec"); ok(r.s === 403, "secretária não abre a sala");
r = await chamar({ acao: "minhas" }, "jwtdr"); ok(r.s === 200 && r.j.consultas.length === 1 && r.j.consultas[0].agenda_id === ID, "médico vê só as próprias consultas");
r = await chamar({ acao: "entrar", agenda_id: ID2 }, "jwtdr"); ok(r.s === 403, "médico não entra na sala de outro");
r = await chamar({ acao: "sala", token: TOK }); ok(r.s === 200 && r.j.pode === true && r.j.nome === "Maria" && !r.j.consentimento_em, "paciente vê a sala (só o primeiro nome)");
r = await chamar({ acao: "entrar", token: TOK }); ok(r.s === 400 && r.j.erro === "consentimento_necessario", "paciente precisa aceitar o termo");
r = await chamar({ acao: "entrar", token: TOK, aceite: true }); ok(r.s === 200 && regs[ID].consentimento_em && regs[ID].consentimento_versao, "aceite fica registrado com a versão do termo");
ok(r.j.ice.length === 2 && r.j.ice[1].username === "u", "devolve STUN e o TURN configurado");
const cPac = r.j.cursor;
r = await chamar({ acao: "entrar", agenda_id: ID }, "jwtdr"); ok(r.s === 200 && r.j.lado === "medico" && regs[ID].medico_entrou_em, "médico entra");
const cMed = r.j.cursor;
await chamar({ acao: "sinal", tipo: "oferta", dado: { n: 1, sdp: { type: "offer", sdp: "v=0" } }, agenda_id: ID }, "jwtdr");
r = await chamar({ acao: "sinais", token: TOK, desde: cPac }); ok(r.s === 200 && r.j.sinais.length === 1 && r.j.sinais[0].tipo === "oferta", "paciente recebe a oferta do médico");
await chamar({ acao: "sinal", token: TOK, tipo: "resposta", dado: { n: 1 } });
r = await chamar({ acao: "sinais", agenda_id: ID, desde: cMed }, "jwtdr"); ok(r.j.sinais.length === 1 && r.j.sinais[0].tipo === "resposta", "médico recebe só os sinais do paciente");
r = await chamar({ acao: "sinal", token: TOK, tipo: "hack", dado: 1 }); ok(r.s === 400, "tipo de sinal desconhecido é recusado");
r = await chamar({ acao: "sinal", token: TOK, tipo: "ice", dado: "x".repeat(30000) }); ok(r.s === 413, "sinal grande demais é recusado");
r = await chamar({ acao: "sinais", token: TOK, desde: 999, conectado: true }); ok(regs[ID].conectado_em, "marca a hora em que a chamada conectou");
AGORA += 25 * 60000;
r = await chamar({ acao: "sair", agenda_id: ID }, "jwtdr"); ok(r.j.duracao_seg === 1500 && regs[ID].encerrado_em, "registra fim e duração (25 min)");
r = await chamar({ acao: "sinais", token: "tokenDoOutroPaciente_999999", desde: 0 }); ok(r.s === 409 || (r.j.sinais && r.j.sinais.length === 0), "um paciente não lê sinais de outra sala");
r = await chamar({ acao: "sala", token: "tokenQueNaoExiste_000000000" }); ok(r.s === 404, "token inexistente: 404");
// link próprio da sala
r = await chamar({ acao: "link", agenda_id: ID }, "jwtdr"); const tok2 = r.j.token; ok(r.s === 200 && tok2 && regs[ID].token_paciente_hash === sha(tok2), "médico gera link da sala (só o hash fica guardado)");
r = await chamar({ acao: "sala", token: tok2 }); ok(r.s === 200 && r.j.agenda_id === ID && r.j.consentimento_em, "link da sala abre a mesma consulta");
// janela de horário
AGORA = Date.parse("2026-12-17T11:00:00Z");   // 08:00 SP
r = await chamar({ acao: "sala", token: TOK }); ok(r.j.pode === false && r.j.motivo === "cedo", "antes de 30 min: sala fechada");
r = await chamar({ acao: "entrar", token: TOK }); ok(r.s === 409 && r.j.erro === "cedo", "e não deixa entrar");
AGORA = Date.parse("2026-12-17T12:55:00Z");
// pagamento (etapa 6)
agendas[ID].pagamento_status = "pendente"; agendas[ID].modalidade = "online";
r = await chamar({ acao: "sala", token: TOK }); ok(r.j.pode === false && r.j.motivo === "aguardando_pagamento", "sem pagamento: sala fechada para o paciente");
r = await chamar({ acao: "entrar", agenda_id: ID }, "jwtdr"); ok(r.s === 200, "médico entra mesmo assim");
agendas[ID].pagamento_status = "pago";
r = await chamar({ acao: "sala", token: TOK }); ok(r.j.pode === true, "pago: sala liberada");
agendas[ID].modalidade = "presencial"; r = await chamar({ acao: "sala", token: TOK }); ok(r.j.motivo === "consulta_presencial", "consulta presencial não abre sala");
r = await chamar({ acao: "sala", token: tok2 }); ok(r.j.pode === true, "presencial: o link da sala criado pelo médico abre (o médico decidiu fazer online)");
agendas[ID].pagamento_status = "opcional"; r = await chamar({ acao: "sala", token: tok2 }); ok(r.j.pode === true, "presencial com Pix opcional: não trava a sala");
agendas[ID].pagamento_status = "pago";
agendas[ID].modalidade = "online"; agendas[ID].status = "cancelada"; r = await chamar({ acao: "entrar", token: TOK }); ok(r.s === 409, "cancelada: não entra");
console.log(falhas ? `${falhas} FALHA(S)` : "TUDO OK"); process.exit(falhas ? 1 : 0);

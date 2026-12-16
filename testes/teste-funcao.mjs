// Testa a lógica da função agenda-publica (handler.ts) no Node, com banco falso.
// Uso: node testes/teste-funcao.mjs   (usa esbuild via npx para converter o TypeScript)
import { execSync } from "node:child_process"; import { writeFileSync, mkdtempSync } from "node:fs"; import { join, dirname } from "node:path";
import { tmpdir } from "node:os"; import { fileURLToPath, pathToFileURL } from "node:url"; import { createHash } from "node:crypto";
const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(mkdtempSync(join(tmpdir(), "fn-")), "handler.mjs");
execSync(`npx -y esbuild@0.24.0 "${join(raiz, "supabase/functions/agenda-publica/handler.ts")}" --format=esm --outfile="${out}" --log-level=warning`, { stdio: "inherit" });
const { handle, normalizarPreconsulta } = await import(pathToFileURL(out).href);
let falhas = 0; const ok = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) falhas++; };
const AGORA = Date.parse("2026-11-27T15:00:00Z");   // 12:00 em São Paulo
const sha = (s) => createHash("sha256").update(s).digest("hex");
const TOK = "tokenDeTesteDoPaciente_123456";
const linhas = {
  a: { id: "a", profissional_id: "dr", nome: "Maria Souza", data: "2026-11-28", hora: "09:00", duracao_min: 30, status: "marcada", token_hash: sha(TOK), preconsulta_em: null },
  b: { id: "b", profissional_id: "dr", nome: "Velha", data: "2026-11-20", hora: "09:00", duracao_min: 30, status: "marcada", token_hash: sha("tokenConsultaQueJaPassou_99"), preconsulta_em: null },
};
const gravados = [];
const deps = { env: {}, agora: () => AGORA, aleatorio: (n) => new Uint8Array(n).fill(7),
  configPorSlug: async () => null, configPorOwner: async () => ({ slug: "slugteste", config: { ativo: true, nome_publico: "Dr. Teste" } }),
  ocupados: async () => [], contarPendentes: async () => 0, contarAtivosTelefone: async () => 0, inserir: async () => ({ ok: true }),
  porHash: async (h) => Object.values(linhas).find((l) => l.token_hash === h) || null,
  atualizar: async (id, patch) => { gravados.push({ id, patch }); Object.assign(linhas[id], patch); } };
const chamar = async (corpo) => { const r = await handle(new Request("https://x/", { method: "POST", body: JSON.stringify(corpo) }), deps); return { s: r.status, j: await r.json() }; };

let r = await chamar({ acao: "consulta", token: TOK });
ok(r.s === 200 && r.j.preconsulta === false, "consulta informa pré-consulta pendente");
r = await chamar({ acao: "preconsulta", token: TOK, respostas: { motivo: "Dor de cabeça" } });
ok(r.s === 400 && r.j.erro === "aceite_necessario", "exige autorização");
r = await chamar({ acao: "preconsulta", token: TOK, aceite: true, respostas: { desde: "2 dias" } });
ok(r.s === 400 && r.j.erro === "motivo_obrigatorio", "exige motivo");
r = await chamar({ acao: "preconsulta", token: TOK, aceite: true, respostas: { motivo: "  Dor   de cabeça ", remedios: "Losartana 50mg", phq2: [1, 2], gad2: [3, 9], hack: "x", outros: "a".repeat(2000) } });
ok(r.s === 200 && r.j.preconsulta === true && r.j.preconsulta_em, "salva a pré-consulta");
const pc = linhas.a.preconsulta;
ok(pc.motivo === "Dor de cabeça" && pc.remedios === "Losartana 50mg" && pc.phq2[1] === 2 && !pc.gad2 && !pc.hack && pc.outros.length === 600, "limpa campos (espaços, extras, escala inválida, tamanho)");
ok(!JSON.stringify(r.j).includes("Losartana"), "a resposta não devolve o conteúdo clínico");
r = await chamar({ acao: "consulta", token: TOK });
ok(r.j.preconsulta === true && !JSON.stringify(r.j).includes("Dor de cabeça"), "reabrir o link mostra só que foi respondida");
r = await chamar({ acao: "preconsulta", token: "tokenConsultaQueJaPassou_99", aceite: true, respostas: { motivo: "x" } });
ok(r.s === 409 && r.j.erro === "consulta_encerrada", "não aceita depois da consulta");
r = await chamar({ acao: "preconsulta", token: "tokenQueNaoExisteNoBanco_000", aceite: true, respostas: { motivo: "x" } });
ok(r.s === 404, "token inexistente");
ok(normalizarPreconsulta(null) === null && normalizarPreconsulta({ motivo: "ok\u0000" }).motivo === "ok", "normalizador seguro");
await chamar({ acao: "cancelar", token: TOK });
r = await chamar({ acao: "preconsulta", token: TOK, aceite: true, respostas: { motivo: "x" } });
ok(r.s === 409, "não aceita em consulta cancelada");
// ---------- pedido pela página pública com dados para o cadastro ----------
const inseridos = [];
Object.assign(deps, { configPorSlug: async () => ({ owner_id: "dr", config: { ativo: true, nome_publico: "Dr. Teste", antecedencia_horas: 0, janela_dias: 30, dias: { 1: [["08:00", "12:00"]], 2: [["08:00", "12:00"]], 3: [["08:00", "12:00"]], 4: [["08:00", "12:00"]], 5: [["08:00", "12:00"]] } } }),
  inserir: async (row) => { inseridos.push(row); return { ok: true }; } });
const base = { acao: "solicitar", slug: "slugteste01", nome: "Joana Lima", telefone: "(11) 97777-6666", data: "2026-11-30", hora: "09:00", aceite: true };
r = await chamar({ ...base }); ok(r.s === 400 && r.j.erro === "nascimento_invalido", "data de nascimento é obrigatória");
r = await chamar({ ...base, nascimento: "2030-01-01" }); ok(r.s === 400 && r.j.erro === "nascimento_invalido", "nascimento no futuro é recusado");
r = await chamar({ ...base, nascimento: "1985-07-20", cpf: "123.456.789-00" }); ok(r.s === 400 && r.j.erro === "cpf_invalido", "CPF com dígito errado é recusado");
r = await chamar({ ...base, nascimento: "1985-07-20", email: "joana@" }); ok(r.s === 400 && r.j.erro === "email_invalido", "e-mail inválido é recusado");
r = await chamar({ ...base, nascimento: "1985-07-20", cpf: "529.982.247-25", email: " Joana@Exemplo.com " });
ok(r.s === 200 && inseridos.at(-1).dados_paciente.nascimento === "1985-07-20" && inseridos.at(-1).dados_paciente.cpf === "52998224725" && inseridos.at(-1).dados_paciente.email === "joana@exemplo.com", "guarda nascimento, CPF (só números) e e-mail para o cadastro");
r = await chamar({ ...base, hora: "09:30", nascimento: "1985-07-20" }); ok(r.s === 200 && !("cpf" in inseridos.at(-1).dados_paciente), "CPF e e-mail são opcionais");
// ---------- etapa 6: teleconsulta, preço, Pix e remarcar ----------
const { reais, modalidades, pagamentoParaPaciente } = await import(pathToFileURL(out).href);
ok(reais("150,00") === 150 && reais("1.250,50") === 1250.5 && reais("99.9") === 99.9 && reais("-5") === 0 && reais("abc") === 0 && reais(999999) === 10000, "lê valores em reais");
const cfgTele = { ativo: true, nome_publico: "Dr. Teste", antecedencia_horas: 0, janela_dias: 30, teleconsulta: true, valor_presencial: "200", valor_teleconsulta: "150,00", pix_presencial: "opcional",
  dias: { 1: [["08:00", "12:00"]], 2: [["08:00", "12:00"]], 3: [["08:00", "12:00"]], 4: [["08:00", "12:00"]], 5: [["08:00", "12:00"]] } };
deps.configPorSlug = async () => ({ owner_id: "dr", config: cfgTele });
r = await chamar({ acao: "info", slug: "slugteste01" });
ok(r.j.modalidades.length === 2 && r.j.modalidades[1].tipo === "teleconsulta" && r.j.modalidades[1].valor === 150 && r.j.modalidades[1].pix === "obrigatorio" && r.j.modalidades[0].pix === "opcional", "info mostra presencial e teleconsulta com preço");
r = await chamar({ ...base, hora: "10:00", nascimento: "1985-07-20", modalidade: "teleconsulta" });
ok(r.s === 400 && r.j.erro === "email_necessario", "teleconsulta pede e-mail");
r = await chamar({ ...base, hora: "10:00", nascimento: "1985-07-20", modalidade: "teleconsulta", email: "j@exemplo.com" });
ok(r.s === 200 && inseridos.at(-1).modalidade === "teleconsulta" && inseridos.at(-1).valor === 150 && inseridos.at(-1).pagamento_status === "aguardando" && /Teleconsulta/.test(inseridos.at(-1).tipo), "teleconsulta nasce aguardando o Pix");
r = await chamar({ ...base, hora: "10:30", nascimento: "1985-07-20" });
ok(r.s === 200 && inseridos.at(-1).modalidade === "presencial" && inseridos.at(-1).pagamento_status === "opcional" && inseridos.at(-1).valor === 200, "presencial com Pix opcional");
r = await chamar({ ...base, hora: "11:00", nascimento: "1985-07-20", modalidade: "domiciliar" }); ok(r.s === 400 && r.j.erro === "modalidade_invalida", "modalidade desconhecida é recusada");
deps.configPorSlug = async () => ({ owner_id: "dr", config: { ...cfgTele, teleconsulta: false } });
r = await chamar({ ...base, hora: "11:00", nascimento: "1985-07-20", modalidade: "teleconsulta", email: "j@exemplo.com" }); ok(r.s === 400, "sem teleconsulta ligada não aceita teleconsulta");
// link do vídeo só depois de pago
const tl = { status: "marcada", modalidade: "teleconsulta", valor: 150, pagamento_status: "aguardando", link_video: "https://meet.jit.si/PEP-abc" };
ok(!pagamentoParaPaciente(tl).sala_video && pagamentoParaPaciente(tl).link_video === null && pagamentoParaPaciente(tl).pode_pagar === true, "sem pagamento não libera a sala de vídeo");
ok(pagamentoParaPaciente({ ...tl, pagamento_status: "pago" }).sala_video && pagamentoParaPaciente({ ...tl, pagamento_status: "pago" }).link_video === "https://meet.jit.si/PEP-abc", "pago libera a sala");
ok(!pagamentoParaPaciente({ ...tl, valor: null, pagamento_status: null }).pode_pagar && pagamentoParaPaciente({ ...tl, valor: null, pagamento_status: null }).sala_video, "teleconsulta sem cobrança entra direto");
ok(!pagamentoParaPaciente({ ...tl, pagamento_status: "pago", status: "cancelada" }).sala_video, "cancelada não libera a sala");
ok(pagamentoParaPaciente({ ...tl, status: "solicitada" }).pode_pagar === false, "só paga depois de aprovada");
ok(pagamentoParaPaciente({ ...tl, pagamento_status: "pago", link_video: "javascript:alert(1)" }).link_video === null, "link estranho não passa");
// remarcar
const TOK2 = "tokenParaRemarcarConsulta_77";
linhas.c = { id: "c", profissional_id: "dr", nome: "Ana", data: "2026-11-30", hora: "09:00", duracao_min: 30, status: "confirmada", token_hash: sha(TOK2), modalidade: "teleconsulta", valor: 150, pagamento_status: "pago", remarcacoes: 0 };
deps.configPorOwner = async () => ({ slug: "slugteste01", config: cfgTele });
deps.mover = async (id, patch) => { Object.assign(linhas[id], patch); return { ok: true }; };
r = await chamar({ acao: "remarcar", token: TOK2, data: "2026-11-29", hora: "09:00" }); ok(r.s === 409 && r.j.erro === "horario_indisponivel", "não remarca para domingo sem horário");
r = await chamar({ acao: "remarcar", token: TOK2, data: "2026-12-01", hora: "10:00" });
ok(r.s === 200 && linhas.c.data === "2026-12-01" && linhas.c.hora === "10:00" && linhas.c.status === "marcada" && linhas.c.pagamento_status === "pago" && r.j.remarcacoes === 1, "remarca e mantém o pagamento");
linhas.c.remarcacoes = 3; r = await chamar({ acao: "remarcar", token: TOK2, data: "2026-12-02", hora: "10:00" }); ok(r.s === 429, "limite de remarcações");
linhas.c.remarcacoes = 1; await chamar({ acao: "cancelar", token: TOK2 }); ok(linhas.c.status === "cancelada", "cancela");
r = await chamar({ acao: "consulta", token: TOK2 }); ok(r.j.pagamento === "devolver" && r.j.link_video === null, "cancelada e paga fica a devolver");
console.log(falhas ? falhas + " falha(s)" : "tudo certo"); process.exit(falhas ? 1 : 0);

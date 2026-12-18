// Testa a função pagamentos (Pix Asaas, aviso, devolução) com Asaas e banco falsos.
// Uso: node testes/teste-pagamentos.mjs
import { execSync } from "node:child_process"; import { mkdtempSync } from "node:fs"; import { join, dirname } from "node:path";
import { tmpdir } from "node:os"; import { fileURLToPath, pathToFileURL } from "node:url"; import { createHash } from "node:crypto";
const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(mkdtempSync(join(tmpdir(), "pg-")), "handler.mjs");
execSync(`npx -y esbuild@0.24.0 "${join(raiz, "supabase/functions/pagamentos/handler.ts")}" --bundle --format=esm --outfile="${out}" --log-level=warning`, { stdio: "inherit" });
const { handle, iguais } = await import(pathToFileURL(out).href);
let falhas = 0; const ok = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) falhas++; };
const sha = (s) => createHash("sha256").update(s).digest("hex");
const AGORA = Date.parse("2026-11-27T15:00:00Z");
const TOK = "tokenDoPacienteParaPix_000111";
const ID = "11111111-2222-3333-4444-555555555555";
const linhas = { [ID]: { id: ID, profissional_id: "dr", nome: "Maria", data: "2026-11-30", hora: "09:00", status: "marcada", modalidade: "teleconsulta", valor: 150,
  pagamento_status: "aguardando", pix_tentativas: 0, dados_paciente: { email: "m@ex.com" }, token_hash: sha(TOK), link_video: null } };
const chamadas = []; let cobrancas = {}; let n = 0; let recusarRefund = false; let semChavePix = false;
const asaas = async (m, c, corpo) => { chamadas.push([m, c, corpo]);
  if (m === "POST" && c === "/customers") return { status: 200, json: { id: "cus_1" } };
  if (m === "POST" && c === "/payments") { const id = "pay_" + (++n); cobrancas[id] = { id, status: "PENDING", value: corpo.value }; return { status: 200, json: cobrancas[id] }; }
  if (m === "GET" && c === "/pix/addressKeys") return { status: 200, json: { data: [{ key: "segredo-da-chave", type: "EVP", status: "AWAITING_ACTIVATION" }] } };
  let r = c.match(/^\/payments\/(pay_\d+)\/pixQrCode$/); if (r && semChavePix) return { status: 400, json: { errors: [{ description: "Você não possui uma chave Pix cadastrada para recebimentos de cobranças via Pix." }] } };
  if (r) return { status: 200, json: { encodedImage: "IMG", payload: "000201PIX", expirationDate: "2027-11-30 23:59:59" } };
  r = c.match(/^\/payments\/(pay_\d+)\/refund$/); if (r) return recusarRefund ? { status: 400, json: { errors: [{ description: "Saldo insuficiente" }] } } : { status: 200, json: { ...cobrancas[r[1]], status: "REFUND_REQUESTED" } };
  r = c.match(/^\/sandbox\/payment\/(pay_\d+)\/refund\/confirm$/); if (r) { cobrancas[r[1]].status = "REFUNDED"; return { status: 200, json: cobrancas[r[1]] }; }
  r = c.match(/^\/sandbox\/payment\/(pay_\d+)\/confirm$/); if (r) { cobrancas[r[1]].status = "RECEIVED"; cobrancas[r[1]].netValue = 148.01; return { status: 200, json: cobrancas[r[1]] }; }
  r = c.match(/^\/payments\/(pay_\d+)$/); if (r && m === "GET") return cobrancas[r[1]] ? { status: 200, json: cobrancas[r[1]] } : { status: 404, json: {} };
  if (r && m === "DELETE") { cobrancas[r[1]].status = "DELETED"; return { status: 200, json: { deleted: true } }; }
  if (c === "/finance/balance") return { status: 200, json: { balance: 296.02 } };
  if (c.startsWith("/financialTransactions")) return { status: 200, json: { data: [{ date: "2026-11-27", value: 150, balance: 296.02, type: "PAYMENT_RECEIVED", description: "Pix", paymentId: "pay_1" }] } };
  return { status: 404, json: {} }; };
const eventos = new Set(); let quem = null;
const deps = { env: { ASAAS_API_KEY: "chave_teste", ASAAS_AMBIENTE: "sandbox", FUNC_URL: "https://x.supabase.co/functions/v1/pagamentos" },
  agora: () => AGORA, aleatorio: (k) => new Uint8Array(k).fill(9), asaas,
  sistema: async (k) => (k === "asaas_webhook_token" ? "segredo_do_webhook_com_mais_de_32_caracteres" : null),
  porHash: async (h) => Object.values(linhas).find((l) => l.token_hash === h) || null, porId: async (id) => linhas[id] || null,
  porCobranca: async (c) => Object.values(linhas).find((l) => l.asaas_cobranca_id === c) || null,
  atualizar: async (id, p) => { Object.assign(linhas[id], p); }, paciente: async () => null,
  registrarEvento: async (ev) => { if (eventos.has(ev.id)) return false; eventos.add(ev.id); return true; }, quem: async () => quem };
const chamar = async (corpo, { caminho = "/pagamentos", headers = {} } = {}) => { const r = await handle(new Request("https://x" + caminho, { method: "POST", headers, body: JSON.stringify(corpo) }), deps); return { s: r.status, j: await r.json() }; };

let r = await chamar({ acao: "pix", token: TOK }); ok(r.s === 400 && r.j.erro === "cpf_necessario", "pede CPF para o Pix");
r = await chamar({ acao: "pix", token: TOK, cpf: "123.456.789-00" }); ok(r.s === 400 && r.j.erro === "cpf_invalido", "recusa CPF errado");
r = await chamar({ acao: "pix", token: TOK, cpf: "529.982.247-25" });
ok(r.s === 200 && r.j.copia_e_cola === "000201PIX" && r.j.qr === "IMG" && r.j.valor === 150, "gera o Pix com QR e copia e cola");
ok(linhas[ID].asaas_cobranca_id === "pay_1" && linhas[ID].dados_paciente.cpf === "52998224725" && linhas[ID].pix_tentativas === 1, "guarda a cobrança e o CPF");
const cobr = chamadas.find((c) => c[1] === "/payments"); ok(cobr[2].billingType === "PIX" && cobr[2].dueDate === "2026-11-30" && cobr[2].externalReference === ID, "cobrança Pix com vencimento no dia da consulta");
ok(chamadas.find((c) => c[1] === "/customers")[2].notificationDisabled === true, "o Asaas não manda avisos próprios ao paciente");
r = await chamar({ acao: "pix", token: TOK }); ok(r.s === 200 && chamadas.filter((c) => c[1] === "/payments").length === 1, "abrir de novo reaproveita a mesma cobrança");
// aviso do Asaas
const aviso = (id, event, pay) => chamar({ id, event, payment: pay }, { caminho: "/pagamentos/webhook", headers: { "asaas-access-token": "segredo_do_webhook_com_mais_de_32_caracteres" } });
r = await chamar({ id: "evt_x", event: "PAYMENT_RECEIVED", payment: { id: "pay_1" } }, { caminho: "/pagamentos/webhook", headers: { "asaas-access-token": "errado" } });
ok(r.s === 401 && linhas[ID].pagamento_status === "aguardando", "aviso sem a senha certa é recusado");
r = await aviso("evt_1", "PAYMENT_RECEIVED", { id: "pay_1", value: 150, netValue: 148.01, paymentDate: "2026-11-27", externalReference: ID });
ok(r.s === 200 && linhas[ID].pagamento_status === "pago" && linhas[ID].valor_liquido === 148.01, "Pix recebido marca a consulta como paga");
ok(linhas[ID].pago_em === new Date(AGORA).toISOString(), "data de pagamento só com o dia, sendo hoje, fica com a hora de agora (não vira o dia anterior)");
r = await aviso("evt_1", "PAYMENT_RECEIVED", { id: "pay_1", value: 150 }); ok(r.j.repetido === true, "aviso repetido é ignorado");
r = await aviso("evt_2", "PAYMENT_RECEIVED", { id: "pay_999", value: 10 }); ok(r.s === 200 && r.j.ignorado === "consulta", "aviso de outra cobrança não mexe em nada");
// equipe
r = await chamar({ acao: "estornar", agenda_id: ID }); ok(r.s === 401, "devolver exige login");
quem = { id: "sec", papel: "secretaria", mfa: true, veAgenda: async () => true };
r = await chamar({ acao: "estornar", agenda_id: ID }); ok(r.s === 403, "secretária não devolve dinheiro");
quem = { id: "dr", papel: "profissional", mfa: false, veAgenda: async () => true };
r = await chamar({ acao: "estornar", agenda_id: ID }); ok(r.s === 403 && r.j.erro === "mfa_necessario", "exige 2 fatores");
quem = { id: "dr", papel: "profissional", mfa: true, veAgenda: async () => true };
recusarRefund = true; r = await chamar({ acao: "estornar", agenda_id: ID }); ok(r.s === 502 && r.j.detalhe === "Saldo insuficiente" && linhas[ID].pagamento_status === "pago", "mostra o motivo quando o Asaas recusa");
recusarRefund = false; r = await chamar({ acao: "estornar", agenda_id: ID, motivo: "Paciente desistiu" });
ok(r.s === 200 && linhas[ID].pagamento_status === "estorno_em_andamento" && linhas[ID].estorno_por === "dr", "profissional devolve o Pix da própria consulta");
r = await aviso("evt_3", "PAYMENT_REFUNDED", { id: "pay_1", value: 150, refunds: [{ status: "DONE", value: 150 }] });
ok(linhas[ID].pagamento_status === "estornado" && linhas[ID].valor_estornado === 150, "aviso de estorno conclui a devolução");
r = await chamar({ acao: "estornar", agenda_id: ID }); ok(r.s === 409, "não devolve duas vezes");
r = await chamar({ acao: "saldo" }); ok(r.s === 403, "saldo só para o mestre");
quem = { id: "fn", papel: "mestre", mfa: true, veAgenda: async () => true };
r = await chamar({ acao: "saldo" }); ok(r.s === 200 && r.j.saldo === 296.02 && r.j.extrato.length === 1 && r.j.ambiente === "teste", "mestre vê saldo e extrato");
r = await chamar({ acao: "configuracao" }); ok(r.j.webhook_url === "https://x.supabase.co/functions/v1/pagamentos/webhook" && r.j.chave_configurada === true, "mostra o endereço do aviso para cadastrar no Asaas");
// simular pagamento no teste
const ID2 = "11111111-2222-3333-4444-666666666666";
linhas[ID2] = { ...linhas[ID], id: ID2, token_hash: sha("outroTokenDoPaciente_222333"), modalidade: "presencial", pagamento_status: "opcional", asaas_cobranca_id: null, link_video: null, pix_tentativas: 0, dados_paciente: { cpf: "52998224725" } };
await chamar({ acao: "pix", token: "outroTokenDoPaciente_222333" });
r = await chamar({ acao: "simular_pagamento", agenda_id: ID2 }); ok(r.s === 200 && linhas[ID2].pagamento_status === "pago", "simula o Pix no modo de teste");
deps.env.ASAAS_AMBIENTE = "producao"; r = await chamar({ acao: "simular_pagamento", agenda_id: ID2 }); ok(r.s === 403, "simulação bloqueada fora do teste"); deps.env.ASAAS_AMBIENTE = "sandbox";
r = await chamar({ acao: "simular_devolucao", agenda_id: ID2 }); ok(r.s === 409 && r.j.erro === "sem_devolucao", "concluir devolução só quando há uma em andamento");
r = await chamar({ acao: "estornar", agenda_id: ID2 }); ok(linhas[ID2].pagamento_status === "estorno_em_andamento", "devolução de teste fica em andamento");
deps.env.ASAAS_AMBIENTE = "producao"; r = await chamar({ acao: "simular_devolucao", agenda_id: ID2 }); ok(r.s === 403, "concluir devolução bloqueado fora do teste"); deps.env.ASAAS_AMBIENTE = "sandbox";
r = await chamar({ acao: "simular_devolucao", agenda_id: ID2 }); ok(r.s === 200 && linhas[ID2].pagamento_status === "estornado", "conclui a devolução no modo de teste");
// conta de teste sem chave Pix: mostra a situação das chaves, sem a chave em si, e não cria nada
linhas[ID2].pagamento_status = "opcional"; linhas[ID2].asaas_cobranca_id = null; linhas[ID2].pix_tentativas = 0; semChavePix = true; chamadas.length = 0;
r = await chamar({ acao: "pix", token: "outroTokenDoPaciente_222333" });
ok(r.s === 502 && r.j.chaves_pix?.[0] === "EVP:AWAITING_ACTIVATION" && !JSON.stringify(r.j).includes("segredo-da-chave") && !chamadas.some((x) => x[0] === "POST" && x[1] === "/pix/addressKeys"), "no teste, sem chave Pix mostra a situação das chaves e não cria chave");
deps.env.ASAAS_AMBIENTE = "producao"; semChavePix = true; linhas[ID2].asaas_cobranca_id = null; chamadas.length = 0;
r = await chamar({ acao: "pix", token: "outroTokenDoPaciente_222333" });
ok(r.s === 502 && /chave Pix/.test(r.j.detalhe || "") && !r.j.chaves_pix, "na conta real só mostra o motivo");
deps.env.ASAAS_AMBIENTE = "sandbox"; semChavePix = false;
// sem chave
delete deps.env.ASAAS_API_KEY; linhas[ID2].pagamento_status = "opcional";
r = await chamar({ acao: "pix", token: "outroTokenDoPaciente_222333" }); ok(r.s === 503, "sem chave do Asaas o Pix fica indisponível");
ok(iguais("abc", "abc") && !iguais("abc", "abd") && !iguais("", ""), "comparação da senha do aviso");
// equipe: Pix e link para consulta marcada na agenda (sem token, paciente do cadastro)
{
  deps.env.ASAAS_API_KEY = "chave_teste";
  const ID3 = "33333333-2222-3333-4444-555555555555";
  linhas[ID3] = { id: ID3, profissional_id: "dr", paciente_id: "pac3", nome: null, data: "2026-11-30", hora: "10:00", status: "marcada", modalidade: "presencial", valor: 300,
    pagamento_status: "opcional", pix_tentativas: 0, dados_paciente: null, token_hash: null };
  deps.paciente = async (id) => id === "pac3" ? { nome: "Ana do Cadastro", cpf: "529.982.247-25", email: null } : null;
  quem = null; let r = await chamar({ acao: "gerar_pix", agenda_id: ID3 }); ok(r.s === 401, "gerar Pix pela equipe exige login");
  quem = { id: "sec", papel: "secretaria", mfa: true, veAgenda: async () => true }; chamadas.length = 0;
  r = await chamar({ acao: "gerar_pix", agenda_id: ID3 });
  ok(r.s === 200 && r.j.copia_e_cola && linhas[ID3].asaas_cobranca_id, "equipe gera o Pix da consulta marcada na agenda");
  ok(chamadas.find((c) => c[1] === "/customers")?.[2].name === "Ana do Cadastro", "o nome do Asaas vem do cadastro do paciente");
  r = await chamar({ acao: "link_pagamento", agenda_id: ID3 });
  ok(r.s === 200 && r.j.token && linhas[ID3].token_hash === sha(r.j.token), "equipe cria o link da consulta para o paciente");
  r = await chamar({ acao: "pix", token: r.j.token }); ok(r.s === 200 && r.j.copia_e_cola, "o paciente abre o Pix pelo link criado pela equipe");
  linhas[ID3].valor = null; r = await chamar({ acao: "link_pagamento", agenda_id: ID3 }); ok(r.s === 409, "sem valor não cria link de pagamento");
  linhas[ID3].valor = 300; linhas[ID3].status = "cancelada"; r = await chamar({ acao: "link_pagamento", agenda_id: ID3 }); ok(r.s === 409, "consulta cancelada não cria link");
  quem = { id: "x", papel: "secretaria", mfa: true, veAgenda: async () => false }; r = await chamar({ acao: "gerar_pix", agenda_id: ID3 }); ok(r.s === 404, "não gera Pix de consulta que a pessoa não vê");
}
console.log(falhas ? falhas + " falha(s)" : "tudo certo"); process.exit(falhas ? 1 : 0);

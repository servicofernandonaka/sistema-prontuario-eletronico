// Função "pagamentos" (etapa 6): Pix do Asaas para a consulta, aviso automático de pagamento (webhook),
// devolução pelo Asaas e resumo de recebimentos. Toda chamada ao Asaas fica aqui, no servidor:
// a chave (ASAAS_API_KEY) é um segredo da função e nunca vai para o site.
//
// Ações do paciente (token do link da consulta):  pix {token, cpf?}  ·  verificar {token}
// Aviso do Asaas:  POST .../pagamentos/webhook  com o cabeçalho asaas-access-token
// Ações da equipe (login com 2 fatores):  estornar {agenda_id, motivo?} · sincronizar {agenda_id}
//   · simular_pagamento / simular_devolucao {agenda_id} (só no modo de teste) · saldo · configuracao
//   · gerar_pix {agenda_id, cpf?} (QR para a equipe mostrar) · link_pagamento {agenda_id} (link novo da página da consulta)
// Regra do CFM (pareceres 8/2023 e 20/2020): se a consulta não acontecer, o valor volta inteiro
// ou a consulta é remarcada. Nada fica retido; por isso não há multa nem sinal aqui.
import { sha256, agoraSP, cpfValido, soDigitos } from "../agenda-publica/handler.ts";

export type Linha = {
  id: string; profissional_id: string; paciente_id?: string | null; nome: string; telefone?: string | null; data: string; hora: string; status: string;
  modalidade?: string | null; valor?: number | string | null; pagamento_status?: string | null; asaas_cobranca_id?: string | null; asaas_cliente_id?: string | null;
  pix_tentativas?: number | null; pago_em?: string | null; valor_pago?: number | string | null; link_video?: string | null; dados_paciente?: Record<string, unknown> | null;
};
export type Asaas = (metodo: "GET" | "POST" | "DELETE", caminho: string, corpo?: unknown) => Promise<{ status: number; json: any }>;
export type Quem = { id: string; papel: string | null; mfa: boolean; veAgenda: (id: string) => Promise<boolean> };
export type Deps = {
  env: { ASAAS_API_KEY?: string; ASAAS_AMBIENTE?: string; ALLOWED_ORIGIN?: string; FUNC_URL?: string };
  agora: () => number; aleatorio: (n: number) => Uint8Array; esperar?: (ms: number) => Promise<void>;
  asaas: Asaas;
  sistema: (chave: string) => Promise<string | null>;
  porHash: (h: string) => Promise<Linha | null>;
  porId: (id: string) => Promise<Linha | null>;
  porCobranca: (cobranca: string) => Promise<Linha | null>;
  atualizar: (id: string, patch: Record<string, unknown>) => Promise<void>;
  paciente: (id: string) => Promise<{ nome?: string | null; cpf?: string | null; email?: string | null } | null>;
  registrarEvento: (ev: { id: string; evento: string; cobranca_id: string | null; agenda_id: string | null; valor: number | null }) => Promise<boolean>;
  quem: (authorization: string | null) => Promise<Quem | null>;
};

const PAGAVEIS = ["aguardando", "opcional", "vencido"];
const ATIVAS = ["marcada", "confirmada"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const b64url = (u8: Uint8Array) => btoa(String.fromCharCode(...u8)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0; };
export const sandbox = (env: Deps["env"]) => (env.ASAAS_AMBIENTE || "sandbox") !== "producao";

function json(deps: Deps, status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: {
    "content-type": "application/json; charset=utf-8", "cache-control": "no-store",
    "access-control-allow-origin": deps.env.ALLOWED_ORIGIN || "*", "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
    "access-control-allow-methods": "POST, OPTIONS", "vary": "Origin" } });
}
// comparação em tempo constante para o token do aviso
export function iguais(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0;
}

// O Asaas manda só a data (ex.: 2026-12-18). Lida como hora UTC, ela virava o dia anterior às 21h em São Paulo.
// Se a data é hoje, vale a hora de agora; se é outro dia, meio-dia daquele dia em São Paulo.
function quandoPagou(d: unknown, deps: Deps): string {
  const agora = new Date(deps.agora()).toISOString();
  const t = String(d || "");
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t === agoraSP(deps.agora()).data ? agora : new Date(t + "T12:00:00-03:00").toISOString();
  const ms = Date.parse(t);
  return t && !isNaN(ms) ? new Date(ms).toISOString() : agora;
}

// Traduz um evento do aviso (PAYMENT_...) ou a situação de uma cobrança (RECEIVED, REFUNDED...) para o que gravamos na consulta.
export function patchDoPagamento(l: Linha, sinal: string, pay: any, deps: Deps): Record<string, unknown> | null {
  const s = sinal.replace(/^PAYMENT_/, ""), atual = String(l.pagamento_status || ""), agora = new Date(deps.agora()).toISOString();
  const jaEstorno = ["estorno_em_andamento", "estornado", "estornado_parcial"].includes(atual);
  const doneRefunds = Array.isArray(pay?.refunds) ? pay.refunds.filter((r: any) => r?.status === "DONE").reduce((t: number, r: any) => t + num(r.value), 0) : 0;
  if (["RECEIVED", "CONFIRMED", "RECEIVED_IN_CASH"].includes(s)) {
    if (jaEstorno || atual === "pago" || atual === "devolver") return null;
    const p: Record<string, unknown> = { pagamento_status: ["cancelada", "faltou"].includes(l.status) ? "devolver" : "pago",
      pago_em: quandoPagou(pay?.clientPaymentDate || pay?.paymentDate, deps),
      valor_pago: num(pay?.value) || null, valor_liquido: num(pay?.netValue) || null };
    return p;
  }
  if (s === "REFUNDED") return { pagamento_status: "estornado", estornado_em: agora, valor_estornado: doneRefunds || num(pay?.value) || null };
  if (s === "PARTIALLY_REFUNDED") return { pagamento_status: "estornado_parcial", estornado_em: agora, valor_estornado: doneRefunds || null };
  if (s === "REFUND_IN_PROGRESS" || s === "REFUND_REQUESTED") return atual === "estornado" ? null : { pagamento_status: "estorno_em_andamento" };
  if (s === "REFUND_DENIED") return { pagamento_status: "estorno_negado" };
  if (s === "OVERDUE") return PAGAVEIS.includes(atual) ? { pagamento_status: "vencido" } : null;
  if (s === "DELETED") return PAGAVEIS.includes(atual) ? { asaas_cobranca_id: null } : null;
  return null;
}

// o QR Code pode demorar um instante para ficar pronto logo depois de criar a cobrança: tenta até 3 vezes
async function qrDaCobranca(deps: Deps, id: string, falha?: { erro?: string }) {
  for (let i = 0; i < 3; i++) {
    if (i) await (deps.esperar ? deps.esperar(1500 * i) : Promise.resolve());
    const q = await deps.asaas("GET", `/payments/${encodeURIComponent(id)}/pixQrCode`);
    if (q.status === 200 && q.json?.payload) return { qr: q.json.encodedImage || null, copia_e_cola: q.json.payload, expira: q.json.expirationDate || null };
    const desc = Array.isArray(q.json?.errors) ? q.json.errors.map((e: any) => String(e?.description || "")).filter(Boolean).join(" ").slice(0, 300) : "";
    if (falha) falha.erro = `${q.status}${desc ? ": " + desc : ""}`;
  }
  return null;
}
function erroAsaas(deps: Deps, r: { status: number; json: any }) {
  const desc = Array.isArray(r.json?.errors) ? r.json.errors.map((e: any) => String(e?.description || "")).filter(Boolean).join(" ").slice(0, 300) : "";
  return json(deps, r.status === 401 ? 503 : 502, { erro: r.status === 401 ? "chave_asaas_invalida" : "asaas_recusou", detalhe: desc || null });
}
const passou = (l: Linha, deps: Deps) => l.data < agoraSP(deps.agora()).data;

// ---------------- paciente: gerar o Pix ----------------
async function gerarPix(deps: Deps, l: Linha, cpfCorpo: unknown) {
  if (!ATIVAS.includes(l.status) || passou(l, deps)) return json(deps, 409, { erro: "consulta_indisponivel" });
  const valor = num(l.valor);
  if (!valor) return json(deps, 409, { erro: "sem_cobranca" });
  if (["pago", "pago_no_local"].includes(String(l.pagamento_status))) return json(deps, 200, { ok: true, pago: true });
  if (!PAGAVEIS.includes(String(l.pagamento_status))) return json(deps, 409, { erro: "sem_cobranca" });
  if (!deps.env.ASAAS_API_KEY) return json(deps, 503, { erro: "pagamento_indisponivel" });
  // já existe uma cobrança: reaproveita se ainda está aberta e com o mesmo valor
  if (l.asaas_cobranca_id) {
    const c = await deps.asaas("GET", `/payments/${encodeURIComponent(l.asaas_cobranca_id)}`);
    if (c.status === 200) {
      const p = patchDoPagamento(l, String(c.json?.status || ""), c.json, deps);
      if (p && p.pagamento_status === "pago") { await deps.atualizar(l.id, p); return json(deps, 200, { ok: true, pago: true }); }
      if (c.json?.status === "PENDING" && num(c.json?.value) === valor && !c.json?.deleted) {
        const qr = await qrDaCobranca(deps, l.asaas_cobranca_id);
        if (qr) return json(deps, 200, { ok: true, valor, ...qr });
      }
      if (["PENDING", "OVERDUE"].includes(String(c.json?.status))) await deps.asaas("DELETE", `/payments/${encodeURIComponent(l.asaas_cobranca_id)}`);
    }
  }
  if ((l.pix_tentativas || 0) >= 5) return json(deps, 429, { erro: "muitas_tentativas" });
  // o Asaas exige CPF do pagador
  const dp = l.dados_paciente || {};
  let cpf = soDigitos(cpfCorpo);
  if (cpf && !cpfValido(cpf)) return json(deps, 400, { erro: "cpf_invalido" });
  if (!cpf) cpf = soDigitos(dp.cpf);
  let email = typeof dp.email === "string" ? dp.email : "";
  let nome = String(l.nome || "").trim();
  if ((!cpf || !email || !nome) && l.paciente_id) { const pa = await deps.paciente(l.paciente_id); cpf = cpf || soDigitos(pa?.cpf); email = email || String(pa?.email || ""); nome = nome || String(pa?.nome || "").trim(); }
  if (!cpf || !cpfValido(cpf)) return json(deps, 400, { erro: "cpf_necessario" });
  let cliente = l.asaas_cliente_id || "";
  if (!cliente) {
    const c = await deps.asaas("POST", "/customers", { name: nome || "Paciente", cpfCnpj: cpf, ...(email ? { email } : {}), notificationDisabled: true, externalReference: l.id });
    if (c.status !== 200 || !c.json?.id) return erroAsaas(deps, c);
    cliente = c.json.id;
  }
  const [a, m, d] = l.data.split("-");
  const hoje = agoraSP(deps.agora()).data;
  const cob = await deps.asaas("POST", "/payments", { customer: cliente, billingType: "PIX", value: valor, dueDate: l.data >= hoje ? l.data : hoje,
    description: `Consulta em ${d}/${m}/${a} às ${String(l.hora).slice(0, 5)}${l.modalidade === "teleconsulta" ? " (teleconsulta)" : ""}`, externalReference: l.id });
  if (cob.status !== 200 || !cob.json?.id) return erroAsaas(deps, cob);
  await deps.atualizar(l.id, { asaas_cobranca_id: cob.json.id, asaas_cliente_id: cliente, pix_gerado_em: new Date(deps.agora()).toISOString(),
    pix_tentativas: (l.pix_tentativas || 0) + 1, ...(l.pagamento_status === "vencido" ? { pagamento_status: l.modalidade === "teleconsulta" ? "aguardando" : "opcional" } : {}),
    ...(soDigitos(dp.cpf) ? {} : { dados_paciente: { ...dp, cpf } }) });
  const falha: { erro?: string } = {};
  const qr = await qrDaCobranca(deps, cob.json.id, falha);
  if (!qr) {
    // o Asaas diz que falta chave Pix: no modo de teste, mostra a situação das chaves da conta (sem a chave em si)
    let chaves: string[] | null = null;
    if (sandbox(deps.env) && /chave pix/i.test(falha.erro || "")) {
      const k = await deps.asaas("GET", "/pix/addressKeys");
      if (k.status === 200 && Array.isArray(k.json?.data)) chaves = k.json.data.map((x: any) => `${String(x?.type || "")}:${String(x?.status || "")}`);
    }
    return json(deps, 502, { erro: "qr_indisponivel", detalhe: falha.erro || null, ...(chaves ? { chaves_pix: chaves } : {}) });
  }
  return json(deps, 200, { ok: true, valor, ...qr });
}

// consulta a cobrança no Asaas e grava o que mudou (serve para o paciente "Já paguei" e para a equipe)
async function sincronizar(deps: Deps, l: Linha) {
  if (!l.asaas_cobranca_id) return { mudou: false, situacao: null as string | null };
  if (!deps.env.ASAAS_API_KEY) return { mudou: false, situacao: null };
  const c = await deps.asaas("GET", `/payments/${encodeURIComponent(l.asaas_cobranca_id)}`);
  if (c.status !== 200) return { mudou: false, situacao: null };
  const p = patchDoPagamento(l, String(c.json?.status || ""), c.json, deps);
  if (p) { await deps.atualizar(l.id, p); Object.assign(l, p); }
  return { mudou: !!p, situacao: String(c.json?.status || "") };
}

// ---------------- aviso do Asaas ----------------
async function webhook(req: Request, deps: Deps) {
  const esperado = await deps.sistema("asaas_webhook_token");
  if (!esperado || !iguais(req.headers.get("asaas-access-token") || "", esperado)) return json(deps, 401, { erro: "nao_autorizado" });
  let b: any; try { b = await req.json(); } catch { return json(deps, 200, { ok: true, ignorado: "corpo" }); }
  const pay = b?.payment, evento = String(b?.event || "");
  if (!b?.id || !evento.startsWith("PAYMENT_") || !pay?.id) return json(deps, 200, { ok: true, ignorado: "evento" });
  let l = await deps.porCobranca(String(pay.id));
  if (!l && UUID.test(String(pay.externalReference || ""))) { const x = await deps.porId(pay.externalReference); if (x && !x.asaas_cobranca_id) l = x; }
  const novo = await deps.registrarEvento({ id: String(b.id).slice(0, 120), evento, cobranca_id: String(pay.id), agenda_id: l?.id || null, valor: num(pay.value) || null });
  if (!novo) return json(deps, 200, { ok: true, repetido: true });
  if (!l) return json(deps, 200, { ok: true, ignorado: "consulta" });
  const p = patchDoPagamento(l, evento, pay, deps);
  if (p) await deps.atualizar(l.id, { ...(l.asaas_cobranca_id ? {} : { asaas_cobranca_id: pay.id }), ...p });
  return json(deps, 200, { ok: true });
}

// ---------------- equipe ----------------
async function equipe(deps: Deps, req: Request, acao: string, b: any) {
  const q = await deps.quem(req.headers.get("authorization"));
  if (!q) return json(deps, 401, { erro: "login_necessario" });
  if (!q.mfa) return json(deps, 403, { erro: "mfa_necessario" });
  const mestre = q.papel === "mestre";
  if (acao === "configuracao" || acao === "saldo") {
    if (!mestre) return json(deps, 403, { erro: "so_mestre" });
    if (acao === "configuracao") return json(deps, 200, { ok: true, ambiente: sandbox(deps.env) ? "teste" : "producao", chave_configurada: !!deps.env.ASAAS_API_KEY,
      webhook_url: deps.env.FUNC_URL ? deps.env.FUNC_URL.replace(/\/$/, "") + "/webhook" : null, webhook_token: await deps.sistema("asaas_webhook_token") });
    if (!deps.env.ASAAS_API_KEY) return json(deps, 503, { erro: "pagamento_indisponivel" });
    const s = await deps.asaas("GET", "/finance/balance");
    if (s.status !== 200) return erroAsaas(deps, s);
    const hoje = agoraSP(deps.agora()).data, de = new Date(Date.parse(hoje + "T12:00:00Z") - 30 * 864e5).toISOString().slice(0, 10);
    const e = await deps.asaas("GET", `/financialTransactions?startDate=${de}&finishDate=${hoje}&limit=100&order=desc`);
    const itens = e.status === 200 && Array.isArray(e.json?.data) ? e.json.data.map((t: any) => ({ data: t.date, valor: num(t.value), saldo: num(t.balance), tipo: String(t.type || ""),
      descricao: String(t.description || "").slice(0, 200), cobranca: t.paymentId || null })) : [];
    return json(deps, 200, { ok: true, ambiente: sandbox(deps.env) ? "teste" : "producao", saldo: num(s.json?.balance), de, ate: hoje, extrato: itens });
  }
  const id = String(b?.agenda_id || "");
  if (!UUID.test(id) || !(await q.veAgenda(id))) return json(deps, 404, { erro: "nao_encontrada" });
  const l = await deps.porId(id);
  if (!l) return json(deps, 404, { erro: "nao_encontrada" });
  if (acao === "sincronizar") { const r = await sincronizar(deps, l); return json(deps, 200, { ok: true, ...r, pagamento_status: l.pagamento_status || null }); }
  if (acao === "simular_pagamento") {
    if (!sandbox(deps.env)) return json(deps, 403, { erro: "so_no_teste" });
    if (!l.asaas_cobranca_id) return json(deps, 409, { erro: "sem_pix" });
    const r = await deps.asaas("POST", `/sandbox/payment/${encodeURIComponent(l.asaas_cobranca_id)}/confirm`, {});
    if (r.status !== 200) return erroAsaas(deps, r);
    await sincronizar(deps, l); return json(deps, 200, { ok: true, pagamento_status: l.pagamento_status || null });
  }
  if (acao === "simular_devolucao") {
    // no modo de teste o Asaas deixa a devolução pendente até alguém concluir por este endereço
    if (!sandbox(deps.env)) return json(deps, 403, { erro: "so_no_teste" });
    if (!l.asaas_cobranca_id || l.pagamento_status !== "estorno_em_andamento") return json(deps, 409, { erro: "sem_devolucao" });
    const r = await deps.asaas("POST", `/sandbox/payment/${encodeURIComponent(l.asaas_cobranca_id)}/refund/confirm`, {});
    if (r.status !== 200) return erroAsaas(deps, r);
    await sincronizar(deps, l); return json(deps, 200, { ok: true, pagamento_status: l.pagamento_status || null });
  }
  if (acao === "gerar_pix") {
    // a equipe gera o Pix da consulta (ex.: marcada na agenda) para mostrar o QR ou mandar o copia e cola ao paciente
    return gerarPix(deps, l, b?.cpf);
  }
  if (acao === "link_pagamento") {
    // link da página da consulta para o paciente pagar (e, na teleconsulta, entrar no vídeo); um link anterior deixa de valer
    if (!(num(l.valor) > 0 && PAGAVEIS.includes(String(l.pagamento_status)))) return json(deps, 409, { erro: "sem_cobranca" });
    if (!ATIVAS.includes(l.status) || passou(l, deps)) return json(deps, 409, { erro: "consulta_indisponivel" });
    const token = b64url(deps.aleatorio(24));
    await deps.atualizar(l.id, { token_hash: await sha256(token) });
    return json(deps, 200, { ok: true, token });
  }
  if (acao === "estornar") {
    // devolver dinheiro: só o mestre ou o profissional da própria consulta
    if (!(mestre || (q.papel === "profissional" && l.profissional_id === q.id))) return json(deps, 403, { erro: "sem_permissao" });
    if (!["pago", "devolver", "estorno_negado"].includes(String(l.pagamento_status)) || !l.asaas_cobranca_id) return json(deps, 409, { erro: "nada_a_devolver" });
    if (!deps.env.ASAAS_API_KEY) return json(deps, 503, { erro: "pagamento_indisponivel" });
    const motivo = String(b?.motivo || "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 200);
    const r = await deps.asaas("POST", `/payments/${encodeURIComponent(l.asaas_cobranca_id)}/refund`, { description: motivo || "Devolução da consulta" });
    if (r.status !== 200) return erroAsaas(deps, r);
    const p = { pagamento_status: r.json?.status === "REFUNDED" ? "estornado" : "estorno_em_andamento", estorno_pedido_em: new Date(deps.agora()).toISOString(),
      estorno_motivo: motivo || null, estorno_por: q.id, ...(r.json?.status === "REFUNDED" ? { estornado_em: new Date(deps.agora()).toISOString(), valor_estornado: num(r.json?.value) || null } : {}) };
    await deps.atualizar(l.id, p);
    return json(deps, 200, { ok: true, pagamento_status: p.pagamento_status });
  }
  return json(deps, 400, { erro: "acao_invalida" });
}

export async function handle(req: Request, deps: Deps): Promise<Response> {
  if (req.method === "OPTIONS") return json(deps, 200, { ok: true });
  if (req.method !== "POST") return json(deps, 405, { erro: "metodo" });
  if (new URL(req.url).pathname.replace(/\/$/, "").endsWith("/webhook")) return webhook(req, deps);
  const tam = Number(req.headers.get("content-length") || 0); if (tam > 20000) return json(deps, 413, { erro: "grande_demais" });
  let b: any; try { b = await req.json(); } catch { return json(deps, 400, { erro: "json_invalido" }); }
  const acao = String(b?.acao || "");
  if (acao === "pix" || acao === "verificar") {
    const token = String(b?.token || "");
    if (token.length < 20 || token.length > 100) return json(deps, 404, { erro: "nao_encontrada" });
    const l = await deps.porHash(await sha256(token));
    if (!l) return json(deps, 404, { erro: "nao_encontrada" });
    if (acao === "pix") return gerarPix(deps, l, b?.cpf);
    const r = await sincronizar(deps, l);
    return json(deps, 200, { ok: true, pagamento: l.pagamento_status || null, pago: ["pago", "pago_no_local"].includes(String(l.pagamento_status)), mudou: r.mudou });
  }
  if (["estornar", "sincronizar", "simular_pagamento", "simular_devolucao", "gerar_pix", "link_pagamento", "saldo", "configuracao"].includes(acao)) return equipe(deps, req, acao, b);
  return json(deps, 400, { erro: "acao_invalida" });
}

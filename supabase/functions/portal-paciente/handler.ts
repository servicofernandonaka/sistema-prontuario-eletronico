// Função "portal-paciente": o portal do paciente (portal.html), sem login do Supabase.
// O paciente entra com um CONVITE de uso único (enviado pelo médico) + data de nascimento + 4 últimos dígitos do CPF.
// Depois disso o aparelho recebe uma SESSÃO (token aleatório; só o hash fica no banco) que vale 90 dias e é renovada a cada uso.
// Ações (POST JSON):
//   entrar   {convite, nascimento, cpf4}            → {sessao}             (convite enviado pelo médico no WhatsApp)
//   codigo_pedir  {cpf, nascimento}                 → envia um código de 6 dígitos ao e-mail do cadastro
//   codigo_entrar {cpf, nascimento, codigo}         → {sessao}             (entrada pela página aberta)
//   agenda_link   {}                                → profissionais com agendamento online ligado (página de entrada: "Com quem?")
//   horarios/marcar aceitam {slug} para escolher o profissional (a clínica pode ter vários)
//   inicio   {sessao}                               → nome, consultas, documentos, acessos, agendamento
//   consulta {sessao, id, op: confirmar|cancelar}   → confirma ou cancela uma consulta DELE
//   preconsulta {sessao, id, respostas, aceite}     → envia a pré-consulta de uma consulta DELE
//   horarios {sessao, de?, ate?}  |  marcar {sessao, data, hora, motivo?, modalidade?} (valor e Pix como no link de agendamento)
//   pagar    {sessao, id}                           → link novo da página da consulta (Pix e, na teleconsulta, o vídeo)
//   documento {sessao, id}                          → link temporário (60 s) para baixar um documento DELE
//   sair     {sessao}                               → desconecta este aparelho
//   informe  {sessao, ano}                          → informe de pagamentos do ano (recibos), um por profissional
//   receita  {sessao, profissional_id, medicamentos, observacao?} → pede renovação de receita
//   espera_entrar {sessao, profissional_id?, preferencia?} | espera_sair {sessao, id} → lista de espera
//   medidas  {sessao}                               → medidas de casa dos últimos 120 dias (pressão, glicemia, peso)
//   medida   {sessao, tipo, ...valores, medido_em?, observacao?} → registra uma medida; devolve orientação se estiver fora do normal
//   conciliacao {sessao}                            → remédios de uso contínuo prescritos no último ano + próxima consulta
//   conciliacao_enviar {sessao, itens, outros?, observacao?, agenda_id?} → paciente conta como está tomando
//   exame_enviar  {sessao, id, tipo?, nome, conteudo} → pré-consulta: envia um exame (PDF ou foto, até 5 MB) de uma consulta DELE ainda por vir;
//                                                    vai para pep_anexos (origem 'portal'), na ficha, onde só os profissionais veem
//   exame_remover {sessao, exame_id}                → tira um exame que ELE enviou, enquanto a consulta não passou
// Toda ação do paciente fica registrada em pep_portal_log (data, ação, resumo) para o médico ver na ficha.
import { normalizarCfg, horariosDoDia, agoraSP, sha256, normalizarPreconsulta, modalidades } from "../agenda-publica/handler.ts";

export type Paciente = { id: string; nome: string | null; data_nascimento: string | null; cpf: string | null; telefone: string | null };
export type Convite = { id: string; owner_id: string; paciente_id: string; expira_em: string; usado_em: string | null; tentativas: number; bloqueado: boolean };
export type Sessao = { id: string; owner_id: string; paciente_id: string; expira_em: string; ultimo_uso: string; revogada: boolean };
export type Consulta = { id: string; profissional_id: string | null; paciente_id: string | null; data: string; hora: string | null; duracao_min: number | null;
  status: string; tipo: string | null; preconsulta_em: string | null;
  modalidade?: string | null; valor?: number | string | null; pagamento_status?: string | null };
export type Recibo = { id: string; profissional_id: string; numero: number; data: string; valor: number | string; referente: string; forma_pagamento: string | null;
  paciente_nome: string; paciente_cpf: string | null; pagador_nome: string | null; pagador_cpf: string | null; prof_nome: string; prof_cpf: string; prof_crm: string | null; prof_uf_crm: string | null; cancelado: boolean };
export type PacienteBusca = { id: string; nome: string | null; cpf: string | null; email: string | null; owner: string | null };
export type Codigo = { id: string; expira_em: string; usado_em: string | null; tentativas: number; codigo_hash: string };
export type Medida = { id: string; tipo: string; sistolica: number | null; diastolica: number | null; fc: number | null; glicemia: number | null;
  momento: string | null; peso_kg: number | string | null; medido_em: string; observacao: string | null; alerta: string | null; criado_em: string };
export type ItemPrescrito = { medicamento: string | null; concentracao: string | null; dose: string | null; frequencia: string | null; data: string | null };
export type Deps = {
  env: { ALLOWED_ORIGIN?: string };
  agora: () => number;
  aleatorio: (n: number) => Uint8Array;
  convitePorHash: (h: string) => Promise<Convite | null>;
  atualizarConvite: (id: string, patch: Record<string, unknown>) => Promise<void>;
  paciente: (id: string) => Promise<Paciente | null>;
  criarSessao: (row: Record<string, unknown>) => Promise<string>;               // devolve o id
  sessaoPorHash: (h: string) => Promise<Sessao | null>;
  atualizarSessao: (id: string, patch: Record<string, unknown>) => Promise<void>;
  registrar: (row: { owner_id: string; paciente_id: string; sessao_id: string | null; acao: string; detalhe?: string | null }) => Promise<void>;
  ultimoLog: (sessao: string, acao: string) => Promise<string | null>;          // data do último registro desta ação nesta sessão
  consultas: (paciente: string) => Promise<Consulta[]>;
  atualizarConsulta: (id: string, patch: Record<string, unknown>) => Promise<void>;
  documentos: (paciente: string) => Promise<{ id: string; titulo: string; criado_em: string; baixado_em: string | null; storage_path: string; nome_arquivo: string; owner_id?: string | null }[]>;
  marcarBaixado: (id: string) => Promise<void>;
  urlAssinada: (path: string, nome: string) => Promise<string | null>;
  acessos: (paciente: string) => Promise<{ em: string; acao: string; detalhe: string | null }[]>;
  agendasAtivas: () => Promise<{ owner_id: string; slug: string; config: unknown }[]>;   // agendamentos online ligados (um por profissional)
  nomesProfissionais: (ids: string[]) => Promise<Record<string, string>>;              // nome do profissional (Dados para impressão)
  ocupados: (owner: string, de: string, ate: string) => Promise<{ data: string; hora: string | null; duracao_min: number | null }[]>;
  inserirConsulta: (row: Record<string, unknown>) => Promise<{ ok: true } | { ok: false; conflito: boolean }>;
  // informe anual, renovação de receita e lista de espera
  recibosDoPaciente: (paciente: string, ano?: number) => Promise<Recibo[]>;
  profissionaisClinica: () => Promise<{ id: string; nome: string }[]>;
  pedidosReceita: (paciente: string) => Promise<{ id: string; profissional_id: string | null; medicamentos: string; status: string; resposta: string | null; criado_em: string }[]>;
  inserirPedidoReceita: (row: Record<string, unknown>) => Promise<void>;
  esperaDoPaciente: (paciente: string) => Promise<{ id: string; profissional_id: string | null; preferencia: string | null; status: string; criado_em: string }[]>;
  inserirEspera: (row: Record<string, unknown>) => Promise<void>;
  atualizarEspera: (id: string, patch: Record<string, unknown>) => Promise<void>;
  // entrada pela página aberta
  pacientesPorNascimento: (nasc: string) => Promise<PacienteBusca[]>;
  ownerPadrao: () => Promise<string | null>;                                 // a quem atribuir o registro de acesso (o mestre da clínica)
  contarCodigos: (paciente: string, desde: string) => Promise<number>;
  salvarCodigo: (row: Record<string, unknown>) => Promise<void>;
  ultimoCodigo: (paciente: string) => Promise<Codigo | null>;
  atualizarCodigo: (id: string, patch: Record<string, unknown>) => Promise<void>;
  enviarEmail: (para: string, assunto: string, texto: string) => Promise<"ok" | "nao_configurado" | "falhou">;
  // telemonitoramento e conferência de remédios
  medidasDoPaciente: (paciente: string, desde: string) => Promise<Medida[]>;   // por medido_em, mais recentes primeiro
  contarMedidas: (paciente: string, desdeCriado: string) => Promise<number>;
  inserirMedida: (row: Record<string, unknown>) => Promise<void>;
  remediosContinuos: (paciente: string, desde: string) => Promise<ItemPrescrito[]>;
  conciliacoesDoPaciente: (paciente: string) => Promise<{ id: string; criado_em: string; agenda_id: string | null }[]>;
  inserirConciliacao: (row: Record<string, unknown>) => Promise<void>;
  // pré-consulta: exames enviados pelo paciente (pep_anexos com origem 'portal'); falha se a migração ainda não rodou
  examesDoPaciente: (paciente: string) => Promise<ExameEnviado[]>;
  inserirAnexo: (row: Record<string, unknown>) => Promise<string>;                 // devolve o id
  removerAnexo: (id: string, paciente: string) => Promise<boolean>;                // só apaga se for do paciente e veio do portal
};
export type ExameEnviado = { id: string; agenda_id: string | null; nome_arquivo: string; tipo: string; criado_em: string };
export const TIPOS_EXAME: Record<string, string> = { exame_lab: "Exame de laboratório", laudo: "Exame de imagem ou laudo", documento: "Receita ou outro documento" };
export const MAX_EXAME_BYTES = 5 * 1024 * 1024, MAX_EXAMES_CONSULTA = 10;
// confere o arquivo pelo conteúdo (não só pelo nome): PDF, JPEG, PNG ou WebP em data URL base64
export function lerArquivo(conteudo: unknown): { mime: string; bytes: number } | { erro: string } {
  const m = /^data:(application\/pdf|image\/jpeg|image\/png|image\/webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(conteudo || ""));
  if (!m) return { erro: "tipo_de_arquivo" };
  const b64 = m[2], bytes = Math.floor(b64.length * 3 / 4) - (b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0);
  if (bytes > MAX_EXAME_BYTES) return { erro: "arquivo_grande" };
  if (bytes < 64) return { erro: "arquivo_vazio" };
  let ini = ""; try { ini = atob(b64.slice(0, 24)); } catch { return { erro: "tipo_de_arquivo" }; }
  const c = (i: number) => ini.charCodeAt(i);
  const ok = m[1] === "application/pdf" ? ini.startsWith("%PDF-")
    : m[1] === "image/jpeg" ? c(0) === 0xff && c(1) === 0xd8 && c(2) === 0xff
    : m[1] === "image/png" ? ini.startsWith("\x89PNG")
    : ini.startsWith("RIFF") && ini.slice(8, 12) === "WEBP";
  return ok ? { mime: m[1], bytes } : { erro: "tipo_de_arquivo" };
}
const EXT: Record<string, string> = { "application/pdf": ".pdf", "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp" };
export function nomeArquivo(nome: unknown, mime: string): string {
  let n = String(nome || "").split(/[\\/]/).pop()!.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "").replace(/\s+/g, " ").trim().slice(0, 90);
  if (!n) n = mime === "application/pdf" ? "exame" : "foto do exame";
  const ext = EXT[mime] || ""; if (!n.toLowerCase().endsWith(ext) && !(mime === "image/jpeg" && /\.jpeg$/i.test(n))) n = n.replace(/\.[a-z0-9]{1,5}$/i, "") + ext;
  return n;
}

const ATIVAS = ["solicitada", "marcada", "confirmada"];
const PAGAVEIS = ["aguardando", "opcional", "vencido"];
const DIA = 86400_000, SESSAO_DIAS = 90, MAX_TENTATIVAS = 5;
const b64url = (u: Uint8Array) => btoa(String.fromCharCode(...u)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const cors = (d: Deps) => ({ "Access-Control-Allow-Origin": d.env.ALLOWED_ORIGIN || "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin", "Cache-Control": "no-store" });
const json = (d: Deps, status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors(d), "Content-Type": "application/json" } });
const digitos = (v: unknown) => String(v ?? "").replace(/\D/g, "");
const isoData = (s: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(s)) && !isNaN(Date.parse(String(s) + "T12:00:00Z")) ? String(s) : null;
const hhmm = (s: unknown) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(s ?? "")); if (!m) return null; const h = +m[1], mi = +m[2]; return h < 24 && mi < 60 ? h * 60 + mi : null; };
const fmt = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
const somaDias = (iso: string, n: number) => new Date(Date.parse(iso + "T12:00:00Z") + n * DIA).toISOString().slice(0, 10);
const absMin = (iso: string, min: number) => Date.parse(iso + "T00:00:00Z") / 60000 + min;
const primeiroNome = (n: string | null) => String(n || "").trim().split(/\s+/)[0] || "";
const dataBR = (iso: string) => iso.slice(8, 10) + "/" + iso.slice(5, 7);
// resumo do aparelho a partir do User-Agent (sem guardar o texto inteiro)
export function resumoAparelho(ua: string | null): string {
  const u = String(ua || "");
  const so = /iPhone|iPad/.test(u) ? "iPhone/iPad" : /Android/.test(u) ? "Android" : /Windows/.test(u) ? "Windows" : /Mac OS X/.test(u) ? "Mac" : /Linux/.test(u) ? "Linux" : "aparelho";
  const nav = /EdgA?\//.test(u) ? "Edge" : /SamsungBrowser/.test(u) ? "Samsung Internet" : /Firefox|FxiOS/.test(u) ? "Firefox" : /Chrome|CriOS/.test(u) ? "Chrome" : /Safari/.test(u) ? "Safari" : "navegador";
  return so + " · " + nav;
}

export const mascararEmail = (e: string) => { const [u, dom] = String(e).split("@"); if (!dom) return "***"; return (u.length <= 2 ? u[0] + "*" : u.slice(0, 2) + "*".repeat(Math.min(6, u.length - 2))) + "@" + dom; };
const emailOK = (e: unknown) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(e || "").trim());
// acha o paciente pelo CPF completo + data de nascimento (os dois precisam bater)
async function acharPaciente(d: Deps, cpf: unknown, nasc: unknown): Promise<PacienteBusca | null | "duplicado"> {
  const c = digitos(cpf), n = isoData(nasc);
  if (c.length !== 11 || !n) return null;
  const achados = (await d.pacientesPorNascimento(n)).filter((p) => digitos(p.cpf) === c);
  if (achados.length > 1) return "duplicado";
  return achados[0] || null;
}

// agendamentos online ligados, já normalizados, em ordem de nome
async function agendas(d: Deps) {
  return (await d.agendasAtivas()).map((a) => ({ owner: a.owner_id, slug: a.slug, cfg: normalizarCfg(a.config) }))
    .filter((a) => a.cfg.ativo).sort((x, y) => x.cfg.nome_publico.localeCompare(y.cfg.nome_publico, "pt-BR"));
}

// informe, receitas e lista de espera no início (cada parte falha sozinha se a tabela ainda não existir)
async function extrasInicio(d: Deps, pac: string, nomes: Record<string, string>) {
  const seguro = async <T>(f: () => Promise<T>, padrao: T) => { try { return await f(); } catch { return padrao; } };
  const profs = await seguro(() => d.profissionaisClinica(), [] as { id: string; nome: string }[]);
  const nomeDe = (id: string | null) => (id && (profs.find((x) => x.id === id)?.nome || nomes[id])) || "";
  const recs = await seguro(() => d.recibosDoPaciente(pac), [] as Recibo[]);
  const anos = [...new Set(recs.filter((r) => !r.cancelado).map((r) => +String(r.data).slice(0, 4)))].sort((a, b) => b - a);
  const pedidos = (await seguro(() => d.pedidosReceita(pac), [] as any[])).slice(0, 10)
    .map((x) => ({ id: x.id, criado_em: x.criado_em, medicamentos: x.medicamentos, status: x.status, resposta: x.resposta, medico: nomeDe(x.profissional_id) }));
  const espera = (await seguro(() => d.esperaDoPaciente(pac), [] as any[])).filter((x) => x.status === "aguardando")
    .map((x) => ({ id: x.id, criado_em: x.criado_em, preferencia: x.preferencia, medico: nomeDe(x.profissional_id) || "qualquer profissional" }));
  return { recibos_anos: anos, pedidos_receita: pedidos, espera, profissionais: profs };
}

// ---------- telemonitoramento: confere a medida e diz ao paciente o que fazer ----------
const MOMENTOS = ["jejum", "antes_refeicao", "apos_refeicao", "ao_deitar", "outro"];
const inteiro = (v: unknown, min: number, max: number) => { if (v === null || v === undefined || v === "") return null; const n = Number(String(v).replace(",", "."));
  return Number.isFinite(n) && Math.round(n) === n && n >= min && n <= max ? n : NaN; };
export type Avaliacao = { erro?: string; row?: Record<string, unknown>; alerta: string | null; nivel: "ok" | "atencao" | "urgente"; mensagem: string };
// "alerta" vai para a equipe (fica em Pedidos até alguém marcar visto); "mensagem" aparece para o paciente na hora.
export function avaliarMedida(b: any, pesoAnterior?: { peso_kg: number; medido_em: string } | null): Avaliacao {
  const tipo = String(b?.tipo || ""), vazio: Avaliacao = { alerta: null, nivel: "ok", mensagem: "" };
  if (tipo === "pa") {
    const si = inteiro(b?.sistolica, 60, 260), di = inteiro(b?.diastolica, 30, 160), fc = inteiro(b?.fc, 30, 220);
    if (si === null || di === null || Number.isNaN(si) || Number.isNaN(di) || di >= si) return { ...vazio, erro: "pa_invalida" };
    if (Number.isNaN(fc)) return { ...vazio, erro: "fc_invalida" };
    const row = { tipo, sistolica: si, diastolica: di, fc };
    if (si >= 180 || di >= 110) return { row, nivel: "urgente", alerta: "Pressão muito alta (180/110 ou mais)",
      mensagem: "Sua pressão está muito alta. Fique sentado(a) em repouso e meça de novo em 5 minutos. Se continuar alta, ou se tiver dor no peito, falta de ar, fraqueza ou formigamento de um lado do corpo, dificuldade para falar, dor de cabeça muito forte ou visão embaçada, procure um pronto-socorro agora ou ligue 192 (SAMU). A equipe também vai ver esta medida." };
    if (si < 90) return { row, nivel: "atencao", alerta: "Pressão baixa (máxima abaixo de 90)",
      mensagem: "Sua pressão está baixa. Se sentir tontura, fraqueza ou desmaio, deite-se, levante as pernas e procure atendimento. A equipe vai ver esta medida." };
    if (si >= 140 || di >= 90) return { row, alerta: null, nivel: "atencao", mensagem: "Está acima de 14 por 9. Continue tomando seus remédios e medindo; a equipe acompanha pelo seu registro." };
    return { row, ...vazio, mensagem: "Medida registrada." };
  }
  if (tipo === "glicemia") {
    const g = inteiro(b?.glicemia, 20, 600);
    if (g === null || Number.isNaN(g)) return { ...vazio, erro: "glicemia_invalida" };
    const momento = MOMENTOS.includes(String(b?.momento)) ? String(b.momento) : "outro";
    const row = { tipo, glicemia: g, momento };
    if (g < 70) return { row, nivel: "urgente", alerta: "Glicemia baixa (menos de 70)",
      mensagem: "Sua glicemia está baixa. Coma ou beba agora algo com açúcar (meio copo de suco ou refrigerante comum, ou 1 colher de sopa de açúcar na água) e meça de novo em 15 minutos. Se a pessoa ficar confusa, muito sonolenta ou desmaiar, ligue 192 (SAMU) e não dê nada pela boca." };
    if (g > 300) return { row, nivel: "urgente", alerta: "Glicemia muito alta (mais de 300)",
      mensagem: "Sua glicemia está muito alta. Beba água, não deixe de tomar seus remédios e meça de novo em 1 a 2 horas. Se tiver vômitos, muita sede com fraqueza, sonolência ou falta de ar, procure um pronto-socorro. A equipe vai ver esta medida." };
    if (g > 180 || (momento === "jejum" && g >= 130)) return { row, alerta: null, nivel: "atencao", mensagem: "Está acima do esperado. Continue medindo; a equipe acompanha pelo seu registro." };
    return { row, ...vazio, mensagem: "Medida registrada." };
  }
  if (tipo === "peso") {
    const n = Number(String(b?.peso_kg ?? "").replace(",", "."));
    if (!Number.isFinite(n) || n < 20 || n > 300) return { ...vazio, erro: "peso_invalido" };
    const peso = Math.round(n * 10) / 10, row = { tipo, peso_kg: peso };
    if (pesoAnterior && peso - pesoAnterior.peso_kg >= 2) return { row, nivel: "atencao", alerta: "Ganho de " + String(Math.round((peso - pesoAnterior.peso_kg) * 10) / 10).replace(".", ",") + " kg em até 7 dias",
      mensagem: "Você ganhou 2 kg ou mais em poucos dias. Se tiver inchaço nas pernas ou falta de ar, procure atendimento. A equipe vai ver esta medida." };
    return { row, ...vazio, mensagem: "Peso registrado." };
  }
  return { ...vazio, erro: "tipo_invalido" };
}
// remédios de uso contínuo: um por nome + concentração, o mais recente
const chaveRemedio = (x: ItemPrescrito) => (String(x.medicamento || "") + "|" + String(x.concentracao || "")).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
export function listaRemedios(itens: ItemPrescrito[]) {
  const m = new Map<string, ItemPrescrito>();
  [...itens].filter((x) => String(x.medicamento || "").trim()).sort((a, z) => String(z.data || "").localeCompare(String(a.data || "")))
    .forEach((x) => { const k = chaveRemedio(x); if (!m.has(k)) m.set(k, x); });
  return [...m.values()].map((x) => ({ nome: [x.medicamento, x.concentracao].filter(Boolean).join(" ").replace(/\s+/g, " ").trim().slice(0, 120),
    como: [x.dose, x.frequencia].filter(Boolean).join(", ").replace(/\s+/g, " ").trim().slice(0, 160) })).sort((a, z) => a.nome.localeCompare(z.nome, "pt-BR")).slice(0, 40);
}
const STATUS_CONC = ["igual", "diferente", "parou", "nao_tem"];
const limpo = (v: unknown, n: number) => String(v ?? "").replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);

export async function handle(req: Request, d: Deps): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(d) });
  if (req.method !== "POST") return json(d, 405, { erro: "metodo_nao_permitido" });
  let b: any; try { b = await req.json(); } catch { return json(d, 400, { erro: "json_invalido" }); }
  const acao = String(b?.acao || ""), agoraMs = d.agora(), agora = agoraSP(agoraMs), agoraISO = new Date(agoraMs).toISOString();

  // ---------- entrar com o convite ----------
  if (acao === "entrar") {
    const conv = String(b?.convite || "");
    if (!/^[A-Za-z0-9_-]{20,80}$/.test(conv)) return json(d, 404, { erro: "convite_invalido" });
    const c = await d.convitePorHash(await sha256(conv));
    if (!c || c.bloqueado || c.usado_em || Date.parse(c.expira_em) < agoraMs) return json(d, 404, { erro: "convite_invalido" });
    const p = await d.paciente(c.paciente_id);
    const nasc = isoData(b?.nascimento), cpf4 = digitos(b?.cpf4);
    const okNasc = !!p?.data_nascimento && !!nasc && String(p.data_nascimento).slice(0, 10) === nasc;
    const cpfP = digitos(p?.cpf);
    const okCpf = cpfP.length >= 4 && cpf4.length === 4 && cpfP.slice(-4) === cpf4;
    if (!p || !okNasc || !okCpf) {
      const t = c.tentativas + 1, bloq = t >= MAX_TENTATIVAS;
      await d.atualizarConvite(c.id, { tentativas: t, bloqueado: bloq });
      if (p) await d.registrar({ owner_id: c.owner_id, paciente_id: c.paciente_id, sessao_id: null, acao: bloq ? "convite bloqueado" : "tentativa de entrada com dados errados" });
      return json(d, bloq ? 423 : 401, { erro: bloq ? "convite_bloqueado" : "dados_nao_conferem", restantes: Math.max(0, MAX_TENTATIVAS - t) });
    }
    const token = b64url(d.aleatorio(32));
    const aparelho = resumoAparelho(req.headers.get("user-agent"));
    const sid = await d.criarSessao({ owner_id: c.owner_id, paciente_id: c.paciente_id, token_hash: await sha256(token), aparelho,
      criado_em: agoraISO, ultimo_uso: agoraISO, expira_em: new Date(agoraMs + SESSAO_DIAS * DIA).toISOString() });
    await d.atualizarConvite(c.id, { usado_em: agoraISO });
    await d.registrar({ owner_id: c.owner_id, paciente_id: c.paciente_id, sessao_id: sid, acao: "conectou um aparelho", detalhe: aparelho });
    return json(d, 200, { ok: true, sessao: token, nome: primeiroNome(p.nome) });
  }

  // ---------- página de entrada: qual é o link de agendamento ----------
  if (acao === "agenda_link") {
    const ag = (await agendas(d)).map((a) => ({ slug: a.slug, medico: a.cfg.nome_publico, mensagem: a.cfg.mensagem }));
    return json(d, 200, { ok: true, slug: ag.length === 1 ? ag[0].slug : null, agendas: ag });
  }

  // ---------- entrada pela página aberta: código por e-mail ----------
  if (acao === "codigo_pedir" || acao === "codigo_entrar") {
    const p = await acharPaciente(d, b?.cpf, b?.nascimento);
    if (p === "duplicado") return json(d, 409, { erro: "cadastro_duplicado" });
    if (!p) return json(d, 404, { erro: "nao_encontrado" });
    const owner = p.owner || await d.ownerPadrao();
    if (!owner) return json(d, 503, { erro: "portal_indisponivel" });
    if (acao === "codigo_pedir") {
      if (!emailOK(p.email)) return json(d, 422, { erro: "sem_email" });
      if ((await d.contarCodigos(p.id, new Date(agoraMs - 3600_000).toISOString())) >= 3) return json(d, 429, { erro: "muitos_codigos" });
      const n = d.aleatorio(4); const codigo = String(((n[0] << 24 >>> 0) + (n[1] << 16) + (n[2] << 8) + n[3]) % 1000000).padStart(6, "0");
      await d.salvarCodigo({ owner_id: owner, paciente_id: p.id, codigo_hash: await sha256(p.id + ":" + codigo), criado_em: agoraISO, expira_em: new Date(agoraMs + 10 * 60_000).toISOString() });
      const r = await d.enviarEmail(String(p.email).trim(), "Seu código de acesso: " + codigo,
        "Olá, " + primeiroNome(p.nome) + ".\n\nSeu código para entrar no Portal do Paciente é:\n\n    " + codigo + "\n\nEle vale por 10 minutos. Se não foi você que pediu, ignore esta mensagem: ninguém entra sem este código.\n\nPEP Clínico");
      if (r !== "ok") return json(d, 503, { erro: r === "nao_configurado" ? "email_nao_configurado" : "email_falhou" });
      await d.registrar({ owner_id: owner, paciente_id: p.id, sessao_id: null, acao: "pediu código de acesso por e-mail" });
      return json(d, 200, { ok: true, email: mascararEmail(String(p.email).trim()) });
    }
    // codigo_entrar
    const cod = digitos(b?.codigo);
    const c = await d.ultimoCodigo(p.id);
    if (!c || c.usado_em || Date.parse(c.expira_em) < agoraMs || c.tentativas >= MAX_TENTATIVAS) return json(d, 401, { erro: "codigo_expirado" });
    if (cod.length !== 6 || (await sha256(p.id + ":" + cod)) !== c.codigo_hash) {
      const t = c.tentativas + 1;
      await d.atualizarCodigo(c.id, { tentativas: t });
      if (t >= MAX_TENTATIVAS) await d.registrar({ owner_id: owner, paciente_id: p.id, sessao_id: null, acao: "código bloqueado por tentativas erradas" });
      return json(d, 401, { erro: "codigo_errado", restantes: Math.max(0, MAX_TENTATIVAS - t) });
    }
    await d.atualizarCodigo(c.id, { usado_em: agoraISO });
    const token = b64url(d.aleatorio(32)), aparelho = resumoAparelho(req.headers.get("user-agent"));
    const sid = await d.criarSessao({ owner_id: owner, paciente_id: p.id, token_hash: await sha256(token), aparelho,
      criado_em: agoraISO, ultimo_uso: agoraISO, expira_em: new Date(agoraMs + SESSAO_DIAS * DIA).toISOString() });
    await d.registrar({ owner_id: owner, paciente_id: p.id, sessao_id: sid, acao: "conectou um aparelho (código por e-mail)", detalhe: aparelho });
    return json(d, 200, { ok: true, sessao: token, nome: primeiroNome(p.nome) });
  }

  // ---------- daqui para baixo: precisa de sessão válida ----------
  const tok = String(b?.sessao || "");
  if (!/^[A-Za-z0-9_-]{30,80}$/.test(tok)) return json(d, 401, { erro: "sessao_invalida" });
  const s = await d.sessaoPorHash(await sha256(tok));
  if (!s || s.revogada || Date.parse(s.expira_em) < agoraMs) return json(d, 401, { erro: "sessao_invalida" });
  // renova a validade no máximo 1 vez por hora (evita escrever no banco a cada clique)
  if (agoraMs - Date.parse(s.ultimo_uso) > 3600_000) await d.atualizarSessao(s.id, { ultimo_uso: agoraISO, expira_em: new Date(agoraMs + SESSAO_DIAS * DIA).toISOString() });
  const log = (a: string, det?: string | null) => d.registrar({ owner_id: s.owner_id, paciente_id: s.paciente_id, sessao_id: s.id, acao: a, detalhe: det ?? null });
  const p = await d.paciente(s.paciente_id);
  if (!p) return json(d, 401, { erro: "sessao_invalida" });
  // portal da clínica: todas as consultas do paciente, com qualquer profissional
  const minhas = async () => await d.consultas(p.id);
  const ags = await agendas(d);
  let nomes: Record<string, string> = {};
  const nomear = async (ids: (string | null | undefined)[]) => {
    const faltam = [...new Set(ids.filter((x): x is string => !!x && !nomes[x]))];
    ags.forEach((a) => { if (a.cfg.nome_publico) nomes[a.owner] = a.cfg.nome_publico; });
    const resto = faltam.filter((x) => !nomes[x]); if (resto.length) nomes = { ...nomes, ...(await d.nomesProfissionais(resto)) };
  };
  const passou = (x: Consulta) => absMin(x.data, hhmm(x.hora) ?? 0) + (x.duracao_min || 30) < absMin(agora.data, agora.min);
  const vistaConsulta = (x: Consulta) => ({ id: x.id, data: x.data, hora: x.hora ? String(x.hora).slice(0, 5) : null, duracao_min: x.duracao_min || 30,
    status: x.status, tipo: x.tipo, preconsulta: !!x.preconsulta_em, passada: passou(x), medico: (x.profissional_id && nomes[x.profissional_id]) || "",
    modalidade: x.modalidade || "presencial", valor: Number(x.valor) > 0 ? Number(x.valor) : null, pagamento: x.pagamento_status || null,
    pode_pagar: Number(x.valor) > 0 && PAGAVEIS.includes(String(x.pagamento_status)) && ["marcada", "confirmada"].includes(x.status) && !passou(x),
    pode_abrir: (x.modalidade === "teleconsulta" || (Number(x.valor) > 0 && PAGAVEIS.includes(String(x.pagamento_status)))) && ["marcada", "confirmada"].includes(x.status) && !passou(x) });

  if (acao === "sair") { await d.atualizarSessao(s.id, { revogada: true }); await log("desconectou este aparelho"); return json(d, 200, { ok: true }); }

  if (acao === "inicio") {
    const ult = await d.ultimoLog(s.id, "abriu o portal");
    if (!ult || agoraMs - Date.parse(ult) > 30 * 60_000) await log("abriu o portal");
    const cs = (await minhas()).sort((a, z) => (a.data + (a.hora || "")).localeCompare(z.data + (z.hora || "")));
    const prox = cs.filter((x) => !passou(x) && ATIVAS.includes(x.status));
    const ant = cs.filter((x) => passou(x) || !ATIVAS.includes(x.status)).reverse().slice(0, 15);
    const docsRaw = await d.documentos(p.id);
    await nomear([...cs.map((x) => x.profissional_id), ...docsRaw.map((x) => x.owner_id)]);
    const docs = docsRaw.map((x) => ({ id: x.id, titulo: x.titulo, criado_em: x.criado_em, baixado: !!x.baixado_em, medico: (x.owner_id && nomes[x.owner_id]) || "" }));
    const uma = ags.length === 1 ? ags[0].cfg : null;
    let exs: ExameEnviado[] | null = null; try { exs = await d.examesDoPaciente(p.id); } catch { exs = null; }   // null = ainda não ligado no banco
    const comExames = (v: ReturnType<typeof vistaConsulta>) => exs ? { ...v, exames: exs.filter((e) => e.agenda_id === v.id)
      .map((e) => ({ id: e.id, nome: e.nome_arquivo, tipo: e.tipo, criado_em: e.criado_em })) } : v;
    return json(d, 200, { ok: true, nome: primeiroNome(p.nome), exames_ok: !!exs, medico: uma?.nome_publico || "", agendamento: ags.length > 0,
      agendas: ags.map((a) => ({ slug: a.slug, medico: a.cfg.nome_publico, modo: a.cfg.modo, duracao_min: a.cfg.duracao_min, modalidades: modalidades(a.cfg) })),
      modo: uma?.modo || "aprovar", duracao_min: uma?.duracao_min || 30,
      proximas: prox.map(vistaConsulta).map(comExames), anteriores: ant.map(vistaConsulta), documentos: docs, acessos: (await d.acessos(p.id)).slice(0, 30),
      ...(await extrasInicio(d, p.id, nomes)) });
  }

  if (acao === "consulta" || acao === "preconsulta") {
    const x = (await minhas()).find((c) => c.id === String(b?.id || ""));
    if (!x) return json(d, 404, { erro: "consulta_nao_encontrada" });
    const ativa = ATIVAS.includes(x.status) && !passou(x);
    if (!ativa) return json(d, 409, { erro: "consulta_encerrada" });
    const quando = dataBR(x.data) + (x.hora ? " " + String(x.hora).slice(0, 5) : "");
    if (acao === "preconsulta") {
      if (b?.aceite !== true) return json(d, 400, { erro: "aceite_necessario" });
      const pc = normalizarPreconsulta(b?.respostas); if (!pc) return json(d, 400, { erro: "motivo_obrigatorio" });
      await d.atualizarConsulta(x.id, { preconsulta: pc, preconsulta_em: agoraISO }); x.preconsulta_em = agoraISO;
      await log("respondeu a pré-consulta", "consulta de " + quando);
    } else if (b?.op === "confirmar") {
      if (x.status !== "marcada") return json(d, 409, { erro: "nao_confirmavel" });
      await d.atualizarConsulta(x.id, { status: "confirmada", confirmado_em: agoraISO }); x.status = "confirmada";
      await log("confirmou a consulta", quando);
    } else if (b?.op === "cancelar") {
      await d.atualizarConsulta(x.id, { status: "cancelada" }); x.status = "cancelada";
      await log("cancelou a consulta", quando);
    } else return json(d, 400, { erro: "acao_invalida" });
    await nomear([x.profissional_id]);
    return json(d, 200, { ok: true, consulta: vistaConsulta(x) });
  }

  if (acao === "horarios" || acao === "marcar") {
    if (!ags.length) return json(d, 404, { erro: "agenda_indisponivel" });
    const slug = String(b?.slug || "");
    const ag = slug ? ags.find((a) => a.slug === slug) : (ags.length === 1 ? ags[0] : null);
    if (!ag) return json(d, slug ? 404 : 400, { erro: slug ? "agenda_indisponivel" : "escolha_profissional" });
    const cfg = ag.cfg, dono = ag.owner;
    if (acao === "horarios") {
      const de = isoData(b?.de) || agora.data; let ate = isoData(b?.ate) || somaDias(de, cfg.janela_dias);
      if (ate > somaDias(de, 31)) ate = somaDias(de, 31);
      const oc = await d.ocupados(dono, de, ate); const dias: Record<string, string[]> = {};
      for (let x = de; x <= ate; x = somaDias(x, 1)) { const h = horariosDoDia(cfg, x, oc, agora); if (h.length) dias[x] = h; }
      return json(d, 200, { ok: true, dias });
    }
    const data = isoData(b?.data), hora = hhmm(b?.hora);
    if (!data || hora == null) return json(d, 400, { erro: "horario_invalido" });
    if ((await minhas()).filter((x) => ATIVAS.includes(x.status) && !passou(x)).length >= 2) return json(d, 429, { erro: "limite_consultas" });
    const oc = await d.ocupados(dono, data, data);
    if (!horariosDoDia(cfg, data, oc, agora).includes(fmt(hora))) return json(d, 409, { erro: "horario_indisponivel" });
    const motivo = String(b?.motivo || "").replace(/\s+/g, " ").trim().slice(0, 200);
    const status = cfg.modo === "confirmar" ? "marcada" : "solicitada";
    // mesma regra do link de agendamento: valor e Pix vêm de "Tipos de consulta e valores"
    const mods = modalidades(cfg); const mod = mods.find((m) => m.tipo === (b?.modalidade || "presencial")) || (b?.modalidade ? null : mods[0]);
    if (!mod) return json(d, 400, { erro: "modalidade_invalida" });
    const token = mod.pix !== "nao" ? b64url(d.aleatorio(24)) : null;
    const r = await d.inserirConsulta({ profissional_id: dono, paciente_id: p.id, nome: null, telefone: p.telefone, data, hora: fmt(hora),
      duracao_min: cfg.duracao_min, tipo: mod.tipo === "teleconsulta" ? "Teleconsulta (portal do paciente)" : "Consulta (portal do paciente)", status, origem: "portal", observacao: motivo || null,
      modalidade: mod.tipo, valor: mod.valor || null, pagamento_status: mod.pix === "obrigatorio" ? "aguardando" : mod.pix === "opcional" ? "opcional" : null,
      ...(token ? { token_hash: await sha256(token) } : {}) });
    if (!r.ok) return json(d, r.conflito ? 409 : 500, { erro: r.conflito ? "horario_indisponivel" : "falha_ao_gravar" });
    await log(status === "solicitada" ? "pediu uma consulta" : "marcou uma consulta", dataBR(data) + " " + fmt(hora) + (cfg.nome_publico ? " · " + cfg.nome_publico : "") + (mod.tipo === "teleconsulta" ? " · teleconsulta" : ""));
    return json(d, 200, { ok: true, status, data, hora: fmt(hora), medico: cfg.nome_publico, modalidade: mod.tipo, valor: mod.valor || null, pix: mod.pix, ...(token ? { token } : {}) });
  }

  if (acao === "pagar") {
    // abre a página da consulta (Pix e, na teleconsulta, a sala de vídeo) com um link novo; o link anterior deixa de valer
    const x = (await minhas()).find((c) => c.id === String(b?.id || ""));
    if (!x) return json(d, 404, { erro: "consulta_nao_encontrada" });
    if (!((Number(x.valor) > 0 && PAGAVEIS.includes(String(x.pagamento_status))) || x.modalidade === "teleconsulta")) return json(d, 409, { erro: "sem_cobranca" });
    if (!["marcada", "confirmada"].includes(x.status) || passou(x)) return json(d, 409, { erro: x.status === "solicitada" ? "aguardando_confirmacao" : "consulta_encerrada" });
    const token = b64url(d.aleatorio(24));
    await d.atualizarConsulta(x.id, { token_hash: await sha256(token) });
    await log("abriu o pagamento", "consulta de " + dataBR(x.data) + (x.hora ? " " + String(x.hora).slice(0, 5) : ""));
    return json(d, 200, { ok: true, token });
  }

  if (acao === "informe") {
    const ano = Math.round(Number(b?.ano));
    if (!(ano >= 2000 && ano <= +agora.data.slice(0, 4))) return json(d, 400, { erro: "ano_invalido" });
    const recs = (await d.recibosDoPaciente(p.id, ano)).filter((r) => !r.cancelado && String(r.data).startsWith(String(ano)))
      .sort((a, z) => (a.data + String(a.numero).padStart(6, "0")).localeCompare(z.data + String(z.numero).padStart(6, "0")));
    if (!recs.length) return json(d, 404, { erro: "sem_recibos" });
    const porProf: Record<string, Recibo[]> = {}; recs.forEach((r) => { (porProf[r.profissional_id] ||= []).push(r); });
    const informes = Object.values(porProf).map((rs) => ({ prof_nome: rs[0].prof_nome, prof_cpf: rs[0].prof_cpf, prof_crm: rs[0].prof_crm, prof_uf_crm: rs[0].prof_uf_crm,
      total: Math.round(rs.reduce((a, r) => a + Number(r.valor), 0) * 100) / 100,
      itens: rs.map((r) => ({ data: r.data, numero: r.numero, referente: r.referente, valor: Number(r.valor), pagador_nome: r.pagador_nome, pagador_cpf: r.pagador_cpf })) }));
    await log("gerou o informe de pagamentos", String(ano));
    return json(d, 200, { ok: true, ano, paciente: { nome: recs[0].paciente_nome, cpf: recs[0].paciente_cpf }, informes });
  }

  if (acao === "receita") {
    const profs = await d.profissionaisClinica(); const pid = String(b?.profissional_id || "");
    if (!profs.some((x) => x.id === pid)) return json(d, 400, { erro: "profissional_invalido" });
    const meds = String(b?.medicamentos || "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, 500);
    if (meds.length < 3) return json(d, 400, { erro: "medicamentos_obrigatorio" });
    const obs = String(b?.observacao || "").replace(/\s+/g, " ").trim().slice(0, 300);
    const anteriores = await d.pedidosReceita(p.id);
    if (anteriores.some((x) => x.status === "pendente")) return json(d, 409, { erro: "pedido_pendente" });
    if (anteriores.filter((x) => Date.parse(x.criado_em) > agoraMs - 30 * DIA).length >= 3) return json(d, 429, { erro: "muitos_pedidos" });
    await d.inserirPedidoReceita({ paciente_id: p.id, profissional_id: pid, medicamentos: meds, observacao: obs || null, status: "pendente", criado_em: agoraISO });
    await log("pediu renovação de receita", profs.find((x) => x.id === pid)?.nome || null);
    return json(d, 200, { ok: true });
  }

  if (acao === "espera_entrar" || acao === "espera_sair") {
    const minha = await d.esperaDoPaciente(p.id);
    if (acao === "espera_sair") {
      const e = minha.find((x) => x.id === String(b?.id || "") && x.status === "aguardando");
      if (!e) return json(d, 404, { erro: "nao_encontrado" });
      await d.atualizarEspera(e.id, { status: "removido", resolvido_em: agoraISO });
      await log("saiu da lista de espera");
      return json(d, 200, { ok: true });
    }
    if (minha.some((x) => x.status === "aguardando")) return json(d, 409, { erro: "ja_na_lista" });
    const pid = String(b?.profissional_id || "");
    if (pid && !(await d.profissionaisClinica()).some((x) => x.id === pid)) return json(d, 400, { erro: "profissional_invalido" });
    const pref = String(b?.preferencia || "").replace(/\s+/g, " ").trim().slice(0, 120);
    await d.inserirEspera({ paciente_id: p.id, telefone: p.telefone, profissional_id: pid || null, preferencia: pref || null, origem: "portal", status: "aguardando", criado_em: agoraISO });
    await log("entrou na lista de espera", pref || null);
    return json(d, 200, { ok: true });
  }

  if (acao === "medidas") {
    const l = await d.medidasDoPaciente(p.id, new Date(agoraMs - 120 * DIA).toISOString());
    return json(d, 200, { ok: true, medidas: l.slice(0, 400).map((m) => ({ id: m.id, tipo: m.tipo, sistolica: m.sistolica, diastolica: m.diastolica, fc: m.fc, glicemia: m.glicemia,
      momento: m.momento, peso_kg: m.peso_kg == null ? null : Number(m.peso_kg), medido_em: m.medido_em, observacao: m.observacao, alerta: !!m.alerta })) });
  }

  if (acao === "medida") {
    if ((await d.contarMedidas(p.id, new Date(agoraMs - DIA).toISOString())) >= 20) return json(d, 429, { erro: "muitas_medidas" });
    let quando = agoraMs;
    if (b?.medido_em) { const t = Date.parse(String(b.medido_em)); if (!Number.isFinite(t) || t > agoraMs + 10 * 60_000 || t < agoraMs - 7 * DIA) return json(d, 400, { erro: "data_invalida" }); quando = Math.min(t, agoraMs); }
    let anterior: { peso_kg: number; medido_em: string } | null = null;
    if (b?.tipo === "peso") { const ps = (await d.medidasDoPaciente(p.id, new Date(quando - 7 * DIA).toISOString())).filter((m) => m.tipo === "peso" && m.peso_kg != null && Date.parse(m.medido_em) < quando);
      if (ps.length) anterior = { peso_kg: Math.min(...ps.map((m) => Number(m.peso_kg))), medido_em: ps[0].medido_em }; }
    const av = avaliarMedida(b, anterior);
    if (av.erro || !av.row) return json(d, 400, { erro: av.erro || "medida_invalida" });
    const obs = limpo(b?.observacao, 200);
    await d.inserirMedida({ paciente_id: p.id, ...av.row, medido_em: new Date(quando).toISOString(), observacao: obs || null, alerta: av.alerta, criado_em: agoraISO });
    const nome = av.row.tipo === "pa" ? "pressão" : av.row.tipo === "glicemia" ? "glicemia" : "peso";
    await log("registrou " + nome + " em casa", av.alerta);
    return json(d, 200, { ok: true, nivel: av.nivel, mensagem: av.mensagem, alerta: !!av.alerta });
  }

  if (acao === "conciliacao" || acao === "conciliacao_enviar") {
    const remedios = listaRemedios(await d.remediosContinuos(p.id, new Date(agoraMs - 365 * DIA).toISOString().slice(0, 10)));
    const cs = (await minhas()).filter((x) => !passou(x) && ATIVAS.includes(x.status)).sort((a, z) => (a.data + (a.hora || "")).localeCompare(z.data + (z.hora || "")));
    const ant = await d.conciliacoesDoPaciente(p.id);
    if (acao === "conciliacao") {
      await nomear(cs.slice(0, 1).map((x) => x.profissional_id));
      const prox = cs[0] ? vistaConsulta(cs[0]) : null;
      return json(d, 200, { ok: true, remedios, proxima: prox, ultima: ant[0]?.criado_em || null, ja_enviou_para_proxima: !!(prox && ant.some((c) => c.agenda_id === prox.id)) });
    }
    if (ant.filter((c) => Date.parse(c.criado_em) > agoraMs - DIA).length >= 3) return json(d, 429, { erro: "muitos_envios" });
    const nomesOk = new Set(remedios.map((r) => r.nome));
    const itens = (Array.isArray(b?.itens) ? b.itens : []).slice(0, 40).map((i: any) => ({ nome: limpo(i?.nome, 120), status: String(i?.status || ""), obs: limpo(i?.obs, 150) }))
      .filter((i: any) => nomesOk.has(i.nome) && STATUS_CONC.includes(i.status));
    const vistos = new Set<string>(); const unicos = itens.filter((i: any) => !vistos.has(i.nome) && vistos.add(i.nome));
    const outros = limpo(b?.outros, 500), obs = limpo(b?.observacao, 300);
    if (!unicos.length && !outros) return json(d, 400, { erro: "nada_respondido" });
    const ag = cs.find((x) => x.id === String(b?.agenda_id || "")) || null;
    await d.inserirConciliacao({ paciente_id: p.id, agenda_id: ag ? ag.id : null, itens: unicos, outros: outros || null, observacao: obs || null, criado_em: agoraISO });
    const dif = unicos.filter((i: any) => i.status !== "igual").length;
    await log("conferiu os remédios", dif ? dif + " diferença(s)" : (outros ? "contou outros remédios" : "toma tudo como prescrito"));
    return json(d, 200, { ok: true });
  }

  // ---------- pré-consulta: exames que o paciente manda antes da consulta ----------
  if (acao === "exame_enviar") {
    const x = (await minhas()).find((c) => c.id === String(b?.id || ""));
    if (!x) return json(d, 404, { erro: "consulta_nao_encontrada" });
    if (!ATIVAS.includes(x.status) || passou(x)) return json(d, 409, { erro: "consulta_encerrada" });
    const arq = lerArquivo(b?.conteudo); if ("erro" in arq) return json(d, 400, { erro: arq.erro });
    const tipo = TIPOS_EXAME[String(b?.tipo || "")] ? String(b.tipo) : "exame_lab";
    let exs: ExameEnviado[]; try { exs = await d.examesDoPaciente(p.id); } catch { return json(d, 503, { erro: "indisponivel" }); }
    if (exs.filter((e) => e.agenda_id === x.id).length >= MAX_EXAMES_CONSULTA) return json(d, 429, { erro: "limite_arquivos" });
    if (exs.filter((e) => agoraMs - Date.parse(e.criado_em) < DIA).length >= 3 * MAX_EXAMES_CONSULTA) return json(d, 429, { erro: "limite_arquivos" });
    const nome = nomeArquivo(b?.nome, arq.mime);
    const id = await d.inserirAnexo({ paciente_id: p.id, atendimento_id: null, tipo, nome_arquivo: nome, mime: arq.mime, tamanho: arq.bytes,
      conteudo: String(b.conteudo), origem: "portal", agenda_id: x.id, criado_em: agoraISO });
    await log("enviou um exame", nome.slice(0, 60) + " · consulta de " + dataBR(x.data) + (x.hora ? " " + String(x.hora).slice(0, 5) : ""));
    return json(d, 200, { ok: true, exame: { id, nome, tipo, criado_em: agoraISO } });
  }
  if (acao === "exame_remover") {
    let exs: ExameEnviado[]; try { exs = await d.examesDoPaciente(p.id); } catch { return json(d, 503, { erro: "indisponivel" }); }
    const e = exs.find((y) => y.id === String(b?.exame_id || ""));
    if (!e) return json(d, 404, { erro: "exame_nao_encontrado" });
    const x = (await minhas()).find((c) => c.id === e.agenda_id);
    if (!x || !ATIVAS.includes(x.status) || passou(x)) return json(d, 409, { erro: "consulta_encerrada" });   // depois da consulta, fica no prontuário
    if (!(await d.removerAnexo(e.id, p.id))) return json(d, 404, { erro: "exame_nao_encontrado" });
    await log("tirou um exame que tinha enviado", e.nome_arquivo.slice(0, 60));
    return json(d, 200, { ok: true });
  }

  if (acao === "documento") {
    const doc = (await d.documentos(p.id)).find((x) => x.id === String(b?.id || ""));
    if (!doc) return json(d, 404, { erro: "documento_nao_encontrado" });
    const url = await d.urlAssinada(doc.storage_path, doc.nome_arquivo);
    if (!url) return json(d, 500, { erro: "falha_ao_abrir" });
    if (!doc.baixado_em) await d.marcarBaixado(doc.id);
    await log("baixou um documento", doc.titulo.slice(0, 80));
    return json(d, 200, { ok: true, url });
  }
  return json(d, 400, { erro: "acao_invalida" });
}

// Função "teleconsulta": sala de vídeo da consulta online (Resolução CFM 2.314/2022).
// O vídeo vai DIRETO entre o aparelho do médico e o do paciente (WebRTC, criptografado, sem gravação).
// Esta função só: confere quem entra, registra consentimento/entrada/saída e repassa os "sinais" da conexão.
// Ações (POST JSON):
//   médico (Authorization: Bearer <login do PEP>):
//     minhas                     → consultas de hoje e amanhã do médico (para escolher a sala)
//     link    {agenda_id}        → cria um link do paciente para a sala (o token só aparece desta vez)
//     entrar  {agenda_id}        → entra na sala; devolve cursor, servidores ICE e o registro
//   paciente (sem login):
//     sala    {token}            → dados mínimos da consulta, se pode entrar e se já deu o consentimento
//     entrar  {token, aceite}    → registra o consentimento (1ª vez) e entra
//   ambos: sinal {.., tipo, dado} | sinais {.., desde} | sair {..}
// O token do paciente pode ser o mesmo do link da consulta (consulta.html#token) ou um link próprio da sala.
// Pagamento: se a consulta tiver o campo pagamento_status (etapa 6) e ele não estiver pago, o paciente não entra.

export type Agenda = { id: string; profissional_id: string; nome: string | null; data: string; hora: string | null; duracao_min: number | null;
  status: string; tipo?: string | null; token_hash?: string | null; pagamento_status?: string | null; [k: string]: unknown };
export type Registro = { agenda_id: string; profissional_id: string; token_paciente_hash?: string | null; consentimento_em?: string | null;
  consentimento_versao?: string | null; medico_entrou_em?: string | null; paciente_entrou_em?: string | null; conectado_em?: string | null;
  encerrado_em?: string | null; duracao_seg?: number | null };
export type Sinal = { id: number; de: "medico" | "paciente"; tipo: string; dado: unknown };
export type Deps = {
  env: { ALLOWED_ORIGIN?: string; TURN_URLS?: string; TURN_USER?: string; TURN_PASS?: string };
  agora: () => number; aleatorio: (n: number) => Uint8Array;
  usuario: (jwt: string) => Promise<string | null>;                     // id do usuário logado
  papel: (uid: string) => Promise<string | null>;                       // mestre | profissional | secretaria | null
  agenda: (id: string) => Promise<Agenda | null>;
  agendaPorHash: (h: string) => Promise<Agenda | null>;
  agendaDoDia: (uid: string | null, de: string, ate: string) => Promise<Agenda[]>;
  registro: (agendaId: string) => Promise<Registro | null>;
  registroPorHash: (h: string) => Promise<Registro | null>;
  salvarRegistro: (r: Registro) => Promise<void>;                       // upsert por agenda_id
  enviarSinal: (agendaId: string, de: string, tipo: string, dado: unknown) => Promise<number>;
  lerSinais: (agendaId: string, desde: number, de: string) => Promise<Sinal[]>;
  ultimoSinal: (agendaId: string) => Promise<number>;
  contarSinaisRecentes: (agendaId: string, de: string, desdeIso: string) => Promise<number>;
  limparSinais: (antesIso: string) => Promise<void>;
};

export const VERSAO_TERMO = "tele-2026-12-v1";
export const PAGOS = ["pago", "pago_no_local", "confirmado", "recebido", "isento"];
const ATIVAS = ["marcada", "confirmada"];
const TIPOS = ["oi", "presente", "oferta", "resposta", "ice", "tchau"];
const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
export const sha256 = async (s: string) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
const b64url = (u: Uint8Array) => btoa(String.fromCharCode(...u)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const cors = (d: Deps) => ({ "Access-Control-Allow-Origin": d.env.ALLOWED_ORIGIN || "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin", "Cache-Control": "no-store" });
const json = (d: Deps, status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors(d), "Content-Type": "application/json" } });
const TOKEN_RE = /^[A-Za-z0-9_-]{20,80}$/, UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hojeSP = (ms: number) => new Date(ms - 3 * 3600_000).toISOString().slice(0, 10);
const somaDias = (iso: string, n: number) => new Date(Date.parse(iso + "T12:00:00Z") + n * 86400_000).toISOString().slice(0, 10);
// início da consulta em ms UTC (horário de São Paulo, UTC-3)
const inicioMs = (a: Agenda) => { const m = /^(\d{1,2}):(\d{2})/.exec(a.hora || ""); return m ? Date.parse(a.data + "T00:00:00Z") + ((+m[1] + 3) * 60 + +m[2]) * 60000 : null; };
const primeiroNome = (n: string | null) => String(n || "").trim().split(/\s+/)[0] || "";

export function iceServers(env: Deps["env"]) {
  const s: { urls: string | string[]; username?: string; credential?: string }[] = [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }];
  const urls = (env.TURN_URLS || "").split(",").map((x) => x.trim()).filter((x) => /^turns?:/.test(x));
  if (urls.length && env.TURN_USER && env.TURN_PASS) s.push({ urls, username: env.TURN_USER, credential: env.TURN_PASS });
  return s;
}

// regras para o paciente entrar: consulta ativa, janela de horário e pagamento (quando a etapa 6 existir)
// viaSala: o paciente veio pelo link da sala que o médico criou; aí a consulta vira online mesmo que esteja marcada como presencial
export function podePaciente(a: Agenda, agora: number, viaSala = false): { ok: true } | { ok: false; motivo: string } {
  if (!ATIVAS.includes(a.status)) return { ok: false, motivo: a.status === "solicitada" ? "nao_confirmada" : "consulta_encerrada" };
  if (!viaSala && "modalidade" in a && a.modalidade && !["online", "teleconsulta"].includes(String(a.modalidade))) return { ok: false, motivo: "consulta_presencial" };
  // "opcional" é a consulta presencial que pode pagar no dia: não trava a sala
  if ("pagamento_status" in a && a.pagamento_status != null && a.pagamento_status !== "opcional" && !PAGOS.includes(String(a.pagamento_status))) return { ok: false, motivo: "aguardando_pagamento" };
  const ini = inicioMs(a); if (ini == null) return { ok: false, motivo: "sem_horario" };
  if (agora < ini - 30 * 60000) return { ok: false, motivo: "cedo" };
  if (agora > ini + ((a.duracao_min || 30) + 120) * 60000) return { ok: false, motivo: "consulta_encerrada" };
  return { ok: true };
}
const resumo = (a: Agenda, r: Registro | null) => ({ agenda_id: a.id, nome: primeiroNome(a.nome), data: a.data, hora: a.hora, duracao_min: a.duracao_min || 30,
  consentimento_em: r?.consentimento_em ?? null, conectado_em: r?.conectado_em ?? null, encerrado_em: r?.encerrado_em ?? null, duracao_seg: r?.duracao_seg ?? null });

export async function handle(req: Request, d: Deps): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(d) });
  if (req.method !== "POST") return json(d, 405, { erro: "metodo" });
  let b: Record<string, any>; try { b = await req.json(); } catch { return json(d, 400, { erro: "json" }); }
  const acao = String(b?.acao || ""); const agora = d.agora(); const iso = new Date(agora).toISOString();

  // ---------- quem está chamando ----------
  let lado: "medico" | "paciente"; let a: Agenda | null = null; let uid: string | null = null; let viaSala = false;
  if (b.token != null) {
    const tok = String(b.token); if (!TOKEN_RE.test(tok)) return json(d, 404, { erro: "nao_encontrado" });
    const h = await sha256(tok);
    a = await d.agendaPorHash(h);
    if (!a) { const r = await d.registroPorHash(h); if (r) { a = await d.agenda(r.agenda_id); viaSala = true; } }
    if (!a) return json(d, 404, { erro: "nao_encontrado" });
    lado = "paciente";
  } else {
    const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    uid = jwt ? await d.usuario(jwt) : null; if (!uid) return json(d, 401, { erro: "login" });
    const p = await d.papel(uid); if (p !== "mestre" && p !== "profissional") return json(d, 403, { erro: "sem_permissao" });
    lado = "medico";
    if (acao === "minhas") {
      const hoje = hojeSP(agora);
      const lista = await d.agendaDoDia(p === "mestre" ? null : uid, hoje, somaDias(hoje, 1));
      return json(d, 200, { ok: true, consultas: lista.filter((x) => ATIVAS.includes(x.status) || x.status === "atendida")
        .map((x) => ({ agenda_id: x.id, nome: x.nome, data: x.data, hora: x.hora, status: x.status, tipo: x.tipo ?? null,
          modalidade: (x as any).modalidade ?? null, pagamento_status: (x as any).pagamento_status ?? null })) });
    }
    if (!UUID_RE.test(String(b.agenda_id || ""))) return json(d, 400, { erro: "agenda_id" });
    a = await d.agenda(String(b.agenda_id)); if (!a) return json(d, 404, { erro: "nao_encontrado" });
    if (p !== "mestre" && a.profissional_id !== uid) return json(d, 403, { erro: "sem_permissao" });
  }
  let reg = await d.registro(a.id);
  const base = (): Registro => reg ?? { agenda_id: a!.id, profissional_id: a!.profissional_id };

  if (lado === "medico" && acao === "link") {
    const tok = b64url(d.aleatorio(24));
    reg = { ...base(), token_paciente_hash: await sha256(tok) }; await d.salvarRegistro(reg);
    return json(d, 200, { ok: true, token: tok });
  }
  if (lado === "paciente" && acao === "sala") {
    const pode = podePaciente(a, agora, viaSala);
    return json(d, 200, { ok: true, ...resumo(a, reg), pode: pode.ok, motivo: pode.ok ? null : pode.motivo, termo: VERSAO_TERMO });
  }
  if (lado === "paciente") { const pode = podePaciente(a, agora, viaSala); if (!pode.ok) return json(d, 409, { erro: pode.motivo }); }

  if (acao === "entrar") {
    if (lado === "paciente") {
      if (!reg?.consentimento_em && b.aceite !== true) return json(d, 400, { erro: "consentimento_necessario" });
      reg = { ...base(), consentimento_em: reg?.consentimento_em ?? iso, consentimento_versao: reg?.consentimento_versao ?? VERSAO_TERMO, paciente_entrou_em: iso };
    } else reg = { ...base(), medico_entrou_em: iso };
    if (reg.encerrado_em) { reg.encerrado_em = null; }                       // voltou depois de sair: reabre
    await d.salvarRegistro(reg);
    if (Math.floor(agora / 1000) % 20 === 0) await d.limparSinais(new Date(agora - 86400_000).toISOString());
    const cursor = await d.ultimoSinal(a.id);
    return json(d, 200, { ok: true, lado, cursor, ice: iceServers(d.env), ...resumo(a, reg) });
  }
  if (acao === "sinal") {
    const tipo = String(b.tipo || ""); if (!TIPOS.includes(tipo)) return json(d, 400, { erro: "tipo" });
    const dado = b.dado ?? null; const txt = JSON.stringify(dado); if (txt.length > 20000) return json(d, 413, { erro: "grande" });
    if (await d.contarSinaisRecentes(a.id, lado, new Date(agora - 60000).toISOString()) > 300) return json(d, 429, { erro: "devagar" });
    const id = await d.enviarSinal(a.id, lado, tipo, dado);
    if (tipo === "tchau" && reg) { /* nada além do sinal; o registro do fim vem em "sair" */ }
    return json(d, 200, { ok: true, id });
  }
  if (acao === "sinais") {
    const desde = Math.max(0, Math.floor(Number(b.desde) || 0));
    const lista = await d.lerSinais(a.id, desde, lado === "medico" ? "paciente" : "medico");
    if (b.conectado === true && reg && !reg.conectado_em) { reg = { ...reg, conectado_em: iso }; await d.salvarRegistro(reg); }
    return json(d, 200, { ok: true, sinais: lista.slice(0, 200).map((s) => ({ id: s.id, tipo: s.tipo, dado: s.dado })) });
  }
  if (acao === "sair") {
    if (reg && reg.conectado_em) {
      reg = { ...reg, encerrado_em: iso, duracao_seg: Math.max(0, Math.round((agora - Date.parse(reg.conectado_em)) / 1000)) };
      await d.salvarRegistro(reg);
    }
    return json(d, 200, { ok: true, ...resumo(a, reg) });
  }
  if (acao === "registro" && lado === "medico") return json(d, 200, { ok: true, ...resumo(a, reg), consentimento_versao: reg?.consentimento_versao ?? null });
  return json(d, 400, { erro: "acao" });
}

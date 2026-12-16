// Função "lembrete-email" (etapa 6): e-mail ao paciente cerca de 48 horas antes da consulta,
// com dois botões: confirmar presença ou remarcar. O banco chama esta função de hora em hora (pg_cron),
// com a senha "cron_lembrete" guardada em pep_sistema. A equipe também pode mandar um lembrete na hora.
// Os botões abrem consulta.html com um token novo só deste e-mail; o link antigo da consulta continua valendo.
// O endereço do sistema nos links vem de pep_sistema.app_url (trocar lá quando o domínio mudar).
import { sha256, agoraSP } from "../agenda-publica/handler.ts";

export type Linha = { id: string; profissional_id: string; paciente_id?: string | null; nome: string | null; data: string; hora: string | null; status: string;
  modalidade?: string | null; valor?: number | string | null; pagamento_status?: string | null; dados_paciente?: Record<string, unknown> | null; lembrete_email_em?: string | null };
export type Quem = { id: string; papel: string | null; mfa: boolean; veAgenda: (id: string) => Promise<boolean> };
export type Deps = {
  env: { EMAIL_API_KEY?: string; EMAIL_FROM?: string; EMAIL_FROM_NAME?: string; EMAIL_PROVIDER?: string; ALLOWED_ORIGIN?: string };
  agora: () => number; aleatorio: (n: number) => Uint8Array; fetch: typeof fetch;
  sistema: (chave: string) => Promise<string | null>;
  pendentes: (de: string, ate: string) => Promise<Linha[]>;
  porId: (id: string) => Promise<Linha | null>;
  medico: (owner: string) => Promise<string | null>;
  emailPaciente: (pacienteId: string) => Promise<string | null>;
  atualizar: (id: string, patch: Record<string, unknown>) => Promise<void>;
  quem: (authorization: string | null) => Promise<Quem | null>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;
const b64url = (u8: Uint8Array) => btoa(String.fromCharCode(...u8)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const limpo = (s: unknown, n: number) => String(s ?? "").replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const DIAS = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];
// início da consulta em ms UTC (horário de São Paulo, UTC-3)
export const inicioMs = (l: Linha) => { const m = /^(\d{1,2}):(\d{2})/.exec(l.hora || ""); return m ? Date.parse(l.data + "T00:00:00Z") + ((+m[1] + 3) * 60 + +m[2]) * 60000 : null; };

function json(deps: Deps, status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store",
    "access-control-allow-origin": deps.env.ALLOWED_ORIGIN || "*", "access-control-allow-headers": "authorization, apikey, content-type, x-client-info, x-pep-cron",
    "access-control-allow-methods": "POST, OPTIONS", "vary": "Origin" } });
}
const iguais = (a: string, b: string) => { if (!a || !b || a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

export function montarEmail(l: Linha, medico: string, base: string, token: string) {
  const [a, m, d] = l.data.split("-"), hora = String(l.hora || "").slice(0, 5);
  const dia = DIAS[new Date(Date.parse(l.data + "T12:00:00Z")).getUTCDay()];
  const nome = limpo(l.nome, 80).split(" ")[0] || "";
  const tele = l.modalidade === "teleconsulta";
  const aberto = ["aguardando", "opcional", "vencido"].includes(String(l.pagamento_status)) && Number(l.valor) > 0;
  const confirmar = `${base}consulta.html?a=confirmar#${token}`, remarcar = `${base}consulta.html?a=remarcar#${token}`;
  const quando = `${dia}, ${d}/${m}/${a}, às ${hora}`;
  const assunto = `Lembrete: ${tele ? "teleconsulta" : "consulta"} ${d}/${m} às ${hora}${medico ? " com " + medico : ""}`;
  const linhas = [
    `Olá${nome ? ", " + nome : ""}.`, "",
    `Sua ${tele ? "teleconsulta" : "consulta"}${medico ? " com " + medico : ""} é ${quando}.`,
    ...(tele ? ["A chamada de vídeo é pelo mesmo link da consulta, no horário marcado."] : []),
    ...(aberto ? [tele ? "O pagamento por Pix ainda está em aberto. A sala de vídeo abre depois do pagamento, pelo mesmo link." : "Se preferir, você pode pagar por Pix pelo mesmo link, ou no dia."] : []),
    "", `Confirmar presença: ${confirmar}`, `Preciso remarcar: ${remarcar}`, "",
    "Se a consulta não acontecer, o valor pago é devolvido integralmente ou a consulta é remarcada.",
    "Este e-mail é automático. Se não foi você que marcou, pode ignorar.",
  ];
  const btn = (href: string, txt: string, cor: string) => `<a href="${esc(href)}" style="display:inline-block;padding:12px 18px;margin:4px 8px 4px 0;border-radius:8px;background:${cor};color:#fff;text-decoration:none;font-weight:600">${esc(txt)}</a>`;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1f2937;max-width:520px">
<p>Olá${nome ? ", " + esc(nome) : ""}.</p>
<p>Sua ${tele ? "teleconsulta" : "consulta"}${medico ? " com <b>" + esc(medico) + "</b>" : ""} é <b>${esc(quando)}</b>.</p>
${tele ? "<p>A chamada de vídeo é pelo mesmo link da consulta, no horário marcado.</p>" : ""}
${aberto ? `<p>${tele ? "O pagamento por Pix ainda está em aberto. A sala de vídeo abre depois do pagamento, pelo mesmo link." : "Se preferir, você pode pagar por Pix pelo mesmo link, ou no dia."}</p>` : ""}
<p>${btn(confirmar, "Confirmar presença", "#0f766e")}${btn(remarcar, "Preciso remarcar", "#475569")}</p>
<p style="font-size:13px;color:#6b7280">Se a consulta não acontecer, o valor pago é devolvido integralmente ou a consulta é remarcada.<br>Este e-mail é automático. Se não foi você que marcou, pode ignorar.</p></div>`;
  return { assunto, texto: linhas.join("\n"), html };
}

async function enviar(deps: Deps, para: string, nomeDe: string, m: { assunto: string; texto: string; html: string }) {
  const env = deps.env, prov = (env.EMAIL_PROVIDER || "brevo").toLowerCase();
  let r: Response;
  try {
    if (prov === "resend") r = await deps.fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: "Bearer " + env.EMAIL_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ from: `${nomeDe} <${env.EMAIL_FROM}>`, to: [para], subject: m.assunto, text: m.texto, html: m.html }) });
    else r = await deps.fetch("https://api.brevo.com/v3/smtp/email", { method: "POST", headers: { "api-key": env.EMAIL_API_KEY!, "Content-Type": "application/json", accept: "application/json" },
      body: JSON.stringify({ sender: { email: env.EMAIL_FROM, name: nomeDe }, to: [{ email: para }], subject: m.assunto, textContent: m.texto, htmlContent: m.html }) });
  } catch (e) { return "rede: " + String((e as Error).message).slice(0, 100); }
  if (!r.ok) { const t = (await r.text()).split(env.EMAIL_API_KEY || "\u0000").join("***").slice(0, 160); return `provedor ${r.status}: ${t}`; }
  return null;
}

async function lembrar(deps: Deps, l: Linha, base: string) {
  const dp = l.dados_paciente || {};
  let para = typeof dp.email === "string" ? dp.email.trim().toLowerCase() : "";
  if (!EMAIL.test(para) && l.paciente_id) para = String((await deps.emailPaciente(l.paciente_id)) || "").trim().toLowerCase();
  if (!EMAIL.test(para)) { await deps.atualizar(l.id, { lembrete_email_em: new Date(deps.agora()).toISOString(), lembrete_email_erro: "sem e-mail" }); return "sem_email"; }
  const medico = limpo(await deps.medico(l.profissional_id), 60).replace(/[@,;:\\"]/g, " ").trim();
  const token = b64url(deps.aleatorio(24));
  const sistema = limpo(deps.env.EMAIL_FROM_NAME || "PEP Clínico", 40);
  const erro = await enviar(deps, para, medico ? `${medico} (via ${sistema})` : sistema, montarEmail(l, medico, base, token));
  if (erro) { console.error("lembrete", l.id, erro); await deps.atualizar(l.id, { lembrete_email_erro: erro.slice(0, 200) }); return "erro"; }
  await deps.atualizar(l.id, { token_email_hash: await sha256(token), lembrete_email_em: new Date(deps.agora()).toISOString(), lembrete_email_erro: null });
  return "enviado";
}

export async function handle(req: Request, deps: Deps): Promise<Response> {
  if (req.method === "OPTIONS") return json(deps, 200, { ok: true });
  if (req.method !== "POST") return json(deps, 405, { erro: "metodo" });
  if (!deps.env.EMAIL_API_KEY || !deps.env.EMAIL_FROM) return json(deps, 503, { erro: "email_nao_configurado" });
  const base0 = (await deps.sistema("app_url")) || "";
  if (!/^https:\/\/[a-z0-9.-]+(\/[A-Za-z0-9._~\/-]*)?$/i.test(base0)) return json(deps, 503, { erro: "app_url_invalido" });
  const base = base0.endsWith("/") ? base0 : base0 + "/";
  let b: any = {}; try { b = await req.json(); } catch { /* corpo vazio no agendador */ }
  const cron = req.headers.get("x-pep-cron");
  if (cron) {
    if (!iguais(cron, (await deps.sistema("cron_lembrete")) || "")) return json(deps, 401, { erro: "nao_autorizado" });
    const agora = deps.agora(), hoje = agoraSP(agora).data, ate = new Date(agora - 3 * 3600_000 + 49 * 3600_000).toISOString().slice(0, 10);
    const lista = (await deps.pendentes(hoje, ate)).filter((l) => { const i = inicioMs(l); return i != null && i - agora >= 6 * 3600_000 && i - agora <= 48 * 3600_000; }).slice(0, 40);
    const res: Record<string, number> = { enviado: 0, sem_email: 0, erro: 0 };
    for (const l of lista) res[await lembrar(deps, l, base)]++;
    return json(deps, 200, { ok: true, ...res });
  }
  // envio manual pela equipe
  const q = await deps.quem(req.headers.get("authorization"));
  if (!q) return json(deps, 401, { erro: "login_necessario" });
  if (!q.mfa) return json(deps, 403, { erro: "mfa_necessario" });
  const id = String(b?.agenda_id || "");
  if (!UUID.test(id) || !(await q.veAgenda(id))) return json(deps, 404, { erro: "nao_encontrada" });
  const l = await deps.porId(id);
  if (!l) return json(deps, 404, { erro: "nao_encontrada" });
  if (!["marcada", "confirmada"].includes(l.status)) return json(deps, 409, { erro: "consulta_inativa" });
  const i = inicioMs(l); if (i == null || i < deps.agora()) return json(deps, 409, { erro: "consulta_passou" });
  const r = await lembrar(deps, l, base);
  return json(deps, r === "enviado" ? 200 : r === "sem_email" ? 409 : 502, r === "enviado" ? { ok: true } : { erro: r });
}

// Testa a função lembrete-email com banco e provedor de e-mail falsos. Uso: node testes/teste-lembrete-email.mjs
import { execSync } from "node:child_process"; import { mkdtempSync } from "node:fs"; import { join, dirname } from "node:path";
import { tmpdir } from "node:os"; import { fileURLToPath, pathToFileURL } from "node:url";
const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(mkdtempSync(join(tmpdir(), "le-")), "handler.mjs");
execSync(`npx -y esbuild@0.24.0 "${join(raiz, "supabase/functions/lembrete-email/handler.ts")}" --bundle --format=esm --outfile="${out}" --log-level=warning`, { stdio: "inherit" });
const { handle, montarEmail } = await import(pathToFileURL(out).href);
let falhas = 0; const ok = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) falhas++; };
const AGORA = Date.parse("2026-11-27T15:00:00Z");   // sexta 12:00 em SP
const L = (id, data, hora, extra = {}) => ({ id, profissional_id: "dr", nome: "Maria <b>Souza</b>", data, hora, status: "marcada", dados_paciente: { email: "maria@ex.com" }, ...extra });
const linhas = { a: L("a", "2026-11-29", "10:00"), b: L("b", "2026-11-27", "16:00"), c: L("c", "2026-11-30", "09:00"),
  d: L("d", "2026-11-28", "09:00", { dados_paciente: {}, paciente_id: "p1" }), e: L("e", "2026-11-28", "10:00", { dados_paciente: {} }),
  f: L("f", "2026-11-28", "11:00", { modalidade: "teleconsulta", valor: 150, pagamento_status: "aguardando" }) };
const enviados = []; let falharEnvio = false;
const deps = { env: { EMAIL_API_KEY: "k", EMAIL_FROM: "envio@ex.com", EMAIL_FROM_NAME: "PEP Clínico" }, agora: () => AGORA, aleatorio: (n) => new Uint8Array(n).fill(5),
  fetch: async (url, o) => { if (falharEnvio) return new Response("erro", { status: 500 }); enviados.push({ url, corpo: JSON.parse(o.body) }); return new Response("{}", { status: 201 }); },
  sistema: async (k) => ({ cron_lembrete: "senha-do-cron", app_url: "https://pep.exemplo.com.br/" })[k] ?? null,
  pendentes: async (de, ate) => Object.values(linhas).filter((l) => l.data >= de && l.data <= ate && !l.lembrete_email_em && ["marcada", "confirmada"].includes(l.status)),
  porId: async (id) => linhas[id] || null, medico: async () => "Dr. Fernando", emailPaciente: async (id) => (id === "p1" ? "paciente@ex.com" : null),
  atualizar: async (id, p) => Object.assign(linhas[id], p), quem: async () => null };
const chamar = async (headers, corpo = {}) => { const r = await handle(new Request("https://x/", { method: "POST", headers, body: JSON.stringify(corpo) }), deps); return { s: r.status, j: await r.json() }; };
let r = await chamar({ "x-pep-cron": "errada-do-cron" }); ok(r.s === 401 && !enviados.length, "agendador com senha errada não envia");
r = await chamar({ "x-pep-cron": "senha-do-cron" });
ok(r.s === 200 && r.j.enviado === 3 && r.j.sem_email === 1, "envia só para consultas entre 6 e 48 horas");
ok(linhas.a.lembrete_email_em && !linhas.b.lembrete_email_em && !linhas.c.lembrete_email_em, "pula a de daqui a 4 horas e a de daqui a 3 dias");
ok(enviados.some((e) => e.corpo.to[0].email === "paciente@ex.com"), "usa o e-mail do cadastro quando o pedido não tem");
ok(linhas.e.lembrete_email_erro === "sem e-mail", "marca quem não tem e-mail");
const m = enviados[0].corpo;
ok(m.sender.name === "Dr. Fernando (via PEP Clínico)" && m.htmlContent.includes("https://pep.exemplo.com.br/consulta.html?a=confirmar#") && m.htmlContent.includes("?a=remarcar#"), "e-mail com confirmar e remarcar no endereço configurado");
ok(!m.htmlContent.includes("<b>Souza") && linhas.a.token_email_hash && linhas.a.token_email_hash.length === 64, "escapa o nome e guarda só o hash do token novo");
ok(enviados.find((e) => /teleconsulta/.test(e.corpo.subject)).corpo.textContent.includes("Pix ainda está em aberto"), "teleconsulta não paga avisa do Pix");
r = await chamar({ "x-pep-cron": "senha-do-cron" }); ok(r.j.enviado === 0, "não repete o lembrete");
r = await chamar({}, { agenda_id: "00000000-0000-0000-0000-000000000000" }); ok(r.s === 401, "envio manual exige login");
const e = montarEmail(L("z", "2026-12-01", "14:30"), "", "https://x/", "TOK");
ok(e.assunto === "Lembrete: consulta 01/12 às 14:30" && e.texto.includes("terça-feira"), "assunto e dia da semana");
console.log(falhas ? falhas + " falha(s)" : "tudo certo"); process.exit(falhas ? 1 : 0);

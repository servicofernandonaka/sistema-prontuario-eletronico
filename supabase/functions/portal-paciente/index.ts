// Ponto de entrada no Supabase (Deno). Toda a lógica está em handler.ts. Publicar SEM exigir login (verify_jwt = false).
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { handle } from "./handler.ts";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const BUCKET = "portal-documentos";
const ATIVAS_E_FEITAS = ["solicitada", "marcada", "confirmada", "atendida", "faltou"];

Deno.serve((req) => handle(req, {
  env: { ALLOWED_ORIGIN: Deno.env.get("ALLOWED_ORIGIN") ?? undefined },
  agora: () => Date.now(), aleatorio: (n) => crypto.getRandomValues(new Uint8Array(n)),
  convitePorHash: async (h) => (await admin.from("pep_portal_convites").select("id,owner_id,paciente_id,expira_em,usado_em,tentativas,bloqueado").eq("token_hash", h).maybeSingle()).data,
  atualizarConvite: async (id, patch) => { await admin.from("pep_portal_convites").update(patch).eq("id", id); },
  paciente: async (id) => (await admin.from("pep_pacientes").select("id,nome,data_nascimento,cpf,telefone").eq("id", id).maybeSingle()).data,
  criarSessao: async (row) => { const { data, error } = await admin.from("pep_portal_sessoes").insert(row).select("id").single(); if (error) throw error; return data.id; },
  sessaoPorHash: async (h) => (await admin.from("pep_portal_sessoes").select("id,owner_id,paciente_id,expira_em,ultimo_uso,revogada").eq("token_hash", h).maybeSingle()).data,
  atualizarSessao: async (id, patch) => { await admin.from("pep_portal_sessoes").update(patch).eq("id", id); },
  registrar: async (row) => { await admin.from("pep_portal_log").insert(row); },
  ultimoLog: async (sessao, acao) => (await admin.from("pep_portal_log").select("em").eq("sessao_id", sessao).eq("acao", acao).order("em", { ascending: false }).limit(1).maybeSingle()).data?.em ?? null,
  consultas: async (pac) => (await admin.from("pep_agenda").select("id,profissional_id,paciente_id,data,hora,duracao_min,status,tipo,preconsulta_em,modalidade,valor,pagamento_status").eq("paciente_id", pac).order("data", { ascending: false }).limit(60)).data ?? [],
  atualizarConsulta: async (id, patch) => { await admin.from("pep_agenda").update(patch).eq("id", id); },
  documentos: async (pac) => (await admin.from("pep_portal_docs").select("id,titulo,criado_em,baixado_em,storage_path,nome_arquivo,owner_id").eq("paciente_id", pac).order("criado_em", { ascending: false }).limit(200)).data ?? [],
  marcarBaixado: async (id) => { await admin.from("pep_portal_docs").update({ baixado_em: new Date().toISOString() }).eq("id", id); },
  urlAssinada: async (path, nome) => (await admin.storage.from(BUCKET).createSignedUrl(path, 60, { download: nome })).data?.signedUrl ?? null,
  acessos: async (pac) => (await admin.from("pep_portal_log").select("em,acao,detalhe").eq("paciente_id", pac).order("em", { ascending: false }).limit(30)).data ?? [],
  // só agendas ligadas de quem atende: a agenda de uma conta que virou secretaria fica de fora (o app nem mostra essa agenda)
  agendasAtivas: async () => {
    const ags = ((await admin.from("pep_agenda_config").select("owner_id,slug,config")).data ?? []).filter((x: any) => x.config?.ativo === true);
    const eq = await admin.from("pep_equipe").select("user_id,papel,ativo");
    if (eq.error || !eq.data?.length) return ags;   // sem equipe montada: vale como antes
    const atende = new Set(eq.data.filter((m: any) => m.ativo !== false && ["mestre", "profissional"].includes(m.papel)).map((m: any) => m.user_id));
    return ags.filter((a: any) => atende.has(a.owner_id));
  },
  nomesProfissionais: async (ids) => { const { data } = await admin.from("pep_profissional").select("user_id,nome").in("user_id", ids);
    const m: Record<string, string> = {}; (data ?? []).forEach((x: any) => { if (x.nome) m[x.user_id] = x.nome; }); return m; },
  ocupados: async (owner, de, ate) => (await admin.from("pep_agenda").select("data,hora,duracao_min").eq("profissional_id", owner).gte("data", de).lte("data", ate).in("status", ATIVAS_E_FEITAS)).data ?? [],
  inserirConsulta: async (row) => { const { error } = await admin.from("pep_agenda").insert(row); return error ? { ok: false, conflito: error.code === "23505" } : { ok: true }; },
  // informe anual, renovação de receita e lista de espera
  recibosDoPaciente: async (pac, ano) => { let q = admin.from("pep_recibos").select("*").eq("paciente_id", pac).eq("cancelado", false).order("data");
    if (ano) q = q.gte("data", ano + "-01-01").lte("data", ano + "-12-31");
    const { data, error } = await q; if (error) throw error; return data ?? []; },
  profissionaisClinica: async () => {
    const eq = await admin.from("pep_equipe").select("user_id").in("papel", ["mestre", "profissional"]).eq("ativo", true); if (eq.error) throw eq.error;
    const ids = (eq.data ?? []).map((x: any) => x.user_id); if (!ids.length) return [];
    const pf = await admin.from("pep_profissional").select("user_id,nome").in("user_id", ids);
    return (pf.data ?? []).filter((x: any) => x.nome).map((x: any) => ({ id: x.user_id, nome: x.nome })).sort((a: any, b: any) => a.nome.localeCompare(b.nome, "pt-BR")); },
  pedidosReceita: async (pac) => { const { data, error } = await admin.from("pep_pedidos_receita").select("id,profissional_id,medicamentos,status,resposta,criado_em").eq("paciente_id", pac).order("criado_em", { ascending: false }).limit(20);
    if (error) throw error; return data ?? []; },
  inserirPedidoReceita: async (row) => { const { error } = await admin.from("pep_pedidos_receita").insert(row); if (error) throw error; },
  esperaDoPaciente: async (pac) => { const { data, error } = await admin.from("pep_lista_espera").select("id,profissional_id,preferencia,status,criado_em").eq("paciente_id", pac).order("criado_em", { ascending: false }).limit(20);
    if (error) throw error; return data ?? []; },
  inserirEspera: async (row) => { const { error } = await admin.from("pep_lista_espera").insert(row); if (error) throw error; },
  atualizarEspera: async (id, patch) => { await admin.from("pep_lista_espera").update(patch).eq("id", id); },
  // entrada pela página aberta
  pacientesPorNascimento: async (nasc) => ((await admin.from("pep_pacientes").select("*").eq("data_nascimento", nasc).limit(50)).data ?? [])
    .map((p: any) => ({ id: p.id, nome: p.nome, cpf: p.cpf, email: p.email ?? null, owner: p.owner_id ?? p.user_id ?? p.profissional_id ?? null })),
  ownerPadrao: async () => {
    const eq = await admin.from("pep_equipe").select("user_id").eq("papel", "mestre").eq("ativo", true).limit(1).maybeSingle();
    if (eq.data?.user_id) return eq.data.user_id;
    const { data } = await admin.from("pep_agenda_config").select("owner_id,config"); const at = (data ?? []).filter((x: any) => x.config?.ativo === true);
    return at.length ? at[0].owner_id : (data?.length ? data[0].owner_id : null); },
  contarCodigos: async (pac, desde) => (await admin.from("pep_portal_codigos").select("id", { count: "exact", head: true }).eq("paciente_id", pac).gte("criado_em", desde)).count ?? 0,
  salvarCodigo: async (row) => { const { error } = await admin.from("pep_portal_codigos").insert(row); if (error) throw error; },
  ultimoCodigo: async (pac) => (await admin.from("pep_portal_codigos").select("id,expira_em,usado_em,tentativas,codigo_hash").eq("paciente_id", pac).order("criado_em", { ascending: false }).limit(1).maybeSingle()).data,
  atualizarCodigo: async (id, patch) => { await admin.from("pep_portal_codigos").update(patch).eq("id", id); },
  enviarEmail: async (para, assunto, texto) => {
    const chave = Deno.env.get("EMAIL_API_KEY"), de = Deno.env.get("EMAIL_FROM");
    if (!chave || !de) return "nao_configurado";
    const nome = Deno.env.get("EMAIL_FROM_NAME") || "PEP Clínico";
    const resend = (Deno.env.get("EMAIL_PROVIDER") || "brevo").toLowerCase() === "resend";
    const r = resend
      ? await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: "Bearer " + chave, "Content-Type": "application/json" },
          body: JSON.stringify({ from: `${nome} <${de}>`, to: [para], subject: assunto, text: texto }) })
      : await fetch("https://api.brevo.com/v3/smtp/email", { method: "POST", headers: { "api-key": chave, "Content-Type": "application/json", accept: "application/json" },
          body: JSON.stringify({ sender: { email: de, name: nome }, to: [{ email: para }], subject: assunto, textContent: texto }) });
    if (!r.ok) { console.error("e-mail recusado", r.status); return "falhou"; }
    return "ok";
  },
  // telemonitoramento e conferência de remédios
  medidasDoPaciente: async (pac, desde) => { const { data, error } = await admin.from("pep_medidas_paciente").select("id,tipo,sistolica,diastolica,fc,glicemia,momento,peso_kg,medido_em,observacao,alerta,criado_em")
    .eq("paciente_id", pac).gte("medido_em", desde).order("medido_em", { ascending: false }).limit(500); if (error) throw error; return data ?? []; },
  contarMedidas: async (pac, desde) => (await admin.from("pep_medidas_paciente").select("id", { count: "exact", head: true }).eq("paciente_id", pac).gte("criado_em", desde)).count ?? 0,
  inserirMedida: async (row) => { const { error } = await admin.from("pep_medidas_paciente").insert(row); if (error) throw error; },
  remediosContinuos: async (pac, desde) => {
    const at = await admin.from("pep_atendimentos").select("id").eq("paciente_id", pac).limit(500); if (at.error) throw at.error;
    const ids = (at.data ?? []).map((x: any) => x.id); if (!ids.length) return [];
    const pr = await admin.from("pep_prescricoes").select("id,data_prescricao").in("atendimento_id", ids).gte("data_prescricao", desde).limit(500); if (pr.error) throw pr.error;
    const datas: Record<string, string> = {}; (pr.data ?? []).forEach((x: any) => { datas[x.id] = String(x.data_prescricao || ""); });
    const pids = Object.keys(datas); if (!pids.length) return [];
    const it = await admin.from("pep_prescricao_itens").select("prescricao_id,medicamento,concentracao,dose,frequencia").in("prescricao_id", pids).eq("uso_continuo", true).limit(1000); if (it.error) throw it.error;
    return (it.data ?? []).map((x: any) => ({ medicamento: x.medicamento, concentracao: x.concentracao, dose: x.dose, frequencia: x.frequencia, data: datas[x.prescricao_id] || null })); },
  conciliacoesDoPaciente: async (pac) => { const { data, error } = await admin.from("pep_conciliacoes").select("id,criado_em,agenda_id").eq("paciente_id", pac).order("criado_em", { ascending: false }).limit(20);
    if (error) throw error; return data ?? []; },
  inserirConciliacao: async (row) => { const { error } = await admin.from("pep_conciliacoes").insert(row); if (error) throw error; },
  // pré-consulta: exames enviados pelo paciente ficam junto dos anexos da ficha (só profissionais leem; o paciente vê só nome e data)
  examesDoPaciente: async (pac) => { const { data, error } = await admin.from("pep_anexos").select("id,agenda_id,nome_arquivo,tipo,criado_em")
    .eq("paciente_id", pac).eq("origem", "portal").order("criado_em", { ascending: false }).limit(200); if (error) throw error; return data ?? []; },
  inserirAnexo: async (row) => { const { data, error } = await admin.from("pep_anexos").insert(row).select("id").single(); if (error) throw error; return data.id; },
  removerAnexo: async (id, pac) => { const { data, error } = await admin.from("pep_anexos").delete().eq("id", id).eq("paciente_id", pac).eq("origem", "portal").select("id");
    if (error) throw error; return (data ?? []).length > 0; },
}));

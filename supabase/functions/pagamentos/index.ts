// Ponto de entrada no Supabase (Deno). Toda a lógica está em handler.ts.
// Segredos: ASAAS_API_KEY (chave do Asaas, posta só no painel do Supabase) e ASAAS_AMBIENTE ("sandbox" ou "producao").
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { handle, sandbox } from "./handler.ts";

const URL_SB = Deno.env.get("SUPABASE_URL")!;
const admin = createClient(URL_SB, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const env = { ASAAS_API_KEY: Deno.env.get("ASAAS_API_KEY") || undefined, ASAAS_AMBIENTE: Deno.env.get("ASAAS_AMBIENTE") || "sandbox",
  ALLOWED_ORIGIN: Deno.env.get("ALLOWED_ORIGIN") ?? undefined, FUNC_URL: Deno.env.get("PAGAMENTOS_URL") || URL_SB + "/functions/v1/pagamentos" };
const BASE = sandbox(env) ? "https://api-sandbox.asaas.com/v3" : "https://api.asaas.com/v3";
const COLS = "id,profissional_id,paciente_id,nome,telefone,data,hora,status,modalidade,valor,pagamento_status,asaas_cobranca_id,asaas_cliente_id,pix_tentativas,pago_em,valor_pago,link_video,dados_paciente";

Deno.serve((req) => handle(req, {
  env, agora: () => Date.now(), aleatorio: (n) => crypto.getRandomValues(new Uint8Array(n)), esperar: (ms) => new Promise((r) => setTimeout(r, ms)),
  asaas: async (metodo, caminho, corpo) => {
    const r = await fetch(BASE + caminho, { method: metodo, signal: AbortSignal.timeout(15000), headers: { "access_token": env.ASAAS_API_KEY || "",
      "content-type": "application/json", "user-agent": "PEP-Clinico" }, ...(corpo !== undefined && metodo !== "GET" ? { body: JSON.stringify(corpo) } : {}) });
    let json: unknown = null; try { json = await r.json(); } catch { /* sem corpo */ }
    return { status: r.status, json };
  },
  sistema: async (chave) => (await admin.from("pep_sistema").select("valor").eq("chave", chave).maybeSingle()).data?.valor ?? null,
  porHash: async (h) => (await admin.from("pep_agenda").select(COLS).or(`token_hash.eq.${h},token_email_hash.eq.${h}`).limit(1).maybeSingle()).data,
  porId: async (id) => (await admin.from("pep_agenda").select(COLS).eq("id", id).maybeSingle()).data,
  porCobranca: async (c) => (await admin.from("pep_agenda").select(COLS).eq("asaas_cobranca_id", c).maybeSingle()).data,
  atualizar: async (id, patch) => { const { error } = await admin.from("pep_agenda").update(patch).eq("id", id); if (error) throw error; },
  paciente: async (id) => (await admin.from("pep_pacientes").select("nome,cpf,email").eq("id", id).maybeSingle()).data,
  registrarEvento: async (ev) => { const { error } = await admin.from("pep_pagamento_eventos").insert(ev); if (error && error.code !== "23505") throw error; return !error; },
  quem: async (auth) => {
    const jwt = (auth || "").replace(/^Bearer\s+/i, "");
    if (!jwt) return null;
    const { data } = await admin.auth.getUser(jwt);
    if (!data?.user) return null;
    // cliente com o login da pessoa: as regras do banco (equipe e 2 fatores) valem aqui também
    const user = createClient(URL_SB, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: `Bearer ${jwt}` } } });
    const [papel, mfa] = await Promise.all([user.rpc("pep_papel"), user.rpc("pep_mfa_ok")]);
    return { id: data.user.id, papel: (papel.data as string) ?? null, mfa: mfa.data === true,
      veAgenda: async (id) => !!(await user.from("pep_agenda").select("id").eq("id", id).maybeSingle()).data };
  },
}));

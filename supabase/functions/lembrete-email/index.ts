// Ponto de entrada no Supabase (Deno). Toda a lógica está em handler.ts.
// Usa os mesmos segredos de e-mail da função enviar-documento (EMAIL_API_KEY, EMAIL_FROM, EMAIL_FROM_NAME, EMAIL_PROVIDER).
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { handle } from "./handler.ts";

const URL_SB = Deno.env.get("SUPABASE_URL")!;
const admin = createClient(URL_SB, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const COLS = "id,profissional_id,paciente_id,nome,data,hora,status,modalidade,valor,pagamento_status,dados_paciente,lembrete_email_em";
const env = { EMAIL_API_KEY: Deno.env.get("EMAIL_API_KEY"), EMAIL_FROM: Deno.env.get("EMAIL_FROM"), EMAIL_FROM_NAME: Deno.env.get("EMAIL_FROM_NAME"),
  EMAIL_PROVIDER: Deno.env.get("EMAIL_PROVIDER"), ALLOWED_ORIGIN: Deno.env.get("ALLOWED_ORIGIN") ?? undefined };

Deno.serve((req) => handle(req, {
  env, agora: () => Date.now(), aleatorio: (n) => crypto.getRandomValues(new Uint8Array(n)), fetch,
  sistema: async (chave) => (await admin.from("pep_sistema").select("valor").eq("chave", chave).maybeSingle()).data?.valor ?? null,
  pendentes: async (de, ate) => (await admin.from("pep_agenda").select(COLS).gte("data", de).lte("data", ate).in("status", ["marcada", "confirmada"]).is("lembrete_email_em", null)).data ?? [],
  porId: async (id) => (await admin.from("pep_agenda").select(COLS).eq("id", id).maybeSingle()).data,
  medico: async (owner) => { const c = (await admin.from("pep_agenda_config").select("config").eq("owner_id", owner).maybeSingle()).data; return (c?.config as any)?.nome_publico ?? null; },
  emailPaciente: async (id) => (await admin.from("pep_pacientes").select("email").eq("id", id).maybeSingle()).data?.email ?? null,
  atualizar: async (id, patch) => { await admin.from("pep_agenda").update(patch).eq("id", id); },
  quem: async (auth) => {
    const jwt = (auth || "").replace(/^Bearer\s+/i, "");
    if (!jwt) return null;
    const { data } = await admin.auth.getUser(jwt);
    if (!data?.user) return null;
    const user = createClient(URL_SB, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: `Bearer ${jwt}` } } });
    const [papel, mfa] = await Promise.all([user.rpc("pep_papel"), user.rpc("pep_mfa_ok")]);
    return { id: data.user.id, papel: (papel.data as string) ?? null, mfa: mfa.data === true,
      veAgenda: async (id) => !!(await user.from("pep_agenda").select("id").eq("id", id).maybeSingle()).data };
  },
}));

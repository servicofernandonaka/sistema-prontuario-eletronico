// Ponto de entrada no Supabase (Deno). Toda a lógica está em handler.ts. Publicar SEM exigir login (verify_jwt = false):
// o paciente entra pelo token do link; o médico é conferido aqui pelo login do PEP.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { handle } from "./handler.ts";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

Deno.serve((req) => handle(req, {
  env: { ALLOWED_ORIGIN: Deno.env.get("ALLOWED_ORIGIN") ?? undefined, TURN_URLS: Deno.env.get("TURN_URLS") ?? undefined,
    TURN_USER: Deno.env.get("TURN_USER") ?? undefined, TURN_PASS: Deno.env.get("TURN_PASS") ?? undefined },
  agora: () => Date.now(), aleatorio: (n) => crypto.getRandomValues(new Uint8Array(n)),
  usuario: async (jwt) => (await admin.auth.getUser(jwt)).data.user?.id ?? null,
  papel: async (uid) => (await admin.from("pep_equipe").select("papel").eq("user_id", uid).eq("ativo", true).maybeSingle()).data?.papel ?? null,
  agenda: async (id) => (await admin.from("pep_agenda").select("*").eq("id", id).maybeSingle()).data,
  // aceita também o link do lembrete por e-mail (etapa 6)
  agendaPorHash: async (h) => (await admin.from("pep_agenda").select("*").or(`token_hash.eq.${h},token_email_hash.eq.${h}`).limit(1).maybeSingle()).data,
  agendaDoDia: async (uid, de, ate) => { let q = admin.from("pep_agenda").select("*").gte("data", de).lte("data", ate).order("data").order("hora").limit(100);
    if (uid) q = q.eq("profissional_id", uid); return (await q).data ?? []; },
  registro: async (id) => (await admin.from("pep_teleconsultas").select("*").eq("agenda_id", id).maybeSingle()).data,
  registroPorHash: async (h) => (await admin.from("pep_teleconsultas").select("*").eq("token_paciente_hash", h).maybeSingle()).data,
  salvarRegistro: async (r) => { const { error } = await admin.from("pep_teleconsultas").upsert(r, { onConflict: "agenda_id" }); if (error) throw error; },
  enviarSinal: async (sala, de, tipo, dado) => { const { data, error } = await admin.from("pep_tele_sinais").insert({ agenda_id: sala, de, tipo, dado }).select("id").single(); if (error) throw error; return data.id; },
  lerSinais: async (sala, desde, de) => (await admin.from("pep_tele_sinais").select("id,de,tipo,dado").eq("agenda_id", sala).eq("de", de).gt("id", desde).order("id").limit(200)).data ?? [],
  ultimoSinal: async (sala) => (await admin.from("pep_tele_sinais").select("id").eq("agenda_id", sala).order("id", { ascending: false }).limit(1).maybeSingle()).data?.id ?? 0,
  contarSinaisRecentes: async (sala, de, desde) => (await admin.from("pep_tele_sinais").select("id", { count: "exact", head: true }).eq("agenda_id", sala).eq("de", de).gte("criado_em", desde)).count ?? 0,
  limparSinais: async (antes) => { await admin.from("pep_tele_sinais").delete().lt("criado_em", antes); },
}));

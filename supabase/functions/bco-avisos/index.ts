// APP B10 · CRM Financiero · Aviso diario por email (Supabase Edge Function «bco-avisos»)
// Cada mañana (pg_cron, migración 82) crea las tareas de renovación y envía un correo SOLO si hay algo pendiente:
//   · tareas de hoy o atrasadas
//   · productos del pool que vencen dentro de 90, 60, 30, 15 o 7 días (ese día exacto) o que ya han vencido sin actualizar
// Destino: tesoreria.bco_ajustes «email_avisos» (se cambia en la app: CRM Financiero › Ajustes).
// Envío: Microsoft Graph (Office 365) con un registro de aplicación de Entra ID con permiso Mail.Send.
// Secretos (Supabase › Edge Functions › Secrets): MS_TENANT_ID, MS_CLIENT_ID, MS_CLIENT_SECRET, MS_SENDER (buzón que envía),
//   CRON_SECRET (el mismo que el secreto «bco_cron_secret» del Vault que usa la tarea programada).
// Llamadas: la tarea programada (cabecera x-cron-secret) o la app con «Enviar un correo de prueba» (usuario con edición en «bancos»).
// Desplegar con: supabase functions deploy bco-avisos --no-verify-jwt   (la función comprueba ella misma quién llama)
import { createClient } from "npm:@supabase/supabase-js@2";

const URL_SB = Deno.env.get("SUPABASE_URL")!;
const cors = { "Access-Control-Allow-Origin":"*", "Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type, x-cron-secret", "Access-Control-Allow-Methods":"POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status:s, headers:{ ...cors, "Content-Type":"application/json" } });
const fec = (k: string) => `${k.slice(8,10)}/${k.slice(5,7)}/${k.slice(0,4)}`;
const eur = (v: number | null) => v == null ? "" : Math.round(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".") + " €";
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;" } as Record<string,string>)[c]);
const hoyMadrid = () => new Intl.DateTimeFormat("en-CA", { timeZone:"Europe/Madrid" }).format(new Date());
const dias = (k: string, h: string) => Math.round((Date.parse(k + "T00:00:00Z") - Date.parse(h + "T00:00:00Z")) / 86400000);
const AVISO_DIAS = [90, 60, 30, 15, 7];

async function enviarGraph(para: string, asunto: string, html: string){
  const t = Deno.env.get("MS_TENANT_ID"), c = Deno.env.get("MS_CLIENT_ID"), s = Deno.env.get("MS_CLIENT_SECRET"), from = Deno.env.get("MS_SENDER");
  if (!t || !c || !s || !from) throw new Error("Faltan los secretos de Office 365 (MS_TENANT_ID, MS_CLIENT_ID, MS_CLIENT_SECRET, MS_SENDER)");
  const tk = await fetch(`https://login.microsoftonline.com/${t}/oauth2/v2.0/token`, { method:"POST", headers:{ "Content-Type":"application/x-www-form-urlencoded" },
    body:new URLSearchParams({ client_id:c, client_secret:s, scope:"https://graph.microsoft.com/.default", grant_type:"client_credentials" }) });
  const tj = await tk.json(); if (!tk.ok) throw new Error("Office 365 no da acceso: " + (tj.error_description || tj.error || tk.status));
  const r = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(from)}/sendMail`, { method:"POST", headers:{ Authorization:"Bearer " + tj.access_token, "Content-Type":"application/json" },
    body:JSON.stringify({ message:{ subject:asunto, body:{ contentType:"HTML", content:html }, toRecipients:para.split(/[;,]/).map(x => x.trim()).filter(Boolean).map(a => ({ emailAddress:{ address:a } })) }, saveToSentItems:false }) });
  if (!r.ok) throw new Error("Office 365 no ha enviado el correo: " + r.status + " " + (await r.text()).slice(0, 300));
}

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers:cors });
  const admin = createClient(URL_SB, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth:{ persistSession:false } });
  let prueba = false;
  // ¿Quién llama? La tarea programada (secreto) o un usuario con permiso de edición en el CRM Financiero
  const cron = req.headers.get("x-cron-secret");
  if (cron){ if (cron !== Deno.env.get("CRON_SECRET")) return json({ error:"no autorizado" }, 401); }
  else {
    const auth = req.headers.get("Authorization") || "";
    const u = createClient(URL_SB, Deno.env.get("SUPABASE_ANON_KEY")!, { global:{ headers:{ Authorization:auth } }, auth:{ persistSession:false } });
    const p = await u.schema("core").rpc("puede", { p_modulo:"bancos", p_nivel:"editar" });
    if (p.error || p.data !== true) return json({ error:"no autorizado" }, 401);
    try { prueba = !!(await req.json()).prueba; } catch { prueba = true; }
  }
  try{
    const ts = admin.schema("tesoreria");
    const aj = await ts.from("bco_ajustes").select("clave,valor"); if (aj.error) throw aj.error;
    const A = Object.fromEntries((aj.data || []).map(x => [x.clave, x.valor]));
    const para = (A.email_avisos || "").trim();
    if (!para) return json({ mensaje:"No hay correo de avisos: ponlo en Ajustes" });
    if (!prueba && A.avisos_activos === "no") return json({ mensaje:"Avisos desactivados" });
    await ts.rpc("bco_renovaciones_int");
    const h = hoyMadrid();
    const [en, pr, ta] = await Promise.all([ts.from("bco_entidades").select("id,nombre,estado"), ts.from("bco_productos").select("id,entidad_id,padre_id,tipo,nombre,limite,vencimiento,estado"),
      ts.from("bco_tareas").select("id,entidad_id,titulo,fecha,origen").eq("hecha", false).lte("fecha", h).order("fecha")]);
    for (const r of [en, pr, ta]) if (r.error) throw r.error;
    const nom = (id: number | null) => (en.data!.find(e => e.id === id) || { nombre:"" }).nombre;
    const pool = new Set(en.data!.filter(e => e.estado === "pool").map(e => e.id));
    const ven = pr.data!.filter(p => p.estado === "vigente" && !p.padre_id && p.vencimiento && pool.has(p.entidad_id))
      .map(p => ({ ...p, d:dias(p.vencimiento, h) })).filter(p => p.d < 0 || AVISO_DIAS.includes(p.d) || (prueba && p.d <= 90)).sort((a, b) => a.d - b.d);
    const tar = ta.data!;
    if (!prueba && !ven.length && !tar.length) return json({ mensaje:"Nada pendiente: no se envía correo" });
    const st = "font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#1E1D1B";
    const th = (t: string, r = false) => `<th style="text-align:${r ? "right" : "left"};background:#17375D;color:#fff;padding:6px 10px;font-weight:600">${t}</th>`;
    const td = (t: string, r = false, x = "") => `<td style="text-align:${r ? "right" : "left"};padding:6px 10px;border-bottom:1px solid #ddd;${x}">${t}</td>`;
    let html = `<div style="${st}"><p>Buenos días. Esto es lo que tienes pendiente hoy en el CRM Financiero de la APP B10${prueba ? " (correo de prueba)" : ""}:</p>`;
    if (tar.length) html += `<h3 style="margin:18px 0 6px">Tareas para hoy o atrasadas (${tar.length})</h3><table style="border-collapse:collapse">${"<tr>" + th("Fecha") + th("Tarea") + th("Entidad") + "</tr>"}` +
      tar.map(t => "<tr>" + td(fec(t.fecha), false, t.fecha < h ? "color:#B42318;font-weight:600" : "") + td(esc(t.titulo)) + td(esc(nom(t.entidad_id))) + "</tr>").join("") + "</table>";
    if (ven.length) html += `<h3 style="margin:18px 0 6px">Vencimientos</h3><table style="border-collapse:collapse">${"<tr>" + th("Entidad") + th("Producto") + th("Límite", true) + th("Vence") + th("Días", true) + "</tr>"}` +
      ven.map(p => "<tr>" + td(esc(nom(p.entidad_id))) + td(esc(p.nombre || p.tipo)) + td(eur(p.limite), true) + td(fec(p.vencimiento), false, p.d < 30 ? "color:#B42318;font-weight:600" : p.d < 90 ? "color:#8A6A00;font-weight:600" : "") +
        td(p.d < 0 ? "vencido" : String(p.d), true) + "</tr>").join("") + "</table>" + (ven.some(p => p.d < 0) ? `<p style="color:#B42318">Los productos vencidos siguen como vigentes: si se han renovado, actualiza su vencimiento en la ficha.</p>` : "");
    if (prueba && !ven.length && !tar.length) html += "<p>No hay nada pendiente: un día normal no se enviaría ningún correo.</p>";
    html += `<p style="color:#777;font-size:12px;margin-top:22px">APP B10 · Finanzas › Tesorería › CRM Financiero. Cambia el correo de los avisos en Ajustes.</p></div>`;
    const asunto = (prueba ? "[Prueba] " : "") + `CRM Financiero: ${tar.length} tarea${tar.length === 1 ? "" : "s"}` + (ven.length ? ` y ${ven.length} vencimiento${ven.length === 1 ? "" : "s"}` : "") + ` · ${fec(h)}`;
    await enviarGraph(para, asunto, html);
    return json({ mensaje:`Correo enviado a ${para}` });
  } catch(e){ console.error(e); return json({ error:String((e as Error).message || e) }, 500); }
});

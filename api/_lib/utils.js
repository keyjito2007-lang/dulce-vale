"use strict";

/* =====================================================================
   Utilidades compartidas por las funciones serverless de Dulce Valentina.
   La carpeta empieza con "_" para que Vercel NO la publique como endpoint.
   ===================================================================== */

// Modelos de Gemini que se prueban en orden (Flash-Lite: rápido y con plan gratuito).
// Si defines GEMINI_MODEL en Vercel, ese se prueba primero.
// Si un modelo ya no existe (error 404), se pasa al siguiente automáticamente.
const MODELOS_POR_DEFECTO = [
  "gemini-3.1-flash-lite",
  "gemini-3.5-flash-lite",
  "gemini-2.5-flash-lite",
];

/** Error con código HTTP y un mensaje seguro para mostrar al cliente. */
function errorHttp(status, publico) {
  const err = new Error(publico);
  err.status = status;
  err.publico = publico;
  return err;
}

/** Limpia texto: quita etiquetas HTML y caracteres de control, y recorta el largo. */
function limpiar(texto, max) {
  return String(texto ?? "")
    .replace(/<[^>]*>/g, "")
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/** Lee el cuerpo JSON de la petición (Vercel ya lo convierte a objeto en la mayoría de casos). */
function leerCuerpo(req) {
  let cuerpo = req.body;
  if (typeof cuerpo === "string") {
    try { cuerpo = JSON.parse(cuerpo); } catch (_) { cuerpo = null; }
  }
  if (!cuerpo || typeof cuerpo !== "object" || Array.isArray(cuerpo)) {
    throw errorHttp(400, "La petición no tiene el formato correcto.");
  }
  return cuerpo;
}

/**
 * Límite sencillo por IP (en memoria): evita que alguien gaste tu cuota gratuita de Gemini.
 * Nota: cada instancia serverless tiene su propia memoria, así que es una protección básica.
 */
const visitas = new Map();
function permitirPeticion(req, maximo = 8, ventanaMs = 60000) {
  const ip = String(req.headers["x-forwarded-for"] || (req.socket && req.socket.remoteAddress) || "anonimo")
    .split(",")[0].trim();
  const ahora = Date.now();
  const recientes = (visitas.get(ip) || []).filter((t) => ahora - t < ventanaMs);
  if (recientes.length >= maximo) {
    visitas.set(ip, recientes);
    return false;
  }
  recientes.push(ahora);
  visitas.set(ip, recientes);
  if (visitas.size > 500) {
    for (const [clave, lista] of visitas) {
      if (!lista.some((t) => ahora - t < ventanaMs)) visitas.delete(clave);
    }
  }
  return true;
}

/** Datos de Supabase tomados de las variables de entorno (solo URL y clave anon, públicas). */
function configSupabase() {
  const url = String(process.env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
  const anon = String(process.env.SUPABASE_ANON_KEY || "").trim();
  if (!/^https:\/\//.test(url) || !anon) return null;
  return { url, anon };
}

/** Lee del catálogo en Supabase solo los postres disponibles y con precio. Devuelve null si no se puede. */
async function catalogoDesdeSupabase() {
  const cfg = configSupabase();
  if (!cfg) return null;
  try {
    const consulta = `${cfg.url}/rest/v1/productos`
      + "?select=id,nombre,descripcion,precio,categoria,porciones,sabor,dias_anticipacion"
      + "&disponible=eq.true&precio=gt.0&order=destacado.desc,created_at.asc&limit=60";
    const r = await fetch(consulta, {
      headers: { apikey: cfg.anon, Authorization: `Bearer ${cfg.anon}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return null;
    const lista = await r.json();
    return Array.isArray(lista) ? lista : null;
  } catch (_) {
    return null;
  }
}

/** Deja un producto con tipos y largos seguros. Devuelve null si le falta lo esencial. */
function limpiarProducto(p) {
  if (!p || typeof p !== "object") return null;
  const id = limpiar(p.id, 64);
  const nombre = limpiar(p.nombre, 120);
  const precio = Number(p.precio);
  if (!id || !nombre || !(precio > 0)) return null;
  return {
    id,
    nombre,
    descripcion: limpiar(p.descripcion, 300),
    precio: Math.round(precio * 100) / 100,
    categoria: limpiar(p.categoria, 60),
    porciones: limpiar(p.porciones, 60),
    sabor: limpiar(p.sabor, 80),
    dias_anticipacion: p.dias_anticipacion == null ? null : (parseInt(p.dias_anticipacion, 10) || null),
  };
}

/**
 * Llama a Gemini (API generateContent) y devuelve el JSON que respondió.
 * La clave GEMINI_API_KEY solo existe en el servidor (variable de entorno de Vercel).
 */
async function llamarGemini({ sistema, usuario, temperatura = 0.6, maxTokens = 600 }) {
  const clave = String(process.env.GEMINI_API_KEY || "").trim();
  if (!clave) throw errorHttp(503, "El asistente todavía no está configurado.");

  const modelos = [...new Set(
    [process.env.GEMINI_MODEL, ...MODELOS_POR_DEFECTO].map((m) => String(m || "").trim()).filter(Boolean)
  )];

  let ultimoEstado = 0;
  for (const modelo of modelos) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelo)}:generateContent`;
    let resp;
    try {
      resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": clave },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: sistema }] },
          contents: [{ role: "user", parts: [{ text: usuario }] }],
          generationConfig: {
            temperature: temperatura,
            maxOutputTokens: maxTokens,
            responseMimeType: "application/json",
          },
        }),
        signal: AbortSignal.timeout(20000),
      });
    } catch (err) {
      console.error("Gemini: fallo de red o tiempo de espera:", err.name);
      throw errorHttp(504, "El asistente tardó demasiado. Intenta de nuevo.");
    }

    ultimoEstado = resp.status;
    if (resp.status === 404) continue; // modelo no disponible: probar el siguiente
    if (resp.status === 429) throw errorHttp(429, "Hay muchas consultas en este momento. Intenta en un minuto.");
    if (!resp.ok) {
      // Se registra solo el código (nunca la clave) para poder depurar en los logs de Vercel.
      console.error("Gemini respondió con error HTTP", resp.status, modelo);
      throw errorHttp(502, "El asistente no pudo responder ahora. Intenta más tarde.");
    }

    const datos = await resp.json().catch(() => null);
    const partes = (((datos || {}).candidates || [])[0] || {}).content;
    const texto = ((partes && partes.parts) || [])
      .filter((p) => typeof p.text === "string" && !p.thought)
      .map((p) => p.text)
      .join("")
      .trim();
    if (!texto) throw errorHttp(502, "El asistente no devolvió una respuesta. Intenta de nuevo.");
    try {
      return JSON.parse(texto);
    } catch (_) {
      throw errorHttp(502, "El asistente respondió en un formato inesperado. Intenta de nuevo.");
    }
  }

  console.error("Gemini: ningún modelo disponible. Último código:", ultimoEstado);
  throw errorHttp(502, "El asistente no está disponible por ahora.");
}

/** Responde con el error correcto sin exponer detalles internos. */
function manejarError(res, err) {
  if (err && err.status) {
    return res.status(err.status).json({ error: err.publico });
  }
  console.error("Error inesperado:", err && err.message);
  return res.status(500).json({ error: "Ocurrió un error inesperado. Intenta de nuevo." });
}

module.exports = {
  errorHttp,
  limpiar,
  leerCuerpo,
  permitirPeticion,
  configSupabase,
  catalogoDesdeSupabase,
  limpiarProducto,
  llamarGemini,
  manejarError,
};

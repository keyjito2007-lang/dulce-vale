/* ============================================================
   Dulce Valentina — Lógica del frontend (catálogo, carrito,
   pedido por WhatsApp, asistente de antojos con IA y panel de la dueña)
   ============================================================ */
"use strict";
// ===================== CONFIGURACIÓN (edita SOLO las líneas 9, 10 y 11) ====
// Supabase → Project Settings → API. La "anon key" es pública: la protegen las políticas RLS.
// NUNCA pegues aquí la clave "service_role".
const SUPABASE_URL = "https://jebhvmohhtglawupkuav.supabase.co";               // LÍNEA 9: pega tu Project URL (ej. https://abcd1234.supabase.co)
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImplYmh2bW9oaHRnbGF3dXBrdWF2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc4MjEwODgsImV4cCI6MjExMzM5NzA4OH0.njP7l1ggVbhq3mfMPFkZl0Ngm1Jtddv69us4Z7xA9y8";          // LÍNEA 10: pega tu clave "anon public"
const WHATSAPP_NUMBER = "51917474413"; // LÍNEA 11: WhatsApp de la dueña, formato internacional SIN "+" (ej. 51987654321)

// ===================== (de aquí para abajo no necesitas cambiar nada) =====================

/* ------------------------------------------------------------
   1. CONSTANTES Y ESTADO
   ------------------------------------------------------------ */
const MONEDA = "PEN";
const MAX_CANTIDAD = 20;
const CLAVE_CARRITO = "dv_carrito_v1";
const LIMITES = { nombre: 80, dedicatoria: 120, nota: 200, direccion: 150, pregunta: 300, busqueda: 60 };
const TIPOS_IMAGEN = ["image/jpeg", "image/png", "image/webp"];
const MAX_BYTES_IMAGEN = 5 * 1024 * 1024; // 5 MB (igual que el bucket)

// Imagen de relleno si una foto no carga (cupcake sobre fondo crema)
const IMG_VACIA = "data:image/svg+xml;utf8," + encodeURIComponent(
  "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 200 200'><rect width='200' height='200' fill='#F3E3D3'/>" +
  "<text x='100' y='120' font-size='72' text-anchor='middle'>🧁</text></svg>"
);

// Cliente de Supabase (solo si las claves están pegadas y la librería cargó)
const sb = (SUPABASE_URL && SUPABASE_ANON_KEY && window.supabase)
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
  : null;

const estado = {
  productos: [],
  categoria: "TODOS",
  busqueda: "",
  carrito: [],
  usandoRespaldo: false,
  admin: false,            // true solo si Supabase confirmó que el usuario está en "admins"
  tabAdmin: "productos",
  detalle: { producto: null, cantidad: 1, foto: 0 },
  form: null,              // estado del formulario de producto (panel de la dueña)
};

/* ------------------------------------------------------------
   2. UTILIDADES (selección, limpieza de texto, formato)
   ------------------------------------------------------------ */
const $ = (sel, ctx = document) => ctx.querySelector(sel);
const $$ = (sel, ctx = document) => Array.from(ctx.querySelectorAll(sel));

/** Escapa texto antes de ponerlo en innerHTML (evita XSS). */
function esc(texto) {
  return String(texto ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

/** Limpia lo que escribe el usuario: quita etiquetas HTML, caracteres de control y recorta el largo. */
function limpiar(texto, max) {
  return String(texto ?? "")
    .replace(/<[^>]*>/g, "")
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

const formatoPrecio = (n) => `${MONEDA} ${Number(n || 0).toFixed(2)}`;
const tienePrecio = (p) => Number(p.precio) > 0;
const vendible = (p) => p.disponible && tienePrecio(p);
const normalizar = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Solo permite imágenes relativas (img/...) o de https. Evita "javascript:" y similares. */
function imgSrc(url) {
  const u = String(url ?? "").trim();
  return /^(https:\/\/|img\/|\/img\/)/.test(u) ? u : IMG_VACIA;
}

function fechaLocalISO(fecha) {
  const desfase = fecha.getTimezoneOffset() * 60000;
  return new Date(fecha.getTime() - desfase).toISOString().slice(0, 10);
}
function fechaBonita(iso) {
  const [a, m, d] = String(iso).split("-");
  return a && m && d ? `${d}/${m}/${a}` : iso;
}

function toast(mensaje, tipo = "ok") {
  const caja = $("#toasts");
  const el = document.createElement("div");
  el.className = "toast" + (tipo === "error" ? " error" : "");
  el.textContent = mensaje;
  caja.appendChild(el);
  setTimeout(() => el.remove(), 3800);
}

/** Si una foto no carga, se reemplaza por la imagen de relleno. */
document.addEventListener("error", (e) => {
  const img = e.target;
  if (img && img.tagName === "IMG" && !img.dataset.fallo) {
    img.dataset.fallo = "1";
    img.src = IMG_VACIA;
  }
}, true);

/* ------------------------------------------------------------
   3. MODALES Y BLOQUEO DE SCROLL
   ------------------------------------------------------------ */
function actualizarScroll() {
  const abierto = $$(".modal").some((m) => !m.hidden)
    || $("#carrito").classList.contains("abierto")
    || !$("#admin-root").hidden;
  document.body.classList.toggle("sin-scroll", abierto);
}
function abrirModal(el) {
  el.hidden = false;
  actualizarScroll();
  const primero = el.querySelector("input, textarea, button:not(.btn-cerrar)");
  if (primero) setTimeout(() => primero.focus({ preventScroll: true }), 30);
}
function cerrarModal(el) {
  el.hidden = true;
  if (el.dataset.temporal) el.remove(); // los modales creados por JS se destruyen
  actualizarScroll();
}

/* ------------------------------------------------------------
   4. CARGA DEL CATÁLOGO (Supabase o productos.json de respaldo)
   ------------------------------------------------------------ */
function normalizaProducto(p) {
  return {
    id: String(p.id),
    nombre: String(p.nombre ?? "Postre"),
    descripcion: p.descripcion ?? "",
    precio: Number(p.precio) || 0,
    categoria: String(p.categoria || "Postres"),
    imagen_url: p.imagen_url || "",
    imagenes_extra: Array.isArray(p.imagenes_extra) ? p.imagenes_extra : [],
    porciones: p.porciones || "",
    sabor: p.sabor || "",
    dias_anticipacion: p.dias_anticipacion == null ? null : Number(p.dias_anticipacion),
    disponible: p.disponible !== false,
    destacado: !!p.destacado,
  };
}

async function cargarProductos() {
  estado.usandoRespaldo = false;

  if (sb) {
    const { data, error } = await sb
      .from("productos")
      .select("*")
      .order("destacado", { ascending: false })
      .order("created_at", { ascending: true });
    if (!error && Array.isArray(data)) {
      estado.productos = data.map(normalizaProducto);
      return;
    }
    console.warn("No se pudo leer Supabase, uso el respaldo:", error);
    toast("No pude conectar con el catálogo en línea. Muestro el de respaldo.", "error");
  }

  try {
    const r = await fetch("productos.json", { cache: "no-store" });
    const lista = await r.json();
    estado.productos = lista.map(normalizaProducto);
    estado.usandoRespaldo = true;
  } catch (err) {
    console.error("No se pudo cargar productos.json", err);
    estado.productos = [];
  }
}

/* ------------------------------------------------------------
   5. CATÁLOGO: filtros, buscador y tarjetas
   ------------------------------------------------------------ */
function categorias() {
  return [...new Set(estado.productos.map((p) => p.categoria).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, "es"));
}

function renderChips() {
  const cats = categorias();
  if (estado.categoria !== "TODOS" && !cats.includes(estado.categoria)) estado.categoria = "TODOS";
  const todos = ["TODOS", ...cats];
  $("#chips").innerHTML = todos.map((c) => `
    <button type="button" class="chip ${c === estado.categoria ? "activo" : ""}"
      data-accion="filtro" data-cat="${esc(c)}" aria-pressed="${c === estado.categoria}">
      ${esc(c.toUpperCase())}
    </button>`).join("");
}

function tarjetaHTML(p) {
  const agotado = !p.disponible;
  const textoPrecio = tienePrecio(p) ? formatoPrecio(p.precio) : "POR CONFIRMAR";
  let etiqueta = "";
  if (agotado) etiqueta = '<span class="etiqueta etiqueta-agotado">AGOTADO</span>';
  else if (p.destacado) etiqueta = '<span class="etiqueta etiqueta-nuevo">♥ FAVORITO</span>';
  return `
    <article class="tarjeta ${agotado ? "agotado" : ""}">
      <button type="button" class="tarjeta-abrir" data-accion="detalle" data-id="${esc(p.id)}"
        aria-label="Ver detalle de ${esc(p.nombre)}">
        <div class="tarjeta-foto-wrap">
          <img class="tarjeta-foto" src="${esc(imgSrc(p.imagen_url))}" alt="${esc(p.nombre)}" loading="lazy">
          ${etiqueta}
        </div>
        <h3 class="tarjeta-nombre">${esc(p.nombre)}</h3>
      </button>
      <div class="tarjeta-pie">
        <span class="precio">${esc(textoPrecio)}</span>
        <button type="button" class="btn-mas" data-accion="agregar" data-id="${esc(p.id)}"
          ${vendible(p) ? "" : "disabled"} aria-label="Agregar ${esc(p.nombre)} al carrito">+</button>
      </div>
    </article>`;
}

function renderCatalogo() {
  renderChips();
  const q = normalizar(estado.busqueda);
  const lista = estado.productos.filter((p) =>
    (estado.categoria === "TODOS" || p.categoria === estado.categoria) &&
    (!q || normalizar(p.nombre).includes(q))
  );
  $("#aviso-demo").hidden = !estado.usandoRespaldo;
  const msg = $("#estado-catalogo");
  if (!lista.length) {
    msg.hidden = false;
    msg.textContent = estado.productos.length
      ? "No encontré postres con ese filtro. Prueba con otra búsqueda ♥"
      : "Pronto tendremos postres nuevos por aquí ♥";
  } else {
    msg.hidden = true;
  }
  $("#grilla").innerHTML = lista.map(tarjetaHTML).join("");
}

/* ------------------------------------------------------------
   6. DETALLE DEL POSTRE (modal con galería)
   ------------------------------------------------------------ */
function fotosDe(p) {
  return [p.imagen_url, ...p.imagenes_extra].filter(Boolean);
}

function abrirDetalle(id) {
  const p = estado.productos.find((x) => x.id === id);
  if (!p) return;
  estado.detalle = { producto: p, cantidad: 1, foto: 0 };
  const fotos = fotosDe(p);
  const datos = [];
  if (p.porciones) datos.push(["PORCIONES", p.porciones]);
  if (p.sabor) datos.push(["SABOR", p.sabor]);
  if (p.dias_anticipacion) datos.push(["ANTICIPACIÓN", `${p.dias_anticipacion} día(s)`]);

  $("#detalle-contenido").innerHTML = `
    <div class="detalle">
      <div>
        <img class="galeria-principal" id="detalle-foto" src="${esc(imgSrc(fotos[0]))}" alt="${esc(p.nombre)}">
        ${fotos.length > 1 ? `<div class="miniaturas">${fotos.map((f, i) => `
          <button type="button" class="mini ${i === 0 ? "activa" : ""}" data-accion="foto" data-i="${i}" aria-label="Ver foto ${i + 1}">
            <img src="${esc(imgSrc(f))}" alt="">
          </button>`).join("")}</div>` : ""}
      </div>
      <div>
        <h2>${esc(p.nombre)}</h2>
        <p class="detalle-precio">${esc(tienePrecio(p) ? formatoPrecio(p.precio) : "PRECIO POR CONFIRMAR")}</p>
        ${p.disponible ? "" : '<span class="etiqueta etiqueta-agotado etiqueta-grande">AGOTADO</span>'}
        <p>${esc(p.descripcion)}</p>
        ${datos.length ? `<dl class="datos">${datos.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join("")}</dl>` : ""}
        ${vendible(p) ? `
          <div class="selector">
            <span class="etiqueta-campo" style="margin:0">CANTIDAD</span>
            <button type="button" class="btn-cant" data-accion="cant-menos" aria-label="Menos">−</button>
            <strong class="mono" id="detalle-cantidad">1</strong>
            <button type="button" class="btn-cant" data-accion="cant-mas" aria-label="Más">+</button>
          </div>
          <label class="etiqueta-campo" for="detalle-dedicatoria">MENSAJE O DEDICATORIA (OPCIONAL)</label>
          <input type="text" id="detalle-dedicatoria" maxlength="${LIMITES.dedicatoria}" placeholder="Ej.: Feliz cumpleaños, mamá ♥">
          <button type="button" class="btn btn-primario btn-ancho" style="margin-top:16px" data-accion="agregar-detalle">AGREGAR AL CARRITO</button>
        ` : `
          <p class="aviso-agotado">${p.disponible ? "El precio de este postre aún está por confirmar. Escríbenos por WhatsApp para consultarlo ♥" : "Este postre está agotado por ahora. ¡Pronto volverá!"}</p>
          <button type="button" class="btn btn-ancho" disabled>AGREGAR AL CARRITO</button>
        `}
      </div>
    </div>`;
  abrirModal($("#modal-producto"));
}

function cambiarFoto(i) {
  const p = estado.detalle.producto;
  if (!p) return;
  const fotos = fotosDe(p);
  if (!fotos[i]) return;
  estado.detalle.foto = i;
  const img = $("#detalle-foto");
  img.dataset.fallo = "";
  img.src = imgSrc(fotos[i]);
  $$(".mini").forEach((m, idx) => m.classList.toggle("activa", idx === i));
}

function cambiarCantidadDetalle(delta) {
  const n = Math.min(MAX_CANTIDAD, Math.max(1, estado.detalle.cantidad + delta));
  estado.detalle.cantidad = n;
  $("#detalle-cantidad").textContent = n;
}

/* ------------------------------------------------------------
   7. CARRITO (guardado en localStorage del cliente)
   ------------------------------------------------------------ */
function cargarCarrito() {
  try {
    const datos = JSON.parse(localStorage.getItem(CLAVE_CARRITO) || "[]");
    estado.carrito = (Array.isArray(datos) ? datos : [])
      .filter((i) => i && i.id && Number(i.cantidad) > 0)
      .map((i) => ({
        clave: String(i.clave || i.id),
        id: String(i.id),
        nombre: limpiar(i.nombre, 120),
        precio: Number(i.precio) || 0,
        cantidad: Math.min(MAX_CANTIDAD, Math.max(1, parseInt(i.cantidad, 10) || 1)),
        dedicatoria: limpiar(i.dedicatoria, LIMITES.dedicatoria),
        imagen: String(i.imagen || ""),
      }));
  } catch (_) {
    estado.carrito = [];
  }
}
function guardarCarrito() {
  try { localStorage.setItem(CLAVE_CARRITO, JSON.stringify(estado.carrito)); } catch (_) { /* modo privado */ }
}

function agregarAlCarrito(p, cantidad = 1, dedicatoria = "") {
  if (!vendible(p)) {
    toast(p.disponible ? "Ese postre aún no tiene precio confirmado." : "Ese postre está agotado.", "error");
    return false;
  }
  const dedic = limpiar(dedicatoria, LIMITES.dedicatoria);
  const clave = `${p.id}|${dedic.toLowerCase()}`;
  const existente = estado.carrito.find((i) => i.clave === clave);
  if (existente) {
    existente.cantidad = Math.min(MAX_CANTIDAD, existente.cantidad + cantidad);
  } else {
    estado.carrito.push({
      clave, id: p.id, nombre: p.nombre, precio: p.precio,
      cantidad: Math.min(MAX_CANTIDAD, cantidad), dedicatoria: dedic, imagen: p.imagen_url,
    });
  }
  guardarCarrito();
  renderCarrito();
  toast(`${p.nombre} agregado al carrito ♥`);
  return true;
}

/** Quita del carrito lo que ya no existe o se agotó, y actualiza precios. Devuelve los nombres quitados. */
function sincronizarCarrito() {
  if (!estado.productos.length) return [];
  const quitados = [];
  estado.carrito = estado.carrito.filter((item) => {
    const p = estado.productos.find((x) => x.id === item.id);
    if (!p || !vendible(p)) { quitados.push(item.nombre); return false; }
    item.precio = p.precio;
    item.nombre = p.nombre;
    item.imagen = p.imagen_url;
    return true;
  });
  if (quitados.length) guardarCarrito();
  return quitados;
}

function totalCarrito() {
  return estado.carrito.reduce((s, i) => s + i.precio * i.cantidad, 0);
}

function renderCarrito() {
  const cont = $("#carrito-items");
  if (!estado.carrito.length) {
    cont.innerHTML = '<p class="vacio">Tu carrito está vacío. ¡Elige un postre rico! ♥</p>';
  } else {
    cont.innerHTML = estado.carrito.map((it) => `
      <div class="item-carrito">
        <img src="${esc(imgSrc(it.imagen))}" alt="">
        <div class="item-info">
          <strong>${esc(it.nombre)}</strong>
          <span class="mono">${esc(formatoPrecio(it.precio))}</span>
          ${it.dedicatoria ? `<em class="item-dedic">“${esc(it.dedicatoria)}”</em>` : ""}
          <div class="cant">
            <button type="button" class="btn-cant" data-accion="item-menos" data-clave="${esc(it.clave)}" aria-label="Quitar una unidad">−</button>
            <span class="mono">${it.cantidad}</span>
            <button type="button" class="btn-cant" data-accion="item-mas" data-clave="${esc(it.clave)}" aria-label="Agregar una unidad">+</button>
            <button type="button" class="enlace" data-accion="item-quitar" data-clave="${esc(it.clave)}">QUITAR</button>
          </div>
        </div>
      </div>`).join("");
  }

  $("#carrito-total").textContent = formatoPrecio(totalCarrito());
  $("#contador-carrito").textContent = estado.carrito.reduce((s, i) => s + i.cantidad, 0);
  $("#btn-whatsapp").disabled = !estado.carrito.length;
  $("#btn-vaciar").hidden = !estado.carrito.length;
  ajustarFechaMinima();
}

/** La fecha mínima de entrega depende de los días de anticipación de los postres elegidos. */
function ajustarFechaMinima() {
  const campo = $("#cli-fecha");
  const aviso = $("#aviso-anticipacion");
  const dias = Math.max(0, ...estado.carrito.map((it) => {
    const p = estado.productos.find((x) => x.id === it.id);
    return p && p.dias_anticipacion ? p.dias_anticipacion : 0;
  }));
  const minimo = new Date();
  minimo.setDate(minimo.getDate() + dias);
  const minISO = fechaLocalISO(minimo);
  campo.min = minISO;
  if (campo.value && campo.value < minISO) campo.value = "";
  if (dias > 0) {
    aviso.hidden = false;
    aviso.textContent = `Algunos postres necesitan ${dias} día(s) de anticipación. Elige una fecha desde el ${fechaBonita(minISO)}.`;
  } else {
    aviso.hidden = true;
  }
}

function abrirCarrito() {
  const quitados = sincronizarCarrito();
  if (quitados.length) toast(`Ya no están disponibles y se quitaron: ${quitados.join(", ")}`, "error");
  renderCarrito();
  $("#carrito").classList.add("abierto");
  $("#carrito").setAttribute("aria-hidden", "false");
  $("#velo").hidden = false;
  actualizarScroll();
}
function cerrarCarrito() {
  $("#carrito").classList.remove("abierto");
  $("#carrito").setAttribute("aria-hidden", "true");
  $("#velo").hidden = true;
  actualizarScroll();
}

function cambiarCantidadItem(clave, delta) {
  const item = estado.carrito.find((i) => i.clave === clave);
  if (!item) return;
  item.cantidad += delta;
  if (item.cantidad <= 0) estado.carrito = estado.carrito.filter((i) => i.clave !== clave);
  item.cantidad = Math.min(MAX_CANTIDAD, item.cantidad);
  guardarCarrito();
  renderCarrito();
}

/* ------------------------------------------------------------
   8. PEDIDO POR WHATSAPP
   ------------------------------------------------------------ */
function armarMensajeWhatsApp(d) {
  const lineas = ["¡Hola Dulce Valentina! ♥ Quiero hacer este pedido:", ""];
  estado.carrito.forEach((it) => {
    lineas.push(`• ${it.cantidad} x ${it.nombre} (${formatoPrecio(it.precio)} c/u) = ${formatoPrecio(it.precio * it.cantidad)}`);
    if (it.dedicatoria) lineas.push(`   Dedicatoria: "${it.dedicatoria}"`);
  });
  lineas.push("", `TOTAL: ${formatoPrecio(totalCarrito())}`, "");
  lineas.push(`Nombre: ${d.nombre}`);
  lineas.push(`Fecha de entrega deseada: ${fechaBonita(d.fecha)}`);
  lineas.push(`Entrega: ${d.entrega}${d.entrega === "Delivery" ? ` — ${d.direccion}` : ""}`);
  if (d.nota) lineas.push(`Nota: ${d.nota}`);
  lineas.push("", "Quedo pendiente de tu confirmación para el pago por Yape / Plin. ¡Gracias!");
  return lineas.join("\n");
}

function enviarPedido(e) {
  e.preventDefault();

  const quitados = sincronizarCarrito();
  if (quitados.length) {
    toast(`Se quitaron por agotados: ${quitados.join(", ")}`, "error");
    renderCarrito();
  }
  if (!estado.carrito.length) { toast("Tu carrito está vacío.", "error"); return; }

  // Validación del número de WhatsApp (constante de la línea 11)
  const numero = String(WHATSAPP_NUMBER).replace(/\D/g, "");
  if (!/^\d{9,15}$/.test(numero) || /X/i.test(WHATSAPP_NUMBER)) {
    toast("Falta configurar el número de WhatsApp (línea 11 de app.js).", "error");
    return;
  }

  // Lectura y limpieza de los datos del cliente
  const entrega = ($('input[name="entrega"]:checked') || {}).value === "Delivery" ? "Delivery" : "Recojo";
  const datos = {
    nombre: limpiar($("#cli-nombre").value, LIMITES.nombre),
    fecha: $("#cli-fecha").value,
    entrega,
    direccion: limpiar($("#cli-direccion").value, LIMITES.direccion),
    nota: limpiar($("#cli-nota").value, LIMITES.nota),
  };
  if (!datos.nombre) { toast("Escribe tu nombre para el pedido.", "error"); $("#cli-nombre").focus(); return; }
  if (!datos.fecha) { toast("Elige la fecha de entrega que deseas.", "error"); $("#cli-fecha").focus(); return; }
  if ($("#cli-fecha").min && datos.fecha < $("#cli-fecha").min) {
    toast("Esa fecha es muy pronto para los postres elegidos.", "error"); $("#cli-fecha").focus(); return;
  }
  if (entrega === "Delivery" && !datos.direccion) {
    toast("Escribe la dirección o referencia para el delivery.", "error"); $("#cli-direccion").focus(); return;
  }

  const url = `https://wa.me/${numero}?text=${encodeURIComponent(armarMensajeWhatsApp(datos))}`;

  // Se abre WhatsApp primero (dentro del clic, para que el celular no lo bloquee)
  const ventana = window.open(url, "_blank");
  if (ventana) ventana.opener = null; else window.location.href = url;

  toast("Se abrió WhatsApp. ¡Envía el mensaje para completar tu pedido! ♥");
  registrarPedido(datos); // en segundo plano; si falla, no pasa nada
}

/** Guarda una copia del pedido en Supabase (opcional). WhatsApp es lo principal. */
async function registrarPedido(datos) {
  if (!sb) return;
  try {
    const { error } = await sb.from("pedidos").insert({
      cliente_nombre: datos.nombre,
      total: Number(totalCarrito().toFixed(2)),
      detalle: {
        items: estado.carrito.map((i) => ({
          id: i.id, nombre: i.nombre, cantidad: i.cantidad, precio: i.precio, dedicatoria: i.dedicatoria,
        })),
        fecha_entrega: datos.fecha,
        entrega: datos.entrega,
        direccion: datos.entrega === "Delivery" ? datos.direccion : "",
        nota: datos.nota,
      },
    });
    if (error) console.warn("No se pudo registrar el pedido:", error.message);
  } catch (err) {
    console.warn("No se pudo registrar el pedido:", err);
  }
}

/* ------------------------------------------------------------
   9. ASISTENTE DE ANTOJOS (llama a /api/asistente-antojos)
   ------------------------------------------------------------ */
async function consultarAsistente(texto) {
  const pregunta = limpiar(texto, LIMITES.pregunta);
  const salida = $("#asistente-resultado");
  const boton = $("#asistente-enviar");

  if (pregunta.length < 3) { toast("Cuéntame un poquito más: ¿para quién o qué ocasión?", "error"); return; }
  const disponibles = estado.productos.filter(vendible);
  if (!disponibles.length) {
    salida.innerHTML = '<p class="asistente-frase">Por ahora no tengo postres disponibles para recomendarte. ¡Vuelve pronto! ♥</p>';
    return;
  }

  boton.disabled = true;
  salida.innerHTML = '<p class="asistente-frase cargando">Buscando lo más rico para ti</p>';

  try {
    const resp = await fetch("/api/asistente-antojos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mensaje: pregunta,
        // Respaldo: si el servidor no puede leer Supabase, usa este catálogo
        catalogo: disponibles.slice(0, 40).map((p) => ({
          id: p.id, nombre: p.nombre, descripcion: p.descripcion, precio: p.precio,
          categoria: p.categoria, porciones: p.porciones, sabor: p.sabor, dias_anticipacion: p.dias_anticipacion,
        })),
      }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || "El asistente no pudo responder.");

    const tarjetas = (Array.isArray(data.recomendados) ? data.recomendados : [])
      .map((r) => ({ p: estado.productos.find((x) => x.id === String(r.id)), motivo: r.motivo }))
      .filter((r) => r.p && vendible(r.p));

    salida.innerHTML = `
      <p class="asistente-frase">${esc(data.frase || "Mira lo que encontré para ti ♥")}</p>
      ${tarjetas.length ? `<div class="grilla">${tarjetas.map((r) => `
        <div>${tarjetaHTML(r.p)}${r.motivo ? `<p class="motivo">${esc(r.motivo)}</p>` : ""}</div>`).join("")}</div>` : ""}`;
  } catch (err) {
    console.warn("Asistente:", err);
    salida.innerHTML = '<p class="asistente-frase">El asistente no está disponible en este momento. Puedes ver todo el catálogo aquí abajo ♥</p>';
  } finally {
    boton.disabled = false;
  }
}

/* ------------------------------------------------------------
   10. ACCESO DE LA DUEÑA (Supabase Auth + tabla "admins")
   ------------------------------------------------------------ */
/** El botón "MI PANEL" solo existe a la vista cuando la dueña ya está verificada. */
function actualizarBotonDuena() {
  $("#btn-duena").hidden = !estado.admin;
}

/** La dueña entra con la dirección de la web terminada en  #duena  (ej. https://tu-web.vercel.app/#duena). */
function revisarAccesoDuena() {
  // Acepta #duena y también #dueña (con ñ o con tildes); no distingue mayúsculas
  let hash = window.location.hash;
  try { hash = decodeURIComponent(hash); } catch (_) { /* se deja tal cual */ }
  if (normalizar(hash).replace(/ñ/g, "n") !== "#duena") return;
  // Se quita el #duena de la barra de direcciones para que no quede a la vista
  try { history.replaceState(null, "", window.location.pathname + window.location.search); } catch (_) { /* nada */ }
  pulsarDuena();
}

/** Comprueba que el usuario exista en "admins". La RLS solo deja ver su propia fila. */
async function verificarAdmin(usuario) {
  if (!sb || !usuario) return false;
  const { data, error } = await sb.from("admins").select("user_id").eq("user_id", usuario.id).maybeSingle();
  return !error && !!data;
}

async function recuperarSesion() {
  if (!sb) return;
  try {
    const { data } = await sb.auth.getSession();
    if (data.session) {
      if (await verificarAdmin(data.session.user)) {
        estado.admin = true;
      } else {
        await sb.auth.signOut(); // hay sesión, pero no es la dueña
      }
    }
  } catch (err) {
    console.warn("No se pudo recuperar la sesión:", err);
  }
  actualizarBotonDuena();
  sb.auth.onAuthStateChange((_evento, sesion) => {
    if (!sesion && estado.admin) {
      estado.admin = false;
      cerrarPanel();
      actualizarBotonDuena();
    }
  });
}

function pulsarDuena() {
  if (!sb) {
    toast("Para usar el panel, conecta Supabase en las líneas 9 y 10 de app.js.", "error");
    return;
  }
  if (estado.admin) abrirPanel();
  else {
    $("#login-error").hidden = true;
    abrirModal($("#modal-login"));
  }
}

async function iniciarSesion(e) {
  e.preventDefault();
  const boton = $("#login-enviar");
  const error = $("#login-error");
  const correo = limpiar($("#login-correo").value, 120);
  const clave = $("#login-clave").value.slice(0, 200);
  error.hidden = true;
  boton.disabled = true;
  boton.textContent = "ENTRANDO…";
  try {
    const { data, error: errAuth } = await sb.auth.signInWithPassword({ email: correo, password: clave });
    if (errAuth || !data.user) throw new Error("Correo o contraseña incorrectos.");
    if (!(await verificarAdmin(data.user))) {
      await sb.auth.signOut();
      throw new Error("Acceso solo para la dueña.");
    }
    estado.admin = true;
    $("#login-clave").value = "";
    cerrarModal($("#modal-login"));
    actualizarBotonDuena();
    abrirPanel();
  } catch (err) {
    error.textContent = err.message;
    error.hidden = false;
  } finally {
    boton.disabled = false;
    boton.textContent = "ENTRAR";
  }
}

async function cerrarSesion() {
  try { await sb.auth.signOut(); } catch (_) { /* nada */ }
  estado.admin = false;
  cerrarPanel();
  actualizarBotonDuena();
  toast("Sesión cerrada. ¡Hasta pronto! ♥");
}

/* ------------------------------------------------------------
   11. PANEL DE LA DUEÑA (solo se dibuja si estado.admin === true)
   ------------------------------------------------------------ */
function abrirPanel() {
  if (!estado.admin) return; // doble seguridad: sin verificación no se dibuja nada
  const raiz = $("#admin-root");
  raiz.hidden = false;
  raiz.innerHTML = `
    <div class="admin-barra">
      <h2>Panel de Valentina</h2>
      <div class="admin-barra-btns">
        <button type="button" class="btn btn-chico" data-accion="cerrar-panel">← VOLVER A LA TIENDA</button>
        <button type="button" class="btn btn-chico" data-accion="logout">CERRAR SESIÓN</button>
      </div>
    </div>
    <div class="admin-cuerpo">
      <div class="tabs" role="tablist">
        <button type="button" class="chip" data-accion="tab-admin" data-tab="productos">PRODUCTOS</button>
        <button type="button" class="chip" data-accion="tab-admin" data-tab="pedidos">PEDIDOS</button>
      </div>
      <div id="admin-contenido"></div>
    </div>`;
  actualizarScroll();
  mostrarTabAdmin(estado.tabAdmin);
}

function cerrarPanel() {
  const raiz = $("#admin-root");
  raiz.hidden = true;
  raiz.innerHTML = ""; // se vacía: para un cliente el panel no existe en el DOM
  const form = $("#modal-form-producto");
  if (form) form.remove();
  actualizarScroll();
}

function mostrarTabAdmin(tab) {
  estado.tabAdmin = tab === "pedidos" ? "pedidos" : "productos";
  $$("[data-accion='tab-admin']").forEach((b) => b.classList.toggle("activo", b.dataset.tab === estado.tabAdmin));
  if (estado.tabAdmin === "productos") renderListaAdmin();
  else cargarPedidos();
}

function renderListaAdmin() {
  const cont = $("#admin-contenido");
  if (!cont || estado.tabAdmin !== "productos") return;
  cont.innerHTML = `
    <div class="admin-cabecera-lista">
      <h3>${estado.productos.length} postre(s) en el catálogo</h3>
      <button type="button" class="btn btn-primario" data-accion="nuevo">+ NUEVO</button>
    </div>
    ${estado.productos.length ? estado.productos.map((p) => `
      <div class="fila-admin">
        <img class="fila-foto" src="${esc(imgSrc(p.imagen_url))}" alt="">
        <div class="fila-info">
          <strong>${esc(p.nombre)}</strong>
          <span>${esc(tienePrecio(p) ? formatoPrecio(p.precio) : "SIN PRECIO")} · ${esc(p.categoria)}</span>
        </div>
        <div class="fila-controles">
          <button type="button" class="switch ${p.disponible ? "on" : "off"}" data-accion="toggle-disp" data-id="${esc(p.id)}"
            aria-pressed="${p.disponible}">${p.disponible ? "DISPONIBLE" : "AGOTADO"}</button>
          <button type="button" class="btn btn-chico" data-accion="editar" data-id="${esc(p.id)}">EDITAR</button>
          <button type="button" class="btn btn-chico btn-peligro" data-accion="eliminar" data-id="${esc(p.id)}">ELIMINAR</button>
        </div>
      </div>`).join("") : '<p class="vacio">Aún no hay postres. Presiona “+ NUEVO” para agregar el primero ♥</p>'}`;
}

/** Interruptor DISPONIBLE / AGOTADO: se guarda al instante. */
async function alternarDisponible(id) {
  const p = estado.productos.find((x) => x.id === id);
  if (!p || !estado.admin) return;
  const nuevo = !p.disponible;
  const { data, error } = await sb.from("productos").update({ disponible: nuevo }).eq("id", id).select("id");
  if (error || !data || !data.length) { toast("No se pudo cambiar. Revisa tu sesión.", "error"); return; }
  p.disponible = nuevo;
  renderListaAdmin();
  renderCatalogo();
  sincronizarCarrito();
  renderCarrito();
  toast(nuevo ? `${p.nombre}: disponible ♥` : `${p.nombre}: marcado como agotado`);
}

/** Obtiene la ruta dentro del bucket a partir de la URL pública (para borrar fotos viejas). */
function rutaEnBucket(url) {
  const marca = "/storage/v1/object/public/productos/";
  const i = String(url || "").indexOf(marca);
  return i === -1 ? null : decodeURIComponent(String(url).slice(i + marca.length).split("?")[0]);
}

async function eliminarProducto(id) {
  const p = estado.productos.find((x) => x.id === id);
  if (!p || !estado.admin) return;
  if (!window.confirm(`¿Eliminar "${p.nombre}"? Esta acción no se puede deshacer.`)) return;
  const { data, error } = await sb.from("productos").delete().eq("id", id).select("id");
  if (error || !data || !data.length) { toast("No se pudo eliminar. Revisa tu sesión.", "error"); return; }
  // Limpieza opcional de fotos en Storage (si falla, no importa)
  const rutas = [p.imagen_url, ...p.imagenes_extra].map(rutaEnBucket).filter(Boolean);
  if (rutas.length) sb.storage.from("productos").remove(rutas).catch(() => {});
  estado.productos = estado.productos.filter((x) => x.id !== id);
  sincronizarCarrito();
  renderListaAdmin();
  renderCatalogo();
  renderCarrito();
  toast("Postre eliminado.");
}

/* ----- Formulario de producto (crear / editar) ----- */
function abrirFormProducto(id) {
  if (!estado.admin) return;
  const p = id ? estado.productos.find((x) => x.id === id) : null;
  estado.form = {
    id: p ? p.id : null,
    imagen_url: p ? p.imagen_url : "",
    extras: p ? [...p.imagenes_extra] : [],
    archivoPrincipal: null,
    archivosExtra: [],
  };
  const v = p || { nombre: "", descripcion: "", precio: "", categoria: "", porciones: "", sabor: "", dias_anticipacion: "", destacado: false, disponible: true };

  const modal = document.createElement("div");
  modal.className = "modal";
  modal.id = "modal-form-producto";
  modal.dataset.temporal = "1";
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  modal.innerHTML = `
    <div class="modal-caja tarjeta-base">
      <button type="button" class="btn-cerrar" data-accion="cerrar-modal" aria-label="Cerrar">✕</button>
      <form class="form-producto" id="form-producto" novalidate>
        <h2>${p ? "Editar postre" : "Nuevo postre"}</h2>

        <label class="etiqueta-campo" for="fp-nombre">NOMBRE</label>
        <input type="text" id="fp-nombre" maxlength="120" value="${esc(v.nombre)}" required>

        <div class="fila-sugerir">
          <label class="etiqueta-campo" for="fp-descripcion">DESCRIPCIÓN</label>
          <button type="button" class="btn btn-chico" id="fp-sugerir" data-accion="sugerir">✦ SUGERIR DESCRIPCIÓN</button>
        </div>
        <textarea id="fp-descripcion" rows="3" maxlength="600">${esc(v.descripcion)}</textarea>

        <div class="form-fila dos">
          <div>
            <label class="etiqueta-campo" for="fp-precio">PRECIO (PEN)</label>
            <input type="number" id="fp-precio" min="0.1" max="10000" step="0.1" value="${esc(v.precio)}" required>
          </div>
          <div>
            <label class="etiqueta-campo" for="fp-categoria">CATEGORÍA</label>
            <input type="text" id="fp-categoria" maxlength="60" list="fp-categorias" value="${esc(v.categoria)}" placeholder="Elige o escribe una nueva" required>
            <datalist id="fp-categorias">${categorias().map((c) => `<option value="${esc(c)}">`).join("")}</datalist>
          </div>
        </div>

        <div class="form-fila tres">
          <div>
            <label class="etiqueta-campo" for="fp-porciones">PORCIONES</label>
            <input type="text" id="fp-porciones" maxlength="60" value="${esc(v.porciones)}" placeholder="Ej.: 8 a 10">
          </div>
          <div>
            <label class="etiqueta-campo" for="fp-sabor">SABOR</label>
            <input type="text" id="fp-sabor" maxlength="80" value="${esc(v.sabor)}">
          </div>
          <div>
            <label class="etiqueta-campo" for="fp-dias">DÍAS DE ANTICIPACIÓN</label>
            <input type="number" id="fp-dias" min="0" max="30" step="1" value="${esc(v.dias_anticipacion ?? "")}">
          </div>
        </div>

        <label class="etiqueta-campo" for="fp-foto">FOTO PRINCIPAL (JPG, PNG O WEBP, MÁX. 5 MB)</label>
        <input type="file" id="fp-foto" accept="image/jpeg,image/png,image/webp">
        <div class="vista-previa" id="fp-vista-principal"></div>

        <label class="etiqueta-campo" for="fp-extras">FOTOS EXTRA (OPCIONAL)</label>
        <input type="file" id="fp-extras" accept="image/jpeg,image/png,image/webp" multiple>
        <div class="vista-previa" id="fp-vista-extras"></div>

        <label class="check"><input type="checkbox" id="fp-destacado" ${v.destacado ? "checked" : ""}> Postre favorito (aparece primero)</label>
        <label class="check"><input type="checkbox" id="fp-disponible" ${v.disponible ? "checked" : ""}> Disponible (desmarca si está agotado)</label>

        <div class="form-botones">
          <button type="submit" class="btn btn-primario" id="fp-guardar">GUARDAR</button>
          <button type="button" class="btn" data-accion="cerrar-modal">CANCELAR</button>
        </div>
      </form>
    </div>`;
  document.body.appendChild(modal);
  renderVistasFormulario();
  abrirModal(modal);
}

function renderVistasFormulario() {
  const f = estado.form;
  if (!f) return;
  const principal = f.archivoPrincipal ? URL.createObjectURL(f.archivoPrincipal) : f.imagen_url;
  $("#fp-vista-principal").innerHTML = principal
    ? `<div class="miniatura"><img src="${esc(f.archivoPrincipal ? principal : imgSrc(principal))}" alt="Foto principal"></div>` : "";
  const existentes = f.extras.map((u, i) => `
    <div class="miniatura"><img src="${esc(imgSrc(u))}" alt="Foto extra">
      <button type="button" class="quitar" data-accion="quitar-extra" data-i="${i}" aria-label="Quitar foto">✕</button></div>`).join("");
  const nuevas = f.archivosExtra.map((a) => `<div class="miniatura"><img src="${esc(URL.createObjectURL(a))}" alt="Foto nueva"></div>`).join("");
  $("#fp-vista-extras").innerHTML = existentes + nuevas;
}

/** Valida y sube una imagen al bucket "productos". Devuelve su URL pública. */
async function subirImagen(archivo) {
  if (!TIPOS_IMAGEN.includes(archivo.type)) throw new Error("Solo se permiten fotos JPG, PNG o WEBP.");
  if (archivo.size > MAX_BYTES_IMAGEN) throw new Error("Cada foto debe pesar máximo 5 MB.");
  const ext = archivo.type === "image/png" ? "png" : archivo.type === "image/webp" ? "webp" : "jpg";
  const nombre = (window.crypto && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`) + "." + ext;
  const { error } = await sb.storage.from("productos").upload(nombre, archivo, {
    cacheControl: "31536000", contentType: archivo.type, upsert: false,
  });
  if (error) throw new Error("No se pudo subir la foto. Revisa tu sesión.");
  return sb.storage.from("productos").getPublicUrl(nombre).data.publicUrl;
}

async function guardarProducto(e) {
  e.preventDefault();
  if (!estado.admin || !estado.form) return;

  const nombre = limpiar($("#fp-nombre").value, 120);
  const descripcion = limpiar($("#fp-descripcion").value, 600);
  const precio = Math.round(parseFloat($("#fp-precio").value) * 100) / 100;
  const categoria = limpiar($("#fp-categoria").value, 60);
  const diasBruto = $("#fp-dias").value;
  const dias = diasBruto === "" ? null : Math.min(30, Math.max(0, parseInt(diasBruto, 10) || 0));

  if (!nombre) { toast("Escribe el nombre del postre.", "error"); return; }
  if (!(precio > 0) || precio > 10000) { toast("Escribe un precio válido (mayor a 0).", "error"); return; }
  if (!categoria) { toast("Elige o escribe una categoría.", "error"); return; }

  const boton = $("#fp-guardar");
  boton.disabled = true;
  boton.textContent = "GUARDANDO…";
  try {
    let imagen = estado.form.imagen_url;
    if (estado.form.archivoPrincipal) imagen = await subirImagen(estado.form.archivoPrincipal);
    const extras = [...estado.form.extras];
    for (const archivo of estado.form.archivosExtra) extras.push(await subirImagen(archivo));

    const registro = {
      nombre, descripcion: descripcion || null, precio, categoria,
      imagen_url: imagen || null, imagenes_extra: extras,
      porciones: limpiar($("#fp-porciones").value, 60) || null,
      sabor: limpiar($("#fp-sabor").value, 80) || null,
      dias_anticipacion: dias,
      destacado: $("#fp-destacado").checked,
      disponible: $("#fp-disponible").checked,
    };

    const consulta = estado.form.id
      ? sb.from("productos").update(registro).eq("id", estado.form.id).select().single()
      : sb.from("productos").insert(registro).select().single();
    const { data, error } = await consulta;
    if (error || !data) throw new Error("No se pudo guardar. Revisa tu sesión y tu conexión.");

    const guardado = normalizaProducto(data);
    const pos = estado.productos.findIndex((p) => p.id === guardado.id);
    if (pos >= 0) estado.productos[pos] = guardado; else estado.productos.push(guardado);
    estado.productos.sort((a, b) => Number(b.destacado) - Number(a.destacado));

    sincronizarCarrito();
    renderListaAdmin();
    renderCatalogo();
    renderCarrito();
    cerrarModal($("#modal-form-producto"));
    estado.form = null;
    toast("Postre guardado ♥");
  } catch (err) {
    toast(err.message || "No se pudo guardar.", "error");
    boton.disabled = false;
    boton.textContent = "GUARDAR";
  }
}

/** Pide a la IA (vía el servidor) una descripción. El servidor comprueba que seas la dueña. */
async function sugerirDescripcion() {
  const nombre = limpiar($("#fp-nombre").value, 120);
  if (!nombre) { toast("Primero escribe el nombre del postre.", "error"); return; }
  const boton = $("#fp-sugerir");
  boton.disabled = true;
  boton.textContent = "PENSANDO…";
  try {
    const { data } = await sb.auth.getSession();
    const token = data.session && data.session.access_token;
    if (!token) throw new Error("Tu sesión venció. Vuelve a entrar.");
    const resp = await fetch("/api/sugerir-descripcion", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ nombre, categoria: limpiar($("#fp-categoria").value, 60) }),
    });
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok || !json.descripcion) throw new Error(json.error || "No pude sugerir una descripción.");
    $("#fp-descripcion").value = limpiar(json.descripcion, 600);
    toast("Descripción sugerida. Revísala y ajústala a tu gusto ♥");
  } catch (err) {
    toast(err.message, "error");
  } finally {
    boton.disabled = false;
    boton.textContent = "✦ SUGERIR DESCRIPCIÓN";
  }
}

/* ----- Pedidos registrados (solo lectura para la dueña) ----- */
async function cargarPedidos() {
  const cont = $("#admin-contenido");
  cont.innerHTML = '<p class="vacio cargando">Cargando pedidos</p>';
  const { data, error } = await sb.from("pedidos").select("*").order("created_at", { ascending: false }).limit(100);
  if (estado.tabAdmin !== "pedidos") return;
  if (error) { cont.innerHTML = '<p class="vacio">No se pudieron cargar los pedidos.</p>'; return; }
  if (!data.length) { cont.innerHTML = '<p class="vacio">Todavía no hay pedidos registrados.</p>'; return; }
  const estados = ["nuevo", "confirmado", "entregado", "cancelado"];
  const cerrados = data.filter((p) => p.estado === "entregado" || p.estado === "cancelado").length;
  const cabecera = `
    <div class="admin-cabecera-lista">
      <h3>${data.length} pedido(s) registrado(s)</h3>
      ${cerrados ? `<button type="button" class="btn btn-chico btn-peligro" data-accion="limpiar-pedidos">LIMPIAR HISTORIAL (${cerrados})</button>` : ""}
    </div>`;
  cont.innerHTML = cabecera + data.map((p) => {
    const d = p.detalle || {};
    const items = Array.isArray(d.items) ? d.items : [];
    return `
      <article class="pedido">
        <div class="pedido-cab">
          <strong>${esc(p.cliente_nombre)}</strong>
          <small class="mono">${esc(new Date(p.created_at).toLocaleString("es-PE"))}</small>
        </div>
        <ul>${items.map((i) => `<li>${esc(i.cantidad)} x ${esc(i.nombre)}${i.dedicatoria ? ` <small>— “${esc(i.dedicatoria)}”</small>` : ""}</li>`).join("")}</ul>
        <p class="mono"><strong>TOTAL: ${esc(formatoPrecio(p.total))}</strong></p>
        <p><small>Entrega: ${esc(d.entrega || "—")}${d.fecha_entrega ? ` · ${esc(fechaBonita(d.fecha_entrega))}` : ""}${d.direccion ? ` · ${esc(d.direccion)}` : ""}</small></p>
        ${d.nota ? `<p><small>Nota: ${esc(d.nota)}</small></p>` : ""}
        <label class="etiqueta-campo" for="est-${esc(p.id)}">ESTADO</label>
        <select id="est-${esc(p.id)}" data-cambio="estado-pedido" data-id="${esc(p.id)}">
          ${estados.map((s) => `<option value="${s}" ${s === p.estado ? "selected" : ""}>${s.toUpperCase()}</option>`).join("")}
        </select>
        <button type="button" class="btn btn-chico btn-peligro" style="margin-top:12px" data-accion="eliminar-pedido" data-id="${esc(p.id)}">ELIMINAR PEDIDO</button>
      </article>`;
  }).join("");
}

/** Borra un pedido del registro (la dueña ya lo atendió o fue una prueba). */
async function eliminarPedido(id) {
  if (!estado.admin) return;
  if (!window.confirm("¿Eliminar este pedido del historial? Esta acción no se puede deshacer.")) return;
  const { data, error } = await sb.from("pedidos").delete().eq("id", id).select("id");
  if (error || !data || !data.length) { toast("No se pudo eliminar el pedido. Revisa tu sesión.", "error"); return; }
  toast("Pedido eliminado.");
  cargarPedidos();
}

/** Borra de una vez todos los pedidos ENTREGADOS y CANCELADOS. Los nuevos y confirmados se conservan. */
async function limpiarPedidos() {
  if (!estado.admin) return;
  if (!window.confirm("¿Borrar todos los pedidos ENTREGADOS y CANCELADOS? Los pedidos nuevos y confirmados se conservan.")) return;
  const { data, error } = await sb.from("pedidos").delete().in("estado", ["entregado", "cancelado"]).select("id");
  if (error) { toast("No se pudo limpiar el historial. Revisa tu sesión.", "error"); return; }
  toast(`Historial limpio: ${(data || []).length} pedido(s) eliminado(s).`);
  cargarPedidos();
}

async function cambiarEstadoPedido(id, nuevo) {
  const { data, error } = await sb.from("pedidos").update({ estado: nuevo }).eq("id", id).select("id");
  if (error || !data || !data.length) toast("No se pudo cambiar el estado.", "error");
  else toast("Estado actualizado.");
}

/* ------------------------------------------------------------
   12. EVENTOS (un solo manejador de clics con data-accion)
   ------------------------------------------------------------ */
function manejarClic(e) {
  // Clic en el fondo oscuro de un modal = cerrarlo
  if (e.target.classList && e.target.classList.contains("modal")) { cerrarModal(e.target); return; }
  if (e.target.id === "velo") { cerrarCarrito(); return; }

  const el = e.target.closest("[data-accion]");
  if (!el) return;
  const { accion, id, clave, cat } = el.dataset;

  switch (accion) {
    case "duena": pulsarDuena(); break;
    case "abrir-carrito": abrirCarrito(); break;
    case "cerrar-carrito": cerrarCarrito(); break;
    case "cerrar-modal": cerrarModal(el.closest(".modal")); break;

    case "filtro": estado.categoria = cat; renderCatalogo(); break;
    case "detalle": abrirDetalle(id); break;
    case "agregar": {
      const p = estado.productos.find((x) => x.id === id);
      if (p) agregarAlCarrito(p, 1, "");
      break;
    }
    case "foto": cambiarFoto(parseInt(el.dataset.i, 10)); break;
    case "cant-mas": cambiarCantidadDetalle(1); break;
    case "cant-menos": cambiarCantidadDetalle(-1); break;
    case "agregar-detalle": {
      const { producto, cantidad } = estado.detalle;
      if (producto && agregarAlCarrito(producto, cantidad, $("#detalle-dedicatoria").value)) {
        cerrarModal($("#modal-producto"));
        abrirCarrito();
      }
      break;
    }

    case "item-mas": cambiarCantidadItem(clave, 1); break;
    case "item-menos": cambiarCantidadItem(clave, -1); break;
    case "item-quitar": estado.carrito = estado.carrito.filter((i) => i.clave !== clave); guardarCarrito(); renderCarrito(); break;
    case "vaciar": estado.carrito = []; guardarCarrito(); renderCarrito(); break;

    case "rapido":
      $("#asistente-texto").value = el.dataset.texto;
      consultarAsistente(el.dataset.texto);
      break;

    // ----- panel de la dueña -----
    case "cerrar-panel": cerrarPanel(); break;
    case "logout": cerrarSesion(); break;
    case "tab-admin": mostrarTabAdmin(el.dataset.tab); break;
    case "nuevo": abrirFormProducto(null); break;
    case "editar": abrirFormProducto(id); break;
    case "eliminar": eliminarProducto(id); break;
    case "toggle-disp": alternarDisponible(id); break;
    case "eliminar-pedido": eliminarPedido(id); break;
    case "limpiar-pedidos": limpiarPedidos(); break;
    case "sugerir": sugerirDescripcion(); break;
    case "quitar-extra":
      if (estado.form) { estado.form.extras.splice(parseInt(el.dataset.i, 10), 1); renderVistasFormulario(); }
      break;
    default: break;
  }
}

function vincularEventos() {
  document.addEventListener("click", manejarClic);

  // Buscador
  $("#buscador").addEventListener("input", (e) => {
    estado.busqueda = limpiar(e.target.value, LIMITES.busqueda);
    renderCatalogo();
  });

  // Formularios
  $("#form-pedido").addEventListener("submit", enviarPedido);
  $("#form-login").addEventListener("submit", iniciarSesion);
  $("#asistente-form").addEventListener("submit", (e) => {
    e.preventDefault();
    consultarAsistente($("#asistente-texto").value);
  });
  document.addEventListener("submit", (e) => {
    if (e.target.id === "form-producto") guardarProducto(e);
  });

  // Mostrar el campo de dirección solo si elige DELIVERY
  $$('input[name="entrega"]').forEach((r) => r.addEventListener("change", () => {
    const delivery = ($('input[name="entrega"]:checked') || {}).value === "Delivery";
    $("#bloque-direccion").hidden = !delivery;
  }));

  // Archivos del formulario de producto y cambio de estado de pedidos
  document.addEventListener("change", (e) => {
    const t = e.target;
    if (t.id === "fp-foto" && estado.form) {
      estado.form.archivoPrincipal = t.files[0] || null;
      renderVistasFormulario();
    } else if (t.id === "fp-extras" && estado.form) {
      estado.form.archivosExtra = Array.from(t.files).slice(0, 6);
      renderVistasFormulario();
    } else if (t.dataset && t.dataset.cambio === "estado-pedido") {
      cambiarEstadoPedido(t.dataset.id, t.value);
    }
  });

  // Tecla Escape: cierra lo que esté abierto (lo de más arriba primero)
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    const modales = $$(".modal").filter((m) => !m.hidden);
    if (modales.length) cerrarModal(modales[modales.length - 1]);
    else if ($("#carrito").classList.contains("abierto")) cerrarCarrito();
  });
}

/* ------------------------------------------------------------
   13. INICIO
   ------------------------------------------------------------ */
async function iniciar() {
  cargarCarrito();
  vincularEventos();
  renderCarrito();
  await cargarProductos();
  const quitados = sincronizarCarrito();
  if (quitados.length) toast(`Se quitaron del carrito por agotados: ${quitados.join(", ")}`, "error");
  renderCatalogo();
  renderCarrito();
  await recuperarSesion();
  revisarAccesoDuena();
  window.addEventListener("hashchange", revisarAccesoDuena);
}

document.addEventListener("DOMContentLoaded", iniciar);

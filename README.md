# 🧁 Dulce Valentina — Postres Caseros

Catálogo web para el emprendimiento de **Valentina Arellano** (Iquitos, Perú). Los clientes ven los postres, arman un carrito y **envían todo el pedido directo al WhatsApp** del emprendimiento. Solo la dueña inicia sesión para agregar, editar, eliminar postres y marcarlos como **agotados**. Incluye un **asistente de antojos con IA (Google Gemini)** que recomienda postres del catálogo real.

**Estilo visual:** "Brutalismo Dulce" — bordes gruesos y sombras duras (neo-brutalismo) con la paleta del logo: chocolate, caramelo, crema y rosa.

---

## 1. Arquitectura

```
 CLIENTE (celular / PC)                       DUEÑA (con sesión)
        │                                            │
        ▼                                            ▼
┌──────────────────────────  public/  (HTML + CSS + JS, alojado en Vercel)  ──────────────────┐
│  catálogo · carrito (localStorage) · asistente · panel de la dueña (solo si es admin)       │
└───────┬─────────────────────────────┬───────────────────────────────┬───────────────────────┘
        │ lee productos               │ POST /api/asistente-antojos   │ login + editar productos
        │ (anon key + RLS)            │ POST /api/sugerir-descripcion │ + subir fotos (RLS)
        ▼                             ▼                               ▼
 ┌──────────────┐         ┌─────────────────────────┐        ┌───────────────────────────┐
 │  SUPABASE    │ ◄────── │  VERCEL (api/*.js)      │        │  SUPABASE                 │
 │  PostgreSQL  │ catálogo│  guarda GEMINI_API_KEY  │        │  Auth + Storage + RLS     │
 └──────────────┘         └───────────┬─────────────┘        └───────────────────────────┘
                                      ▼
                             ┌────────────────┐        Pedido final:
                             │ GOOGLE GEMINI  │        navegador del cliente ──► wa.me/<número de la dueña>
                             └────────────────┘        (no pasa por ningún servidor)
```

**Ideas clave**

- **La seguridad real está en la base de datos (RLS)**, no en esconder botones: aunque alguien manipule el navegador, solo un usuario registrado en la tabla `admins` puede escribir o borrar.
- **La clave de Gemini nunca llega al navegador.** Vive solo en Vercel; la web llama a *nuestra* función `/api/asistente-antojos`.
- **La IA solo puede recomendar productos reales:** el servidor valida que cada ID devuelto exista en el catálogo.
- **El pedido va por WhatsApp** con un mensaje ya armado (`https://wa.me/<número>?text=...`).

---

## 2. Estructura de carpetas

```
dulce-valentina/
├── api/
│   ├── _lib/utils.js            ← utilidades compartidas (no es un endpoint)
│   ├── asistente-antojos.js     ← IA: recomienda postres del catálogo
│   └── sugerir-descripcion.js   ← IA: redacta descripciones (solo la dueña)
├── public/
│   ├── img/                     ← logo y fotos de los postres
│   │   ├── logo.png
│   │   ├── torta-chocolate.jpg
│   │   ├── leche-asada.jpg
│   │   └── torta-3-sabores.jpg
│   ├── index.html
│   ├── styles.css
│   ├── app.js                   ← líneas 9, 10 y 11: tus claves y el WhatsApp
│   └── productos.json           ← catálogo de respaldo (demo sin Supabase)
├── database.sql                 ← tablas + RLS + Storage + 3 postres iniciales
├── package.json
├── vercel.json
├── .env.example
├── .gitignore
└── README.md
```

---

## 3. Lo que Valentina debe confirmar (marcado como `EDITAR`)

Las descripciones se escribieron **solo con lo que se ve en las fotos**. Falta confirmar:

| Qué | Dónde |
|---|---|
| **Precio** de los 3 postres (están en `0.00`: la web muestra "PRECIO POR CONFIRMAR" y no deja agregarlos hasta que pongas el precio) | Panel de la dueña → EDITAR |
| Porciones, sabor y días de anticipación | Panel de la dueña → EDITAR |
| Texto de bienvenida (portada) y texto de medios de pago (Yape / Plin) | `public/index.html` (comentarios `<!-- EDITAR -->`) |
| Número de WhatsApp | `public/app.js`, **línea 11** |

---

## 4. Probar en tu computadora (sin configurar nada)

Necesitas [Node.js](https://nodejs.org) instalado.

```bash
cd dulce-valentina
npx serve public
```

Abre la dirección que te muestra (por ejemplo `http://localhost:3000`). Verás el catálogo de demostración leído desde `productos.json`. El asistente de IA **no funciona aquí** (necesita el servidor de Vercel); para probarlo local usa `npx vercel dev` después de configurar las variables (ver `.env.example`).

> No abras `index.html` con doble clic: el navegador bloquea la lectura de `productos.json` desde `file://`.

---

## 5. Configurar Supabase (base de datos, login y fotos)

1. Entra a [supabase.com](https://supabase.com), crea una cuenta y presiona **New project**. Ponle nombre (ej. `dulce-valentina`), una contraseña de base de datos y elige una región.
2. Cuando el proyecto esté listo, abre **SQL Editor → New query**, pega **todo** el contenido de `database.sql` y presiona **RUN**. Esto crea:
   - tablas `productos`, `pedidos` y `admins`
   - el bucket de Storage `productos` (para las fotos)
   - las reglas **RLS** (quién puede leer, crear, editar y borrar)
   - los 3 postres iniciales
3. **Registrar a la dueña como administradora:**
   1. **Authentication → Users → Add user → Create new user**: escribe el correo y la contraseña de Valentina y marca **Auto Confirm User**.
   2. Copia el **User UID** de ese usuario.
   3. En el **SQL Editor** ejecuta (cambiando el UID):
      ```sql
      insert into public.admins (user_id) values ('PEGA-AQUI-EL-USER-UID');
      ```
4. **Apagar el registro público** para que nadie más cree cuentas: en **Authentication** busca la opción **"Allow new users to sign up"** (en *Sign In / Providers* o *Settings*, según la versión del panel) y desactívala.
5. Copia tus datos: **Project Settings → API**
   - **Project URL** → es tu `SUPABASE_URL`
   - clave **anon public** → es tu `SUPABASE_ANON_KEY`
   - ⚠️ **No uses la clave `service_role`** en ningún lado de este proyecto.

### Pegar las claves en la web

Abre `public/app.js` y completa **solo las líneas 9, 10 y 11**:

```js
const SUPABASE_URL = "https://xxxxxxxx.supabase.co";   // línea 9
const SUPABASE_ANON_KEY = "eyJ...tu clave anon...";    // línea 10
const WHATSAPP_NUMBER = "51987654321";                 // línea 11 (sin +, con el 51 de Perú)
```

La `anon key` **sí puede ir en el frontend** porque las reglas RLS la limitan. La `service_role` jamás.

---

## 6. Obtener la clave de Gemini (Google AI Studio)

1. Entra a [aistudio.google.com/apikey](https://aistudio.google.com/apikey) con una cuenta de Google.
2. Presiona **Create API key** (elige o crea un proyecto) y copia la clave.
3. **No la pegues en el código ni la subas a GitHub.** Se guardará solo en Vercel (paso 8).

Notas:
- El plan gratuito tiene límites de uso por minuto y por día. El proyecto ya limita las consultas por persona y el largo del texto para cuidarlos.
- En el plan gratuito, Google puede usar lo que se envía para mejorar sus productos. Por eso el asistente solo recibe la pregunta del cliente y el catálogo, **sin nombres ni datos personales**.
- El servidor prueba varios modelos Flash-Lite (`gemini-3.1-flash-lite`, `gemini-3.5-flash-lite`, `gemini-2.5-flash-lite`). Si Google cambia los nombres, puedes fijar uno con la variable `GEMINI_MODEL` (ver el nombre vigente en la [lista de modelos](https://ai.google.dev/gemini-api/docs/models)).

---

## 7. Subir el proyecto a GitHub

1. Crea un repositorio nuevo en [github.com/new](https://github.com/new) (puede ser privado), sin README.
2. En la carpeta del proyecto:
   ```bash
   git init
   git add .
   git commit -m "Dulce Valentina: catálogo con pedidos por WhatsApp"
   git branch -M main
   git remote add origin https://github.com/TU-USUARIO/dulce-valentina.git
   git push -u origin main
   ```
3. Comprueba en GitHub que **no** aparezca ningún archivo `.env` (el `.gitignore` ya lo excluye).

---

## 8. Desplegar en Vercel y cargar las variables

1. Entra a [vercel.com](https://vercel.com) con tu cuenta de GitHub → **Add New → Project** → importa el repositorio `dulce-valentina`.
2. En la configuración deja todo por defecto (**Framework Preset: Other**). El archivo `vercel.json` ya indica que se publica la carpeta `public/` y que `api/` contiene las funciones.
3. Antes de presionar **Deploy**, abre **Environment Variables** y agrega (o hazlo después en **Settings → Environment Variables**):

   | Nombre | Valor | Notas |
   |---|---|---|
   | `GEMINI_API_KEY` | tu clave de Google AI Studio | **sin comillas**, márcala como **Sensitive / secreta** |
   | `SUPABASE_URL` | el Project URL | para que el servidor lea el catálogo |
   | `SUPABASE_ANON_KEY` | la clave anon public | para leer el catálogo y verificar a la dueña |
   | `GEMINI_MODEL` | *(opcional)* | solo si quieres fijar un modelo |

4. Presiona **Deploy**. Si agregaste variables **después** del primer despliegue, ve a **Deployments → ⋯ → Redeploy** para que las tome.
5. Vercel te da una dirección como `https://dulce-valentina.vercel.app`. Esa es la que compartes por WhatsApp e Instagram.

### Lista de pruebas después de desplegar

- [ ] Se ve el catálogo con las fotos.
- [ ] El botón **+** agrega al carrito y el total se calcula.
- [ ] **PEDIR POR WHATSAPP** abre el chat de la dueña con el mensaje armado.
- [ ] El asistente responde con tarjetas del catálogo.
- [ ] **SOY LA DUEÑA** → entra con su correo → aparece el panel.
- [ ] Marcar un postre como **AGOTADO** → en la web pública sale gris con etiqueta roja y sin botón **+**.
- [ ] Una persona sin sesión **no** ve ni puede abrir el panel.

---

## 9. Cómo agregar postres y fotos (la dueña)

1. Abre la web → **SOY LA DUEÑA** (abajo a la derecha de la barra superior) → correo y contraseña.
2. **+ NUEVO**: escribe nombre, descripción, precio y categoría (elige una existente o escribe una nueva: aparecerá sola como filtro). Sube la **foto principal** (JPG, PNG o WEBP, máximo 5 MB) y, si quieres, fotos extra.
3. **✦ SUGERIR DESCRIPCIÓN**: la IA propone un texto corto basado en el nombre. Siempre revísalo antes de guardar.
4. **DISPONIBLE / AGOTADO**: el interruptor de cada postre se guarda al instante. Si un postre se agota, los clientes lo ven atenuado y no pueden pedirlo.
5. **EDITAR / ELIMINAR**: eliminar pide confirmación.
6. Pestaña **PEDIDOS**: muestra la copia de los pedidos que hicieron los clientes (el pedido principal siempre llega por WhatsApp). Puedes cambiar su estado.

**Consejo para las fotos:** usa fotos cuadradas o casi cuadradas y con buena luz; la web las recorta en cuadrado para que el catálogo se vea parejo.

---

## 10. Seguridad (resumen)

- RLS activado en `productos`, `pedidos`, `admins` y en Storage.
- Lectura pública del catálogo; escritura solo para usuarios de la tabla `admins`.
- Los clientes pueden *insertar* un pedido (con validaciones) pero no leerlo.
- Nadie puede hacerse administrador desde la web (la tabla `admins` no tiene política de escritura).
- `GEMINI_API_KEY` solo en Vercel. El navegador nunca llama a Gemini.
- Todo texto del usuario se limpia (sin etiquetas HTML), se limita su largo y se escapa antes de mostrarlo.
- El endpoint de IA acepta solo `POST`, valida el cuerpo, limita consultas por persona y no expone detalles internos en los errores.
- `/api/sugerir-descripcion` verifica el token de sesión **y** que el usuario esté en `admins`.

---

## 11. Problemas frecuentes

| Síntoma | Qué revisar |
|---|---|
| "Falta configurar el número de WhatsApp" | Línea 11 de `app.js`: debe ser solo dígitos, con el 51 (ej. `51987654321`). |
| Se ve "catálogo de demostración" en la web publicada | Faltan `SUPABASE_URL` y `SUPABASE_ANON_KEY` en las líneas 9 y 10 de `app.js`. |
| Entro como dueña pero dice "Acceso solo para la dueña" | Falta insertar su `user_id` en la tabla `admins` (paso 5.3). |
| No puedo guardar un postre o subir fotos | La sesión venció (vuelve a entrar) o la usuaria no está en `admins`. |
| El asistente dice "no está disponible" | Revisa `GEMINI_API_KEY` en Vercel (sin comillas) y haz **Redeploy**. Mira **Logs** en Vercel. |
| Error de modelo (404 en los logs) | Fija `GEMINI_MODEL` con un modelo vigente de la lista de Google. |
| Las fotos no cargan | Los nombres en `public/img/` deben coincidir exactamente (mayúsculas y minúsculas). |

---

## 12. Guion de exposición (5 a 7 minutos)

### Problema (1 min)
Valentina vende postres caseros por redes sociales. Cada cliente pregunta lo mismo ("¿qué tienes?", "¿cuánto cuesta?", "¿aún hay?"), las fotos se pierden entre chats y los pedidos llegan desordenados. Además, si un postre se agota, el cliente se entera recién al pedir.

### Solución (1 min)
Un catálogo web, pensado primero para el celular, donde el cliente ve los postres con foto y precio, arma su carrito y **envía el pedido completo por WhatsApp con un clic**. La dueña administra todo desde un panel privado, y un asistente con IA ayuda a elegir.

### Tecnologías (2 min)
- **Frontend:** HTML, CSS y JavaScript puro, con estilo neo-brutalista adaptado a la marca.
- **Supabase:** base de datos PostgreSQL, autenticación de la dueña, Storage para las fotos y reglas **RLS** que garantizan que solo ella pueda modificar el catálogo.
- **Vercel:** publica la web y ejecuta funciones serverless (el backend).
- **Google Gemini (Flash-Lite):** el asistente de antojos y la sugerencia de descripciones.
- **WhatsApp (`wa.me`):** recibe el pedido directo en el número de la dueña.

### Demo (2 min)
1. Entrar desde el celular y mostrar el catálogo con filtros y buscador.
2. Abrir un postre, poner cantidad y dedicatoria, agregarlo al carrito.
3. Pedir al asistente: *"cumpleaños de mi mamá, presupuesto S/ 80"* y ver las recomendaciones.
4. Llenar los datos y presionar **PEDIR POR WHATSAPP**: se abre el chat con el pedido armado.
5. Entrar como dueña, marcar un postre como **AGOTADO** y volver a la web pública: ya aparece gris y bloqueado.

### Preguntas que pueden hacerte
- **¿Por qué la clave de Gemini no está en el frontend?** Porque cualquiera podría verla y gastar la cuota. Está en una variable de entorno de Vercel y solo la usa el servidor.
- **¿La IA puede inventar postres o precios?** Se le da solo el catálogo real, se le prohíbe inventar y, además, el servidor descarta cualquier ID que no exista.
- **¿Cómo sabes que solo la dueña edita?** Con RLS en Supabase: las políticas comprueban en la base de datos que el usuario esté en la tabla `admins`. Ocultar botones no es la protección; la protección es la base de datos.
- **¿Qué pasa si Supabase falla?** La web carga `productos.json` como respaldo y sigue funcionando en modo demostración.
- **¿Y si la IA falla o se acaba la cuota gratuita?** El catálogo y los pedidos siguen funcionando; solo el asistente muestra un mensaje amable.

---

*Hecho con cariño en Iquitos ♥*

-- =====================================================================
-- Dulce Valentina — Postres Caseros
-- Script para el SQL Editor de Supabase (PostgreSQL)
--
-- CÓMO USARLO:
--   1. Supabase → tu proyecto → SQL Editor → New query.
--   2. Pega TODO este archivo y presiona RUN.
--   3. Se puede ejecutar más de una vez sin duplicar nada.
--
-- DESPUÉS (registrar a la dueña como administradora):
--   a) Authentication → Users → "Add user" → correo y contraseña de la dueña
--      (marca "Auto Confirm User").
--   b) Copia el "User UID" de ese usuario.
--   c) En el SQL Editor ejecuta (cambiando el UID):
--        insert into public.admins (user_id) values ('PEGA-AQUI-EL-USER-UID');
--   d) Authentication → (Sign In / Providers) → apaga "Allow new users to sign up"
--      para que nadie más pueda crear cuentas.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- 1. TABLAS
-- ---------------------------------------------------------------------

-- Catálogo de postres
create table if not exists public.productos (
  id                uuid primary key default gen_random_uuid(),
  nombre            text not null check (char_length(nombre) between 1 and 120),
  descripcion       text check (descripcion is null or char_length(descripcion) <= 600),
  precio            numeric(10,2) not null default 0 check (precio >= 0),
  categoria         text not null default 'Postres' check (char_length(categoria) between 1 and 60),
  imagen_url        text,
  imagenes_extra    text[] not null default '{}',
  porciones         text check (porciones is null or char_length(porciones) <= 60),
  sabor             text check (sabor is null or char_length(sabor) <= 80),
  dias_anticipacion integer check (dias_anticipacion is null or dias_anticipacion between 0 and 30),
  disponible        boolean not null default true,
  destacado         boolean not null default false,
  created_at        timestamptz not null default now()
);

-- Registro de pedidos (opcional; el pedido principal va por WhatsApp)
create table if not exists public.pedidos (
  id             uuid primary key default gen_random_uuid(),
  cliente_nombre text not null check (char_length(cliente_nombre) between 1 and 80),
  detalle        jsonb not null default '{}'::jsonb,
  total          numeric(10,2) not null default 0 check (total >= 0 and total <= 100000),
  estado         text not null default 'nuevo'
                 check (estado in ('nuevo', 'confirmado', 'entregado', 'cancelado')),
  created_at     timestamptz not null default now()
);

-- Quién es la dueña (administradora)
create table if not exists public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);

-- ---------------------------------------------------------------------
-- 2. FUNCIÓN AUXILIAR: ¿el usuario actual es administrador?
--    SECURITY DEFINER para poder consultar "admins" dentro de las políticas.
-- ---------------------------------------------------------------------
create or replace function public.es_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;

grant execute on function public.es_admin() to anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. PERMISOS BÁSICOS (las políticas RLS de abajo filtran el resto)
-- ---------------------------------------------------------------------
grant usage on schema public to anon, authenticated;

grant select on public.productos to anon, authenticated;
grant insert, update, delete on public.productos to authenticated;

grant insert on public.pedidos to anon, authenticated;
grant select, update, delete on public.pedidos to authenticated;

grant select on public.admins to authenticated;

-- ---------------------------------------------------------------------
-- 4. RLS (Row Level Security) ACTIVADO EN TODAS LAS TABLAS
-- ---------------------------------------------------------------------
alter table public.productos enable row level security;
alter table public.pedidos   enable row level security;
alter table public.admins    enable row level security;

-- ----- productos -----
-- Todos (aun sin sesión) pueden VER el catálogo completo.
-- Los agotados también se leen para mostrarlos con la etiqueta AGOTADO;
-- la interfaz los muestra atenuados y sin botón de agregar.
drop policy if exists "productos_lectura_publica" on public.productos;
create policy "productos_lectura_publica"
  on public.productos for select
  to anon, authenticated
  using (true);

-- Solo la dueña (en "admins") puede crear, editar o eliminar.
drop policy if exists "productos_insert_admin" on public.productos;
create policy "productos_insert_admin"
  on public.productos for insert
  to authenticated
  with check (public.es_admin());

drop policy if exists "productos_update_admin" on public.productos;
create policy "productos_update_admin"
  on public.productos for update
  to authenticated
  using (public.es_admin())
  with check (public.es_admin());

drop policy if exists "productos_delete_admin" on public.productos;
create policy "productos_delete_admin"
  on public.productos for delete
  to authenticated
  using (public.es_admin());

-- ----- pedidos -----
-- Cualquier cliente puede REGISTRAR un pedido (con validación básica),
-- pero solo la dueña puede leerlos, cambiarlos o borrarlos.
drop policy if exists "pedidos_insert_publico" on public.pedidos;
create policy "pedidos_insert_publico"
  on public.pedidos for insert
  to anon, authenticated
  with check (
    estado = 'nuevo'
    and char_length(cliente_nombre) between 1 and 80
    and total >= 0 and total <= 100000
    and pg_column_size(detalle) < 20000
  );

drop policy if exists "pedidos_select_admin" on public.pedidos;
create policy "pedidos_select_admin"
  on public.pedidos for select
  to authenticated
  using (public.es_admin());

drop policy if exists "pedidos_update_admin" on public.pedidos;
create policy "pedidos_update_admin"
  on public.pedidos for update
  to authenticated
  using (public.es_admin())
  with check (public.es_admin());

drop policy if exists "pedidos_delete_admin" on public.pedidos;
create policy "pedidos_delete_admin"
  on public.pedidos for delete
  to authenticated
  using (public.es_admin());

-- ----- admins -----
-- Cada usuario con sesión solo puede ver SU propia fila (para comprobar si es admin).
-- No hay política de insert/update/delete: nadie puede hacerse admin desde la web.
-- La dueña se registra manualmente desde el SQL Editor (ver instrucciones arriba).
drop policy if exists "admins_ver_propia_fila" on public.admins;
create policy "admins_ver_propia_fila"
  on public.admins for select
  to authenticated
  using (user_id = auth.uid());

-- ---------------------------------------------------------------------
-- 5. STORAGE: bucket "productos" para las fotos
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('productos', 'productos', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = true,
      file_size_limit = 5242880,
      allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

-- Cualquiera puede ver las imágenes.
drop policy if exists "storage_productos_lectura" on storage.objects;
create policy "storage_productos_lectura"
  on storage.objects for select
  to anon, authenticated
  using (bucket_id = 'productos');

-- Solo la dueña puede subir, reemplazar o borrar imágenes.
drop policy if exists "storage_productos_insert_admin" on storage.objects;
create policy "storage_productos_insert_admin"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'productos' and public.es_admin());

drop policy if exists "storage_productos_update_admin" on storage.objects;
create policy "storage_productos_update_admin"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'productos' and public.es_admin())
  with check (bucket_id = 'productos' and public.es_admin());

drop policy if exists "storage_productos_delete_admin" on storage.objects;
create policy "storage_productos_delete_admin"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'productos' and public.es_admin());

-- ---------------------------------------------------------------------
-- 6. PRODUCTOS INICIALES
--    Las descripciones se basan solo en lo que se ve en las fotos.
--    -- EDITAR: la dueña debe confirmar precio, porciones, sabor y días de anticipación.
--    El precio 0.00 hace que la web muestre "PRECIO POR CONFIRMAR" y bloquee la compra
--    hasta que lo cambies (desde el panel de la dueña o con un UPDATE).
-- ---------------------------------------------------------------------
insert into public.productos
  (nombre, descripcion, precio, categoria, imagen_url, imagenes_extra,
   porciones, sabor, dias_anticipacion, disponible, destacado)
select v.*
from (values
  -- EDITAR: precio, porciones, sabor y días de anticipación
  ('Torta de chocolate'::text,
   'Torta de chocolate en capas, con relleno y ganache brillante por encima, coronada con un rosetón de crema de chocolate. Hecha en casa, con mucho cariño.'::text,
   0.00::numeric, 'Tortas'::text, 'img/torta-chocolate.jpg'::text, '{}'::text[],
   null::text, null::text, null::integer, true, true),
  -- EDITAR: precio, porciones, sabor y días de anticipación
  ('Leche asada',
   'Leche asada casera con su capa dorada de caramelo por encima. Un postre sencillo y reconfortante, hecho con cariño.',
   0.00, 'Flanes y leche asada', 'img/leche-asada.jpg', '{}',
   null, null, null, true, false),
  -- EDITAR: precio, porciones, sabor y días de anticipación
  ('Torta 3 sabores',
   'Torta de tres capas (chocolate, vainilla y una capa rosada) cubierta con crema rosada. Alegre y perfecta para compartir en tus celebraciones.',
   0.00, 'Tortas', 'img/torta-3-sabores.jpg', '{}',
   null, null, null, true, false)
) as v (nombre, descripcion, precio, categoria, imagen_url, imagenes_extra,
        porciones, sabor, dias_anticipacion, disponible, destacado)
where not exists (select 1 from public.productos p where p.nombre = v.nombre);

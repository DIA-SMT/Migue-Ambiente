-- ===========================================================================
-- 000 · Las dos tablas que heredamos del bot anterior
-- ===========================================================================
-- `tickets` y `program_requests` las creo el bot viejo, el de ManyChat. Por eso
-- tienen las columnas en ingles y no siguen ninguna de nuestras convenciones.
-- Nosotros las ALTERamos en la 005 y escribimos en ellas, pero hasta hoy nunca
-- las creabamos: en el proyecto original de Supabase ya estaban ahi.
--
-- El 14 de diciembre de 2026 eso se cobro una factura. Al armar un proyecto de
-- Supabase nuevo y pegar `aplicar_todo.sql`, la 005 fallo con
-- `relation "public.tickets" does not exist`. El esquema decia ser completo y
-- no lo era: dependia de un estado que solo tenia la base vieja.
--
-- Lo peor es que el arnes de pruebas NO lo detectaba, porque aplicaba
-- `pruebas/000_stub_tablas_legado.sql` ANTES de las migraciones. La muleta
-- tapaba exactamente el hueco que tenia que encontrar. Eso tambien se corrigio:
-- ahora `validar.sh` corre las migraciones solas primero.
--
-- Va numerada 000 para quedar antes que la 005, que es la que las modifica. El
-- generador toma `migraciones/*.sql` en orden alfabetico, asi que 000 abre la
-- lista sin tocar el script.
--
-- `if not exists` en las dos: en el proyecto viejo ya existen y esto no hace
-- nada. No se siembran filas de prueba -- las que necesita el arnes viven en
-- `pruebas/000_stub_tablas_legado.sql` y son solo para el.
-- ===========================================================================

create table if not exists public.tickets (
  id                     uuid primary key default gen_random_uuid(),
  created_at             timestamptz not null default now(),
  ticket_type            text,
  status                 text,
  address                text,
  waste_type             text,
  quantity               text,
  days_without_service   int,
  photo_url              text,
  chat_id                text,
  user_name              text,
  sla_deadline           timestamptz,
  notes                  text,
  live_chat_url          text
);

comment on table public.tickets is
  'Heredada del bot anterior (ManyChat): columnas en ingles a proposito, es su forma original. La 005 le agrega lo nuestro.';

create table if not exists public.program_requests (
  id                  uuid primary key default gen_random_uuid(),
  created_at          timestamptz not null default now(),
  program_type        text,
  institution_name    text,
  responsible_person  text,
  student_count       int,
  address             text,
  chat_id             text,
  user_name           text,
  status              text,
  additional_info     text,
  original_timestamp  timestamptz,
  live_chat_url       text
);

comment on table public.program_requests is
  'Heredada del bot anterior (ManyChat). Los pedidos de programas educativos.';

-- ===========================================================================
-- MIGUE AMBIENTE · esquema completo
-- Generado por: cat migraciones/*.sql — NO editar este archivo.
-- Editá las migraciones individuales y regenerá con: bash generar_aplicar_todo.sh
--
-- Aplicar: pegar en el SQL Editor de Supabase y ejecutar.
-- Es idempotente: se puede correr varias veces sin romper nada.
-- ===========================================================================


-- >>>>>>>>>>>>>>>>>>>> 000_tablas_heredadas_del_bot_anterior.sql <<<<<<<<<<<<<<<<<<<<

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

-- >>>>>>>>>>>>>>>>>>>> 001_base.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 001 · Extensiones, utilidades y configuración editable
-- ===========================================================================
-- Convención de nombres: identificadores en español, SIN acentos ni ñ.
-- Excepción documentada: las tablas `tickets` y `program_requests` ya existían
-- (bot anterior en ManyChat) y conservan sus nombres y columnas en inglés; las
-- columnas que les agreguemos siguen ESE idioma para que cada tabla sea
-- internamente coherente. Todo lo nuevo va en español.
-- ===========================================================================

create extension if not exists pgcrypto;   -- gen_random_uuid()
create extension if not exists pg_trgm;    -- similitud difusa (errores de tipeo)
create extension if not exists unaccent;   -- "poda" == "podá"

-- Búsqueda de texto en español INSENSIBLE A ACENTOS.
-- Sin esto, un vecino que escribe "reciclaje organico" no encuentra
-- "reciclaje orgánico", que es exactamente cómo escribe la gente en el chat.
do $$
begin
  if not exists (select 1 from pg_ts_config where cfgname = 'es_sin_acentos') then
    create text search configuration public.es_sin_acentos (copy = spanish);
    alter text search configuration public.es_sin_acentos
      alter mapping for hword, hword_part, word with unaccent, spanish_stem;
  end if;
end $$;

-- to_tsvector(regconfig, text) es IMMUTABLE, así que sirve en columnas
-- generadas. Ojo: hay que pasar la config explícita; la variante de un solo
-- argumento depende de una GUC y no es inmutable.

create or replace function public.tocar_actualizado_en()
returns trigger language plpgsql as $$
begin
  new.actualizado_en = now();
  return new;
end $$;

comment on function public.tocar_actualizado_en is
  'Trigger BEFORE UPDATE: mantiene actualizado_en al día.';

-- ---------------------------------------------------------------------------
-- Configuración del bot editable desde el panel.
-- Todo lo que un operador podría querer cambiar sin un deploy vive acá.
-- ---------------------------------------------------------------------------
create table if not exists public.configuracion (
  clave         text primary key,
  valor         jsonb       not null,
  descripcion   text        not null,
  categoria     text        not null default 'general',
  actualizado_en timestamptz not null default now(),
  actualizado_por uuid
);

drop trigger if exists configuracion_tocar on public.configuracion;
create trigger configuracion_tocar before update on public.configuracion
  for each row execute function public.tocar_actualizado_en();

comment on table public.configuracion is
  'Parámetros operativos (SLA, modelo de IA, umbrales). Editable desde el panel.';

-- ---------------------------------------------------------------------------
-- Textos del bot. NINGÚN mensaje al vecino se escribe en el código: si está
-- acá, Comunicación lo corrige sin tocar un deploy ni esperar a un dev.
-- ---------------------------------------------------------------------------
create table if not exists public.textos_bot (
  clave         text primary key,
  texto         text        not null,
  descripcion   text        not null,
  canal         text,                    -- null = sirve para todos los canales
  actualizado_en timestamptz not null default now(),
  actualizado_por uuid
);

drop trigger if exists textos_bot_tocar on public.textos_bot;
create trigger textos_bot_tocar before update on public.textos_bot
  for each row execute function public.tocar_actualizado_en();

comment on column public.textos_bot.canal is
  'null = vale para todo canal. Permite redactar distinto en Telegram y WhatsApp.';

-- >>>>>>>>>>>>>>>>>>>> 002_conocimiento.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 002 · Base de conocimiento: documentos, fragmentos, FAQs, respuestas fijas
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- Documentos subidos desde el panel (PDF / DOCX)
-- El archivo vive en Supabase Storage; acá va el metadato y el estado de
-- procesamiento, que es lo que el panel muestra mientras el worker trabaja.
-- ---------------------------------------------------------------------------
create table if not exists public.documentos (
  id             uuid primary key default gen_random_uuid(),
  titulo         text        not null,
  descripcion    text,
  nombre_archivo text        not null,
  formato        text        not null check (formato in ('pdf','docx','txt','md')),
  ruta_storage   text        not null unique,
  bytes          bigint      not null check (bytes > 0),
  hash_sha256    text,
  paginas        int,
  estado         text        not null default 'pendiente'
                   check (estado in ('pendiente','procesando','listo','error')),
  error_detalle  text,
  cantidad_fragmentos int    not null default 0,
  activo         boolean     not null default true,
  subido_por     uuid,
  creado_en      timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);

drop trigger if exists documentos_tocar on public.documentos;
create trigger documentos_tocar before update on public.documentos
  for each row execute function public.tocar_actualizado_en();

-- Un mismo archivo subido dos veces no debe indexarse dos veces.
create unique index if not exists documentos_hash_unico
  on public.documentos (hash_sha256) where hash_sha256 is not null;

create index if not exists documentos_estado_idx on public.documentos (estado)
  where estado in ('pendiente','procesando');

comment on column public.documentos.activo is
  'Baja lógica: el panel lo oculta y el bot deja de citarlo, sin perder el historial.';

-- ---------------------------------------------------------------------------
-- Fragmentos indexados. Es la unidad que realmente se busca y se cita.
-- ---------------------------------------------------------------------------
create table if not exists public.fragmentos (
  id            uuid primary key default gen_random_uuid(),
  documento_id  uuid not null references public.documentos(id) on delete cascade,
  orden         int  not null,
  texto         text not null,
  pagina        int,
  titulo_seccion text,
  tokens_aprox  int,
  -- La columna generada mantiene el índice sincronizado sin trigger ni worker:
  -- es imposible que un fragmento quede indexado con texto viejo.
  busqueda      tsvector generated always as (
                  to_tsvector('public.es_sin_acentos', coalesce(titulo_seccion,'') || ' ' || texto)
                ) stored,
  creado_en     timestamptz not null default now(),
  unique (documento_id, orden)
);

create index if not exists fragmentos_busqueda_idx
  on public.fragmentos using gin (busqueda);
create index if not exists fragmentos_trigram_idx
  on public.fragmentos using gin (texto gin_trgm_ops);
create index if not exists fragmentos_documento_idx
  on public.fragmentos (documento_id);

-- ---------------------------------------------------------------------------
-- FAQs cargadas a mano desde el panel.
-- Participan de la búsqueda junto con los fragmentos, pero pesan más: una
-- respuesta escrita por un humano le gana a un pedazo de PDF.
-- ---------------------------------------------------------------------------
create table if not exists public.faqs (
  id            uuid primary key default gen_random_uuid(),
  pregunta      text not null,
  respuesta     text not null,
  etiquetas     text[] not null default '{}',
  prioridad     int  not null default 100,
  activa        boolean not null default true,
  veces_usada   int  not null default 0,
  -- Las etiquetas NO van acá: array_to_string() es STABLE, no IMMUTABLE, y
  -- Postgres rechaza la columna generada. Se indexan aparte con GIN sobre el
  -- array, que además da búsqueda exacta por etiqueta.
  -- setweight hace que la pregunta rankee por encima de la respuesta: si el
  -- vecino pregunta algo parecido a la pregunta de la FAQ, eso vale más que
  -- una coincidencia suelta en el cuerpo.
  busqueda      tsvector generated always as (
                  setweight(to_tsvector('public.es_sin_acentos', pregunta),  'A') ||
                  setweight(to_tsvector('public.es_sin_acentos', respuesta), 'B')
                ) stored,
  creada_por    uuid,
  creado_en     timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);

drop trigger if exists faqs_tocar on public.faqs;
create trigger faqs_tocar before update on public.faqs
  for each row execute function public.tocar_actualizado_en();

create index if not exists faqs_busqueda_idx on public.faqs using gin (busqueda);
create index if not exists faqs_pregunta_trigram_idx
  on public.faqs using gin (pregunta gin_trgm_ops);
-- Búsqueda por etiqueta: soporta etiquetas && array['puntos-verdes']
create index if not exists faqs_etiquetas_idx on public.faqs using gin (etiquetas);
create index if not exists faqs_activas_idx on public.faqs (activa, prioridad)
  where activa;

-- ---------------------------------------------------------------------------
-- Respuestas fijas: cortocircuito TOTAL del modelo.
--
-- Distintas de las FAQs a propósito. Una FAQ es material que el modelo lee
-- para redactar. Una respuesta fija se envía TEXTUAL, sin pasar por el modelo.
-- Es la herramienta para cuando la redacción institucional no es negociable
-- (plazos legales, montos, derivaciones formales) y no se puede permitir que
-- el modelo la parafrasee.
-- ---------------------------------------------------------------------------
create table if not exists public.respuestas_fijas (
  id            uuid primary key default gen_random_uuid(),
  nombre        text not null,
  disparadores  text[] not null,
  modo          text not null default 'contiene'
                  check (modo in ('exacto','contiene','regex')),
  respuesta     text not null,
  prioridad     int  not null default 50,
  activa        boolean not null default true,
  veces_usada   int  not null default 0,
  notas         text,
  creada_por    uuid,
  creado_en     timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  constraint respuestas_fijas_con_disparadores
    check (array_length(disparadores, 1) >= 1)
);

drop trigger if exists respuestas_fijas_tocar on public.respuestas_fijas;
create trigger respuestas_fijas_tocar before update on public.respuestas_fijas
  for each row execute function public.tocar_actualizado_en();

create index if not exists respuestas_fijas_activas_idx
  on public.respuestas_fijas (activa, prioridad) where activa;

comment on table public.respuestas_fijas is
  'Se envían textuales, sin pasar por el modelo. Para redacción institucional intocable.';
comment on column public.respuestas_fijas.prioridad is
  'Menor gana. Se evalúan antes que FAQs y documentos.';

-- >>>>>>>>>>>>>>>>>>>> 003_reglas.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 003 · Reglas de negocio COMO DATOS
-- ===========================================================================
-- Esta migración es el corazón de "Migue mejora desde el panel". Ni un límite,
-- ni un plazo, ni una palabra de derivación queda escrita en el código: si un
-- operador tiene que esperar un deploy para corregir un límite de bolsas, el
-- sistema falló.
--
-- Los borradores del cliente traen contradicciones sin resolver (SLA 72 vs
-- 48-72 hs, rechazo parcial vs derivación). Al estar en tablas, no hay que
-- adivinar: se carga un default razonable y Ambiente lo ajusta cuando defina.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- Límites de volumen del servicio gratuito
-- ---------------------------------------------------------------------------
create table if not exists public.limites_volumen (
  categoria       text primary key
                    check (categoria in ('escombros','poda','voluminosos')),
  etiqueta        text not null,
  limite_valor    numeric not null check (limite_valor > 0),
  limite_unidad   text not null check (limite_unidad in ('bolsas','m3','kg','unidades')),
  peso_max_bolsa_kg numeric,
  -- La spec dice "rechazo parcial + ticket"; un borrador dice "derivar sin
  -- ticket". Configurable justamente porque el cliente todavía no lo definió.
  accion_al_exceder text not null default 'parcial_con_ticket'
                    check (accion_al_exceder in ('parcial_con_ticket','derivar_sin_ticket')),
  texto_exceso    text,
  activo          boolean not null default true,
  actualizado_en  timestamptz not null default now()
);

drop trigger if exists limites_volumen_tocar on public.limites_volumen;
create trigger limites_volumen_tocar before update on public.limites_volumen
  for each row execute function public.tocar_actualizado_en();

-- ---------------------------------------------------------------------------
-- Reglas de exclusión / derivación (filtros de entrada)
--
-- Se evalúan ANTES de cualquier flujo: si el vecino reporta olor a gas, no
-- corresponde preguntarle cuántas bolsas tiene.
-- ---------------------------------------------------------------------------
create table if not exists public.reglas_exclusion (
  id             uuid primary key default gen_random_uuid(),
  nombre         text not null unique,
  palabras       text[] not null,
  organismo      text,
  respuesta      text not null,
  -- 'derivar' cierra y deriva; 'advertir' informa pero deja seguir el flujo.
  accion         text not null default 'derivar'
                   check (accion in ('derivar','advertir')),
  prioridad      int  not null default 100,
  activa         boolean not null default true,
  veces_aplicada int  not null default 0,
  creado_en      timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  constraint reglas_exclusion_con_palabras
    check (array_length(palabras, 1) >= 1)
);

drop trigger if exists reglas_exclusion_tocar on public.reglas_exclusion;
create trigger reglas_exclusion_tocar before update on public.reglas_exclusion
  for each row execute function public.tocar_actualizado_en();

create index if not exists reglas_exclusion_activas_idx
  on public.reglas_exclusion (activa, prioridad) where activa;

comment on column public.reglas_exclusion.palabras is
  'Se comparan sobre el texto normalizado (sin acentos, minúsculas).';

-- ---------------------------------------------------------------------------
-- Puntos Verdes / Ecopuntos
--
-- El QA se queja de que el bot preguntaba horarios de más: los puntos de
-- contenedor son 24 hs. Por eso `horario` es texto libre y `materiales` es
-- lista: el bot responde con el dato, no con un interrogatorio.
-- ---------------------------------------------------------------------------
create table if not exists public.puntos_verdes (
  id            uuid primary key default gen_random_uuid(),
  -- `unique` es necesario, no cosmético: sin una clave natural, un
  -- `on conflict do nothing` sobre esta tabla no deduplica nada (el id es un
  -- uuid nuevo en cada insert) y las semillas se acumulan en cada corrida.
  nombre        text not null unique,
  direccion     text not null,
  tipo          text not null default 'contenedor'
                  check (tipo in ('contenedor','asistido','movil')),
  horario       text not null default '24 hs',
  materiales    text[] not null default '{}',
  observaciones text,
  latitud       numeric(9,6),
  longitud      numeric(9,6),
  activo        boolean not null default true,
  orden         int not null default 100,
  creado_en     timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);

drop trigger if exists puntos_verdes_tocar on public.puntos_verdes;
create trigger puntos_verdes_tocar before update on public.puntos_verdes
  for each row execute function public.tocar_actualizado_en();

create index if not exists puntos_verdes_activos_idx
  on public.puntos_verdes (activo, orden) where activo;

-- ---------------------------------------------------------------------------
-- Zonas y días de recolección
-- ---------------------------------------------------------------------------
create table if not exists public.zonas_recoleccion (
  id            uuid primary key default gen_random_uuid(),
  nombre        text not null unique,
  dias          text[] not null,
  hora_sacar    text,
  turno         text,
  observaciones text,
  activo        boolean not null default true,
  actualizado_en timestamptz not null default now()
);

drop trigger if exists zonas_recoleccion_tocar on public.zonas_recoleccion;
create trigger zonas_recoleccion_tocar before update on public.zonas_recoleccion
  for each row execute function public.tocar_actualizado_en();

comment on column public.zonas_recoleccion.hora_sacar is
  'Hora a partir de la cual el vecino puede sacar los residuos (ej. "14:30 hs").';

-- >>>>>>>>>>>>>>>>>>>> 004_conversaciones.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 004 · Conversaciones, mensajes y preguntas sin responder
-- ===========================================================================
-- OJO: estas tablas contienen DATOS PERSONALES de vecinos (nombre, teléfono,
-- dirección, fotos). La migración 007 les aplica RLS con denegación por
-- defecto. Ninguna de estas tablas debe quedar legible por el rol `anon`.
-- ===========================================================================

create table if not exists public.conversaciones (
  id                uuid primary key default gen_random_uuid(),
  canal             text not null check (canal in ('telegram','whatsapp','web')),
  -- Identificador del usuario EN ESE CANAL (chat id de Telegram, teléfono en
  -- WhatsApp). La unicidad es por canal: la misma persona en dos canales son
  -- dos conversaciones distintas, y está bien que lo sean.
  canal_usuario_id  text not null,
  nombre_usuario    text,
  telefono          text,
  flujo_activo      text,
  paso_actual       text,
  estado            text not null default 'abierta'
                      check (estado in ('abierta','cerrada','derivada','abandonada')),
  cantidad_mensajes int  not null default 0,
  iniciada_en       timestamptz not null default now(),
  ultima_actividad_en timestamptz not null default now(),
  cerrada_en        timestamptz
);

create index if not exists conversaciones_canal_usuario_idx
  on public.conversaciones (canal, canal_usuario_id);
create index if not exists conversaciones_abiertas_idx
  on public.conversaciones (ultima_actividad_en desc) where estado = 'abierta';
create index if not exists conversaciones_recientes_idx
  on public.conversaciones (iniciada_en desc);

comment on column public.conversaciones.flujo_activo is
  'Flujo transaccional en curso (retiro_no_habitual, reclamo_recoleccion, ...). null = charla libre.';

-- ---------------------------------------------------------------------------
-- Mensajes. Es la bitácora que alimenta "revisar consultas" y las métricas.
-- ---------------------------------------------------------------------------
create table if not exists public.mensajes (
  id              uuid primary key default gen_random_uuid(),
  conversacion_id uuid not null references public.conversaciones(id) on delete cascade,
  direccion       text not null check (direccion in ('entrante','saliente')),
  texto           text,
  media_tipo      text check (media_tipo in ('imagen','audio','video','documento','ubicacion')),
  media_ruta      text,

  -- Trazabilidad de la decisión del bot. Sin esto es imposible auditar por qué
  -- contestó lo que contestó, que es justo lo que falló en el bot anterior.
  intencion       text,
  confianza       numeric(4,3) check (confianza is null or (confianza >= 0 and confianza <= 1)),
  origen_respuesta text check (origen_respuesta in
                      ('respuesta_fija','faq','documentos','flujo','exclusion','fallback')),
  fragmentos_citados uuid[],

  -- Costo y latencia por mensaje: permite ver en el panel qué sale caro.
  modelo          text,
  tokens_entrada  int,
  tokens_salida   int,
  costo_usd       numeric(10,6),
  latencia_ms     int,

  creado_en       timestamptz not null default now()
);

create index if not exists mensajes_conversacion_idx
  on public.mensajes (conversacion_id, creado_en);
create index if not exists mensajes_fecha_idx on public.mensajes (creado_en desc);
create index if not exists mensajes_intencion_idx
  on public.mensajes (intencion) where intencion is not null;

-- Mantener el contador y la actividad al día sin que la app tenga que acordarse.
create or replace function public.registrar_actividad_conversacion()
returns trigger language plpgsql as $$
begin
  update public.conversaciones
     set cantidad_mensajes   = cantidad_mensajes + 1,
         ultima_actividad_en = new.creado_en
   where id = new.conversacion_id;
  return new;
end $$;

drop trigger if exists mensajes_actividad on public.mensajes;
create trigger mensajes_actividad after insert on public.mensajes
  for each row execute function public.registrar_actividad_conversacion();

-- ---------------------------------------------------------------------------
-- Preguntas que el bot NO pudo responder.
--
-- Es la tabla más valiosa del sistema: es el circuito de mejora. Cada fila es
-- un vecino que se fue sin respuesta, y el panel permite resolverla creando
-- una FAQ. Al resolverla queda apuntada a qué la resolvió, así se puede medir
-- si el arreglo sirvió.
-- ---------------------------------------------------------------------------
create table if not exists public.sin_respuesta (
  id              uuid primary key default gen_random_uuid(),
  conversacion_id uuid references public.conversaciones(id) on delete set null,
  mensaje_id      uuid references public.mensajes(id) on delete set null,
  pregunta        text not null,
  motivo          text not null default 'sin_coincidencia'
                    check (motivo in ('sin_coincidencia','confianza_baja','fuera_de_alcance','error_modelo')),
  confianza       numeric(4,3),
  veces_repetida  int  not null default 1,
  estado          text not null default 'pendiente'
                    check (estado in ('pendiente','resuelta','descartada')),
  resuelta_con_faq_id uuid references public.faqs(id) on delete set null,
  resuelta_con_fija_id uuid references public.respuestas_fijas(id) on delete set null,
  notas           text,
  revisada_por    uuid,
  creado_en       timestamptz not null default now(),
  actualizado_en  timestamptz not null default now()
);

drop trigger if exists sin_respuesta_tocar on public.sin_respuesta;
create trigger sin_respuesta_tocar before update on public.sin_respuesta
  for each row execute function public.tocar_actualizado_en();

create index if not exists sin_respuesta_pendientes_idx
  on public.sin_respuesta (creado_en desc) where estado = 'pendiente';
create index if not exists sin_respuesta_pregunta_trigram_idx
  on public.sin_respuesta using gin (pregunta gin_trgm_ops);

comment on column public.sin_respuesta.veces_repetida is
  'Se agrupan preguntas parecidas por similitud trigram: prioriza lo que más se pregunta.';

-- >>>>>>>>>>>>>>>>>>>> 005_transaccional.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 005 · Tablas transaccionales existentes: extensión, no reemplazo
-- ===========================================================================
-- `tickets` y `program_requests` vienen del bot anterior (ManyChat) y tienen
-- 22 filas reales. Las conservo y las extiendo en vez de crear tablas nuevas:
-- migrar 22 filas no justifica duplicar el modelo.
--
-- Las columnas nuevas siguen la convención EN INGLÉS de esas tablas, para que
-- cada tabla sea coherente consigo misma. El resto del esquema va en español.
--
-- Hallazgo del relevamiento: `waste_type` y `quantity` están en null en TODAS
-- las filas. La spec exige tipificar y validar volumen, y el bot anterior nunca
-- lo capturaba — por eso aceptó el pedido del árbol caído. El flujo nuevo los
-- hace obligatorios en la aplicación.
-- ===========================================================================

alter table public.tickets
  add column if not exists channel            text,
  add column if not exists conversation_id    uuid references public.conversaciones(id) on delete set null,
  add column if not exists zone               text,
  add column if not exists quantity_value     numeric,
  add column if not exists quantity_unit      text,
  add column if not exists exceeds_limit      boolean not null default false,
  add column if not exists partial_pickup     boolean not null default false,
  add column if not exists derived_to         text,
  add column if not exists resolved_at        timestamptz,
  add column if not exists updated_at         timestamptz not null default now();

-- Las filas heredadas de ManyChat quedan marcadas como tal, para que las
-- métricas del panel puedan separar "antes" de "después" sin ambigüedad.
update public.tickets set channel = 'manychat' where channel is null;

-- `not valid` = no revalida las 22 filas heredadas, sólo exige la regla de acá
-- en adelante. El drop previo hace la migración re-ejecutable.
alter table public.tickets drop constraint if exists tickets_channel_valido;
alter table public.tickets
  add constraint tickets_channel_valido
    check (channel in ('telegram','whatsapp','web','manychat')) not valid;

create index if not exists tickets_estado_idx on public.tickets (status, created_at desc);
create index if not exists tickets_tipo_idx   on public.tickets (ticket_type);
create index if not exists tickets_conversacion_idx on public.tickets (conversation_id);
create index if not exists tickets_sla_idx on public.tickets (sla_deadline)
  where status <> 'Resuelto';

comment on column public.tickets.exceeds_limit is
  'El pedido superaba el límite gratuito. Con accion_al_exceder=parcial_con_ticket se registra igual.';
comment on column public.tickets.partial_pickup is
  'Se retira sólo hasta el máximo permitido; el excedente se derivó a Puntos Verdes.';

-- ---------------------------------------------------------------------------
alter table public.program_requests
  add column if not exists channel         text,
  add column if not exists conversation_id uuid references public.conversaciones(id) on delete set null,
  add column if not exists contact_phone   text,
  add column if not exists preferred_time  text,
  add column if not exists resolved_at     timestamptz,
  add column if not exists updated_at       timestamptz not null default now();

update public.program_requests set channel = 'manychat' where channel is null;

alter table public.program_requests drop constraint if exists program_requests_channel_valido;
alter table public.program_requests
  add constraint program_requests_channel_valido
    check (channel in ('telegram','whatsapp','web','manychat')) not valid;

create index if not exists program_requests_estado_idx
  on public.program_requests (status, created_at desc);
create index if not exists program_requests_tipo_idx
  on public.program_requests (program_type);
-- ---------------------------------------------------------------------------
-- Estas dos tablas usan `updated_at` (inglés), no `actualizado_en`, así que
-- necesitan su propia función de trigger. Duplicar cuatro líneas es preferible
-- a renombrar columnas de tablas que ya tienen datos productivos.
-- ---------------------------------------------------------------------------
create or replace function public.tocar_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

drop trigger if exists tickets_tocar on public.tickets;
create trigger tickets_tocar before update on public.tickets
  for each row execute function public.tocar_updated_at();

drop trigger if exists program_requests_tocar on public.program_requests;
create trigger program_requests_tocar before update on public.program_requests
  for each row execute function public.tocar_updated_at();

-- >>>>>>>>>>>>>>>>>>>> 006_trabajos.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 006 · Cola de trabajos (panel -> worker en la VPS)
-- ===========================================================================
-- Este mecanismo es lo que evita exponer un puerto en la VPS. El panel no
-- llama a la VPS: escribe una fila acá. El worker la consume.
--
-- Beneficio lateral importante: si el worker está caído, el trabajo queda
-- encolado en vez de fallar. Con una API HTTP, la subida del documento
-- fracasaba y el operador tenía que reintentar.
-- ===========================================================================

create table if not exists public.trabajos (
  id            uuid primary key default gen_random_uuid(),
  tipo          text not null check (tipo in
                  ('ingestar_documento','reindexar_documento','borrar_documento','reindexar_todo')),
  payload       jsonb not null default '{}',
  estado        text not null default 'pendiente'
                  check (estado in ('pendiente','tomado','listo','error')),
  intentos      int  not null default 0,
  max_intentos  int  not null default 3,
  error_detalle text,
  prioridad     int  not null default 100,
  -- `tomado_por` + `tomado_en` permiten detectar un worker que murió a mitad
  -- de un trabajo y devolver la fila a la cola.
  tomado_por    text,
  tomado_en     timestamptz,
  creado_en     timestamptz not null default now(),
  finalizado_en timestamptz,
  creado_por    uuid
);

create index if not exists trabajos_pendientes_idx
  on public.trabajos (prioridad, creado_en) where estado = 'pendiente';
create index if not exists trabajos_tomados_idx
  on public.trabajos (tomado_en) where estado = 'tomado';

-- ---------------------------------------------------------------------------
-- Toma atómica de trabajo.
--
-- FOR UPDATE SKIP LOCKED es lo que hace que esto sea seguro con varios workers:
-- cada uno se lleva una fila distinta sin bloquearse entre ellos. Sin SKIP
-- LOCKED, dos workers se pelean por la misma fila y uno queda esperando.
-- ---------------------------------------------------------------------------
create or replace function public.tomar_trabajo(p_worker text)
returns setof public.trabajos
language plpgsql as $$
begin
  return query
  update public.trabajos t
     set estado     = 'tomado',
         tomado_por = p_worker,
         tomado_en  = now(),
         intentos   = t.intentos + 1
   where t.id = (
     select id from public.trabajos
      where estado = 'pendiente'
      order by prioridad, creado_en
      for update skip locked
      limit 1
   )
  returning t.*;
end $$;

-- Un worker que muere deja su trabajo en 'tomado' para siempre. Esto lo
-- devuelve a la cola si pasó demasiado tiempo, o lo marca en error si ya
-- agotó los intentos.
create or replace function public.recuperar_trabajos_colgados(p_minutos int default 15)
returns int language plpgsql as $$
declare v_recuperados int;
begin
  with recuperados as (
    update public.trabajos
       set estado = case when intentos >= max_intentos then 'error' else 'pendiente' end,
           error_detalle = case when intentos >= max_intentos
                                then 'El worker no respondió tras ' || intentos || ' intentos'
                                else error_detalle end,
           tomado_por = null,
           tomado_en  = null
     where estado = 'tomado'
       and tomado_en < now() - make_interval(mins => p_minutos)
    returning 1
  )
  select count(*) into v_recuperados from recuperados;
  return v_recuperados;
end $$;

comment on function public.tomar_trabajo is
  'Toma un trabajo de forma atómica. Seguro con múltiples workers (SKIP LOCKED).';

-- >>>>>>>>>>>>>>>>>>>> 007_rls.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 007 · Row Level Security — denegación por defecto en TODAS las tablas
-- ===========================================================================
-- Contexto: el relevamiento encontró que con la clave `anon` (pública, va en
-- el JavaScript del navegador) se podían leer nombre, teléfono y dirección de
-- vecinos reales. Esta migración fija la política del proyecto para que no
-- vuelva a pasar.
--
-- Modelo de acceso:
--   anon           -> NADA. Ni una tabla. Sin políticas = sin acceso.
--   authenticated  -> personal del municipio logueado en el panel.
--   service_role   -> bot y worker. Pasa por encima de RLS por diseño de
--                     Supabase; NO necesita políticas y su clave nunca sale
--                     del servidor.
--
-- Regla para el futuro: toda tabla nueva se crea con RLS activo. Si una tabla
-- aparece sin políticas, el efecto es que nadie la lee — falla cerrada, que es
-- la dirección correcta para fallar.
-- ===========================================================================

alter table public.configuracion      enable row level security;
alter table public.textos_bot         enable row level security;
alter table public.documentos         enable row level security;
alter table public.fragmentos         enable row level security;
alter table public.faqs               enable row level security;
alter table public.respuestas_fijas   enable row level security;
alter table public.limites_volumen    enable row level security;
alter table public.reglas_exclusion   enable row level security;
alter table public.puntos_verdes      enable row level security;
alter table public.zonas_recoleccion  enable row level security;
alter table public.conversaciones     enable row level security;
alter table public.mensajes           enable row level security;
alter table public.sin_respuesta      enable row level security;
alter table public.trabajos           enable row level security;
alter table public.tickets            enable row level security;
alter table public.program_requests   enable row level security;

-- ---------------------------------------------------------------------------
-- Contenido administrable: el personal del panel lo gestiona por completo.
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'configuracion','textos_bot','documentos','faqs','respuestas_fijas',
    'limites_volumen','reglas_exclusion','puntos_verdes','zonas_recoleccion',
    'trabajos'
  ]
  loop
    execute format('drop policy if exists panel_gestiona on public.%I', t);
    execute format(
      'create policy panel_gestiona on public.%I for all to authenticated using (true) with check (true)', t);
  end loop;
end $$;

-- Los fragmentos los genera el worker; el panel sólo necesita verlos para
-- mostrar qué quedó indexado de cada documento.
drop policy if exists panel_lee_fragmentos on public.fragmentos;
create policy panel_lee_fragmentos on public.fragmentos
  for select to authenticated using (true);

-- ---------------------------------------------------------------------------
-- Datos personales de vecinos: lectura y actualización de estado, SIN borrado.
--
-- El borrado queda fuera a propósito: son el respaldo documental de un reclamo
-- municipal. Si hay que borrar algo (pedido de supresión de datos), se hace
-- con service_role y queda registrado, no por un clic en el panel.
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['conversaciones','mensajes','sin_respuesta','tickets','program_requests']
  loop
    execute format('drop policy if exists panel_lee on public.%I', t);
    execute format('drop policy if exists panel_actualiza on public.%I', t);
    execute format('drop policy if exists panel_lee_tickets on public.%I', t);
    execute format('drop policy if exists panel_lee_programas on public.%I', t);
    execute format('create policy panel_lee on public.%I for select to authenticated using (true)', t);
    execute format('create policy panel_actualiza on public.%I for update to authenticated using (true) with check (true)', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Verificación: lista todas las tablas de public con su estado de RLS y su
-- cantidad de políticas. Cualquier fila con rls_activo = false es un problema.
-- ---------------------------------------------------------------------------
-- `drop` y no `create or replace`: la migración 017 le cambia las columnas a
-- esta vista, y `create or replace view` no puede cambiar la lista de columnas
-- —falla con «cannot drop columns from view»—. Sin esto, volver a aplicar el
-- esquema completo sobre una base que ya tiene la 017 se rompe en esta línea.
drop view if exists public.v_auditoria_rls;
create view public.v_auditoria_rls as
  select c.relname                                   as tabla,
         c.relrowsecurity                            as rls_activo,
         count(p.policyname)                         as politicas,
         coalesce(array_agg(distinct r.rolname order by r.rolname)
                  filter (where r.rolname is not null), '{}') as roles_con_acceso
    from pg_class c
    left join pg_policies p
           on p.schemaname = 'public' and p.tablename = c.relname
    left join lateral (
           select unnest(p.roles::text[]) as rolname
         ) r on true
   where c.relnamespace = 'public'::regnamespace
     and c.relkind = 'r'
   group by c.relname, c.relrowsecurity
   order by c.relrowsecurity, c.relname;

comment on view public.v_auditoria_rls is
  'Auditoría de RLS. Toda tabla debe tener rls_activo=true y ningún rol anon.';

-- >>>>>>>>>>>>>>>>>>>> 008_semillas.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 008 · Semillas: reglas y textos tomados de la Especificación Funcional MVP
-- ===========================================================================
-- Los textos son TEXTUALES de la spec. Donde la spec y los borradores se
-- contradicen tomo la spec (documento "Especificaciones MVP Ambiente") y lo
-- dejo anotado, porque son decisiones que Ambiente todavía debe confirmar.
--
-- Todo es idempotente (on conflict do nothing): re-ejecutar no pisa ediciones
-- hechas desde el panel. Es deliberado — una vez que un operador corrigió un
-- texto, una migración no debe volver a aplastarlo.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- Configuración operativa
-- ---------------------------------------------------------------------------
insert into public.configuracion (clave, valor, descripcion, categoria) values
  ('sla_horas_habiles', '72'::jsonb,
   'Plazo que el bot comunica. La spec dice 72 hs hábiles; un borrador dice 48-72. PENDIENTE de confirmación de Ambiente.', 'negocio'),
  ('empresa_recoleccion', '"Transporte 9 de Julio"'::jsonb,
   'Empresa prestataria del servicio de recolección.', 'negocio'),
  ('foto_obligatoria_retiro', 'true'::jsonb,
   'Flujo A: la foto es bloqueante. PENDIENTE: los borradores preguntan si hay excepciones.', 'negocio'),
  ('foto_sugerida_reclamo', 'true'::jsonb,
   'Flujo B: la foto se pide pero no bloquea.', 'negocio'),
  ('modelo_router', '"openai/gpt-4o-mini"'::jsonb,
   'Modelo de OpenRouter para clasificar intención y extraer datos. Se cambia desde el panel sin deploy.', 'ia'),
  ('modelo_respuesta', '"anthropic/claude-3.5-sonnet"'::jsonb,
   'Modelo de OpenRouter para redactar la respuesta final.', 'ia'),
  ('umbral_confianza', '0.55'::jsonb,
   'Por debajo de esto no se responde: se registra en sin_respuesta. Preferimos callar antes que inventar.', 'ia'),
  ('max_fragmentos_contexto', '8'::jsonb,
   'Cuántos fragmentos se le pasan al modelo. El corpus es chico, se puede ser generoso.', 'ia'),
  ('expansion_consulta_activa', 'true'::jsonb,
   'Reescribe la pregunta del vecino a términos del corpus antes de buscar. Sube mucho el recall de FTS.', 'ia'),
  ('responder_antes_de_preguntar', 'true'::jsonb,
   'Regla que sale del QA del bot anterior: si la intención ya es clara, contestar directo sin imponer el menú.', 'negocio')
on conflict (clave) do nothing;

-- ---------------------------------------------------------------------------
-- Límites de volumen (Anexo de Datos de la spec)
-- ---------------------------------------------------------------------------
insert into public.limites_volumen
  (categoria, etiqueta, limite_valor, limite_unidad, peso_max_bolsa_kg, accion_al_exceder, texto_exceso) values
  ('escombros', 'Escombros / Material de construcción', 5, 'bolsas', 15, 'parcial_con_ticket',
   'Tu pedido excede el límite del servicio gratuito. Retiraremos hasta el máximo permitido. El resto debés llevarlo a un Punto Verde o contratar un contenedor privado.'),
  ('poda', 'Restos de Poda / Ramas', 10, 'bolsas', null, 'parcial_con_ticket',
   'Tu pedido excede el límite del servicio gratuito de poda. Retiraremos hasta el máximo permitido. El excedente podés acercarlo a un Punto Verde.'),
  ('voluminosos', 'Voluminosos (muebles, electrodomésticos, chatarra, ramas enfardadas)', 1, 'm3', null, 'parcial_con_ticket',
   'Tu pedido excede 1 m³, que es el límite del servicio gratuito. Retiraremos hasta el máximo permitido; el resto debés gestionarlo por Punto Verde o contenedor privado.')
on conflict (categoria) do nothing;

-- ---------------------------------------------------------------------------
-- Zonas de recolección (Anexo de Datos de la spec)
-- ---------------------------------------------------------------------------
insert into public.zonas_recoleccion (nombre, dias, hora_sacar, observaciones) values
  ('Zona Norte', array['lunes','martes','viernes'], '14:30 hs',
   'Los residuos se sacan a las 14:30 hs del día que corresponde, y sólo después de la confirmación del retiro.'),
  ('Zona Sur',   array['martes','jueves','sabado'], '14:30 hs',
   'Los residuos se sacan a las 14:30 hs del día que corresponde, y sólo después de la confirmación del retiro.')
on conflict (nombre) do nothing;

-- ---------------------------------------------------------------------------
-- Puntos Verdes
-- Sólo los 3 que nombra la spec. El listado oficial completo (con horarios y
-- qué recibe cada punto) está PENDIENTE: los borradores lo piden expresamente.
-- El horario 24 hs de los puntos de contenedor sale del documento de QA.
-- ---------------------------------------------------------------------------
insert into public.puntos_verdes (nombre, direccion, tipo, horario, materiales, orden) values
  ('Punto Verde Lamadrid', 'Lamadrid 3700',                 'contenedor', '24 hs', array['reciclables','neumaticos'], 10),
  ('Punto Verde Viamonte', 'Viamonte e Italia',             'contenedor', '24 hs', array['reciclables','neumaticos'], 20),
  ('Punto Verde Lillo',    'Miguel Lillo e Inca Garcilaso', 'contenedor', '24 hs', array['reciclables','neumaticos'], 30)
on conflict (nombre) do nothing;

-- ---------------------------------------------------------------------------
-- Reglas de exclusión y derivación
-- Prioridad menor = se evalúa primero. Gas va primero por seguridad: un olor a
-- gas no puede quedar detrás de ninguna otra regla.
-- ---------------------------------------------------------------------------
insert into public.reglas_exclusion (nombre, palabras, organismo, respuesta, accion, prioridad) values
  ('Fuga de gas',
   array['gas','olor a gas','escape de gas','cano roto','medidor','naturgy','gasnor'],
   'Naturgy / Gasnor',
   'Si sentís olor a gas, alejate del lugar y no acciones interruptores. Este tipo de reclamo no corresponde a la competencia municipal: comunicate de inmediato con Naturgy o Gasnor.',
   'derivar', 10),

  ('Agua y cloacas (SAT)',
   array['agua','perdida de agua','cloaca','desborde','presion','sat','aguas del tucuman'],
   'SAT — Aguas del Tucumán',
   'Te informamos que ese tipo de reclamo no corresponde a la competencia municipal. Corresponde al SAT (Aguas del Tucumán).',
   'derivar', 20),

  ('Alumbrado público',
   array['alumbrado','luz de la calle','foco quemado','farola','poste de luz'],
   'Alumbrado Público',
   'Ese reclamo corresponde al área de Alumbrado Público y no se gestiona por este canal.',
   'derivar', 30),

  ('Arbol caido o rama de gran porte',
   array['arbol caido','se cayo un arbol','arbol sobre','rama enorme','rama gigante','tronco','arbol partido','poda de altura'],
   'Arbolado / Limpieza Urbana',
   'Por las dimensiones, esto corresponde al área de Arbolado y Limpieza Urbana, no al retiro de residuos no habituales. Lo derivamos para que lo evalúe una cuadrilla.',
   'derivar', 40),

  ('Neumaticos',
   array['neumatico','neumaticos','cubierta','cubiertas','goma de auto','llanta'],
   null,
   'El retiro de neumáticos a domicilio está suspendido. Podés dejarlos en cualquier Punto Verde de contenedor, que funcionan las 24 hs.',
   'derivar', 50),

  ('Residuos peligrosos o patogenicos',
   array['residuo peligroso','patogenico','jeringa','quimico','acido','solvente','asbesto','amianto','animal muerto','pila','bateria'],
   'Ambiente — Residuos Especiales',
   'Ese tipo de residuo requiere un tratamiento especial y no se retira por este circuito. Un agente de Ambiente va a contactarte para indicarte cómo gestionarlo.',
   'derivar', 60),

  ('Infracciones de vecinos o vehiculos',
   array['denuncia','multa','infraccion','mi vecino','auto abandonado','tira basura'],
   null,
   'Las denuncias por infracciones no se gestionan por este canal en esta etapa. Podés realizarlas en la sede de la Dirección correspondiente.',
   'derivar', 70)
on conflict (nombre) do nothing;

-- ---------------------------------------------------------------------------
-- Textos del bot — TEXTUALES de la spec donde ésta los define
-- ---------------------------------------------------------------------------
insert into public.textos_bot (clave, texto, descripcion) values
  ('bienvenida',
   E'Hola, soy Migue Ambiente \U0001F331 de la Municipalidad de San Miguel de Tucumán.\n\nPuedo ayudarte con retiro de residuos especiales, reclamos de recolección, programas ambientales y Puntos Verdes.\n\nContame qué necesitás.',
   'Primer mensaje. No impone el menú: el vecino puede escribir directamente lo que necesita.'),

  ('menu_principal',
   E'Decime cuál de estas opciones te sirve:\n\n1. Retiro de residuos especiales (poda, escombros, muebles)\n2. El camión no pasó\n3. Programas ambientales (SEPARÁ, EDUCÁ, TRANSFORMÁ, Puntos Verdes)\n4. Otra consulta\n\nO escribime directamente tu consulta.',
   'Menú de las 4 ramas. Se muestra SÓLO si la intención no quedó clara.'),

  ('retiro_requisitos',
   E'Para gestionar este pedido especial (no es el retiro diario), necesito que tengas a mano una foto de lo que hay que retirar y tu dirección exacta.\n\n⚠️ Regla de Oro: NO saques los residuos a la vereda todavía. Esperá nuestra confirmación de día y horario (usualmente a las 14:30 hs según tu zona).',
   'Flujo A, paso A1. Textual de la spec.'),

  ('retiro_pedir_foto',
   'Por favor, enviame ahora la foto de los residuos.',
   'Flujo A, paso A2. Textual de la spec.'),

  ('retiro_foto_faltante',
   'Necesito una imagen para coordinar el retiro. Sin la foto no puedo saber qué camión enviar.',
   'Flujo A, reintento de foto. Se repite hasta recibir imagen.'),

  ('retiro_pedir_tipo',
   '¿Qué tipo de residuo es y qué cantidad aproximada?',
   'Flujo A, paso A3. Textual de la spec.'),

  ('retiro_pedir_direccion',
   'Indicame la Dirección Exacta (Calle y Número) y entre qué calles se encuentra.',
   'Flujo A, paso A4. Textual de la spec.'),

  ('retiro_confirmacion',
   E'✅ Solicitud registrada. La empresa tiene un plazo de hasta 72 hs hábiles.\n\nZona Norte: recolección Lun, Mar, Vie.\nZona Sur: recolección Mar, Jue, Sáb.\n\nPodrás sacar los residuos a las 14:30 hs del día que corresponda a tu zona una vez que te confirmemos.',
   'Flujo A, paso A5. Textual de la spec.'),

  ('reclamo_diagnostico',
   E'Para verificar el recorrido del camión necesito tres cosas:\n\n- Tu dirección exacta\n- Una foto de la basura no recolectada (opcional, pero ayuda)\n- ¿Desde cuándo no pasa el servicio?',
   'Flujo B, paso B1.'),

  ('reclamo_confirmacion',
   'Reclamo generado. Verificaremos el GPS del interno. Si hubo una falla, la empresa tiene 72 hs hábiles para normalizar el servicio.',
   'Flujo B, paso B3. Textual de la spec.'),

  ('separa_info',
   'El servicio SEPARÁ pasa los Miércoles y Sábados de 09 a 12 hs (dentro de las 4 avenidas). Dejá tus reciclables limpios y secos.',
   'Flujo C, SEPARÁ. Textual de la spec.'),

  ('separa_fuera_de_avenidas',
   'Tu domicilio está fuera de las 4 avenidas. Para coordinar el retiro necesito: tu nombre, teléfono, dirección exacta, una foto de los reciclables limpios, qué materiales son y en qué franja horaria estás.',
   'Sale del documento de QA: pedido explícito del área para domicilios fuera de las 4 avenidas.'),

  ('educa_requisitos',
   'Para solicitar un taller o una visita del programa EDUCÁ necesito: nombre de la institución, dirección, responsable a cargo y cantidad de alumnos.',
   'Flujo C, EDUCÁ.'),

  ('transforma_requisitos',
   'Para murales o carteles del programa TRANSFORMÁ necesito la dirección exacta y fotos de la zona para el relevamiento.',
   'Flujo C, TRANSFORMÁ.'),

  ('sin_respuesta',
   'No tengo esa información con la certeza suficiente para respondértela. Ya la registré para que el equipo de Ambiente la revise. Si es urgente, podés escribir a la Dirección de Ambiente.',
   'Fallback. Preferimos admitir el límite antes que inventar un dato municipal.'),

  ('fuera_de_alcance',
   'Te informamos que ese tipo de reclamo no corresponde a la competencia municipal.',
   'Respuesta genérica de exclusión. Textual de la spec.')
on conflict (clave) do nothing;

-- >>>>>>>>>>>>>>>>>>>> 009_modelos_y_sla.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 009 · Corrección de modelos de IA y claves de SLA que faltaban
-- ===========================================================================
-- Dos arreglos que salieron de verificar contra las APIs reales en vez de
-- confiar en la memoria.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1 · El modelo de redacción sembrado NO EXISTE en OpenRouter
--
-- La migración 008 cargó `anthropic/claude-3.5-sonnet`. Consultando el
-- catálogo real de OpenRouter (414 modelos), ese ID no está: habría fallado
-- recién cuando un vecino escribiera una consulta libre.
--
-- Reemplazo por `anthropic/claude-haiku-4.5` (1,00 / 5,00 USD por millón de
-- tokens, contexto de 200k). Con un corpus de 16k tokens sobra, y sale unos
-- 0,0045 USD por respuesta.
--
-- La condición sobre el valor viejo es deliberada: si un operador ya eligió
-- otro modelo desde el panel, esta migración no le pisa la decisión.
-- ---------------------------------------------------------------------------
update public.configuracion
   set valor = '"anthropic/claude-haiku-4.5"'::jsonb,
       descripcion = 'Modelo de OpenRouter para redactar la respuesta final. Verificado contra el catálogo real. Alternativa de mayor calidad: anthropic/claude-sonnet-5.'
 where clave = 'modelo_respuesta'
   and valor = '"anthropic/claude-3.5-sonnet"'::jsonb;

-- El router sí existía; sólo se aclara la descripción con el costo medido.
update public.configuracion
   set descripcion = 'Modelo de OpenRouter para clasificar intención y extraer datos. Corre en cada mensaje; a 0,15/0,60 USD por millón el costo es despreciable frente al riesgo de clasificar mal.'
 where clave = 'modelo_router'
   -- La 054 cambia el modelo y deja su marca en la descripción. Sin esta
   -- condición, cada vez que se pega aplicar_todo.sql esta línea la borraba y
   -- dejaba los precios del modelo viejo al lado del nombre del nuevo.
   and descripcion not like '%(054)%';

-- ---------------------------------------------------------------------------
-- 2 · Claves de SLA que el código lee pero la semilla no cargaba
--
-- `configSla()` en @migue/dominio lee estas cinco claves. Sin las filas, el
-- código cae a sus valores por defecto y funciona igual — pero el panel no
-- puede editarlas, que es justamente el punto de tener las reglas como datos.
--
-- El modo por defecto es `dias_habiles`: el bot anterior calculaba 72 horas
-- corridas y prometía vencimientos en domingo. Ver el README de @migue/dominio.
-- ---------------------------------------------------------------------------
insert into public.configuracion (clave, valor, descripcion, categoria) values
  ('sla_modo', '"dias_habiles"'::jsonb,
   'Cómo interpretar el plazo. dias_habiles = 72/24 = 3 días hábiles (default). horas_corridas = 72 h de reloj, lo que hacía el bot anterior y caía en domingo. horas_habiles = 72 h de jornada laboral, unos 9 días laborables. PENDIENTE de confirmación de Ambiente.',
   'negocio'),

  ('sla_sabado_habil', 'true'::jsonb,
   'El sábado cuenta como día hábil. Verdadero por defecto porque la recolección de Zona Sur trabaja los sábados según el anexo de la spec. Difiere del calendario administrativo.',
   'negocio'),

  ('sla_jornada_desde', '8'::jsonb,
   'Hora de inicio de jornada, hora local. Sólo se usa en modo horas_habiles.',
   'negocio'),

  ('sla_jornada_hasta', '16'::jsonb,
   'Hora de fin de jornada, hora local. Sólo se usa en modo horas_habiles.',
   'negocio'),

  ('feriados', '[]'::jsonb,
   'Feriados en formato YYYY-MM-DD que corren el vencimiento del plazo. Cargar los nacionales y provinciales de Tucumán.',
   'negocio')
on conflict (clave) do nothing;

-- >>>>>>>>>>>>>>>>>>>> 010_palabras_categoria.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 010 · Palabras clave por categoría de residuo
-- ===========================================================================
-- El flujo A tiene que decidir si «tengo unos ladrillos y revoque» es
-- escombros, poda o voluminosos, para saber contra qué límite compararlo.
--
-- Las palabras van en la tabla y no en el código por el mismo motivo que todo
-- lo demás: el vocabulario real de los vecinos es local y cambia. Alguien de
-- Ambiente va a querer agregar «changuito», «carretilla» o el nombre de un
-- material que acá no figura, sin esperar un deploy.
-- ===========================================================================

alter table public.limites_volumen
  add column if not exists palabras text[] not null default '{}';

comment on column public.limites_volumen.palabras is
  'Palabras que identifican la categoría en el texto del vecino. Se comparan normalizadas (sin acentos, minúsculas) y por palabra completa.';

-- Se usa `where palabras = '{}'` para no pisar el vocabulario que Ambiente
-- haya ampliado desde el panel.
update public.limites_volumen set palabras = array[
  'escombro','escombros','material de construccion','ladrillo','ladrillos',
  'cemento','arena','cascote','cascotes','revoque','mamposteria','obra',
  'demolicion','baldosa','baldosas','mortero','hormigon'
] where categoria = 'escombros' and palabras = '{}';

update public.limites_volumen set palabras = array[
  'poda','rama','ramas','pasto','cesped','hoja','hojas','arbusto','arbustos',
  'planta','plantas','yuyo','yuyos','maleza','follaje','ligustro','enredadera'
] where categoria = 'poda' and palabras = '{}';

update public.limites_volumen set palabras = array[
  'mueble','muebles','sillon','sillones','silla','sillas','colchon','colchones',
  'heladera','ropero','placard','mesa','mesas','chatarra','electrodomestico',
  'electrodomesticos','tarima','tarimas','voluminoso','voluminosos','somier',
  'lavarropas','televisor','estufa','cocina','bacha','inodoro'
] where categoria = 'voluminosos' and palabras = '{}';

-- >>>>>>>>>>>>>>>>>>>> 011_textos_con_marcadores.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 011 · Marcadores en los textos que mencionan el plazo
-- ===========================================================================
-- La migración 008 sembró los textos TEXTUALES de la spec, y ahí el plazo está
-- escrito a mano: «La empresa tiene un plazo de hasta 72 hs hábiles».
--
-- Pero desde la migración 009 el plazo es configurable, con tres modos que dan
-- resultados separados por diez días. Con el texto fijo, un operador que
-- cambie `sla_modo` deja al bot prometiendo «72 hs hábiles» mientras el ticket
-- vence en otra fecha. El vecino recibe una promesa que el sistema no registró.
--
-- Los marcadores lo resuelven: el texto se escribe una vez y siempre dice lo
-- mismo que el ticket. Disponibles: {plazo}, {vencimiento}, {empresa},
-- {direccion}.
--
-- Las condiciones sobre el valor viejo son deliberadas: si Comunicación ya
-- reescribió el mensaje, esta migración no le pisa la redacción.
-- ===========================================================================

update public.textos_bot
   set texto = E'✅ Solicitud registrada. {empresa} tiene un plazo de hasta {plazo} (vence el {vencimiento}).\n\nZona Norte: recolección Lun, Mar, Vie.\nZona Sur: recolección Mar, Jue, Sáb.\n\nPodrás sacar los residuos a las 14:30 hs del día que corresponda a tu zona una vez que te confirmemos.',
       descripcion = 'Flujo A, paso A5. Usa marcadores {empresa}, {plazo} y {vencimiento} para no contradecir el plazo configurado.'
 where clave = 'retiro_confirmacion'
   and texto like '%72 hs hábiles%';

update public.textos_bot
   set texto = 'Reclamo generado. Verificaremos el GPS del interno. Si hubo una falla, {empresa} tiene {plazo} para normalizar el servicio.',
       descripcion = 'Flujo B, paso B3. Usa marcadores {empresa} y {plazo}.'
 where clave = 'reclamo_confirmacion'
   and texto like '%72 hs hábiles%';

-- Documentar los marcadores disponibles, para que quien edite desde el panel
-- sepa que existen en lugar de escribir el dato a mano otra vez.
insert into public.configuracion (clave, valor, descripcion, categoria) values
  ('marcadores_disponibles',
   '["{plazo}","{vencimiento}","{empresa}","{direccion}"]'::jsonb,
   'Marcadores que se pueden usar en los textos del bot. Se reemplazan al enviar. Un marcador mal escrito queda visible en el mensaje, así se detecta en la primera prueba.',
   'referencia')
on conflict (clave) do nothing;

-- >>>>>>>>>>>>>>>>>>>> 012_referencia_de_foto.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 012 · Referencia de foto separada de la URL final
-- ===========================================================================
-- El flujo captura un `file_id` de Telegram, que NO es una URL: es un
-- identificador que sólo sirve contra la API del canal de origen. El worker lo
-- descarga después y lo sube a Supabase Storage, y ahí sí hay URL.
--
-- Reutilizar `photo_url` para las dos cosas dejaría al panel sin saber si el
-- valor que tiene es algo que puede mostrar o algo que todavía no se procesó.
-- Con dos columnas la respuesta es obvia: si `photo_url` está en null y
-- `photo_ref` no, la foto está en camino.
-- ===========================================================================

alter table public.tickets
  add column if not exists photo_ref text;

comment on column public.tickets.photo_ref is
  'Referencia del archivo en el canal de origen (file_id de Telegram). El worker la resuelve y llena photo_url.';
comment on column public.tickets.photo_url is
  'URL pública en Supabase Storage. Null mientras el worker no haya descargado la foto.';

-- Permite al worker encontrar rápido lo que le falta procesar.
create index if not exists tickets_foto_pendiente_idx
  on public.tickets (created_at)
  where photo_ref is not null and photo_url is null;

alter table public.program_requests
  add column if not exists photo_ref text,
  add column if not exists photo_url text;

comment on column public.program_requests.photo_ref is
  'Referencia del archivo en el canal de origen. Aplica sobre todo a TRANSFORMÁ (fotos de relevamiento) y SEPARÁ.';

-- ---------------------------------------------------------------------------
-- Ventana de conversación
-- ---------------------------------------------------------------------------
-- Si un vecino escribe de nuevo tres días después, no es la misma
-- conversación: reutilizarla mezclaría dos consultas distintas en un mismo
-- hilo y falsearía las métricas de duración y de mensajes por conversación.
insert into public.configuracion (clave, valor, descripcion, categoria) values
  ('conversacion_ventana_horas', '24'::jsonb,
   'Horas de inactividad tras las que una conversación abierta se considera terminada y el próximo mensaje abre una nueva.',
   'negocio')
on conflict (clave) do nothing;

-- ---------------------------------------------------------------------------
-- Tipo de trabajo para descargar media de un canal
-- ---------------------------------------------------------------------------
-- Usar `ingestar_documento` para bajar la foto de un vecino sería mentirle al
-- panel: son dos cosas distintas con prioridades distintas. Detrás de una foto
-- hay alguien esperando respuesta; detrás de un PDF del panel no.
alter table public.trabajos drop constraint if exists trabajos_tipo_check;
alter table public.trabajos
  add constraint trabajos_tipo_check check (tipo in (
    'ingestar_documento',
    'reindexar_documento',
    'borrar_documento',
    'reindexar_todo',
    'descargar_media'
  ));

-- >>>>>>>>>>>>>>>>>>>> 013_agrupar_sin_respuesta.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 013 · Agrupación de preguntas sin responder
-- ===========================================================================
-- `sin_respuesta` es la tabla más valiosa del sistema: cada fila es un vecino
-- que se fue sin respuesta, y el panel permite resolverla creando una FAQ.
--
-- Pero sin agrupar no sirve. Cincuenta vecinos preguntando lo mismo se ven
-- como cincuenta problemas distintos en lugar del único que son, y quien
-- revise el panel no puede saber qué conviene resolver primero.
--
-- Por qué una función en la base y no lógica en la aplicación:
--
--   1. El operador de similitud trigram (%) no se expresa bien por PostgREST.
--   2. Resolverlo en dos viajes —buscar parecida, después insertar— abre una
--      carrera: dos mensajes simultáneos con la misma pregunta no se ven entre
--      sí y crean dos filas. Acá es una sola sentencia atómica.
-- ===========================================================================

-- Se borran las sobrecargas antes de crear: `create or replace` con una firma
-- distinta no reemplaza, crea otra función con el mismo nombre. Es regla del
-- proyecto para toda función RPC de este esquema.
do $$
declare f record;
begin
  for f in select oid::regprocedure as firma from pg_proc
            where pronamespace = 'public'::regnamespace
              and proname = 'agrupar_sin_respuesta'
  loop execute format('drop function %s', f.firma); end loop;
end $$;

create function public.agrupar_sin_respuesta(
  p_pregunta        text,
  p_motivo          text,
  p_conversacion_id uuid    default null,
  p_mensaje_id      uuid    default null,
  p_confianza       numeric default null,
  p_umbral          real    default 0.6
)
returns table (id uuid, agrupada boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existente uuid;
begin
  -- `set_limit` fija el umbral que usa el operador % en esta sesión.
  perform set_limit(p_umbral);

  -- Se busca sólo entre las PENDIENTES: una pregunta ya resuelta que vuelve a
  -- aparecer es señal de que la FAQ no alcanzó, y merece fila propia para que
  -- se vea que el arreglo no funcionó.
  select s.id into v_existente
    from public.sin_respuesta s
   where s.estado = 'pendiente'
     and s.pregunta % p_pregunta
   order by similarity(s.pregunta, p_pregunta) desc
   limit 1;

  if v_existente is not null then
    update public.sin_respuesta
       set veces_repetida = veces_repetida + 1,
           actualizado_en = now()
     where public.sin_respuesta.id = v_existente;
    return query select v_existente, true;
    -- `return query` NO termina la función: acumula filas y sigue. Sin este
    -- `return`, la ejecución caía en el INSERT de abajo, insertaba una fila
    -- duplicada además de incrementar el contador, y devolvía DOS filas.
    return;
  end if;

  -- El INSERT va dentro de un WITH porque en plpgsql un `insert ... returning`
  -- no puede devolver filas por sí mismo dentro de una función `returns table`
  -- (falla con «query has no destination for result data»). Envolverlo hace
  -- que la sentencia externa sea un SELECT, que sí puede.
  return query
    with nueva as (
      insert into public.sin_respuesta
        (pregunta, motivo, conversacion_id, mensaje_id, confianza)
      values
        (p_pregunta, p_motivo, p_conversacion_id, p_mensaje_id, p_confianza)
      returning public.sin_respuesta.id
    )
    select nueva.id, false from nueva;
end $$;

comment on function public.agrupar_sin_respuesta(text, text, uuid, uuid, numeric, real) is
  'Registra una pregunta sin responder agrupándola con una pendiente parecida (trigram). Atómica: evita filas duplicadas por mensajes simultáneos.';

-- El índice trigram que hace rápida la búsqueda ya existe desde la migración
-- 004 (sin_respuesta_pregunta_trigram_idx). Este índice parcial acelera el
-- filtro por estado, que es el que más se consulta desde el panel.
create index if not exists sin_respuesta_pendientes_repetidas_idx
  on public.sin_respuesta (veces_repetida desc, creado_en desc)
  where estado = 'pendiente';

-- >>>>>>>>>>>>>>>>>>>> 014_buscar_conocimiento.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 014 · Búsqueda de conocimiento
-- ===========================================================================
-- Busca en FAQs y en fragmentos de documentos a la vez, con ranking unificado.
--
-- Va como función en la base y no como consultas desde la aplicación por tres
-- razones concretas:
--
--   1. `ts_rank` no se puede usar para ordenar desde PostgREST.
--   2. Unir dos tablas con rankings comparables requiere un UNION con la
--      misma expresión de ranking en las dos ramas.
--   3. El respaldo por similitud trigram —para cuando el vecino escribe con
--      errores y el FTS no encuentra nada— necesita ejecutarse condicionalmente
--      según el resultado de la primera búsqueda. Dos viajes de red para eso
--      serían dos veces la latencia mientras alguien espera respuesta.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- Se borran TODAS las sobrecargas antes de crear.
--
-- `create or replace function` con una firma distinta no reemplaza: crea una
-- sobrecarga nueva y deja la vieja viva. Esta migración cambió de firma al
-- agregar `p_terminos`, y el resultado fue dos funciones con el mismo nombre —
-- que además hace fallar cualquier `comment on function` sin lista de
-- argumentos, con «function name is not unique».
--
-- El arnés de validación local no puede detectar esto: crea una base nueva en
-- cada corrida, así que nunca hay una versión anterior con la que chocar. Por
-- eso conviene que TODA función de este esquema se borre antes de crearse.
-- ---------------------------------------------------------------------------
do $$
declare f record;
begin
  for f in
    select oid::regprocedure as firma
      from pg_proc
     where pronamespace = 'public'::regnamespace
       and proname = 'buscar_conocimiento'
  loop
    execute format('drop function %s', f.firma);
  end loop;
end $$;

create function public.buscar_conocimiento(
  p_consulta   text,
  -- Términos de la expansión, separados por espacios. Opcional.
  --
  -- Van aparte de la consulta y NO concatenados, por una razón que costó un
  -- bug: `websearch_to_tsquery` une los términos con AND. Pegar los términos
  -- expandidos a la consulta hacía la búsqueda MÁS restrictiva —exigía que
  -- aparecieran todos— cuando el objetivo de expandir es exactamente el
  -- contrario. Acá se usan para armar una consulta OR aparte.
  p_terminos   text default null,
  p_limite     int  default 8,
  -- Cuánto pesa más una FAQ que un fragmento de PDF. Una respuesta escrita por
  -- un humano del área le gana a un pedazo de documento institucional: ya está
  -- redactada para un vecino y alguien la revisó.
  p_impulso_faq real default 2.0,
  -- Umbral del respaldo difuso, sobre `word_similarity`.
  --
  -- 0.35 sale de medir, no de estimar. Con la consulta «recoridro del camoin»
  -- contra «¿Cómo verifico el recorrido del camión?»:
  --   similarity      0.295  — y las FAQs de ruido daban hasta 0.100
  --   word_similarity 0.520  — y el ruido no pasaba de 0.143
  -- `similarity` penaliza que la pregunta sea más larga que la consulta, así
  -- que la coincidencia correcta quedaba a 0.005 de perderse. `word_similarity`
  -- compara contra la mejor porción de la pregunta y deja el margen holgado.
  p_umbral_difuso real default 0.35
)
returns table (
  origen           text,
  id               uuid,
  titulo           text,
  texto            text,
  documento_titulo text,
  pagina           int,
  rank             real,
  difuso           boolean
)
language plpgsql
-- volatile (el default) y no stable: la función llama a set_limit(), que
-- modifica estado de sesión. Declararla stable sería mentir sobre eso.
security definer
set search_path = public
as $$
declare
  v_consulta tsquery;
  v_amplia   tsquery;
  v_palabras text;
  -- Se pregunta explícitamente si hay resultados en vez de leer ROW_COUNT
  -- después de un RETURN QUERY. plpgsql no documenta claramente esa
  -- combinación, y una suposición sobre este lenguaje ya costó dos errores en
  -- producción. Un EXISTS cuesta poco y no deja lugar a dudas.
  v_hay_resultados boolean;
begin
  -- Nivel 1 · PRECISIÓN. websearch_to_tsquery une con AND: exige que
  -- aparezcan todos los términos. Cuando encuentra algo, es lo más relevante.
  v_consulta := websearch_to_tsquery('public.es_sin_acentos', coalesce(p_consulta, ''));

  if v_consulta is null or numnode(v_consulta) = 0 then
    return;
  end if;

  select exists (
    select 1 from public.faqs f where f.activa and f.busqueda @@ v_consulta
    union all
    select 1
      from public.fragmentos fr
      join public.documentos d on d.id = fr.documento_id
     where d.activo and d.estado = 'listo' and fr.busqueda @@ v_consulta
  ) into v_hay_resultados;

  -- Nivel 2 · RECALL. Si el AND no encontró nada, se prueba con OR sobre la
  -- consulta más los términos expandidos. `ts_rank` se encarga de ordenar: un
  -- documento que coincide en más términos rankea más alto, así que abrir a OR
  -- no arruina la relevancia, sólo amplía el conjunto candidato.
  if not v_hay_resultados then
    -- Se sanea antes de armar la consulta: to_tsquery se rompe con paréntesis
    -- o signos, y estos términos los escribió un modelo de lenguaje.
    v_palabras := regexp_replace(
      lower(coalesce(p_consulta, '') || ' ' || coalesce(p_terminos, '')),
      '[^a-záéíóúüñ0-9 ]', ' ', 'g'
    );
    v_palabras := array_to_string(
      array(select distinct w from unnest(string_to_array(v_palabras, ' ')) w where length(w) >= 3),
      ' | '
    );

    if v_palabras <> '' then
      begin
        v_amplia := to_tsquery('public.es_sin_acentos', v_palabras);
      exception when others then
        -- Un término raro que igual rompió to_tsquery no puede dejar al bot
        -- sin responder: se sigue al respaldo difuso.
        v_amplia := null;
      end;
    end if;

    if v_amplia is not null and numnode(v_amplia) > 0 then
      select exists (
        select 1 from public.faqs f where f.activa and f.busqueda @@ v_amplia
        union all
        select 1
          from public.fragmentos fr
          join public.documentos d on d.id = fr.documento_id
         where d.activo and d.estado = 'listo' and fr.busqueda @@ v_amplia
      ) into v_hay_resultados;

      if v_hay_resultados then
        v_consulta := v_amplia;
      end if;
    end if;
  end if;

  if not v_hay_resultados then
    -- Respaldo difuso: probablemente el vecino escribió con errores de tipeo o
    -- usó una palabra que no aparece en ningún documento. La similitud trigram
    -- no depende del diccionario del idioma.
    --
    -- Sólo busca en FAQs, a propósito. Un fragmento de PDF son cientos de
    -- palabras: comparar una consulta corta contra eso da ruido. Y una consulta
    -- mal escrita es casi siempre una pregunta frecuente, que es justo lo que
    -- las FAQs cubren.
    perform set_config('pg_trgm.word_similarity_threshold', p_umbral_difuso::text, true);

    return query
      select 'faq'::text,
             f.id,
             f.pregunta,
             f.respuesta,
             null::text,
             null::int,
             (word_similarity(p_consulta, f.pregunta) * p_impulso_faq)::real,
             true
        from public.faqs f
       where f.activa
         and p_consulta <% f.pregunta
       order by word_similarity(p_consulta, f.pregunta) desc
       limit p_limite;
    return;
  end if;

  return query
    with de_faqs as (
      select 'faq'::text                                    as origen,
             f.id,
             f.pregunta                                     as titulo,
             f.respuesta                                    as texto,
             null::text                                     as documento_titulo,
             null::int                                      as pagina,
             (ts_rank(f.busqueda, v_consulta) * p_impulso_faq)::real as rank,
             false                                          as difuso
        from public.faqs f
       where f.activa
         and f.busqueda @@ v_consulta
    ),
    de_fragmentos as (
      select 'fragmento'::text                as origen,
             fr.id,
             fr.titulo_seccion                as titulo,
             fr.texto,
             d.titulo                         as documento_titulo,
             fr.pagina,
             ts_rank(fr.busqueda, v_consulta)::real as rank,
             false                            as difuso
        from public.fragmentos fr
        join public.documentos d on d.id = fr.documento_id
       where d.activo
         and d.estado = 'listo'
         and fr.busqueda @@ v_consulta
    )
    select * from (
      select * from de_faqs
      union all
      select * from de_fragmentos
    ) todo
    order by todo.rank desc
    limit p_limite;
end $$;

comment on function public.buscar_conocimiento(text, text, int, real, real) is
  'Busca en FAQs y fragmentos con ranking unificado, en tres niveles: AND (precisión), OR con términos expandidos (recall) y similitud trigram (tolerancia a errores de tipeo). Las FAQs pesan más porque las escribió un humano del área.';

-- ---------------------------------------------------------------------------
-- Contadores de uso
-- ---------------------------------------------------------------------------
-- El panel necesita saber qué FAQ se usa y cuál no: una FAQ que nunca se usa
-- puede estar mal redactada, o puede ser que nadie pregunte eso.
drop function if exists public.registrar_uso_faq(uuid[]);
create function public.registrar_uso_faq(p_ids uuid[])
returns void
language sql
security definer
set search_path = public
as $$
  update public.faqs
     set veces_usada = veces_usada + 1
   where id = any(p_ids);
$$;

drop function if exists public.registrar_uso_respuesta_fija(uuid);
create function public.registrar_uso_respuesta_fija(p_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.respuestas_fijas
     set veces_usada = veces_usada + 1
   where id = p_id;
$$;

-- >>>>>>>>>>>>>>>>>>>> 015_umbral_router.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 015 · Umbral de confianza del router de intención
-- ===========================================================================
-- Separado de `umbral_confianza`, que gobierna la síntesis de respuestas. Son
-- dos decisiones distintas con consecuencias distintas:
--
--   umbral_confianza         por debajo, el bot NO responde y registra la
--                            pregunta. El costo de equivocarse es un dato
--                            municipal falso.
--   umbral_confianza_router  por debajo, el bot no arranca un flujo. El costo
--                            de equivocarse es meter al vecino en un
--                            cuestionario que no pidió, y que después tiene
--                            que abandonar para preguntar lo que quería.
--
-- El del router va más alto (0.6 contra 0.55) porque arrancar el flujo
-- equivocado es más molesto que no responder: el vecino queda atrapado
-- contestando preguntas sobre escombros cuando preguntó por Puntos Verdes.
-- ===========================================================================

insert into public.configuracion (clave, valor, descripcion, categoria) values
  ('umbral_confianza_router', '0.6'::jsonb,
   'Confianza mínima para arrancar un flujo transaccional. Por debajo, el bot intenta responder la consulta en vez de imponer un cuestionario. Más alto que umbral_confianza porque equivocarse de flujo es más molesto para el vecino que no responder.',
   'ia')
on conflict (clave) do nothing;

-- ---------------------------------------------------------------------------
-- Interrupción de flujos por exclusiones
-- ---------------------------------------------------------------------------
-- Las reglas de exclusión corren ANTES del flujo activo: si un vecino escribe
-- «hay olor a gas» mientras carga un pedido de escombros, corresponde
-- derivarlo ya, no terminar de preguntarle cuántas bolsas tiene. Por eso la
-- regla de gas tiene la prioridad más alta de la tabla.
--
-- Es configurable porque tiene un costo: una palabra demasiado genérica
-- cargada desde el panel podría interrumpir flujos legítimos. Si eso llega a
-- molestar, la salida es apagar esta clave y no esperar un deploy.
insert into public.configuracion (clave, valor, descripcion, categoria) values
  ('exclusiones_durante_flujo', 'true'::jsonb,
   'Si las reglas de exclusión pueden interrumpir un flujo en curso. Verdadero por defecto: un olor a gas no puede esperar a que el vecino termine de cargar un pedido de escombros.',
   'negocio')
on conflict (clave) do nothing;

-- >>>>>>>>>>>>>>>>>>>> 016_ingesta.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 016 · Soporte de ingesta para el worker
-- ===========================================================================
-- Dos operaciones que TIENEN que ser atómicas y que PostgREST no puede hacer
-- atómicas desde el cliente, porque cada llamada HTTP es su propia
-- transacción:
--
--   1. Reemplazar los fragmentos de un documento. Son un DELETE y un INSERT.
--      Si se hacen en dos llamadas y la segunda falla, el documento queda con
--      cero fragmentos pero marcado como listo: el buscador deja de encontrarlo
--      y nadie se entera hasta que un vecino pregunta algo que estaba ahí.
--
--   2. Cerrar un trabajo. Decidir entre 'listo', 'error' y volver a 'pendiente'
--      depende de `intentos` contra `max_intentos`, y esa lectura y su escritura
--      tienen que ser la misma transacción para que dos workers no lleguen a
--      conclusiones distintas sobre la misma fila.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- Reemplazo atómico de los fragmentos de un documento.
--
-- Recibe los fragmentos como jsonb en vez de como filas porque así entra todo
-- en una sola llamada: 34 fragmentos son 34 inserts por HTTP, y en la primera
-- medición contra Supabase cada ida y vuelta costaba entre 40 y 60 ms.
-- ---------------------------------------------------------------------------
do $$
declare r record;
begin
  -- `create or replace` con la firma cambiada no reemplaza: crea una sobrecarga,
  -- y después `comment on function` falla con «is not unique». Regla del
  -- proyecto: borrar todas las sobrecargas propias antes de crear.
  for r in
    select p.oid::regprocedure as firma
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('reemplazar_fragmentos','terminar_trabajo','encolar_reindexado')
       and not exists (
         select 1 from pg_depend d
          where d.objid = p.oid and d.deptype = 'e'
       )
  loop
    execute format('drop function if exists %s cascade', r.firma);
  end loop;
end $$;

create function public.reemplazar_fragmentos(
  p_documento_id uuid,
  p_fragmentos   jsonb,
  p_paginas      int  default null,
  p_hash         text default null
) returns int
language plpgsql as $$
declare v_cantidad int;
begin
  if not exists (select 1 from public.documentos where id = p_documento_id) then
    raise exception 'no existe el documento %', p_documento_id;
  end if;

  delete from public.fragmentos where documento_id = p_documento_id;

  insert into public.fragmentos (documento_id, orden, texto, pagina, titulo_seccion, tokens_aprox)
  select p_documento_id,
         (f->>'orden')::int,
         f->>'texto',
         nullif(f->>'pagina','')::int,
         nullif(f->>'titulo_seccion',''),
         nullif(f->>'tokens_aprox','')::int
    from jsonb_array_elements(coalesce(p_fragmentos, '[]'::jsonb)) as f;

  select count(*) into v_cantidad
    from public.fragmentos where documento_id = p_documento_id;

  update public.documentos
     set estado              = case when v_cantidad > 0 then 'listo' else 'error' end,
         error_detalle       = case when v_cantidad > 0 then null
                                    else 'La extracción no produjo ningún fragmento indexable' end,
         cantidad_fragmentos = v_cantidad,
         paginas             = coalesce(p_paginas, paginas),
         hash_sha256         = coalesce(p_hash, hash_sha256)
   where id = p_documento_id;

  return v_cantidad;
end $$;

comment on function public.reemplazar_fragmentos(uuid, jsonb, int, text) is
  'Borra e inserta los fragmentos de un documento en una sola transacción, y actualiza su estado.';

-- ---------------------------------------------------------------------------
-- Cierre de un trabajo, con la política de reintentos en un solo lugar.
--
-- Sin error: queda 'listo'.
-- Con error y con intentos disponibles: vuelve a 'pendiente' para que otro
-- worker lo tome. `tomar_trabajo` ya incrementó `intentos`, así que la cuenta
-- avanza sola y no hay forma de reintentar para siempre.
-- Con error y sin intentos: queda 'error' y lo ve el panel.
--
-- `p_definitivo` corta los reintentos de una vez. Hay errores que no cambian
-- por insistir: un PDF escaneado sin capa de texto, un formato que no se puede
-- leer, un payload mal armado. Reintentarlos tres veces es bajar y procesar el
-- mismo archivo tres veces para llegar al mismo lugar, y mientras tanto el
-- trabajo vuelve a la cola y tapa a los que sí pueden avanzar.
-- ---------------------------------------------------------------------------
create function public.terminar_trabajo(
  p_id         uuid,
  p_error      text    default null,
  p_definitivo boolean default false
) returns public.trabajos
language plpgsql as $$
declare v_fila public.trabajos;
begin
  -- La condición se calcula UNA vez y se usa en las tres columnas. Repetirla
  -- tres veces es como estaba antes, y era una invitación a que una quedara
  -- desincronizada de las otras en el próximo cambio.
  update public.trabajos t
     set estado = case
                    when p_error is null          then 'listo'
                    when p_definitivo             then 'error'
                    when intentos >= max_intentos then 'error'
                    else                               'pendiente'
                  end,
         error_detalle = p_error,
         -- Se libera el dueño sólo si vuelve a la cola. En 'listo' y 'error'
         -- se conserva para poder auditar qué worker lo procesó.
         tomado_por = case when vuelve_a_la_cola then null else tomado_por end,
         tomado_en  = case when vuelve_a_la_cola then null else tomado_en  end,
         finalizado_en = case when vuelve_a_la_cola then null else now() end
    from (select p_error is not null
                 and not p_definitivo
                 and t0.intentos < t0.max_intentos as vuelve_a_la_cola
            from public.trabajos t0 where t0.id = p_id) calculado
   where t.id = p_id
  returning t.* into v_fila;

  if v_fila.id is null then
    raise exception 'no existe el trabajo %', p_id;
  end if;

  return v_fila;
end $$;

comment on function public.terminar_trabajo(uuid, text, boolean) is
  'Cierra un trabajo: listo, error, o de vuelta a pendiente si quedan intentos. p_definitivo corta los reintentos.';

-- ---------------------------------------------------------------------------
-- Encola un reindexado por cada documento activo.
--
-- Un solo trabajo que reindexe los ocho documentos sería un error: si falla el
-- quinto, el reintento vuelve a procesar los cuatro que ya estaban bien, y si
-- agota los intentos se marca en error todo el lote sin distinguir qué falló.
-- ---------------------------------------------------------------------------
create function public.encolar_reindexado(p_creado_por uuid default null)
returns int
language plpgsql as $$
declare v_encolados int;
begin
  with nuevos as (
    insert into public.trabajos (tipo, payload, creado_por, prioridad)
    select 'reindexar_documento',
           jsonb_build_object('documento_id', d.id),
           p_creado_por,
           -- Más abajo en la cola que una subida nueva: el panel espera por la
           -- subida, nadie espera por un reindexado masivo.
           200
      from public.documentos d
     where d.activo
       -- No se duplica un reindexado que ya está esperando para ese documento.
       and not exists (
         select 1 from public.trabajos t
          where t.tipo = 'reindexar_documento'
            and t.estado in ('pendiente','tomado')
            and t.payload->>'documento_id' = d.id::text
       )
    returning 1
  )
  select count(*) into v_encolados from nuevos;

  return v_encolados;
end $$;

comment on function public.encolar_reindexado(uuid) is
  'Encola un reindexado por documento activo, sin duplicar los que ya esperan.';

-- >>>>>>>>>>>>>>>>>>>> 017_cierra_acceso_autenticado.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 017 · Cierra el acceso de «cualquier usuario autenticado»
-- ===========================================================================
-- QUÉ SE ENCONTRÓ, verificado contra el proyecto en vivo el 20/08/2026:
--
--   1. La migración 007 dejó `using (true)` para el rol `authenticated` en las
--      cinco tablas con datos de vecinos y en las diez de contenido. El único
--      requisito para leer, modificar y borrar era ESTAR LOGUEADO: sin chequeo
--      de rol, de dominio de correo, ni de nada.
--
--   2. `disable_signup` estaba en false en Supabase Auth, o sea que el registro
--      público estaba habilitado. Cualquiera podía crearse una cuenta con su
--      propio correo, confirmarla en su propia casilla y quedar dentro del rol
--      `authenticated`.
--
--   3. Con eso la cadena se cerraba sola: 19 tickets con la dirección real de
--      un vecino en 18 de ellos, más la capacidad de reescribir `textos_bot` y
--      cambiar qué le dice el bot municipal a la gente.
--
--   4. Cuatro funciones `security definer` quedaron con EXECUTE para PUBLIC,
--      que es el default de Postgres, y no había un solo REVOKE en todo el
--      repositorio. PostgREST publica toda función del esquema `public` como
--      RPC, y al ser `security definer` corren por encima del RLS. Una de ellas
--      —`agrupar_sin_respuesta`— hace INSERT.
--
-- La 007 se escribió para cerrar exactamente esta fuga con el rol `anon`, y lo
-- logró. Lo que no vio es que la dejó abierta un escalón más arriba. La lección
-- para el proyecto: «RLS activo» no es lo mismo que «RLS que restringe», y la
-- vista `v_auditoria_rls` contaba políticas sin mirar qué permitían. Al final
-- de este archivo se la reemplaza por una que sí mira.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- Quiénes son «el personal del panel»
--
-- Una lista explícita en vez de una regla sobre el correo. Con una regla de
-- dominio no se puede sacar a una persona sin sacar a todas, y acá hace falta
-- poder dar de baja a alguien el día que deja el área.
--
-- `activo` en lugar de borrar la fila: el registro de quién tuvo acceso y
-- cuándo es parte de la respuesta a un pedido de datos personales.
-- ---------------------------------------------------------------------------
create table if not exists public.personal_panel (
  usuario_id  uuid primary key references auth.users(id) on delete cascade,
  correo      text        not null,
  nombre      text,
  rol         text        not null default 'operador'
                check (rol in ('operador','supervisor','admin')),
  activo      boolean     not null default true,
  creado_en   timestamptz not null default now(),
  creado_por  uuid,
  notas       text
);

comment on table public.personal_panel is
  'Personas del municipio habilitadas a usar el panel. Estar en auth.users NO alcanza.';

create index if not exists personal_panel_activo_idx
  on public.personal_panel (usuario_id) where activo;

alter table public.personal_panel enable row level security;

-- ---------------------------------------------------------------------------
-- El predicado que reemplaza a `using (true)`
--
-- Va en una función para que la condición esté escrita UNA vez: repetirla en
-- treinta políticas es garantizar que alguna quede distinta en el próximo
-- cambio.
--
-- `security definer` es necesario acá: la política de una tabla tiene que poder
-- leer `personal_panel`, y esa tabla también tiene RLS. Sin definer, la
-- consulta se filtraría a sí misma y nadie entraría nunca.
--
-- `search_path` fijo y `revoke` más abajo: son las dos precauciones que hay que
-- tomar siempre que se escribe un definer, y la 013 y la 014 se olvidaron de la
-- segunda.
-- ---------------------------------------------------------------------------
create or replace function public.es_personal_panel()
returns boolean
language sql
stable
security definer
set search_path = public, pg_catalog
as $$
  select exists (
    select 1 from public.personal_panel
     where usuario_id = auth.uid()
       and activo
  );
$$;

comment on function public.es_personal_panel() is
  'true si quien consulta es personal municipal habilitado y activo.';

create or replace function public.es_admin_panel()
returns boolean
language sql
stable
security definer
set search_path = public, pg_catalog
as $$
  select exists (
    select 1 from public.personal_panel
     where usuario_id = auth.uid()
       and activo
       and rol in ('admin','supervisor')
  );
$$;

comment on function public.es_admin_panel() is
  'true si quien consulta puede además administrar el propio padrón del panel.';

-- ---------------------------------------------------------------------------
-- Semilla: la cuenta municipal que ya existe queda habilitada como admin.
--
-- Se busca por correo para no tener que pegar el uuid a mano. Si la cuenta no
-- existe, no pasa nada y la fila se agrega desde el panel más adelante.
--
-- La otra cuenta que hay en Auth (una dirección de Gmail, creada en febrero,
-- anterior a este proyecto) NO se habilita a propósito: si corresponde que
-- tenga acceso, se agrega explícitamente y queda registrado quién lo decidió.
-- ---------------------------------------------------------------------------
insert into public.personal_panel (usuario_id, correo, nombre, rol, notas)
select u.id,
       u.email,
       'Dirección de IA',
       'admin',
       'Semilla de la migración 017. Cuenta institucional preexistente.'
  from auth.users u
 where lower(u.email) = 'direccionia@smt.gob.ar'
on conflict (usuario_id) do nothing;

-- ---------------------------------------------------------------------------
-- El padrón se lee a sí mismo, y sólo lo modifica un admin
-- ---------------------------------------------------------------------------
drop policy if exists personal_se_ve on public.personal_panel;
create policy personal_se_ve on public.personal_panel
  for select to authenticated
  using (usuario_id = auth.uid() or public.es_admin_panel());

drop policy if exists personal_lo_gestiona_un_admin on public.personal_panel;
create policy personal_lo_gestiona_un_admin on public.personal_panel
  for all to authenticated
  using (public.es_admin_panel())
  with check (public.es_admin_panel());

-- ---------------------------------------------------------------------------
-- Datos de vecinos: lectura y actualización SÓLO para personal habilitado
--
-- Sin borrado, igual que antes: son el respaldo documental de un reclamo. Un
-- pedido de supresión se ejecuta con service_role y queda asentado.
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['conversaciones','mensajes','sin_respuesta','tickets','program_requests']
  loop
    execute format('drop policy if exists panel_lee on public.%I', t);
    execute format('drop policy if exists panel_actualiza on public.%I', t);
    execute format(
      'create policy panel_lee on public.%I for select to authenticated
         using (public.es_personal_panel())', t);
    execute format(
      'create policy panel_actualiza on public.%I for update to authenticated
         using (public.es_personal_panel()) with check (public.es_personal_panel())', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Contenido administrable: mismo criterio
--
-- Esto no es menos grave que los datos personales, y conviene decirlo: con
-- acceso de escritura a `textos_bot` se cambia lo que el bot del municipio le
-- responde a un vecino, y con acceso a `configuracion` se cambia el modelo, el
-- plazo que se comunica y los umbrales. Es suplantación de la voz oficial.
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'configuracion','textos_bot','documentos','faqs','respuestas_fijas',
    'limites_volumen','reglas_exclusion','puntos_verdes','zonas_recoleccion',
    'trabajos'
  ]
  loop
    execute format('drop policy if exists panel_gestiona on public.%I', t);
    execute format(
      'create policy panel_gestiona on public.%I for all to authenticated
         using (public.es_personal_panel()) with check (public.es_personal_panel())', t);
  end loop;
end $$;

drop policy if exists panel_lee_fragmentos on public.fragmentos;
create policy panel_lee_fragmentos on public.fragmentos
  for select to authenticated using (public.es_personal_panel());

-- ---------------------------------------------------------------------------
-- Se cierran las funciones que estaban abiertas a cualquiera
--
-- `create function` otorga EXECUTE a PUBLIC por defecto, y en Supabase los
-- roles `anon` y `authenticated` heredan ese PUBLIC. Sumado a que PostgREST
-- publica todo el esquema `public` como RPC, cada una de estas funciones era un
-- endpoint abierto — y al ser `security definer`, un endpoint que además pasaba
-- por encima del RLS que acabamos de ajustar.
--
-- Se revisó quién llama a cada una: las cuatro se invocan únicamente desde
-- `@migue/dominio`, o sea desde el bot y el worker, que usan `service_role`. El
-- panel no llama a ninguna. Así que `authenticated` no necesita ni una, y el
-- permiso queda sólo para `service_role`.
-- ---------------------------------------------------------------------------
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as firma
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.prosecdef                      -- sólo las security definer
       and p.proname <> 'es_personal_panel' -- éstas se tratan aparte, abajo
       and p.proname <> 'es_admin_panel'
  loop
    execute format('revoke all on function %s from public, anon', r.firma);
    execute format('grant execute on function %s to service_role', r.firma);
  end loop;
end $$;

-- Los predicados de las políticas los evalúa Postgres al aplicar RLS, así que
-- necesitan EXECUTE para los roles que consultan. No filtran nada por sí solos:
-- devuelven un booleano sobre quien pregunta.
grant execute on function public.es_personal_panel() to authenticated, anon;
grant execute on function public.es_admin_panel()    to authenticated, anon;

-- ---------------------------------------------------------------------------
-- La vista de auditoría, ahora mirando lo que importa
--
-- La versión anterior contaba políticas. Contar no sirve: las diez tablas de
-- contenido tenían una política cada una y esa política era `using (true)`. La
-- vista decía «1 política» y todo parecía en orden.
--
-- Ésta muestra el predicado y marca las políticas permisivas. Sigue valiendo la
-- regla del proyecto: si devuelve filas con `alerta`, hay un problema.
-- ---------------------------------------------------------------------------
drop view if exists public.v_auditoria_rls;
create view public.v_auditoria_rls as
  select c.relname                                    as tabla,
         c.relrowsecurity                             as rls_activo,
         p.policyname                                 as politica,
         p.cmd                                        as operacion,
         array_to_string(p.roles, ',')                as roles,
         coalesce(p.qual, '(sin condicion)')          as condicion_lectura,
         coalesce(p.with_check, '(sin condicion)')    as condicion_escritura,
         case
           when not c.relrowsecurity then 'RLS APAGADO'
           when p.policyname is null  then 'sin politicas: nadie accede (falla cerrada, ok)'
           when 'anon' = any(p.roles) then 'ALCANZA A anon'
           when p.qual = 'true' or p.with_check = 'true' then 'PERMISIVA: using(true)'
           else null
         end                                          as alerta
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    left join pg_policies p on p.schemaname = 'public' and p.tablename = c.relname
   where n.nspname = 'public'
     and c.relkind = 'r'
   order by (case when not c.relrowsecurity then 0
                  when p.qual = 'true' or p.with_check = 'true' then 1
                  else 2 end),
            c.relname, p.policyname;

comment on view public.v_auditoria_rls is
  'Auditoria de RLS. Muestra el PREDICADO de cada politica, no solo cuantas hay. Toda fila con alerta no nula es un problema.';

-- >>>>>>>>>>>>>>>>>>>> 018_panel.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 018 · Lo que el panel necesita y la 017 no le dejó
-- ===========================================================================
-- La 017 cerró un agujero real —«estar logueado» daba acceso a todo— pero cerró
-- de más para el panel. Esta migración abre lo justo, siempre detrás del padrón
-- `personal_panel`, y agrega dos cosas que faltaban desde antes.
--
-- Los tres problemas, VERIFICADOS contra el proyecto en vivo y no deducidos:
--
--   1. El panel no puede subir un documento. No hay ni una política de RLS
--      sobre `storage.objects` en todo db/: el bucket lo creó un script con la
--      service_role, que pasa por encima de RLS. Con la clave anónima que usa
--      el panel, subir devuelve:
--        403  "new row violates row-level security policy"
--
--   2. El panel no puede probar una FAQ antes de publicarla. La 017 revocó
--      EXECUTE de `buscar_conocimiento` a todo lo que no fuera service_role.
--      Con la clave anónima:
--        42501  "permission denied for function buscar_conocimiento"
--
--   3. La migración 015 nunca se aplicó en producción. Sus dos claves de
--      configuración no existen como fila, así que `ia/router.ts` y
--      `nucleo/orquestador.ts` leen valores que nadie puede cambiar desde el
--      panel: se caen al default que está escrito en el código.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1 · Storage: el bucket «documentos»
--
-- Cuatro operaciones y una ausencia deliberada:
--   select  el panel lista y descarga el original de un documento
--   insert  sube uno nuevo
--   update  hace falta para que `upsert: true` funcione; sin update, reintentar
--           una subida que quedó a medias falla
--   delete  NO. El borrado pasa por la cola de trabajos, que lo hace el worker
--           con service_role: borra el archivo y la fila en un solo camino y
--           deja registro. Un delete directo desde el panel podría dejar la
--           fila apuntando a un archivo que ya no existe.
--
-- Todas exigen `es_personal_panel()`. Y todas se acotan al bucket
-- «documentos»: si mañana hay un bucket para las fotos de vecinos, sus
-- políticas se escriben aparte y a propósito, no se heredan de acá.
-- ---------------------------------------------------------------------------
do $$
declare v_op text;
begin
  -- Si no existe el esquema `storage` no estamos en Supabase (por ejemplo, la
  -- base desechable de las pruebas trae un stub). Se avisa y se sigue: el resto
  -- de la migración no depende de esto.
  if not exists (select 1 from pg_namespace where nspname = 'storage') then
    raise notice 'sin esquema storage: se saltean las politicas del bucket';
    return;
  end if;

  -- Envuelto en un manejador a propósito. Crear políticas sobre
  -- `storage.objects` requiere ser dueño de esa tabla, y según cómo esté
  -- configurado el proyecto el rol del editor SQL de Supabase puede no serlo.
  -- Sin este `exception`, ese error aborta el archivo completo y no se aplica
  -- NADA del resto de la migración — que no depende de esto en absoluto.
  -- Pasó de verdad: la 018 se pegó y quedó sin aplicar por entero.
  begin
    foreach v_op in array array['select','insert','update']
    loop
      execute format('drop policy if exists %I on storage.objects',
                     'panel_documentos_' || v_op);
    end loop;

    create policy panel_documentos_select on storage.objects
      for select to authenticated
      using (bucket_id = 'documentos' and public.es_personal_panel());

    create policy panel_documentos_insert on storage.objects
      for insert to authenticated
      with check (bucket_id = 'documentos' and public.es_personal_panel());

    create policy panel_documentos_update on storage.objects
      for update to authenticated
      using (bucket_id = 'documentos' and public.es_personal_panel())
      with check (bucket_id = 'documentos' and public.es_personal_panel());

    raise notice 'politicas del bucket documentos: creadas';
  exception when insufficient_privilege or others then
    raise warning 'NO pude crear las politicas del bucket documentos: %', sqlerrm;
    raise warning 'Hay que crearlas desde el panel de Supabase: Storage -> Policies';
  end;
end $$;

-- ---------------------------------------------------------------------------
-- 2 · Probar el conocimiento desde el panel
--
-- No se le devuelve EXECUTE de `buscar_conocimiento` a `authenticated`: esa
-- función es SECURITY DEFINER y pasa por encima de RLS, así que dársela a un
-- rol entero sería confiar en que nadie más consiga una sesión. En su lugar, un
-- envoltorio que verifica el padrón ADENTRO y recién entonces delega.
--
-- Es la diferencia entre «el permiso lo da el GRANT» y «el permiso lo verifica
-- la función». Con la segunda, un cambio futuro en los roles no abre nada.
-- ---------------------------------------------------------------------------
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as firma
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'probar_conocimiento'
  loop
    execute format('drop function if exists %s cascade', r.firma);
  end loop;
end $$;

create function public.probar_conocimiento(
  p_consulta  text,
  p_terminos  text default null,
  p_limite    int  default 8
)
returns table (
  origen           text,
  id               uuid,
  titulo           text,
  texto            text,
  documento_titulo text,
  pagina           int,
  rank             real,
  difuso           boolean
)
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
begin
  if not public.es_personal_panel() then
    raise exception 'no autorizado' using errcode = '42501';
  end if;

  -- Se delega en la función que usa el bot, sin copiarla. Si se duplicara la
  -- lógica, el panel probaría una cosa y el vecino recibiría otra, que es
  -- exactamente lo que una prueba tiene que evitar.
  return query
    select * from public.buscar_conocimiento(p_consulta, p_terminos, p_limite);
end $$;

revoke all on function public.probar_conocimiento(text, text, int) from public, anon;
grant execute on function public.probar_conocimiento(text, text, int) to authenticated, service_role;

comment on function public.probar_conocimiento(text, text, int) is
  'Igual que buscar_conocimiento pero para el panel: verifica el padron adentro en vez de confiar en el GRANT.';

-- ---------------------------------------------------------------------------
-- 3 · Las claves de configuración que el código lee
--
-- Se reinsertan las dos de la 015 porque en producción no están: esa migración
-- nunca se aplicó. Con `on conflict do nothing` esto es inofensivo donde ya
-- existan.
--
-- No es duplicar la 015: es reconciliar. El modo de falla que arregla es
-- silencioso y por eso peligroso — `leerConfig(catalogo, clave, default)`
-- devuelve el default cuando la fila no está, así que el bot funciona y nadie
-- se entera de que hay un parámetro que el panel no puede tocar.
-- ---------------------------------------------------------------------------
insert into public.configuracion (clave, valor, descripcion, categoria) values
  ('umbral_confianza_router', '0.6'::jsonb,
   'Confianza mínima para arrancar un flujo transaccional. Por debajo, el bot intenta responder la consulta en vez de imponer un cuestionario. Más alto que umbral_confianza porque equivocarse de flujo es más molesto para el vecino que no responder.',
   'ia'),
  ('exclusiones_durante_flujo', 'true'::jsonb,
   'Si las reglas de exclusión pueden interrumpir un flujo en curso. Verdadero por defecto: un olor a gas no puede esperar a que el vecino termine de cargar un pedido de escombros.',
   'negocio')
on conflict (clave) do nothing;

-- ---------------------------------------------------------------------------
-- 4 · El panel necesita resolver un uuid a un nombre
--
-- `personal_se_ve` de la 017 deja que un operador vea sólo su propia fila. Pero
-- el panel muestra «lo cargó X» y «lo resolvió Y» en documentos, FAQs y
-- tickets, y para eso hace falta resolver un uuid a un nombre.
--
-- La primera versión de esta migración lo resolvía con una vista
-- `security_invoker` más una política que dejara leer todas las filas activas.
-- Estaba MAL y vale dejarlo escrito: RLS es por FILA, no por columna. Abrir la
-- fila para que la vista pueda mostrar el nombre abre también el `correo`, que
-- es exactamente lo que la vista pretendía ocultar. Una vista no puede tapar
-- una columna si el que consulta puede leer la tabla.
--
-- Se resuelve con una función que verifica el padrón adentro y devuelve sólo
-- las columnas que el panel necesita. Mismo patrón que `probar_conocimiento`:
-- el permiso lo verifica la función, no el GRANT.
-- ---------------------------------------------------------------------------
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as firma
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'personal_nombres'
  loop
    execute format('drop function if exists %s cascade', r.firma);
  end loop;
end $$;

create function public.personal_nombres()
returns table (usuario_id uuid, nombre text, rol text)
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $$
begin
  if not public.es_personal_panel() then
    raise exception 'no autorizado' using errcode = '42501';
  end if;

  -- Sin `correo` a propósito: para mostrar «lo resolvió M. Lujan» alcanza el
  -- nombre. La lista de direcciones del personal municipal no hace falta.
  return query
    select p.usuario_id, p.nombre, p.rol
      from public.personal_panel p
     where p.activo;
end $$;

revoke all on function public.personal_nombres() from public, anon;
grant execute on function public.personal_nombres() to authenticated, service_role;

comment on function public.personal_nombres() is
  'uuid -> nombre y rol del personal activo, sin el correo. Verifica el padron adentro.';

-- ---------------------------------------------------------------------------
-- 5 · Storage: el bucket «media» (fotos de vecinos)
--
-- Separado del de documentos y con menos permisos, porque es otra cosa: los
-- documentos son información pública que el bot cita, las fotos son de la
-- propiedad de un vecino.
--
--   select  el panel muestra la foto adjunta al abrir un caso. Con URL firmada,
--           porque el bucket es privado.
--   insert  NO para `authenticated`. Las fotos las sube el WORKER con
--           service_role, bajándolas del canal. El panel no sube fotos de
--           vecinos: no tiene de dónde.
--   delete  NO. El borrado, cuando haya política de retención, lo hará un
--           proceso con service_role y por lote.
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_namespace where nspname = 'storage') then
    raise notice 'sin esquema storage: se saltea la politica del bucket media';
    return;
  end if;

  begin
    drop policy if exists panel_media_select on storage.objects;
    create policy panel_media_select on storage.objects
      for select to authenticated
      using (bucket_id = 'media' and public.es_personal_panel());
    raise notice 'politica del bucket media: creada';
  exception when insufficient_privilege or others then
    raise warning 'NO pude crear la politica del bucket media: %', sqlerrm;
  end;
end $$;

-- `photo_url` guarda la RUTA en el bucket, no una URL pública.
--
-- La 012 la había documentado como «URL pública en Supabase Storage», que
-- suponía un bucket público. Un bucket público es una URL que se puede
-- enumerar, y acá hay fotos de la propiedad de vecinos: el bucket es privado y
-- el panel pide una URL firmada cuando tiene que mostrarla. Se corrige el
-- comentario para que la próxima persona no lo interprete al revés.
comment on column public.tickets.photo_url is
  'Ruta del archivo DENTRO del bucket privado «media». No es una URL publica: el panel pide una URL firmada. Null mientras el worker no la haya bajado del canal.';
comment on column public.program_requests.photo_url is
  'Ruta del archivo DENTRO del bucket privado «media». No es una URL publica: el panel pide una URL firmada. Null mientras el worker no la haya bajado del canal.';

-- >>>>>>>>>>>>>>>>>>>> 019_respuestas.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 019 · Lo que necesita la sección de Respuestas del panel
-- ===========================================================================
-- Hoy hay CERO FAQs y CERO respuestas fijas cargadas, y es lo de mayor impacto
-- que puede hacer el área: `buscar_conocimiento` le da a una FAQ el doble de
-- peso que a un fragmento de PDF (p_impulso_faq = 2.0), porque una respuesta
-- escrita por una persona del área ya está redactada para un vecino y alguien
-- la revisó.
--
-- Tres cosas:
--
--   1. Que un operador pueda cargar y un supervisor publicar. Hasta ahora
--      `panel_gestiona` daba `for all` a cualquiera del padrón, así que un
--      operador podía publicar sin revisión algo que le llega a un vecino.
--   2. Poder probar una respuesta fija antes de publicarla. Sus disparadores
--      pueden ser `regex`, y una expresión mal escrita atrapa TODO lo que
--      escriba cualquier vecino.
--   3. Saber qué respuesta fija se usó en cada mensaje, que hoy no se registra.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1 · Publicar es una acción de supervisor
--
-- El modelo: un operador crea y edita en borrador (`activa = false`), y un
-- supervisor o admin es el único que puede poner `activa = true`. Es la
-- diferencia entre «escribí una respuesta» y «esto ya se lo estamos diciendo a
-- los vecinos».
--
-- Se implementa con dos políticas separadas por operación en vez de una `for
-- all`, porque el chequeo de UPDATE necesita mirar la fila nueva (`with check`)
-- y eso no se puede expresar en una política que también cubre el SELECT.
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['faqs','respuestas_fijas']
  loop
    -- `create policy` no tiene `if not exists`, así que hay que borrar TODAS
    -- las que este bloque crea, no sólo la que reemplaza. Es una regla del
    -- proyecto desde la 007 y me la volví a olvidar acá: la segunda pasada del
    -- arnés falló con «policy respuestas_lee already exists».
    execute format('drop policy if exists panel_gestiona    on public.%I', t);
    execute format('drop policy if exists respuestas_lee    on public.%I', t);
    execute format('drop policy if exists respuestas_crea   on public.%I', t);
    execute format('drop policy if exists respuestas_edita  on public.%I', t);
    execute format('drop policy if exists respuestas_borra  on public.%I', t);

    -- Leer: cualquiera del padrón, incluidos los borradores. Hace falta para
    -- que un operador vea lo que dejó a medias.
    execute format($p$
      create policy respuestas_lee on public.%I
        for select to authenticated
        using (public.es_personal_panel())$p$, t);

    -- Crear: cualquiera del padrón, pero SIEMPRE como borrador. Un operador no
    -- puede publicar de una.
    execute format($p$
      create policy respuestas_crea on public.%I
        for insert to authenticated
        with check (
          public.es_personal_panel()
          and (activa = false or public.es_admin_panel())
        )$p$, t);

    -- Editar: se puede tocar el texto siempre; poner `activa = true` sólo si es
    -- supervisor o admin. Un operador que intente publicar recibe un error de
    -- política, no un cambio silencioso.
    execute format($p$
      create policy respuestas_edita on public.%I
        for update to authenticated
        using (public.es_personal_panel())
        with check (
          public.es_personal_panel()
          and (activa = false or public.es_admin_panel())
        )$p$, t);

    -- Borrar: sólo supervisor o admin. Una respuesta borrada se pierde con su
    -- contador de uso, que es justamente el dato que dice si servía.
    execute format($p$
      create policy respuestas_borra on public.%I
        for delete to authenticated
        using (public.es_admin_panel())$p$, t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 2 · Probar una respuesta fija antes de publicarla
--
-- Los disparadores admiten modo `regex`, y ahí está el peligro: una expresión
-- como `.*` atrapa absolutamente todo lo que escriba cualquier vecino, y el bot
-- deja de hacer otra cosa que responder eso. Con `contiene` el riesgo es menor
-- pero existe: un disparador como «a» coincide con casi cualquier mensaje.
--
-- Esta función simula la evaluación contra un texto de prueba SIN publicar nada,
-- y devuelve además cuántos de los últimos mensajes reales habría atrapado. Ese
-- segundo número es el que importa: un disparador que coincide con 200 de los
-- últimos 200 mensajes está mal, sin importar lo razonable que parezca.
-- ---------------------------------------------------------------------------
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as firma
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('probar_disparadores','registrar_uso_respuesta_fija_en_mensaje')
  loop
    execute format('drop function if exists %s cascade', r.firma);
  end loop;
end $$;

-- Se usa `unaccent()`, de la extensión que ya instala la 001 y que usa la
-- configuración de búsqueda `es_sin_acentos`. No hay una función propia de
-- normalización en la base: la del código TypeScript (`normalizar` en
-- src/texto.ts) hace más cosas, pero para comparar disparadores alcanza con
-- bajar a minúsculas y sacar acentos.
create function public.probar_disparadores(
  p_disparadores text[],
  p_modo         text,
  p_texto        text default null
)
returns table (
  coincide_el_texto boolean,
  mensajes_mirados  int,
  mensajes_atrapados int,
  ejemplos          text[]
)
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $$
declare
  v_coincide boolean := false;
  v_mirados  int := 0;
  v_atrapados int := 0;
  v_ejemplos text[] := '{}';
  v_d text;
  v_norm text;
begin
  if not public.es_personal_panel() then
    raise exception 'no autorizado' using errcode = '42501';
  end if;

  if p_modo not in ('exacto','contiene','regex') then
    raise exception 'modo invalido: %', p_modo;
  end if;

  -- ¿Coincide con el texto que escribió quien está probando?
  if p_texto is not null and p_texto <> '' then
    v_norm := lower(unaccent(p_texto));
    foreach v_d in array p_disparadores
    loop
      v_coincide := v_coincide or case p_modo
        when 'exacto'   then v_norm = lower(unaccent(v_d))
        when 'contiene' then position(lower(unaccent(v_d)) in v_norm) > 0
        when 'regex'    then v_norm ~ v_d
      end;
      exit when v_coincide;
    end loop;
  end if;

  -- Y contra los mensajes reales que ya recibió el bot. Es la prueba que
  -- importa: mide el disparador contra lo que la gente escribe de verdad, no
  -- contra lo que uno imagina que va a escribir.
  with ultimos as (
    select texto from public.mensajes
     where direccion = 'entrante' and texto is not null and texto <> ''
     order by creado_en desc
     limit 200
  ), evaluados as (
    select u.texto,
           exists (
             select 1 from unnest(p_disparadores) as d
              where case p_modo
                      when 'exacto'   then lower(unaccent(u.texto)) = lower(unaccent(d))
                      when 'contiene' then position(lower(unaccent(d)) in lower(unaccent(u.texto))) > 0
                      when 'regex'    then lower(unaccent(u.texto)) ~ d
                    end
           ) as atrapado
      from ultimos u
  )
  select count(*)::int,
         count(*) filter (where atrapado)::int,
         coalesce(array_agg(left(texto, 90)) filter (where atrapado), '{}')
    into v_mirados, v_atrapados, v_ejemplos
    from evaluados;

  -- Sólo los primeros cinco ejemplos: la lista es para darse una idea, no para
  -- leerla entera.
  return query select v_coincide, v_mirados, v_atrapados, v_ejemplos[1:5];
end $$;

revoke all on function public.probar_disparadores(text[], text, text) from public, anon;
grant execute on function public.probar_disparadores(text[], text, text) to authenticated, service_role;

comment on function public.probar_disparadores(text[], text, text) is
  'Simula los disparadores de una respuesta fija sin publicarla, y mide cuantos mensajes reales atraparia.';

-- ---------------------------------------------------------------------------
-- 3 · Qué respuesta fija se usó en cada mensaje
--
-- `mensajes.origen_respuesta` ya guarda 'respuesta_fija', pero no CUÁL. Sin eso
-- el único dato de uso es el contador `veces_usada`, que dice cuántas veces se
-- usó pero no en qué conversación ni cuándo — así que no se puede revisar si la
-- respuesta fue apropiada para lo que preguntó el vecino.
--
-- Se agrega la columna con FK y `on delete set null`: si alguien borra la
-- respuesta fija, el mensaje histórico no se pierde ni queda apuntando a nada.
-- ---------------------------------------------------------------------------
alter table public.mensajes
  add column if not exists respuesta_fija_id uuid
    references public.respuestas_fijas(id) on delete set null;

comment on column public.mensajes.respuesta_fija_id is
  'Cual respuesta fija se envio. Null si la respuesta no vino de una.';

create index if not exists mensajes_respuesta_fija_idx
  on public.mensajes (respuesta_fija_id) where respuesta_fija_id is not null;

-- ---------------------------------------------------------------------------
-- 4 · `faqs.prioridad` estaba muerta
--
-- `buscar_conocimiento` ordena por `rank` y no la mira nunca (verificado con
-- grep sobre todo el código). Una columna que el panel muestra como si hiciera
-- algo, y no hace nada, es peor que no tenerla: alguien la va a ajustar
-- esperando un efecto.
--
-- No se borra —hay filas que podrían tenerla cargada en el futuro— pero se
-- documenta con precisión para que el panel no la ofrezca como si sirviera.
-- ---------------------------------------------------------------------------
comment on column public.faqs.prioridad is
  'NO SE USA. buscar_conocimiento ordena por ts_rank y nunca la lee. Se conserva por compatibilidad; el panel no la debe ofrecer como si tuviera efecto.';

comment on column public.faqs.etiquetas is
  'Para filtrar en el panel. NO entra en la busqueda del bot: la columna generada `busqueda` es pregunta + respuesta.';

-- >>>>>>>>>>>>>>>>>>>> 020_amabilidad.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 020 · Dos mensajes que estaban en el código y uno que faltaba
-- ===========================================================================
-- Salen de probar el bot de verdad:
--
--   1. Después de responder una consulta, Migue cortaba en seco. Falta
--      preguntar si sirvió o si necesita algo más, que es lo que hace que no
--      parezca una máquina expendedora de respuestas.
--
--   2. La despedida estaba escrita en el código («¡De nada! Si necesitás algo
--      más, escribime.», en nucleo/orquestador.ts). Es un mensaje que lee un
--      vecino, así que su lugar es esta tabla y no un literal: el área tiene que
--      poder ajustar el tono sin un deploy.
--
--   3. `reclamo_info_turnos` la LEE el código —reclamoRecoleccion.ts, con
--      `tieneTexto()`— y la fila nunca existió. Al no encontrarla, el bot saltea
--      esa información en silencio. Se crea vacía a propósito: vacía se
--      comporta igual que hoy, y el día que el área escriba los turnos reales
--      empieza a decirlos sin tocar código.
-- ===========================================================================

insert into public.textos_bot (clave, texto, descripcion) values
  ('seguimiento_tras_responder',
   '¿Te sirvió? Si necesitás algo más, escribime.',
   'Se envía DESPUÉS de responder una consulta, como mensaje aparte. Dejalo vacío para que el bot no pregunte nada al final.'),

  ('despedida',
   '¡De nada! Cualquier otra cosa, escribime.',
   'Cuando el vecino agradece o se despide.'),

  ('reclamo_info_turnos',
   '',
   'Turnos y días de recolección, si el área los quiere informar en el reclamo. VACÍO por defecto: así el bot no dice nada. Al escribir algo acá empieza a informarlo.')
on conflict (clave) do nothing;

-- ---------------------------------------------------------------------------
-- Por qué `seguimiento_tras_responder` puede ir vacío y `bienvenida` no
--
-- El código distingue dos formas de leer un texto:
--   `leerTexto()`   obligatorio. Si no está, devuelve «[falta texto: clave]» y
--                   eso se le envía al vecino.
--   `tieneTexto()`  opcional. Si está vacío, el bot simplemente no lo manda.
--
-- El panel necesita saber cuál es cuál para no dejar vaciar un texto
-- obligatorio. Se agrega una columna en vez de mantener la lista en el código
-- del panel, que se desincronizaría en el primer cambio.
-- ---------------------------------------------------------------------------
alter table public.textos_bot
  add column if not exists opcional boolean not null default false;

comment on column public.textos_bot.opcional is
  'true si el codigo lo lee con tieneTexto() y por lo tanto puede ir vacio. false si lo lee con leerTexto(), donde vaciarlo le enviaria «[falta texto: clave]» al vecino.';

update public.textos_bot set opcional = true
 where clave in ('seguimiento_tras_responder', 'reclamo_info_turnos', 'separa_fuera_de_avenidas');

-- ---------------------------------------------------------------------------
-- El menú deja de llevar su propia lista numerada
--
-- Ahora se envía con OPCIONES de verdad: en Telegram son botones, y si el vecino
-- escribe el número el bot lo entiende. El texto tenía una lista de cuatro ítems
-- escrita a mano, y las opciones son seis: dos listas distintas en el mismo
-- mensaje se contradicen.
--
-- Queda sólo la línea de presentación, que es lo editable. Cuando se sume
-- WhatsApp y su adaptador no pueda mostrar botones, va a ser ese adaptador el
-- que arme la lista numerada a partir de las opciones — no este texto.
--
-- Se actualiza sólo si sigue teniendo la lista vieja: si el área ya lo reescribió
-- no se le pisa el trabajo.
-- ---------------------------------------------------------------------------
update public.textos_bot
   set texto = 'Decime con qué necesitás que te ayude.'
 where clave = 'menu_principal'
   and texto like '%1. Retiro de residuos especiales%';

comment on column public.textos_bot.texto is
  'El mensaje tal como lo lee el vecino. Los marcadores {plazo}, {vencimiento}, {empresa} y {direccion} los reemplaza el bot al enviar.';

-- >>>>>>>>>>>>>>>>>>>> 021_resolver.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 021 · Cerrar el circuito: de una pregunta sin responder a una respuesta
-- ===========================================================================
-- La tabla `sin_respuesta` ya tenía el diseño completo desde la 004:
-- `resuelta_con_faq_id` y `resuelta_con_fija_id` apuntan a la respuesta que
-- resolvió la pregunta. Lo que faltaba era hacerlo en UNA transacción.
--
-- Son dos escrituras —crear la respuesta y marcar la pregunta— y PostgREST hace
-- cada llamada HTTP en su propia transacción. Si la segunda falla, queda una
-- respuesta escrita y la pregunta todavía en la lista de pendientes: alguien la
-- va a volver a resolver y van a quedar dos respuestas para lo mismo, compitiendo
-- entre ellas en el ranking del buscador.
--
-- Y hay una decisión de fondo acá: una pregunta se marca resuelta al VINCULARLA,
-- no al publicar la respuesta. Un operador puede escribir el borrador y dejarlo
-- para que un supervisor lo publique, y en el medio la pregunta no tiene que
-- seguir apareciendo como pendiente —ya alguien se hizo cargo—. El panel muestra
-- si la respuesta vinculada está publicada o sigue en borrador, que es la
-- información que hace falta para no dar por cerrado algo que el vecino todavía
-- no puede recibir.
-- ===========================================================================

do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as firma
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('resolver_con_faq','resolver_con_fija','descartar_sin_respuesta')
  loop
    execute format('drop function if exists %s cascade', r.firma);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Resolver escribiendo una pregunta frecuente
--
-- `p_publicar` respeta la misma regla que las políticas de la 019: sólo un
-- supervisor o un admin puede dejar algo publicado. Acá se verifica adentro
-- porque la función es SECURITY DEFINER y las políticas no se aplican.
-- ---------------------------------------------------------------------------
create function public.resolver_con_faq(
  p_sin_respuesta_id uuid,
  p_pregunta         text,
  p_respuesta        text,
  p_etiquetas        text[] default '{}',
  p_publicar         boolean default false
)
returns table (faq_id uuid, publicada boolean)
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_faq_id uuid;
  v_publicar boolean;
  v_usuario uuid := auth.uid();
begin
  if not public.es_personal_panel() then
    raise exception 'no autorizado' using errcode = '42501';
  end if;

  if coalesce(trim(p_pregunta), '') = '' or coalesce(trim(p_respuesta), '') = '' then
    raise exception 'la pregunta y la respuesta no pueden estar vacias';
  end if;

  if not exists (select 1 from public.sin_respuesta where id = p_sin_respuesta_id) then
    raise exception 'no existe esa pregunta sin responder';
  end if;

  -- Publicar es de supervisor. En vez de fallar, se guarda como borrador: quien
  -- escribió no pierde el trabajo por no tener el permiso.
  v_publicar := p_publicar and public.es_admin_panel();

  insert into public.faqs (pregunta, respuesta, etiquetas, activa, creada_por)
  values (trim(p_pregunta), trim(p_respuesta), coalesce(p_etiquetas, '{}'), v_publicar, v_usuario)
  returning id into v_faq_id;

  update public.sin_respuesta
     set estado = 'resuelta',
         resuelta_con_faq_id = v_faq_id,
         resuelta_con_fija_id = null,
         revisada_por = v_usuario
   where id = p_sin_respuesta_id;

  return query select v_faq_id, v_publicar;
end $$;

-- ---------------------------------------------------------------------------
-- Resolver con una respuesta textual
--
-- Sin prueba de disparadores acá: esta función se usa desde el panel, que ya
-- obliga a probarlos antes de dejar publicar. Y si se guarda como borrador, el
-- disparador todavía no afecta a nadie.
-- ---------------------------------------------------------------------------
create function public.resolver_con_fija(
  p_sin_respuesta_id uuid,
  p_nombre           text,
  p_disparadores     text[],
  p_modo             text,
  p_respuesta        text,
  p_publicar         boolean default false,
  p_notas            text default null
)
returns table (fija_id uuid, publicada boolean)
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_fija_id uuid;
  v_publicar boolean;
  v_usuario uuid := auth.uid();
begin
  if not public.es_personal_panel() then
    raise exception 'no autorizado' using errcode = '42501';
  end if;

  if coalesce(trim(p_nombre), '') = '' or coalesce(trim(p_respuesta), '') = '' then
    raise exception 'el nombre y la respuesta no pueden estar vacios';
  end if;
  if p_disparadores is null or array_length(p_disparadores, 1) is null then
    raise exception 'hace falta al menos un disparador';
  end if;
  if p_modo not in ('exacto','contiene','regex') then
    raise exception 'modo invalido: %', p_modo;
  end if;

  if not exists (select 1 from public.sin_respuesta where id = p_sin_respuesta_id) then
    raise exception 'no existe esa pregunta sin responder';
  end if;

  v_publicar := p_publicar and public.es_admin_panel();

  insert into public.respuestas_fijas (nombre, disparadores, modo, respuesta, activa, notas, creada_por)
  values (trim(p_nombre), p_disparadores, p_modo, trim(p_respuesta), v_publicar,
          nullif(trim(coalesce(p_notas, '')), ''), v_usuario)
  returning id into v_fija_id;

  update public.sin_respuesta
     set estado = 'resuelta',
         resuelta_con_fija_id = v_fija_id,
         resuelta_con_faq_id = null,
         revisada_por = v_usuario
   where id = p_sin_respuesta_id;

  return query select v_fija_id, v_publicar;
end $$;

-- ---------------------------------------------------------------------------
-- Descartar una pregunta
--
-- No todo lo que el bot no supo responder merece una respuesta: hay pruebas,
-- mensajes sin sentido y cosas que no son del área. Descartar es una acción de
-- primera clase y no un borrado: la fila queda, con el motivo, así que se puede
-- revisar si se descartó de más.
-- ---------------------------------------------------------------------------
create function public.descartar_sin_respuesta(
  p_sin_respuesta_id uuid,
  p_motivo           text default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
begin
  if not public.es_personal_panel() then
    raise exception 'no autorizado' using errcode = '42501';
  end if;

  update public.sin_respuesta
     set estado = 'descartada',
         notas = coalesce(nullif(trim(coalesce(p_motivo, '')), ''), notas),
         revisada_por = auth.uid()
   where id = p_sin_respuesta_id;

  if not found then raise exception 'no existe esa pregunta sin responder'; end if;
end $$;

-- ---------------------------------------------------------------------------
-- Permisos: los tres los usa el panel, y los tres verifican el padrón adentro
-- ---------------------------------------------------------------------------
revoke all on function public.resolver_con_faq(uuid, text, text, text[], boolean) from public, anon;
revoke all on function public.resolver_con_fija(uuid, text, text[], text, text, boolean, text) from public, anon;
revoke all on function public.descartar_sin_respuesta(uuid, text) from public, anon;

grant execute on function public.resolver_con_faq(uuid, text, text, text[], boolean) to authenticated;
grant execute on function public.resolver_con_fija(uuid, text, text[], text, text, boolean, text) to authenticated;
grant execute on function public.descartar_sin_respuesta(uuid, text) to authenticated;

comment on function public.resolver_con_faq(uuid, text, text, text[], boolean) is
  'Crea una FAQ y marca la pregunta como resuelta, en una sola transaccion.';
comment on function public.resolver_con_fija(uuid, text, text[], text, text, boolean, text) is
  'Crea una respuesta textual y marca la pregunta como resuelta, en una sola transaccion.';
comment on function public.descartar_sin_respuesta(uuid, text) is
  'Marca una pregunta como descartada. No borra la fila: queda el motivo.';

-- ---------------------------------------------------------------------------
-- Vista de trabajo
--
-- Junta la pregunta con el estado de la respuesta que la resolvió. Sin esto el
-- panel tendría que hacer tres consultas y unirlas en el cliente, y no podría
-- ordenar por «lo más repetido primero» sin traerse todo.
-- ---------------------------------------------------------------------------
drop view if exists public.v_sin_respuesta;
create view public.v_sin_respuesta
with (security_invoker = true) as
  select s.id,
         s.pregunta,
         s.motivo,
         s.confianza,
         s.veces_repetida,
         s.estado,
         s.notas,
         s.creado_en,
         s.actualizado_en,
         s.resuelta_con_faq_id,
         s.resuelta_con_fija_id,
         -- Qué se escribió para resolverla, y si ya está en circulación. Una
         -- pregunta «resuelta» con un borrador sin publicar NO está contestada
         -- todavía, y el panel tiene que poder decirlo.
         coalesce(f.pregunta, rf.nombre)                as respuesta_titulo,
         coalesce(f.activa, rf.activa)                  as respuesta_publicada,
         case
           when s.resuelta_con_faq_id  is not null then 'faq'
           when s.resuelta_con_fija_id is not null then 'fija'
           else null
         end                                            as respuesta_tipo
    from public.sin_respuesta s
    left join public.faqs f              on f.id  = s.resuelta_con_faq_id
    left join public.respuestas_fijas rf on rf.id = s.resuelta_con_fija_id;

comment on view public.v_sin_respuesta is
  'Preguntas sin responder con el estado de la respuesta que las resolvio. security_invoker: hereda el RLS de las tablas.';

-- >>>>>>>>>>>>>>>>>>>> 022_valoraciones.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 022 · El vecino vota si la respuesta le sirvió
-- ===========================================================================
-- Hasta acá el bot preguntaba «¿te sirvió?» y la respuesta se perdía en el
-- texto de la conversación. Nadie la contaba, así que no había forma de saber
-- si Migue sirve — sólo de saber cuántas veces habló.
--
-- El voto se cuelga del MENSAJE valorado, no de la conversación. Una charla
-- puede tener cuatro preguntas: tres bien contestadas y una mal. Colgarlo de la
-- conversación promediaría eso hasta volverlo inútil, y lo que hace falta saber
-- es cuál de las cuatro falló para poder escribir esa respuesta.
--
-- Y el comentario va JUNTO al voto y no como un mensaje más de la charla. El
-- pulgar dice cuántas veces falló; el comentario dice qué escribir para
-- arreglarlo. Separados, hay que leer la conversación entera para recuperar el
-- segundo, que es justo el trabajo que esta tabla viene a evitar.
-- ===========================================================================

create table if not exists public.valoraciones (
  id              uuid primary key default gen_random_uuid(),

  conversacion_id uuid not null references public.conversaciones(id) on delete cascade,

  -- El mensaje SALIENTE que se valoró. `on delete cascade` porque un voto sin
  -- la respuesta que valoró no significa nada.
  mensaje_id      uuid not null references public.mensajes(id) on delete cascade,

  voto            text not null check (voto in ('util','no_util')),

  -- Lo que el vecino contestó cuando se le preguntó qué le faltaba. Sólo tiene
  -- sentido tras un 'no_util', pero no se fuerza por CHECK: si algún día se
  -- pide detalle también tras un pulgar arriba («¿algo más?»), no hace falta
  -- migrar nada.
  comentario      text,

  creado_en       timestamptz not null default now(),
  actualizado_en  timestamptz not null default now()
);

-- Un voto por mensaje. Es lo que hace que tocar el botón dos veces —cosa que
-- pasa: el vecino no ve confirmación inmediata y vuelve a tocar— corrija el
-- voto en vez de contarlo doble e inflar la métrica.
create unique index if not exists valoraciones_mensaje_idx
  on public.valoraciones (mensaje_id);

create index if not exists valoraciones_conversacion_idx
  on public.valoraciones (conversacion_id, creado_en desc);

-- Índice parcial: la consulta que importa es «traeme los pulgares abajo», que
-- es de donde sale el trabajo. Los útiles se cuentan, no se listan.
create index if not exists valoraciones_negativas_idx
  on public.valoraciones (creado_en desc) where voto = 'no_util';

comment on table public.valoraciones is
  'Voto del vecino sobre una respuesta concreta. Un voto por mensaje saliente.';
comment on column public.valoraciones.mensaje_id is
  'El mensaje saliente valorado. El voto se cuelga de la respuesta, no de la charla.';
comment on column public.valoraciones.comentario is
  'Lo que el vecino dijo que le faltaba. El pulgar dice cuantas veces fallo; esto dice que escribir.';

-- ---------------------------------------------------------------------------
-- Registrar un voto
--
-- La escribe el BOT con `service_role`, así que no verifica el padrón: no hay
-- usuario del panel de este lado. Lo que sí hace es resolver contra qué mensaje
-- va el voto, porque el bot sabe la conversación pero no necesariamente el id
-- del mensaje que mandó.
--
-- `p_mensaje_id` null significa «la última respuesta de esta conversación», que
-- es siempre lo que el vecino está valorando cuando toca el botón.
-- ---------------------------------------------------------------------------
create or replace function public.registrar_voto(
  p_conversacion_id uuid,
  p_voto            text,
  p_mensaje_id      uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_mensaje uuid;
  v_id uuid;
begin
  if p_voto not in ('util','no_util') then
    raise exception 'voto invalido: %', p_voto;
  end if;

  -- La última respuesta de verdad, no el «¿te sirvió?». Se excluyen los
  -- salientes que ofrecieron el voto: valorar la pregunta de cortesía en vez de
  -- la respuesta dejaría el voto colgado del mensaje equivocado, y el panel
  -- mostraría un pulgar abajo sobre un texto que dice «¿te sirvió?».
  --
  -- ESTE RESPALDO ES EL CAMINO EXCEPCIONAL, no el normal, y el comentario que
  -- estaba acá antes describía algo que el código no hacía.
  --
  -- Decía: «se reconocen por origen_respuesta is null, porque responderCon sólo
  -- pone la traza completa en el PRIMER saliente». Falso: le copiaba
  -- `origenRespuesta` a todos, así que NINGÚN saliente tenía la columna en null
  -- y «el último no nulo» era siempre la propia pregunta de cortesía. El 100% de
  -- los votos habría quedado colgado de ella.
  --
  -- Se arregló en dos capas. La principal: los botones llevan el id del mensaje
  -- valorado (`voto_util:<uuid>`) y el bot lo pasa en `p_mensaje_id`, así que no
  -- hay nada que inferir — y un pulgar tocado veinte minutos después sigue
  -- valorando la respuesta correcta, no la despedida que quedó última. La
  -- secundaria: `responderCon` ahora sí escribe `origen_respuesta = null` en los
  -- salientes de cortesía, así que este respaldo también quedó correcto.
  --
  -- Sigue existiendo porque hay dos casos sin id: el vecino que manda el emoji
  -- suelto en vez de tocar, y los teclados de antes del arreglo, que Telegram
  -- deja vivos para siempre.
  v_mensaje := coalesce(
    p_mensaje_id,
    (select m.id
       from public.mensajes m
      where m.conversacion_id = p_conversacion_id
        and m.direccion = 'saliente'
        and m.origen_respuesta is not null
      order by m.creado_en desc
      limit 1)
  );

  if v_mensaje is null then
    -- Sin respuesta previa no hay nada que valorar. Puede pasar si alguien
    -- toca un botón viejo después de que se borró la conversación.
    return null;
  end if;

  insert into public.valoraciones (conversacion_id, mensaje_id, voto)
  values (p_conversacion_id, v_mensaje, p_voto)
  on conflict (mensaje_id) do update
    set voto = excluded.voto,
        -- Se limpia el comentario al cambiar el voto: un «me faltaba el
        -- horario» pegado a un pulgar ARRIBA no se entiende, y dejarlo sería
        -- peor que perderlo.
        comentario = case when public.valoraciones.voto <> excluded.voto
                          then null else public.valoraciones.comentario end,
        actualizado_en = now()
  returning id into v_id;

  return v_id;
end $$;

-- ---------------------------------------------------------------------------
-- Pegarle el comentario al voto
--
-- Va aparte porque llega en un mensaje POSTERIOR: el vecino toca el pulgar
-- abajo y recién después escribe qué le faltaba.
-- ---------------------------------------------------------------------------
create or replace function public.comentar_voto(
  p_conversacion_id uuid,
  p_comentario      text,
  p_ventana_minutos int default 10
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare v_id uuid;
begin
  if coalesce(trim(p_comentario), '') = '' then return false; end if;

  -- El último voto negativo SIN comentario y RECIENTE de esta conversación.
  --
  -- Las tres condiciones importan. Si ya tiene comentario, lo que el vecino
  -- escribe ahora es otra cosa y sobrescribirlo perdería el primero. Y la
  -- ventana de tiempo es lo que evita que un mensaje de mañana quede pegado
  -- como explicación de un pulgar abajo de hoy: sin ella, el bot llamaría a
  -- esta función en cada mensaje y el primer texto que llegara —aunque fuera
  -- una consulta nueva sin relación— se registraría como el detalle del voto.
  --
  -- Que el bot pregunte en cada mensaje, en vez de recordar que hay un voto
  -- esperando, es deliberado: no hay estado que se desincronice ni que se
  -- pierda si Redis se vacía, y la decisión de si el texto corresponde vive en
  -- un solo lugar.
  select id into v_id
    from public.valoraciones
   where conversacion_id = p_conversacion_id
     and voto = 'no_util'
     and comentario is null
     and creado_en > now() - make_interval(mins => greatest(p_ventana_minutos, 0))
   order by creado_en desc
   limit 1;

  if v_id is null then return false; end if;

  update public.valoraciones
     set comentario = trim(p_comentario), actualizado_en = now()
   where id = v_id;

  return true;
end $$;

revoke all on function public.registrar_voto(uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.comentar_voto(uuid, text, int) from public, anon, authenticated;

comment on function public.registrar_voto(uuid, text, uuid) is
  'Registra el voto del vecino sobre la ultima respuesta. La llama el bot con service_role.';
comment on function public.comentar_voto(uuid, text, int) is
  'Pega el comentario al ultimo voto negativo sin comentario de esa conversacion.';

-- ---------------------------------------------------------------------------
-- RLS
--
-- El panel LEE. No escribe: el voto es del vecino, y que alguien del municipio
-- pueda cambiarlo destruiría el único dato de esta tabla que vale algo.
-- Tampoco se borra: es la medición de si el servicio sirve.
-- ---------------------------------------------------------------------------
alter table public.valoraciones enable row level security;

drop policy if exists valoraciones_lee_panel on public.valoraciones;
create policy valoraciones_lee_panel on public.valoraciones
  for select to authenticated using (public.es_personal_panel());

-- ---------------------------------------------------------------------------
-- Los textos del voto, editables desde el panel
--
-- `seguimiento_tras_responder` ya existía (020) y se reescribe: antes invitaba
-- a contestar por texto, ahora acompaña a dos botones.
-- ---------------------------------------------------------------------------
insert into public.textos_bot (clave, texto, descripcion, opcional) values
  ('seguimiento_tras_responder',
   '¿Te sirvió esta respuesta?',
   'Se manda como mensaje aparte despues de una respuesta, con los botones de pulgar. Vaciarlo apaga el voto.',
   true),
  ('voto_gracias_util',
   '¡Buenísimo! Cualquier otra cosa que necesites, escribime.',
   'Lo que contesta Migue cuando el vecino vota que la respuesta le sirvio.',
   true),
  ('voto_pedir_detalle',
   'Gracias por decirme, me ayuda a mejorar. ¿Qué te falta saber? Si querés no me contestes, ya lo registré.',
   'Lo que contesta Migue tras un pulgar abajo. Lo que el vecino escriba despues queda pegado al voto.',
   true)
on conflict (clave) do update
  set texto = excluded.texto,
      descripcion = excluded.descripcion,
      opcional = excluded.opcional;

-- ---------------------------------------------------------------------------
-- La vista de conversaciones para el panel
--
-- Existe para que la pantalla no tenga que traerse todos los mensajes de todas
-- las charlas para mostrar una lista. Sin esto, ordenar por «las que no
-- sirvieron primero» obligaría a leer la tabla entera en el cliente.
-- ---------------------------------------------------------------------------
drop view if exists public.v_conversaciones;
create view public.v_conversaciones
with (security_invoker = true) as
  select c.id,
         c.canal,
         c.canal_usuario_id,
         c.nombre_usuario,
         c.estado,
         c.flujo_activo,
         c.cantidad_mensajes,
         c.iniciada_en,
         c.ultima_actividad_en,

         -- El voto resumido. Se cuentan los dos por separado en vez de un
         -- promedio: «2 de 3 sirvieron» dice algo, «0.66» no dice nada, y una
         -- charla con un solo pulgar abajo importa igual que una con tres.
         coalesce(v.utiles, 0)      as votos_utiles,
         coalesce(v.no_utiles, 0)   as votos_no_utiles,
         v.ultimo_comentario,

         -- La primera cosa que preguntó el vecino, para poder reconocer la
         -- charla en una lista sin abrirla. Es más útil que la fecha: nadie
         -- recuerda una conversación por su hora.
         (select m.texto
            from public.mensajes m
           where m.conversacion_id = c.id
             and m.direccion = 'entrante'
             and m.texto is not null
           order by m.creado_en
           limit 1)                as primer_mensaje,

         -- Cuántas de sus preguntas quedaron sin responder. Es la señal que
         -- existe incluso cuando el vecino no votó nada, que va a ser el caso
         -- más frecuente.
         (select count(*)
            from public.sin_respuesta s
           where s.conversacion_id = c.id) as preguntas_sin_responder

    from public.conversaciones c
    left join (
      select conversacion_id,
             count(*) filter (where voto = 'util')     as utiles,
             count(*) filter (where voto = 'no_util')  as no_utiles,
             (array_agg(comentario order by creado_en desc)
                filter (where comentario is not null))[1] as ultimo_comentario
        from public.valoraciones
       group by conversacion_id
    ) v on v.conversacion_id = c.id;

comment on view public.v_conversaciones is
  'Conversaciones con su voto resumido, para la pantalla del panel. security_invoker: hereda el RLS.';

-- ---------------------------------------------------------------------------
-- Y la transcripción, con el voto pegado a cada respuesta
--
-- Es una función y no una vista porque siempre se pide UNA conversación. Una
-- vista sobre todos los mensajes obligaría al panel a filtrar por
-- conversacion_id, y sin el filtro —un error fácil— se traería la bitácora
-- completa del bot.
-- ---------------------------------------------------------------------------
create or replace function public.transcripcion(p_conversacion_id uuid)
returns table (
  id uuid,
  direccion text,
  texto text,
  media_tipo text,
  media_ruta text,
  intencion text,
  confianza numeric,
  origen_respuesta text,
  costo_usd numeric,
  creado_en timestamptz,
  voto text,
  comentario text
)
language sql
stable
security invoker
set search_path = public, pg_catalog
as $$
  select m.id, m.direccion, m.texto, m.media_tipo, m.media_ruta,
         m.intencion, m.confianza, m.origen_respuesta, m.costo_usd, m.creado_en,
         v.voto, v.comentario
    from public.mensajes m
    left join public.valoraciones v on v.mensaje_id = m.id
   where m.conversacion_id = p_conversacion_id
   order by m.creado_en;
$$;

-- `security invoker`, así que el RLS de `mensajes` se aplica igual y esto NO es
-- una puerta para leer conversaciones sin estar en el padrón. Se le da EXECUTE
-- a `authenticated` porque el panel la usa; a `anon` no, que es la puerta que
-- da a internet.
revoke all on function public.transcripcion(uuid) from public, anon;
grant execute on function public.transcripcion(uuid) to authenticated;

comment on function public.transcripcion(uuid) is
  'Los mensajes de una conversacion con el voto pegado a cada respuesta. security invoker: respeta RLS.';

-- >>>>>>>>>>>>>>>>>>>> 023_conversaciones_honestas.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 023 · Dos arreglos en `v_conversaciones`
-- ===========================================================================
-- Los dos salieron de una revisión adversarial de la 022, y los dos son del tipo
-- que no se nota: la pantalla funciona, muestra números, y los números no
-- significan lo que dicen.
--
-- 1 · «DONDE ALGO FALLÓ» NUNCA BAJABA
--
-- `preguntas_sin_responder` contaba TODAS las filas de `sin_respuesta` de la
-- conversación, sin mirar `estado`. Una pregunta que alguien ya resolvió
-- —escribió la respuesta, la publicó, el vecino que vuelva a preguntar ya recibe
-- algo— seguía contando igual. El filtro «Donde falló algo» del panel es
-- monótono creciente: hacer el trabajo no lo baja.
--
-- Es exactamente la forma del bug que este proyecto ya tuvo con los tickets: dos
-- lugares preguntaban «¿esto está cerrado?» de maneras distintas y la misma
-- pantalla decía «20 abiertos» y «13 vencidos» sobre las mismas filas. Se
-- arregló unificando en un solo helper, `estaCerrado()`.
--
-- Acá se parte en dos columnas con nombres que dicen qué son, en vez de una que
-- se pueda leer de las dos formas:
--
--   preguntas_pendientes  las que todavía nadie resolvió. Es la accionable, la
--                         que baja cuando el área trabaja.
--   preguntas_falladas    todas las que alguna vez fallaron, resueltas
--                         incluidas. Es historia y no una tarea; sirve para no
--                         perder de vista que esa charla salió mal aunque ya se
--                         haya arreglado.
--
-- 2 · EL IDENTIFICADOR DEL VECINO SALÍA A LA VISTA SIN QUE NADIE LO USE
--
-- `canal_usuario_id` estaba en el select. En Telegram es el chat id; en WhatsApp
-- —a donde este bot va a migrar— es EL TELÉFONO del vecino. Ningún componente
-- del panel lo lee: viajaba a cada navegador que abre la lista, quedaba en el
-- HTML, en la caché y en cualquier captura de pantalla, sin habilitar ninguna
-- funcionalidad.
--
-- El criterio es el mismo que la 018 aplicó cuando una vista con
-- `security_invoker` iba a exponer los correos del padrón: RLS es por FILA y no
-- por COLUMNA, así que lo único que evita que una columna se lea es no
-- seleccionarla. Se saca. Si algún día hace falta identificar al vecino desde el
-- panel, va por una función que devuelva sólo lo necesario.
--
-- La conversación se sigue reconociendo por `nombre_usuario` y por
-- `primer_mensaje`, que es lo que el panel realmente muestra.
-- ===========================================================================

drop view if exists public.v_conversaciones;

create view public.v_conversaciones
with (security_invoker = true) as
  select c.id,
         c.canal,
         -- `canal_usuario_id` NO va acá. Ver el encabezado: en WhatsApp es el
         -- teléfono del vecino y ningún componente lo usa.
         c.nombre_usuario,
         c.estado,
         c.flujo_activo,
         c.cantidad_mensajes,
         c.iniciada_en,
         c.ultima_actividad_en,

         -- El voto resumido. Se cuentan los dos por separado en vez de un
         -- promedio: «2 de 3 sirvieron» dice algo, «0.66» no dice nada, y una
         -- charla con un solo pulgar abajo importa igual que una con tres.
         coalesce(v.utiles, 0)      as votos_utiles,
         coalesce(v.no_utiles, 0)   as votos_no_utiles,
         v.ultimo_comentario,

         -- La primera cosa que preguntó el vecino, para poder reconocer la
         -- charla en una lista sin abrirla. Es más útil que la fecha: nadie
         -- recuerda una conversación por su hora.
         (select m.texto
            from public.mensajes m
           where m.conversacion_id = c.id
             and m.direccion = 'entrante'
             and m.texto is not null
           order by m.creado_en
           limit 1)                as primer_mensaje,

         -- Lo que todavía hay que hacer. Baja cuando alguien escribe la
         -- respuesta, que es lo que se espera de un número accionable.
         (select count(*)
            from public.sin_respuesta s
           where s.conversacion_id = c.id
             and s.estado = 'pendiente') as preguntas_pendientes,

         -- Lo que alguna vez falló, ya resuelto o descartado incluido. Es
         -- historia, no tarea. Se expone aparte y con otro nombre a propósito:
         -- una sola columna que se pueda leer de las dos maneras es cómo nació
         -- el bug que esta migración arregla.
         (select count(*)
            from public.sin_respuesta s
           where s.conversacion_id = c.id) as preguntas_falladas

    from public.conversaciones c
    left join (
      select conversacion_id,
             count(*) filter (where voto = 'util')     as utiles,
             count(*) filter (where voto = 'no_util')  as no_utiles,
             (array_agg(comentario order by creado_en desc)
                filter (where comentario is not null))[1] as ultimo_comentario
        from public.valoraciones
       group by conversacion_id
    ) v on v.conversacion_id = c.id;

comment on view public.v_conversaciones is
  'Conversaciones con su voto resumido. security_invoker: hereda el RLS. No expone canal_usuario_id: en WhatsApp es el telefono del vecino y el panel no lo usa.';

-- ---------------------------------------------------------------------------
-- Permisos
-- ---------------------------------------------------------------------------
-- `anon` conservaba el GRANT de SELECT que Supabase da por defecto a toda tabla
-- y vista nueva del esquema `public`. No se filtraba nada —`security_invoker`
-- hace que la vista corra con los permisos de quien la consulta, y `anon` no
-- pasa el RLS de `conversaciones`— pero la separación entre la clave pública y
-- las charlas de todos los vecinos quedaba dependiendo de una sola palabra en
-- una línea, sin nada que la respalde.
--
-- Con el REVOKE hay dos cerraduras independientes. Y `v_auditoria_rls`, que es
-- el detector que usa el proyecto para encontrar agujeros, mira políticas de
-- TABLAS y no ve vistas: si alguien recreara esta vista sin `security_invoker`,
-- la auditoría no diría nada. El REVOKE sí lo atajaría.
revoke all on public.v_conversaciones from anon;
grant select on public.v_conversaciones to authenticated, service_role;

-- Mismo criterio para las otras dos vistas que el panel usa. `v_auditoria_rls`
-- es el caso más claro: entrega el inventario completo de tablas y el predicado
-- exacto que protege cada una, y la clave anon es pública por diseño —está en el
-- JavaScript del panel, la lee cualquiera—.
do $$
begin
  if to_regclass('public.v_auditoria_rls') is not null then
    execute 'revoke all on public.v_auditoria_rls from anon, public';
    execute 'grant select on public.v_auditoria_rls to authenticated, service_role';
  end if;
  if to_regclass('public.v_sin_respuesta') is not null then
    execute 'revoke all on public.v_sin_respuesta from anon';
    execute 'grant select on public.v_sin_respuesta to authenticated, service_role';
  end if;
end $$;

-- >>>>>>>>>>>>>>>>>>>> 024_auditar_funciones.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 024 · Que la auditoría mire las funciones, no sólo las tablas
-- ===========================================================================
-- SALIÓ DE UN HALLAZGO CONCRETO. En producción hay una función `public.keepalive`
-- que NO está en este repo: PostgREST la expone, y nadie del proyecto la llama.
-- No sabemos qué hace ni quién puede ejecutarla, y no se puede averiguar desde
-- afuera porque Supabase le niega el documento OpenAPI a todo lo que no sea
-- `service_role`.
--
-- Lo importante no es esa función: es que no había forma de enterarse. La 017
-- cerró el agujero de acceso y en su cuarto hallazgo revocó EXECUTE de las
-- funciones abiertas, pero lo hizo con un bucle que filtra `and p.prosecdef`, y
-- eso deja dos huecos:
--
--   1. Las funciones que NO son SECURITY DEFINER se saltearon. Conservan el
--      GRANT a PUBLIC que Postgres pone por default, o sea que `anon` y
--      `authenticated` pueden ejecutarlas. Hoy el daño está acotado porque
--      corren como quien llama y el RLS las contiene — pero es una contención
--      indirecta, no un permiso cerrado.
--
--   2. Nada protege a las funciones creadas DESPUÉS de la 017. Fue una pasada de
--      una sola vez, el 20/08/2026. Cualquier función escrita a mano en el editor
--      de Supabase después de esa fecha nace abierta a PUBLIC.
--
-- Y `v_auditoria_rls`, que es el detector que usa el proyecto, mira políticas de
-- TABLAS. Audita 18 tablas y CERO funciones — justamente la clase de objeto que
-- fue el cuarto hallazgo de la 017.
--
-- Al aplicarla la primera vez, la vista reportó CERO alertas — y estaba mal:
-- había ONCE funciones ejecutables por la clave pública. El detector miraba
-- `proacl is null`, que en Postgres pelado significa «el default abierto» pero
-- en Supabase nunca se da, porque `alter default privileges` lo puebla. La
-- señal correcta es el CONTENIDO del ACL: `anon=X` o `=X/`. Corregido, y la
-- 025 revoca lo que esta vista encontró.
--
-- ESTA MIGRACIÓN NO REVOCA NADA A LAS FUNCIONES QUE YA EXISTEN, y eso es
-- deliberado. Un revoke masivo tendría que repetir a mano las exclusiones que la
-- 017 hizo con cuidado —`es_personal_panel()` y `es_admin_panel()` las evalúa
-- Postgres al aplicar RLS, así que necesitan EXECUTE para `authenticated` y para
-- `anon`, y quitárselas deja a TODO el mundo afuera del panel—. Equivocarse ahí
-- es peor que el problema. Primero el detector; después, con la lista en la mano,
-- se decide función por función.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1 · Que lo que se cree de acá en adelante nazca cerrado
-- ---------------------------------------------------------------------------
-- Postgres da EXECUTE a PUBLIC por default en cada función nueva. Esto cambia el
-- default para el esquema, así que una función escrita mañana en el editor ya no
-- nace abierta y hay que abrirla a propósito.
--
-- Alcance real, y conviene no exagerarlo: `alter default privileges` aplica a los
-- objetos que cree EL ROL que corre esta sentencia. En el editor de Supabase eso
-- es `postgres`, que es quien crea todo acá. Una función creada por otro rol no
-- queda cubierta — para eso está la vista de abajo.
alter default privileges in schema public revoke execute on functions from public;

-- ---------------------------------------------------------------------------
-- 2 · La vista que faltaba
-- ---------------------------------------------------------------------------
-- Hermana de `v_auditoria_rls`, con el mismo contrato: devuelve una fila por
-- objeto y una columna `alerta` que es null cuando está todo bien. Cero filas con
-- alerta = nada que revisar.
--
-- Se lee con `service_role` desde el arnés de pruebas y con una sesión de panel
-- desde la pantalla de Personal, cuando exista.
drop view if exists public.v_auditoria_funciones;

create view public.v_auditoria_funciones
with (security_invoker = true) as
  select p.oid::regprocedure::text                        as firma,
         p.proname                                         as nombre,
         p.prosecdef                                       as es_security_definer,
         case p.provolatile
           when 'i' then 'immutable'
           when 's' then 'stable'
           else 'volatile'
         end                                               as volatilidad,
         -- LA SEÑAL DE PELIGRO NO ES `proacl is null`, y la primera versión de
         -- esta vista se equivocó justo en eso: reportó CERO alertas mientras
         -- había ONCE funciones ejecutables por la clave pública.
         --
         -- En Postgres pelado, una función nueva tiene `proacl` en null y eso
         -- significa «el default», que incluye EXECUTE para PUBLIC. Pero Supabase
         -- configura `alter default privileges` en el esquema, así que `proacl`
         -- viene POBLADO —con anon, authenticated y service_role adentro— y nunca
         -- es null. El detector miraba una condición que en esta base no se da.
         --
         -- Lo que hay que leer es el contenido del ACL: `=X/` con el destinatario
         -- vacío es PUBLIC, y `anon=X` es la clave pública, que está en el
         -- JavaScript del panel y la tiene cualquiera.
         -- El ACL es un array de entradas «destinatario=privilegios/otorgante».
         -- Una entrada que ARRANCA con `=` tiene el destinatario vacío, y eso es
         -- PUBLIC. Se busca `{=X` (primera entrada) o `,=X` (cualquier otra) para
         -- no confundirla con `anon=X`, que también contiene un `=X`.
         coalesce(
           p.proacl::text like '{=X%' or p.proacl::text like '%,=X%',
           true            -- proacl en null es el default de Postgres: PUBLIC
         )                                                 as ejecutable_por_public,
         coalesce(
           p.proacl::text like '%anon=X%'
             or p.proacl::text like '{=X%' or p.proacl::text like '%,=X%',
           true
         )                                                 as ejecutable_por_anon,
         p.proacl::text                                    as permisos,
         pg_get_userbyid(p.proowner)                       as dueno,
         -- Si está en el repo o apareció por otro lado. No se puede saber desde
         -- la base, así que se marca lo que sí se puede: tener un comentario es
         -- la convención del proyecto para las funciones propias.
         obj_description(p.oid, 'pg_proc') is not null      as tiene_comentario,

         case
           -- Estas dos SÍ tienen que ser ejecutables por `anon`. Postgres las
           -- evalúa al aplicar RLS, así que necesitan EXECUTE para todo rol que
           -- consulte una tabla protegida; quitárselas deja a TODO el mundo
           -- afuera del panel. La 017 lo dejó escrito y las excluyó de su revoke
           -- a propósito.
           --
           -- La excepción va PRIMERA en el `case` y no al final, porque si no
           -- caen en las ramas de abajo y la vista devuelve dos alertas
           -- permanentes. Una auditoría con ruido de fondo esconde el hallazgo
           -- real: es el mismo error de la primera `v_auditoria_rls`, que contaba
           -- políticas y decía «1 política» sobre diez tablas con `using (true)`.
           when p.proname in ('es_personal_panel', 'es_admin_panel') then null

           -- El patrón exacto que la 017 vino a cerrar: corre con los permisos
           -- del dueño, saltea RLS, y cualquiera puede llamarla.
           when p.prosecdef and coalesce(
                  p.proacl::text like '%anon=X%'
                    or p.proacl::text like '{=X%' or p.proacl::text like '%,=X%',
                  true) then
             'CRITICO: security definer ejecutable por la clave publica. Saltea RLS.'
           -- Abierta pero sin bypass: la contiene el RLS, no el permiso. Es una
           -- contención indirecta y vale cerrarla igual.
           when coalesce(
                  p.proacl::text like '%anon=X%'
                    or p.proacl::text like '{=X%' or p.proacl::text like '%,=X%',
                  true) then
             'ABIERTA: la puede llamar cualquiera con la clave publica. La contiene el RLS.'
           else null
         end                                               as alerta

    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     -- Las que pertenecen a una extensión no son nuestras: pgcrypto, pg_trgm y
     -- unaccent traen decenas y sus permisos los define la extensión.
     and not exists (
       select 1 from pg_depend d
        where d.objid = p.oid and d.deptype = 'e'
     );

comment on view public.v_auditoria_funciones is
  'Una fila por funcion de public, con su alerta. Cero filas con alerta no nula = nada que revisar. Hermana de v_auditoria_rls, que solo mira tablas.';

-- La vista expone nombres de funciones y permisos: el mapa de la superficie
-- ejecutable. Con `security_invoker` hereda los privilegios del que consulta,
-- pero `pg_proc` es legible por todos, así que la cerradura tiene que ser el
-- GRANT y no la vista.
revoke all on public.v_auditoria_funciones from public, anon;
grant select on public.v_auditoria_funciones to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3 · Y que la auditoría de tablas también deje de estar abierta
-- ---------------------------------------------------------------------------
-- `v_auditoria_rls` entrega el inventario de las tablas del sistema y el
-- predicado exacto que protege cada una. La 023 ya le revocó el acceso a `anon`;
-- se repite acá con `if exists` para que esta migración deje el esquema en el
-- estado correcto si se aplica sobre una base donde la 023 no corrió.
do $$
begin
  if to_regclass('public.v_auditoria_rls') is not null then
    execute 'revoke all on public.v_auditoria_rls from public, anon';
    execute 'grant select on public.v_auditoria_rls to authenticated, service_role';
  end if;
end $$;

-- >>>>>>>>>>>>>>>>>>>> 025_cerrar_funciones_internas.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 025 · Cerrar las funciones internas que quedaron abiertas a la clave pública
-- ===========================================================================
-- La 024 puso el detector; ésta actúa sobre lo que encontró. El orden fue a
-- propósito: un revoke masivo a ciegas tendría que repetir de memoria las
-- exclusiones que la 017 hizo con cuidado, y equivocarse ahí deja a todo el mundo
-- afuera del panel.
--
-- QUÉ ENCONTRÓ. Once funciones de `public` con EXECUTE para PUBLIC y para `anon`,
-- o sea ejecutables por cualquiera que tenga la clave pública — que está en el
-- JavaScript del panel y la lee cualquiera. Se ven en el ACL como `=X/postgres`
-- (el destinatario vacío es PUBLIC) y `anon=X/postgres`.
--
-- Ninguna es SECURITY DEFINER, así que corren como quien las llama y el RLS se
-- les aplica: hoy `anon` no puede escribir en ninguna tabla del esquema, y eso ya
-- está probado en el bloque J del arnés. Pero eso es contención INDIRECTA. Si
-- mañana alguien agrega una política permisiva de más, estas funciones son la
-- palanca — y una de ellas, `reemplazar_fragmentos`, hace un delete+insert
-- atómico de todo el corpus de un documento.
--
-- LAS DOS QUE NO SE TOCAN, y por qué:
--
--   es_personal_panel()  las evalúa Postgres al aplicar RLS, así que necesitan
--   es_admin_panel()     EXECUTE para todo rol que consulte una tabla protegida,
--                        `anon` incluido. La 017 las excluyó explícitamente de su
--                        revoke y dejó escrito el motivo. Quitárselas rompe el
--                        panel entero.
--
--   public.keepalive()   TAMPOCO se toca, y es una decisión distinta: no está en
--                        este repo. Su cuerpo es `return api.keepalive()`, o sea
--                        un envoltorio para exponer por REST una función del
--                        esquema `api`, que PostgREST no publica. No sabemos qué
--                        la llama. Si es un scheduler externo usando la clave
--                        pública —el truco habitual para que un proyecto del plan
--                        free no se pause por inactividad— revocarle `anon` la
--                        rompe en silencio y el proyecto se pausa. Se deja
--                        registrada como excepción hasta saber quién la llama.
--
-- CÓMO SE VERIFICÓ QUE ESTO NO ROMPE NADA:
--
--   · Las ocho las llama el bot o el worker con `service_role`, que conserva
--     EXECUTE. Verificado por grep: `encolar_reindexado` y
--     `reemplazar_fragmentos` desde `puertos.ts`; `tomar_trabajo`,
--     `terminar_trabajo` y `recuperar_trabajos_colgados` desde `cola.ts`.
--   · El panel llama a SIETE RPC y ninguna está en esta lista: son
--     `probar_conocimiento`, `probar_disparadores`, `personal_nombres`,
--     `transcripcion`, `resolver_con_faq`, `resolver_con_fija` y
--     `descartar_sin_respuesta`.
--   · Las tres de trigger —`tocar_actualizado_en`, `tocar_updated_at`,
--     `registrar_actividad_conversacion`— siguen funcionando sin EXECUTE.
--     Postgres verifica ese privilegio al CREAR el trigger, no al dispararlo.
--     Probado: se revocó EXECUTE a todos y un UPDATE siguió actualizando
--     `actualizado_en`.
-- ===========================================================================

do $$
declare
  r record;
  -- Explícita y no un `where` genérico: cada nombre acá es una decisión que
  -- alguien tomó mirando quién la llama. Una lista generada sobre la marcha
  -- volvería a barrer las dos que las políticas necesitan.
  internas text[] := array[
    'encolar_reindexado',
    'recuperar_trabajos_colgados',
    'reemplazar_fragmentos',
    'registrar_actividad_conversacion',
    'terminar_trabajo',
    'tomar_trabajo',
    'tocar_actualizado_en',
    'tocar_updated_at'
  ];
  cerradas int := 0;
begin
  for r in
    select p.oid::regprocedure as firma, p.proname as nombre
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname = any (internas)
  loop
    execute format('revoke all on function %s from public, anon, authenticated', r.firma);
    execute format('grant execute on function %s to service_role', r.firma);
    cerradas := cerradas + 1;
  end loop;

  raise notice '025: % funcion(es) interna(s) cerradas a la clave publica', cerradas;

  -- Si alguna de la lista no existe, es que se renombró o se borró y la lista
  -- quedó vieja. No se falla —la migración tiene que poder correr sobre
  -- cualquier estado— pero se avisa, porque una lista de seguridad
  -- desactualizada es peor que no tenerla.
  for r in
    select unnest(internas) as nombre
    except
    select p.proname
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
  loop
    raise notice '025: OJO, «%» esta en la lista y no existe en la base', r.nombre;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Y las que sí tienen que quedar abiertas, reafirmadas
-- ---------------------------------------------------------------------------
-- No es redundante: deja el estado explícito en el esquema, así que si alguien
-- corre un revoke masivo más adelante, esta migración lo vuelve a poner al
-- reaplicarse. Y hace visible en el repo cuáles son las dos excepciones.
grant execute on function public.es_personal_panel() to authenticated, anon;
grant execute on function public.es_admin_panel()    to authenticated, anon;

comment on function public.es_personal_panel() is
  'Predicado de las politicas de RLS. Necesita EXECUTE para authenticated Y anon: Postgres lo evalua al aplicar RLS sobre cualquier consulta. Quitarselo rompe el panel entero. NO revocar.';
comment on function public.es_admin_panel() is
  'Predicado de las politicas de RLS, incluye supervisor. Necesita EXECUTE para authenticated Y anon por el mismo motivo que es_personal_panel(). NO revocar.';

-- >>>>>>>>>>>>>>>>>>>> 026_derivar_a_migue.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 026 · Derivar a Migue lo que no es de Ambiente
-- ===========================================================================
-- CAMBIO DE ALCANCE, decidido con el área. Este bot es de la Secretaría de
-- Ambiente y sólo de ella: el área define qué contesta, carga sus preguntas
-- frecuentes y sus documentos. Todo lo demás se deriva a Migue, el asistente
-- general del municipio, que atiende en otro número.
--
-- Eso arregla el peor comportamiento que tenía el bot. Hasta ahora, cuando no
-- entendía o no sabía, mostraba el menú y esperaba — y si el vecino insistía,
-- volvía a mostrar el menú. Un bucle sin salida. Con un destino real, «no sé»
-- deja de ser un fracaso y pasa a ser un desvío.
--
-- LA REGLA, tal como la definió el área: el menú UNA vez, y si el vecino insiste
-- con algo que sigue sin encajar, se deriva.
--
-- No es derivación directa a propósito, y el motivo está en los datos: de los
-- tres mensajes reales que cayeron en el menú, uno era `/start`, otro un número
-- de menú, y el tercero un reclamo que el clasificador leyó mal. Con derivación
-- al primer fallo, ese tercer vecino habría sido mandado a otro número por un
-- error NUESTRO. El menú actúa de red: si el vecino elige una opción, era
-- nuestro y lo atendemos.
--
-- LAS 7 REGLAS DE EXCLUSIÓN NO CAMBIAN. Gas va a Gasnor, agua al SAT, y así.
-- Son urgencias o temas con un destino conocido, y meterles un salto de más
-- cuesta tiempo justo donde el tiempo importa: una fuga de gas no puede ir a otro
-- bot que va a volver a preguntar. Migue queda para lo que NO tiene destino
-- conocido.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1 · A dónde se deriva
-- ---------------------------------------------------------------------------
-- Va en `configuracion` y no en el código porque es un dato del municipio que
-- puede cambiar, y porque el área tiene que poder corregirlo sin un deploy.
--
-- ARRANCA VACÍO A PROPÓSITO. Mientras esté vacío el bot NO deriva: vuelve a
-- mostrar el menú, que es el comportamiento de hoy. Es preferible a mandarle al
-- vecino «escribile a Migue» sin decirle a dónde, que es lo que pasaría con un
-- valor de ejemplo mal puesto. Se carga desde Reglas.
insert into public.configuracion (clave, valor, descripcion) values
  ('enlace_migue',
   '""',
   'Enlace o numero de Migue, el asistente general del municipio, a donde se deriva lo que no es de Ambiente. Formato recomendado: https://wa.me/549381XXXXXXX. VACIO = el bot no deriva y vuelve a mostrar el menu.'),

  ('derivar_tras_intentos',
   '1',
   'Cuantas veces se muestra el menu antes de derivar. 1 = una vez el menu, y si el vecino insiste se deriva. 0 = deriva en el primer mensaje que no encaje.')
on conflict (clave) do nothing;

-- ---------------------------------------------------------------------------
-- 2 · Lo que le dice al vecino
-- ---------------------------------------------------------------------------
-- Con marcador `{migue}`, que se reemplaza por el enlace. Es el tercer texto del
-- proyecto que interpola algo, y la lista de qué texto acepta qué marcador vive
-- en el dominio (`marcadores.ts`), no acá: es una propiedad del código —qué paso
-- llama a `interpolar`— y una copia en la base se desincronizaría.
insert into public.textos_bot (clave, texto, descripcion, opcional) values
  ('derivar_a_migue',
   E'Eso no lo atiende la Secretaría de Ambiente, pero no te quedes sin respuesta: escribile a Migue, el asistente general de la Municipalidad.\n\n{migue}\n\nSi lo que necesitás es algo de Ambiente —retiro de residuos, un reclamo de recolección, Puntos Verdes o los programas— contame de nuevo y lo vemos.',
   'Se envia cuando el vecino insiste con algo que no es de Ambiente. El marcador {migue} se reemplaza por el enlace cargado en Reglas. Si se vacia, el bot no deriva: vuelve a mostrar el menu.',
   true)
on conflict (clave) do update
  set descripcion = excluded.descripcion,
      opcional = excluded.opcional;

-- ---------------------------------------------------------------------------
-- 3 · Qué se registra cuando se deriva
-- ---------------------------------------------------------------------------
-- Se usa el motivo `fuera_de_alcance`, que YA existe en el CHECK de
-- `sin_respuesta` desde la 004 y que hasta hoy nadie escribía. No hace falta un
-- motivo nuevo: es exactamente lo que significa.
--
-- Y esto cambia para qué sirve la pantalla «Sin responder». Antes una fila era
-- «hay que escribir esta respuesta». Ahora una fila con motivo
-- `fuera_de_alcance` es una pregunta distinta, y más útil:
--
--   «¿esto era nuestro y lo derivamos mal, o estuvo bien derivado?»
--
-- Las dos tienen arreglos opuestos: escribir una respuesta, o no hacer nada. El
-- panel las separa.
comment on column public.sin_respuesta.motivo is
  'sin_coincidencia = el buscador no encontro nada, falta material. confianza_baja = encontro algo flojo. fuera_de_alcance = se DERIVO a Migue; la pregunta para el area es si estuvo bien derivado o si era nuestro. error_modelo = fallo el proveedor, no es un problema de contenido.';

-- ---------------------------------------------------------------------------
-- 4 · Cuántas derivamos, y cuántas eran nuestras
-- ---------------------------------------------------------------------------
-- La métrica que importa de este cambio no es cuántas derivaciones hubo: es
-- cuántas de esas el área despues resolvió escribiendo una respuesta. Cada una
-- de esas es un vecino al que mandamos a otro número por algo que sí era
-- nuestro.
--
-- Se calcula sobre `sin_respuesta`, que ya guarda el vinculo a la respuesta con
-- la que se resolvio (021).
drop view if exists public.v_derivaciones;

create view public.v_derivaciones
with (security_invoker = true) as
  select date_trunc('day', s.creado_en)::date            as dia,
         count(*)                                        as derivadas,
         count(*) filter (where s.estado = 'resuelta')    as eran_nuestras,
         count(*) filter (where s.estado = 'descartada')  as bien_derivadas,
         count(*) filter (where s.estado = 'pendiente')   as sin_revisar
    from public.sin_respuesta s
   where s.motivo = 'fuera_de_alcance'
   group by 1
   order by 1 desc;

comment on view public.v_derivaciones is
  'Derivaciones a Migue por dia, y cuantas el area despues resolvio escribiendo una respuesta: esas eran nuestras y las derivamos mal.';

revoke all on public.v_derivaciones from public, anon;
grant select on public.v_derivaciones to authenticated, service_role;

-- >>>>>>>>>>>>>>>>>>>> 027_personal.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 027 · La pantalla Personal
-- ===========================================================================
-- `personal_panel` es el padrón que la 017 creó para cerrar un agujero real:
-- cualquiera podía registrarse en Supabase y leer datos de vecinos. Desde
-- entonces, estar en `auth.users` no alcanza — hay que estar acá.
--
-- Administrarlo se venía haciendo a mano por SQL. Esta migración le da al panel
-- lo que le falta para hacerlo, y cierra un modo de falla que no tiene arreglo
-- desde el panel mismo.
--
-- LO QUE ESTA PANTALLA NO VA A PODER HACER, y es a propósito: crear cuentas. Eso
-- se hace en Supabase (Authentication → Users → Add user, con Auto Confirm) y el
-- registro público está deshabilitado. El panel da de alta en el PADRÓN a alguien
-- que ya tiene cuenta, le cambia el rol, y lo da de baja.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 0 · Cerrar un hueco de la 024, que mi propio detector encontró
-- ---------------------------------------------------------------------------
-- La 024 hizo `alter default privileges ... revoke execute on functions from
-- public` para que lo nuevo naciera cerrado. No alcanzaba: Supabase configura sus
-- propios default privileges concediendo EXECUTE a `anon`, `authenticated` y
-- `service_role`, así que revocarle sólo a PUBLIC deja el grant a `anon` — que es
-- la clave que está en el JavaScript del panel.
--
-- Se descubrió sola: el bloque O del arnés falló al agregar el trigger de acá
-- abajo, con «funciones abiertas a la clave publica:
-- nadie_se_bloquea_a_si_mismo». El detector funcionando sobre mi propio código,
-- una migración después de escribirlo.
--
-- Ahora el default se revoca a los tres. Consecuencia: toda función nueva nace
-- sin permisos y hay que concederlos a propósito, que es el criterio de la 017.
-- Las de este archivo lo hacen explícito más abajo.
alter default privileges in schema public
  revoke execute on functions from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 1 · EL MODO DE FALLA QUE NO TIENE VUELTA
-- ---------------------------------------------------------------------------
-- Verificado en una base desechable con las 26 migraciones aplicadas: el ÚNICO
-- admin puede bajarse el rol a sí mismo, darse de baja y borrarse. Las tres
-- operaciones pasan, y después no puede revertir ninguna porque ya no es admin.
-- El panel queda sin nadie que lo administre y sólo se arregla por SQL.
--
-- POR QUÉ UN TRIGGER Y NO UN `with check` MÁS ESTRICTO. `es_admin_panel()` es
-- STABLE, así que dentro del propio UPDATE ve el snapshot ANTERIOR: el que se
-- está degradando todavía figura como admin cuando se evalúa la política, y el
-- chequeo pasa siempre. La política no puede verlo; el trigger sí.
--
-- LA REGLA: nadie se toca a sí mismo el rol ni el activo, ni se borra la fila.
--
-- Es la formulación más simple y la que cubre todo, y elegirla así tiene una
-- consecuencia buena: quien ejecuta la operación SIEMPRE sobrevive con su rol
-- intacto, así que es estructuralmente imposible que el padrón se quede sin
-- administrador. La alternativa —contar cuántos admins quedan— es un invariante
-- que hay que mantener y que se puede burlar con dos operaciones en paralelo.
--
-- El nombre propio sí se puede editar. Nadie se bloquea corrigiendo su apellido.
create or replace function public.nadie_se_bloquea_a_si_mismo()
returns trigger
language plpgsql
as $$
begin
  -- `auth.uid()` es null cuando la operación viene de `service_role`, o sea del
  -- SQL Editor de Supabase. La comparación da NULL, el `if` no entra, y el
  -- trigger no dispara.
  --
  -- Eso NO es un descuido: es la puerta de salida. Si alguien igual queda
  -- bloqueado —por un borrado de cuenta en Supabase, por ejemplo— el editor
  -- sigue pudiendo arreglarlo. Sin esa puerta, el trigger convertiría un
  -- problema recuperable en uno que necesita soporte de Supabase.
  if auth.uid() is null then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op = 'DELETE' then
    if old.usuario_id = auth.uid() then
      raise exception
        'No podés borrarte del padrón a vos mismo. Pedile a otro admin que lo haga, '
        'o dejá de ser admin primero.'
        using errcode = '42501';
    end if;
    return old;
  end if;

  if old.usuario_id = auth.uid() then
    if new.rol <> old.rol then
      raise exception
        'No podés cambiarte el rol a vos mismo: si sos el único admin, el panel queda '
        'sin nadie que lo administre y no se puede arreglar desde acá. Pedile a otro '
        'admin que te lo cambie.'
        using errcode = '42501';
    end if;
    if new.activo <> old.activo then
      raise exception
        'No podés darte de baja a vos mismo. Pedile a otro admin que lo haga.'
        using errcode = '42501';
    end if;
  end if;

  return new;
end $$;

comment on function public.nadie_se_bloquea_a_si_mismo() is
  'Impide que alguien se saque a si mismo el rol, el activo, o su fila del padron. Garantiza que quien ejecuta sobrevive, asi que el padron nunca queda sin administrador. Con service_role no dispara: el SQL Editor sigue siendo la puerta de salida.';

-- Una función de trigger no necesita EXECUTE para dispararse: Postgres verifica
-- ese privilegio al CREAR el trigger, no al ejecutarlo. Comprobado en una base
-- desechable —se revocó a todos y un UPDATE siguió actualizando— así que
-- revocarla no rompe nada y saca una entrada de la superficie ejecutable.
revoke all on function public.nadie_se_bloquea_a_si_mismo() from public, anon, authenticated;

drop trigger if exists personal_no_se_autobloquea on public.personal_panel;
create trigger personal_no_se_autobloquea
  before update or delete on public.personal_panel
  for each row execute function public.nadie_se_bloquea_a_si_mismo();

-- ---------------------------------------------------------------------------
-- 2 · Resolver un correo a su cuenta
-- ---------------------------------------------------------------------------
-- Es el punto técnico central de la pantalla, y no se puede evitar: PostgREST
-- expone SÓLO los esquemas `public` y `graphql_public`, así que `auth.users` es
-- inalcanzable por HTTP — con la clave pública y también con la del sistema.
--
-- Una vista no sirve. Con `security_invoker` le pediría al panel permisos sobre
-- `auth.users` que no tiene; sin invoker sería una vista definer, que es
-- exactamente lo que la 018 descartó por escrito cuando una vista sobre el
-- padrón iba a exponer los correos de todos.
--
-- Tres decisiones que conviene que queden acá y no en un comentario suelto:
--
--   a) El guard es `es_admin_panel()` y NO `es_personal_panel()`. Más estricto
--      que `personal_nombres()`, porque acá sí salen correos.
--
--   b) Devuelve SÓLO las cuentas que NO están en el padrón. No es un listado de
--      `auth.users`: así la función no sirve para nada más que para lo que
--      existe, y no se convierte en un endpoint para enumerar usuarios.
--
--   c) NO devuelve nada que permita autenticarse. `auth.users` tiene
--      `encrypted_password`, tokens de recuperación y `raw_app_meta_data`. El
--      próximo que edite esta función va a tener la tentación de agregar campos:
--      que quede escrito que esos tres no salen de acá nunca.
create or replace function public.cuentas_sin_padron()
returns table (
  usuario_id     uuid,
  correo         text,
  creada_en      timestamptz,
  confirmada     boolean,
  ultimo_ingreso timestamptz
)
language plpgsql
stable
security definer
set search_path = public, auth, pg_catalog
as $$
begin
  if not public.es_admin_panel() then
    raise exception 'no autorizado' using errcode = '42501';
  end if;

  return query
    select u.id,
           u.email::text,
           u.created_at,
           u.email_confirmed_at is not null,
           u.last_sign_in_at
      from auth.users u
      left join public.personal_panel p on p.usuario_id = u.id
     where p.usuario_id is null
       and u.deleted_at is null
     order by u.created_at desc;
end $$;

comment on function public.cuentas_sin_padron() is
  'Cuentas de Supabase que NO estan en el padron, para poder darlas de alta. Solo admin. No devuelve nada que permita autenticarse: ni encrypted_password, ni tokens, ni raw_app_meta_data.';

revoke all on function public.cuentas_sin_padron() from public, anon;
grant execute on function public.cuentas_sin_padron() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3 · Cuándo se cambió un rol
-- ---------------------------------------------------------------------------
-- Era la única tabla administrable sin `actualizado_en`, y da la pena de que
-- justo la del control de acceso no pueda decir cuándo se cambió un permiso.
alter table public.personal_panel
  add column if not exists actualizado_en timestamptz not null default now();

drop trigger if exists personal_tocar on public.personal_panel;
create trigger personal_tocar
  before update on public.personal_panel
  for each row execute function public.tocar_actualizado_en();

-- ---------------------------------------------------------------------------
-- 4 · Un correo activo, una sola fila
-- ---------------------------------------------------------------------------
-- Verificado que hoy entran dos filas activas con el mismo correo, y eso hace
-- que la pantalla muestre a la misma persona dos veces con roles distintos —
-- sin forma de saber cuál manda.
--
-- PARCIAL y no total a propósito: el mismo correo puede volver legítimamente con
-- otro `usuario_id` si la cuenta se borró y se recreó en Supabase. Lo que no
-- puede haber son dos ACTIVAS.
create unique index if not exists personal_panel_correo_activo_idx
  on public.personal_panel (lower(correo)) where activo;

-- ---------------------------------------------------------------------------
-- 5 · Lo que hay que saber para no perder el registro
-- ---------------------------------------------------------------------------
-- `usuario_id` es la clave primaria Y una FK a `auth.users` con ON DELETE
-- CASCADE. O sea: borrar una cuenta en Supabase Authentication se lleva también
-- su fila del padrón, y con ella el registro de que esa persona tuvo acceso —
-- que es literalmente para lo que la 017 dice que existe la columna `activo`.
--
-- Cambiarlo a SET NULL es imposible: es la clave primaria.
--
-- La salida es una regla operativa, no un cambio de esquema: en Supabase NO se
-- borran cuentas, se dan de baja acá. La pantalla lo dice. Una tabla de bitácora
-- aparte que sobreviva al cascade sería lo correcto si esto llegara a pasar
-- alguna vez, y todavía no pasó.
comment on column public.personal_panel.usuario_id is
  'FK a auth.users con ON DELETE CASCADE: borrar la cuenta en Supabase borra esta fila y el registro de que tuvo acceso. Regla operativa: en Supabase no se borran cuentas, se dan de baja acá.';

comment on column public.personal_panel.activo is
  'Da y quita el acceso. Una baja NO borra la fila: queda el registro de que esa persona estuvo habilitada, que es lo que hace auditable el control de acceso.';

comment on column public.personal_panel.rol is
  'operador escribe borradores · supervisor y admin ademas publican, borran respuestas y administran el padron (regla confirmada el 16/12/2026). Los tres pasan es_personal_panel(); supervisor y admin pasan es_admin_panel().';

-- >>>>>>>>>>>>>>>>>>>> 028_encuesta_de_tramite.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 028 · Preguntar cómo le resultó el trámite
-- ===========================================================================
-- SALIÓ DE PROBAR EL BOT. Se completó un pedido de retiro entero —cinco pasos,
-- una foto, la dirección, «✅ Solicitud registrada»— y el bot no preguntó nada.
-- El voto sólo aparecía después de una RESPUESTA, y un trámite no es una
-- respuesta.
--
-- Y es justo el momento en que más conviene preguntar: el vecino acaba de pasar
-- por cinco preguntas y sabe mejor que nadie si el camino fue claro.
--
-- PERO NO ES LA MISMA PREGUNTA, y eso es lo que hace que valga una migración en
-- lugar de reusar la que ya está:
--
--   «¿Te sirvió esta respuesta?»   mide si el CONTENIDO era el correcto. Un
--                                  pulgar abajo se arregla escribiendo una
--                                  respuesta mejor.
--   «¿Te resultó fácil?»           mide si el PROCESO fue claro. Un pulgar abajo
--                                  se arregla cambiando los textos del flujo, o
--                                  sacando un paso.
--
-- Los dos arreglos son distintos y los hace gente distinta. Mezclarlos en la
-- misma métrica deja al área con un número que no le dice qué hacer — que es
-- exactamente el problema que este proyecto viene corrigiendo en otras cinco
-- partes.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1 · Sobre QUÉ es el voto
-- ---------------------------------------------------------------------------
-- Una columna y no una inferencia. Se podría deducir del `origen_respuesta` del
-- mensaje votado —los pasos de un trámite son 'flujo' y las respuestas no— pero
-- este proyecto ya se quemó una vez confiando en esa columna para esto: el voto
-- entero quedaba colgado del mensaje equivocado porque `responderCon` la llenaba
-- en todos los salientes. Un dato explícito no se puede leer mal.
alter table public.valoraciones
  add column if not exists sobre text not null default 'respuesta'
    check (sobre in ('respuesta', 'tramite'));

comment on column public.valoraciones.sobre is
  'respuesta = «te sirvio lo que te conteste», se arregla escribiendo mejor. tramite = «te resulto facil el pedido», se arregla cambiando los pasos o los textos del flujo. Son arreglos distintos y los hace gente distinta.';

-- `registrar_voto` recibe sobre qué es. Por defecto 'respuesta', así que la
-- llamada que ya existe en el bot sigue funcionando sin cambios.
--
-- Se dropean TODAS las sobrecargas por nombre, no la firma vieja a mano. Mi
-- primera versión dropeaba `(uuid, text, uuid)` y creaba `(uuid, text, uuid,
-- text)`: la primera pasada andaba y la SEGUNDA fallaba con «function
-- registrar_voto already exists with same argument types». Es la regla del
-- proyecto que ya me falló antes —`create function` no tiene IF NOT EXISTS, y
-- `create or replace` con una firma distinta crea una sobrecarga en lugar de
-- reemplazar— y la única forma de que una migración sea idempotente de verdad es
-- barrer por nombre.
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as firma
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'registrar_voto'
  loop
    execute format('drop function if exists %s cascade', r.firma);
  end loop;
end $$;

create function public.registrar_voto(
  p_conversacion_id uuid,
  p_voto            text,
  p_mensaje_id      uuid default null,
  p_sobre           text default 'respuesta'
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_mensaje uuid;
  v_id uuid;
begin
  if p_voto not in ('util', 'no_util') then
    raise exception 'voto invalido: %', p_voto;
  end if;
  if p_sobre not in ('respuesta', 'tramite') then
    raise exception 'sobre invalido: %', p_sobre;
  end if;

  -- El camino normal es que el botón traiga el mensaje. El respaldo por
  -- conversación es para el emoji suelto y los teclados viejos, que Telegram deja
  -- vivos para siempre.
  --
  -- El comentario que estaba acá antes decía que los salientes de cortesía «se
  -- reconocen por origen_respuesta is null» y era falso: `responderCon` llenaba
  -- la columna en todos, así que «el último no nulo» era la propia pregunta
  -- «¿te sirvió?» y el 100% de los votos habría quedado colgado de ella. Se
  -- arregló en las dos capas: los botones llevan el id, y `responderCon` ahora
  -- sí deja la columna en null en los salientes de cortesía.
  v_mensaje := coalesce(
    p_mensaje_id,
    (select m.id
       from public.mensajes m
      where m.conversacion_id = p_conversacion_id
        and m.direccion = 'saliente'
        and m.origen_respuesta is not null
      order by m.creado_en desc
      limit 1)
  );

  if v_mensaje is null then
    return null;
  end if;

  insert into public.valoraciones (conversacion_id, mensaje_id, voto, sobre)
  values (p_conversacion_id, v_mensaje, p_voto, p_sobre)
  on conflict (mensaje_id) do update
    set voto = excluded.voto,
        sobre = excluded.sobre,
        -- Cambiar el voto limpia el comentario: explicaba el voto anterior y
        -- dejarlo pegado al nuevo lo hace decir algo que el vecino no dijo.
        comentario = null,
        creado_en = now()
  returning id into v_id;

  return v_id;
end $$;

comment on function public.registrar_voto(uuid, text, uuid, text) is
  'Registra el voto del vecino. `p_mensaje_id` viene del boton y es el camino normal; sin el, cae a un respaldo por conversacion. `p_sobre` distingue si califica una respuesta o un tramite.';

revoke all on function public.registrar_voto(uuid, text, uuid, text) from public, anon, authenticated;
grant execute on function public.registrar_voto(uuid, text, uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- 2 · Los textos, editables desde el panel
-- ---------------------------------------------------------------------------
-- Vaciar el primero apaga la encuesta del trámite sin tocar la de las
-- respuestas, y sin un deploy. Es la misma puerta que tiene el voto de
-- respuestas.
insert into public.textos_bot (clave, texto, descripcion, opcional) values
  ('seguimiento_tras_tramite',
   '¿Te resultó fácil hacer el pedido?',
   'Se manda como mensaje aparte despues de completar un tramite, con los botones de pulgar. Mide si el PROCESO fue claro, no si la respuesta era correcta. Vaciarlo apaga esta encuesta sin apagar la de las respuestas.',
   true),

  ('voto_tramite_detalle',
   E'Gracias por decirme. ¿Qué te resultó complicado? Con eso podemos simplificarlo.\n\nSi querés no me contestes, ya lo registré.',
   'Se manda cuando el vecino dice que el tramite NO le resulto facil. Pregunta por el PROCESO, no por la respuesta: «que te falta saber» no aplica acá.',
   true)
on conflict (clave) do update
  set descripcion = excluded.descripcion,
      opcional = excluded.opcional;

-- ---------------------------------------------------------------------------
-- 3 · Y que el panel pueda separarlos
-- ---------------------------------------------------------------------------
-- `v_conversaciones` cuenta los votos sin distinguir. Con las dos clases
-- mezcladas, un «60% le sirvió» junta dos cosas que se arreglan distinto.
drop view if exists public.v_conversaciones;

create view public.v_conversaciones
with (security_invoker = true) as
  select c.id,
         c.canal,
         -- `canal_usuario_id` NO va acá: en WhatsApp es el teléfono del vecino y
         -- ningún componente del panel lo usa. Lo sacó la 023.
         c.nombre_usuario,
         c.estado,
         c.flujo_activo,
         c.cantidad_mensajes,
         c.iniciada_en,
         c.ultima_actividad_en,

         coalesce(v.utiles, 0)              as votos_utiles,
         coalesce(v.no_utiles, 0)           as votos_no_utiles,
         -- Separados por lo que califican, porque los arreglos son distintos:
         -- una respuesta mala se corrige escribiendo; un trámite difícil se
         -- corrige cambiando los pasos.
         coalesce(v.respuesta_mala, 0)      as votos_respuesta_mala,
         coalesce(v.tramite_dificil, 0)     as votos_tramite_dificil,
         v.ultimo_comentario,

         (select m.texto
            from public.mensajes m
           where m.conversacion_id = c.id
             and m.direccion = 'entrante'
             and m.texto is not null
           order by m.creado_en
           limit 1)                        as primer_mensaje,

         (select count(*)
            from public.sin_respuesta s
           where s.conversacion_id = c.id
             and s.estado = 'pendiente')    as preguntas_pendientes,

         (select count(*)
            from public.sin_respuesta s
           where s.conversacion_id = c.id)  as preguntas_falladas

    from public.conversaciones c
    left join (
      select conversacion_id,
             count(*) filter (where voto = 'util')     as utiles,
             count(*) filter (where voto = 'no_util')  as no_utiles,
             count(*) filter (where voto = 'no_util' and sobre = 'respuesta')
               as respuesta_mala,
             count(*) filter (where voto = 'no_util' and sobre = 'tramite')
               as tramite_dificil,
             (array_agg(comentario order by creado_en desc)
                filter (where comentario is not null))[1] as ultimo_comentario
        from public.valoraciones
       group by conversacion_id
    ) v on v.conversacion_id = c.id;

comment on view public.v_conversaciones is
  'Conversaciones con su voto resumido, separando lo que califica una respuesta de lo que califica un tramite. security_invoker: hereda el RLS. No expone canal_usuario_id.';

revoke all on public.v_conversaciones from anon;
grant select on public.v_conversaciones to authenticated, service_role;

-- >>>>>>>>>>>>>>>>>>>> 029_el_voto_se_cierra.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 029 · El voto se cierra con el primer toque
-- ===========================================================================
-- SALIÓ DE PROBAR EL BOT. Apareció la encuesta, se votó, y se podía seguir
-- votando: 👍 👎 👍 👎, y Migue agradecía cada vez.
--
-- Eran dos problemas encimados, y uno solo se arregla acá:
--
--   1. `registrar_voto` hacía `on conflict (mensaje_id) do update`, así que cada
--      toque SOBREESCRIBÍA el voto anterior. Nunca hubo filas duplicadas —eso ya
--      estaba cubierto— pero el valor cambiaba, y el bot volvía a contestar.
--   2. Los botones de Telegram quedan vivos para siempre. Eso se arregla en el
--      adaptador, quitando el teclado después del primer toque.
--
-- Esta migración hace lo primero: el PRIMER toque gana y los siguientes no
-- cambian nada.
--
-- LO QUE SE PIERDE, dicho de frente: hasta ahora un vecino que tocaba 👎 por
-- error podía corregirse. Desde acá no. Se elige igual porque el dato que le
-- sirve al área es la primera reacción, no la última de una serie de toques —y
-- porque un botón que responde siempre lo mismo no le enseña al vecino que su
-- voto quedó tomado—. La válvula de escape existe: tras un 👎 Migue pregunta qué
-- faltó, y ahí el vecino puede escribir «me equivoqué», que el área lee en el
-- comentario.
--
-- Y hay un efecto lateral bueno. `creado_en` ya no se mueve con cada toque, así
-- que la ventana de 10 minutos de `comentar_voto` queda anclada al momento real
-- del voto. Antes, tocar el botón de nuevo estiraba la ventana y un texto muy
-- posterior podía quedar pegado como explicación.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1 · El primer toque gana
-- ---------------------------------------------------------------------------
-- La función ahora devuelve un objeto y no un uuid, porque el bot necesita
-- distinguir tres desenlaces que antes se veían iguales:
--
--   {"id": "...", "ya_habia_votado": false}  se registró ahora  -> agradecer
--   {"id": "...", "ya_habia_votado": true}   ya estaba          -> callarse
--   {"id": null,  "ya_habia_votado": false}  no había qué votar -> callarse
--
-- Sin el segundo caso el bot no puede callarse en el momento correcto: o
-- agradece de nuevo (lo que se está arreglando) o no agradece nunca.
--
-- Se barren todas las sobrecargas por nombre. Es la regla del proyecto y ya me
-- falló una vez en la 028: dropear la firma vieja a mano deja la migración
-- funcionando en la primera pasada y explotando en la segunda. Acá además CAMBIA
-- el tipo de retorno, y para eso `create or replace` no alcanza ni con la misma
-- firma: Postgres rechaza cambiar el tipo devuelto.
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as firma
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'registrar_voto'
  loop
    execute format('drop function if exists %s cascade', r.firma);
  end loop;
end $$;

create function public.registrar_voto(
  p_conversacion_id uuid,
  p_voto            text,
  p_mensaje_id      uuid default null,
  p_sobre           text default 'respuesta'
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_mensaje uuid;
  v_id uuid;
begin
  if p_voto not in ('util', 'no_util') then
    raise exception 'voto invalido: %', p_voto;
  end if;
  if p_sobre not in ('respuesta', 'tramite') then
    raise exception 'sobre invalido: %', p_sobre;
  end if;

  -- El camino normal es que el botón traiga el mensaje. El respaldo por
  -- conversación es para el emoji suelto y los teclados viejos, que Telegram
  -- deja vivos para siempre.
  v_mensaje := coalesce(
    p_mensaje_id,
    (select m.id
       from public.mensajes m
      where m.conversacion_id = p_conversacion_id
        and m.direccion = 'saliente'
        and m.origen_respuesta is not null
      order by m.creado_en desc
      limit 1)
  );

  if v_mensaje is null then
    return jsonb_build_object('id', null, 'ya_habia_votado', false);
  end if;

  insert into public.valoraciones (conversacion_id, mensaje_id, voto, sobre)
  values (p_conversacion_id, v_mensaje, p_voto, p_sobre)
  on conflict (mensaje_id) do nothing
  returning id into v_id;

  -- `do nothing` no devuelve fila cuando ya existía. Eso —y no un select previo—
  -- es lo que hace la operación atómica: dos toques simultáneos no pueden
  -- ver los dos «todavía no hay voto» y pisarse.
  if v_id is null then
    select id into v_id
      from public.valoraciones
     where mensaje_id = v_mensaje;
    return jsonb_build_object('id', v_id, 'ya_habia_votado', true);
  end if;

  return jsonb_build_object('id', v_id, 'ya_habia_votado', false);
end $$;

comment on function public.registrar_voto(uuid, text, uuid, text) is
  'Registra el voto del vecino. El PRIMER toque gana: los siguientes devuelven ya_habia_votado=true y no cambian nada. Devuelve {"id":uuid|null,"ya_habia_votado":bool} para que el bot sepa si agradecer o callarse.';

revoke all on function public.registrar_voto(uuid, text, uuid, text) from public, anon, authenticated;
grant execute on function public.registrar_voto(uuid, text, uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- 2 · Y la constancia de que fue una decisión, no un descuido
-- ---------------------------------------------------------------------------
comment on column public.valoraciones.voto is
  'util | no_util. NO se corrige: el primer toque gana (029). Un vecino que se equivoco puede decirlo en el comentario, que es lo que el area lee.';

-- >>>>>>>>>>>>>>>>>>>> 030_tipo_de_cambio.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 030 · El tipo de cambio, editable
-- ===========================================================================
-- El costo de la IA llega de OpenRouter en dólares y así se guarda en
-- `mensajes.costo_usd`. Pero quien mira el tablero presupuesta en pesos, y
-- «US$ 0,39» no le dice si eso es mucho o poco para un municipio.
--
-- La conversión NO se hace en el código con un número escrito adentro. Un tipo
-- de cambio hardcodeado en Argentina queda viejo en semanas, y lo peor no es
-- que quede viejo: es que el panel seguiría mostrando pesos con toda confianza,
-- sin decir de cuándo son. Acá es una fila que el área edita, y el tablero
-- muestra SIEMPRE al lado la cotización usada y desde cuándo está cargada.
--
-- Arranca en 0, que significa «nadie la cargó». Con 0 el tablero no muestra
-- pesos: muestra un enlace para cargarla. Sembrarla con un valor inventado
-- sería peor que no tenerla, porque nadie sabría que es inventado.
--
-- Es la única clave de `configuracion` que NO cambia nada de lo que recibe el
-- vecino: sólo afecta cómo se lee el tablero. Por eso su categoría es 'panel' y
-- no 'negocio'.
-- ===========================================================================

insert into public.configuracion (clave, valor, descripcion, categoria) values
  ('tipo_cambio_usd_ars', '0'::jsonb,
   'Pesos por dólar, para mostrar el costo de la IA en moneda local. 0 = sin cargar: el tablero no convierte y pide que se cargue. No afecta nada de lo que recibe el vecino.',
   'panel')
on conflict (clave) do nothing;

-- >>>>>>>>>>>>>>>>>>>> 031_encuesta_final.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 031 · La encuesta al final de la charla, no después de cada respuesta
-- ===========================================================================
-- Hasta acá Migue preguntaba «¿te sirvió esta respuesta?» pegado a CADA
-- respuesta. Funcionaba, pero mide lo que no importa y molesta: alguien que
-- pregunta tres cosas recibe tres encuestas, y ninguna dice si se fue con el
-- problema resuelto — que es la única pregunta que le sirve al área.
--
-- Ahora se pregunta UNA vez, cuando la charla se apagó. El corte es por
-- silencio: si pasaron N minutos sin que nadie escriba, la conversación
-- terminó. No hace falta que el vecino se despida, y de hecho la mayoría no lo
-- hace: deja de contestar y listo.
--
-- POR QUÉ UNA COLUMNA Y NO UNA COLA. La alternativa era encolar un trabajo
-- «mandar encuesta a las 14:32». Se descartó por dos motivos: la cola la
-- consume el worker, que sabe bajar fotos pero no mandar mensajes; y un trabajo
-- programado hay que cancelarlo o reprogramarlo cada vez que el vecino vuelve a
-- escribir, que es la parte que se rompe. Con una marca en la conversación, la
-- consulta pregunta por el estado actual y no hay nada que cancelar: si el
-- vecino escribió recién, la conversación deja de estar en silencio y se cae
-- sola de la lista.
-- ===========================================================================

alter table public.conversaciones
  add column if not exists encuesta_enviada_en timestamptz;

comment on column public.conversaciones.encuesta_enviada_en is
  'Cuándo se mandó la encuesta de cierre. Null = todavía no. Evita repetirla si el vecino vuelve a escribir y se calla de nuevo.';

-- Sirve al barrido: busca conversaciones abiertas, sin encuestar, ordenadas por
-- actividad. El índice parcial lo hace barato aunque la tabla crezca.
create index if not exists conversaciones_sin_encuestar_idx
  on public.conversaciones (ultima_actividad_en)
  where encuesta_enviada_en is null and estado = 'abierta';

-- ---------------------------------------------------------------------------
-- Cuánto silencio cuenta como «se terminó»
-- ---------------------------------------------------------------------------
-- Editable desde el panel, como todo lo demás. Un minuto es corto a propósito
-- para probar; en producción con tráfico real conviene subirlo, porque alguien
-- que tarda dos minutos en escribir la dirección no terminó la charla.
insert into public.configuracion (clave, valor, descripcion, categoria) values
  ('encuesta_final_minutos', '1'::jsonb,
   'Minutos de silencio tras los que Migue pregunta si le sirvió. En 0 se apaga la encuesta de cierre.',
   'negocio')
on conflict (clave) do nothing;

-- ---------------------------------------------------------------------------
-- Quiénes tienen que recibirla
-- ---------------------------------------------------------------------------
-- Va como función en la base y no como consulta armada en el bot por una razón
-- concreta: son cuatro condiciones y tres de ellas son fáciles de olvidar. Acá
-- quedan escritas una vez, con el motivo de cada una al lado.
create or replace function public.conversaciones_para_encuestar(
  p_minutos int,
  p_limite  int default 20
)
returns table (
  id               uuid,
  canal            text,
  canal_usuario_id text
)
language sql
security definer
set search_path = public
as $$
  select c.id, c.canal, c.canal_usuario_id
    from public.conversaciones c
   where c.estado = 'abierta'
     and c.encuesta_enviada_en is null
     -- Silencio suficiente.
     and c.ultima_actividad_en < now() - make_interval(mins => p_minutos)
     -- Y no tanto silencio como para que preguntar sea raro. Sin este techo, al
     -- activar la función el bot le escribiría de golpe a todos los vecinos que
     -- pasaron alguna vez, meses después.
     and c.ultima_actividad_en > now() - interval '24 hours'
     -- Hubo una respuesta de verdad: si sólo dijo «hola» y se fue, no hay nada
     -- que valorar y preguntarlo es ruido.
     and exists (
       select 1 from public.mensajes m
        where m.conversacion_id = c.id
          and m.direccion = 'saliente'
          and m.origen_respuesta in ('faq','documentos','respuesta_fija','exclusion')
     )
     -- Y todavía no votó nada en esta charla.
     and not exists (
       select 1 from public.valoraciones v where v.conversacion_id = c.id
     )
   order by c.ultima_actividad_en
   limit p_limite;
$$;

comment on function public.conversaciones_para_encuestar(int, int) is
  'Conversaciones en silencio que merecen la encuesta de cierre. Las cuatro condiciones están comentadas en el cuerpo.';

revoke all on function public.conversaciones_para_encuestar(int, int) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Marcarla como enviada
-- ---------------------------------------------------------------------------
-- Devuelve si marcó o no. El bot manda el mensaje SÓLO si esto devolvió true,
-- así dos barridos simultáneos no pueden mandar la encuesta dos veces: el
-- segundo ve la columna ya escrita y no marca nada.
create or replace function public.marcar_encuesta_enviada(p_conversacion uuid)
returns boolean
language sql
security definer
set search_path = public
as $$
  with tocada as (
    update public.conversaciones
       set encuesta_enviada_en = now()
     where id = p_conversacion
       and encuesta_enviada_en is null
    returning 1
  )
  select exists (select 1 from tocada);
$$;

comment on function public.marcar_encuesta_enviada(uuid) is
  'Marca la encuesta como enviada. Devuelve false si ya estaba marcada: es el candado contra el envío doble.';

revoke all on function public.marcar_encuesta_enviada(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- El texto de la encuesta de cierre
-- ---------------------------------------------------------------------------
insert into public.textos_bot (clave, texto, descripcion, opcional) values
  ('encuesta_cierre',
   '¿Pudiste resolver lo que necesitabas?',
   'Se manda una sola vez, cuando la charla lleva un rato en silencio, con los botones de pulgar. Vaciarlo apaga la encuesta de cierre.',
   true)
on conflict (clave) do nothing;

-- >>>>>>>>>>>>>>>>>>>> 032_identidad_editable.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 032 · Quién es Migue y cómo habla, editable desde el panel
-- ===========================================================================
-- La regla del proyecto dice que nada de lo que el vecino recibe se escribe en
-- el código. La identidad del bot era la excepción: vivía clavada en dos
-- prompts del dominio, así que cambiarle el tono o el nombre del área requería
-- un deploy.
--
-- Y estaba MAL. Los dos prompts decían «Dirección de Ambiente». Los Planes
-- Rectores del propio municipio, que son los documentos que el bot tiene
-- indexados, dicen «Secretaría de Ambiente y Desarrollo Sustentable» cuatro
-- veces y «Dirección de Ambiente» ninguna. Migue se presentaba con un área que
-- no existe con ese nombre.
--
-- QUÉ SE HACE EDITABLE Y QUÉ NO, que es la decisión importante.
--
-- Editable: el nombre del área y el estilo de redacción. Son del área, cambian
-- con el tiempo y no pueden romper nada — lo peor que pasa si alguien vacía
-- `estilo_respuesta` es que Migue conteste más seco, porque el código cae a un
-- estilo por defecto.
--
-- NO editable, y a propósito: la regla de responder únicamente con lo que está
-- en el contexto, y el formato JSON de la respuesta. La primera es lo que
-- impide que Migue invente un horario de recolección; el segundo es el contrato
-- con el parseo, y romperlo deja al bot sin poder contestar nada. Las dos
-- siguen en `responder.ts`, donde hace falta un deploy para tocarlas.
--
-- Es la misma división que ya tiene el panel en Reglas: hay controles marcados
-- «cambia lo que recibe el vecino» y otros que no. Acá el corte es más duro
-- porque del otro lado hay un modelo de lenguaje.
-- ===========================================================================

insert into public.configuracion (clave, valor, descripcion, categoria) values
  ('nombre_area',
   '"Secretaría de Ambiente y Desarrollo Sustentable"'::jsonb,
   'Cómo se presenta Migue y cómo lo nombran los mensajes de derivación. Verificado contra los Planes Rectores del municipio.',
   'negocio'),

  ('estilo_respuesta',
   -- `to_jsonb` y no `::jsonb`: castear un texto plano a jsonb falla, porque un
   -- string JSON necesita las comillas dobles. Con `to_jsonb` las pone Postgres.
   to_jsonb('- Español rioplatense, voseo. Tratamiento cordial y directo.' || chr(10) ||
    '- Breve: dos o tres frases salvo que la pregunta pida un listado.' || chr(10) ||
    '- Dá el dato primero. Si hace falta aclarar algo, después.' || chr(10) ||
    '- No cites números de fragmento ni nombres de archivo: al vecino no le sirven.' || chr(10) ||
    '- Si el contexto tiene direcciones u horarios, transcribilos exactos.'),
   'Cómo redacta Migue. Una instrucción por línea. Vaciarlo lo deja con el estilo por defecto del código, no lo rompe. No cambia QUÉ contesta: eso lo deciden las respuestas, las FAQs y los documentos.',
   'negocio')
on conflict (clave) do nothing;

-- >>>>>>>>>>>>>>>>>>>> 033_avisar_que_falta.sql <<<<<<<<<<<<<<<<<<<<

-- ---------------------------------------------------------------------------
-- 033 · El reclamo avisa qué quedó sin cargar
--
-- EL PROBLEMA. `reclamo_diagnostico` promete tres cosas —dirección, foto y
-- desde cuándo— y el flujo sólo frena por la dirección. Eso está bien: la spec
-- dice que la foto es «opcional pero deseable», y exigirla dejaría afuera al
-- vecino que ya guardó la bolsa.
--
-- Lo que estaba mal es que el vecino mandaba la dirección y recibía «Reclamo
-- generado» a secas, idéntico a si hubiera mandado las tres cosas. Se iba
-- creyendo que su reclamo tenía la foto.
--
-- Ahora el reclamo se registra igual y, en un mensaje aparte, se le dice qué no
-- quedó cargado.
--
-- POR QUÉ EL TEXTO NO INVITA A MANDARLO. Creado el ticket, el flujo se cierra y
-- no queda ningún paso esperando. Un «mandámelo ahora» haría que el vecino le
-- mande la foto a un flujo que ya no existe. Prometer un turno que no existe es
-- la misma falla, del otro lado.
--
-- Idempotente. El texto se siembra con `do nothing` para no pisar nunca una
-- redacción que el área haya editado; la descripción y el flag `opcional` sí se
-- actualizan, porque son documentación nuestra.
-- ---------------------------------------------------------------------------

-- OJO CON LA FORMA: cada tupla abre en su propia línea con ('clave',. Es lo que
-- parsea `catalogo.claves.test.ts` para saber qué claves existen en producción,
-- y una tupla pegada al `values` la vuelve invisible para esa prueba.

insert into public.textos_bot (clave, texto, descripcion, opcional) values
  ('pedido_pendientes',
   'Quedó registrado sin {faltante}.',
   'Va después de la confirmación del reclamo, como mensaje aparte, cuando quedó algo sin cargar. NO invita a mandarlo: una vez creado el ticket el flujo se cierra y no hay ningún paso que pueda recibirlo. Vaciarlo hace que el reclamo cierre sin avisar nada, que es como venía antes.',
   true),

  ('dato_foto_reclamo',
   'una foto de la basura sin recolectar',
   'Cómo se nombra la foto cuando el reclamo se registró sin ella. Es un sustantivo y no una pregunta, porque se usa dentro de otra oración.',
   false),

  ('dato_dias',
   'desde cuándo no pasa el camión',
   'Cómo se nombra el tiempo sin servicio cuando el reclamo se registró sin ese dato. Es un sustantivo y no una pregunta, porque se usa dentro de otra oración.',
   false)
on conflict (clave) do update
  set descripcion = excluded.descripcion,
      opcional = excluded.opcional;

-- ---------------------------------------------------------------------------
-- Limpieza de un intento anterior
-- ---------------------------------------------------------------------------
-- Una versión previa de esta migración sembró 24 claves para un mecanismo mucho
-- más grande —con un turno de gracia para sumar datos después— que se dio de
-- baja. Las que ese mecanismo usaba y éste no quedaron en la base sin que
-- ningún archivo las lea: el panel las ofrece para editar, confirma «guardado»
-- y el vecino nunca ve el cambio.
--
-- Es el mismo control roto que tuvo `separa_fuera_de_avenidas` durante meses, y
-- hay un test que lo vigila. Se borran las que sobran.
--
-- Se borran SÓLO si nadie las editó: `actualizado_por is null` distingue una
-- fila sembrada por una migración de una que alguien miró y cambió. Si el área
-- llegó a tocar alguna, queda, y aparece en el test para que decidamos a mano.

delete from public.textos_bot
 where clave in (
   'pedido_falta', 'pedido_tambien', 'pendientes_sumado', 'pendientes_cerrado',
   'flujo_sin_avance',
   'dato_direccion', 'dato_foto_retiro', 'dato_foto_zona', 'dato_foto_reciclables',
   'dato_tipo', 'dato_cantidad', 'dato_institucion', 'dato_responsable',
   'dato_alumnos', 'dato_nombre', 'dato_telefono', 'dato_materiales', 'dato_franja',
   'educa_confirmacion', 'transforma_confirmacion', 'separa_confirmacion'
 )
   and actualizado_por is null;

-- ---------------------------------------------------------------------------
-- Corrección del texto que sembró el intento anterior
-- ---------------------------------------------------------------------------
-- El `on conflict do update` de arriba NO toca `texto`, a propósito: nunca se
-- pisa una redacción que el área haya escrito. Pero eso deja un hueco cuando la
-- fila la sembró una migración nuestra con un texto que después resultó malo,
-- que es justo lo que pasó acá: el intento anterior dejó «…Si lo tenés a mano,
-- mandámelo ahora y lo sumo al pedido», que promete un turno que en esta
-- versión no existe. El vecino mandaría la foto a un flujo ya cerrado.
--
-- Se corrige con un update GUARDADO por el texto exacto que sembramos: si el
-- área lo reescribió, no coincide y se respeta lo suyo.

update public.textos_bot
   set texto = 'Quedó registrado sin {faltante}.'
 where clave = 'pedido_pendientes'
   and texto = 'Quedó pendiente: {faltante}. Si lo tenés a mano, mandámelo ahora y lo sumo al pedido.';

-- ---------------------------------------------------------------------------
-- La confirmación del reclamo nombra la dirección
-- ---------------------------------------------------------------------------
-- El eco es el único control de calidad que tiene el vecino: leer «Reclamo
-- generado para lavaye 500» es la única forma de darse cuenta de que el bot
-- entendió mal antes de que salga una cuadrilla. El flujo ya pasaba
-- `{direccion}` a interpolar y el marcador ya estaba declarado para esta clave;
-- lo único que faltaba era usarlo en el texto.
--
-- Va como update GUARDADO por el texto actual: si el área ya lo reescribió, se
-- respeta. La base guarda el texto; el código guarda qué se hace con él.

update public.textos_bot
   set texto = 'Reclamo generado para {direccion}. Verificaremos el GPS del interno. Si hubo una falla, {empresa} tiene {plazo} para normalizar el servicio.'
 where clave = 'reclamo_confirmacion'
   and texto = 'Reclamo generado. Verificaremos el GPS del interno. Si hubo una falla, {empresa} tiene {plazo} para normalizar el servicio.';

-- >>>>>>>>>>>>>>>>>>>> 034_ramas_enfardadas.sql <<<<<<<<<<<<<<<<<<<<

-- ---------------------------------------------------------------------------
-- 034 · Las ramas enfardadas van con los voluminosos, no con la poda
--
-- LO QUE DICE LA ESPECIFICACIÓN MVP. El paso A3 lista tres opciones y la
-- tercera es «Otros (Muebles, chatarra, ramas enfardadas)», con LIMITE_OTROS =
-- 1 m³. Las ramas sueltas, en cambio, son poda: hasta 10 bolsas.
--
-- LO QUE PASABA. «ramas enfardadas» no estaba en el vocabulario de voluminosos,
-- así que el detector sólo veía «rama» y «ramas» —que son de poda— y el pedido
-- se validaba contra 10 bolsas en vez de contra 1 m³. Un fardo de ramas no se
-- mide en bolsas.
--
-- Se agregan al vocabulario en vez de al código, como el resto: el vecino de
-- Tucumán va a decirlo de formas que no están acá y el área las suma desde el
-- panel, sin deploy.
--
-- El desempate lo resuelve `detectarCategoria`: cuando dos categorías empatan
-- en cantidad de coincidencias y una de ellas coincidió por una FRASE y la otra
-- por una palabra suelta, gana la frase. «ramas enfardadas» es evidencia más
-- fuerte que «ramas».
--
-- Idempotente: sólo agrega lo que falta, sin tocar lo que el área haya cargado.
-- ---------------------------------------------------------------------------

update public.limites_volumen
   set palabras = (
     select array_agg(distinct p order by p)
       from unnest(
         palabras || array[
           'rama enfardada', 'ramas enfardadas', 'enfardada', 'enfardadas',
           'enfardado', 'enfardados', 'fardo', 'fardos',
           -- Con «ramas» adentro hacen falta las frases: si no, «un fardo de
           -- ramas» le da dos coincidencias a poda —«rama» y «ramas»— contra una
           -- sola de voluminosos, y el pedido se mide contra 10 bolsas. Un metro
           -- cúbico de fardo excede ese límite, así que al vecino se le negaría
           -- un servicio al que tiene derecho.
           'fardo de ramas', 'fardos de ramas'
         ]
       ) as p
   )
 where categoria = 'voluminosos';

-- El peso máximo por bolsa deja de ser sólo un factor de conversión: desde esta
-- versión, `validarVolumen` rechaza el pedido cuando el vecino declara bolsas
-- más pesadas que el límite. La spec lo pide desde el principio —«> 5 bolsas O
-- > 15 kg c/u»— y sólo se validaba la primera mitad, así que «5 bolsas de 30
-- kilos» —150 kg— entraba como si estuviera dentro del servicio gratuito.
--
-- No hace falta cambiar ningún dato: los 15 kg ya estaban cargados en la fila
-- de escombros. Queda anotado en la descripción para que se entienda qué hace
-- ese número, que hasta ahora no se veía en ninguna parte.

comment on column public.limites_volumen.peso_max_bolsa_kg is
  'Kilos maximos por bolsa. Sirve para dos cosas: convertir cuando el vecino declara en kilos, y rechazar el pedido si declara bolsas mas pesadas que esto (la spec pide «> 5 bolsas O > 15 kg c/u»). Vacio = no se controla el peso por bolsa.';

-- >>>>>>>>>>>>>>>>>>>> 035_id_del_mensaje_en_el_canal.sql <<<<<<<<<<<<<<<<<<<<

-- ---------------------------------------------------------------------------
-- 035 · El id que trae el canal, para no atender dos veces el mismo mensaje
--
-- POR QUÉ APARECE RECIÉN AHORA. Con Telegram no hacía falta. El bot usa long
-- polling: pregunta si hay algo nuevo, Telegram se lo da una sola vez y listo.
--
-- WhatsApp Cloud API funciona al revés: Meta nos hace un POST y espera un 200
-- en unos pocos segundos. Si no llega —porque el proceso estaba reiniciando,
-- porque hubo un hipo de red, porque tardamos— REINTENTA el mismo mensaje. El
-- reintento trae el mismo `wamid`.
--
-- QUÉ PASA SI NO SE DEDUPLICA. El mensaje se procesa dos veces: el vecino
-- recibe la respuesta repetida y, si estaba en el flujo de retiro, se le crea
-- un segundo ticket. Dos camiones al mismo domicilio. Es el tipo de falla que
-- no se ve en las pruebas —los reintentos aparecen bajo carga o después de un
-- deploy— y que en producción es cara.
--
-- POR QUÉ LA CLAVE ES (conversacion_id, canal_mensaje_id) Y NO EL ID SOLO. El
-- `wamid` es único en todo WhatsApp, pero `mensajes` no guarda el canal —está
-- en `conversaciones`— y otros canales no prometen ids únicos entre sí. Un
-- reintento siempre resuelve a la misma conversación, porque la conversación se
-- busca por (canal, canal_usuario_id) antes de escribir el mensaje. Así que
-- este par alcanza para el caso real y no puede chocar entre canales.
--
-- El índice es PARCIAL: los salientes y todo lo que ya está en la tabla tienen
-- la columna en null, y en Postgres los null no chocan entre sí. Sin el `where`
-- el índice cargaría con filas que no aportan nada.
--
-- QUÉ NO HACE ESTA MIGRACIÓN. Todavía nada escribe esta columna: el adaptador
-- de WhatsApp no existe. Se agrega ahora porque es la pieza de la que depende
-- que el webhook se pueda encender sin riesgo, y porque un `alter table` sobre
-- una tabla chica es gratis hoy y no lo es más adelante.
--
-- Idempotente.
-- ---------------------------------------------------------------------------

alter table public.mensajes
  add column if not exists canal_mensaje_id text;

comment on column public.mensajes.canal_mensaje_id is
  'Id del mensaje EN EL CANAL de origen (el «wamid» en WhatsApp). Sirve para descartar los reintentos del webhook: Meta reenvia el mismo mensaje si no recibe el 200 a tiempo, y procesarlo dos veces duplica el ticket. Null en los salientes y en todo lo anterior a WhatsApp.';

create unique index if not exists mensajes_canal_mensaje_idx
  on public.mensajes (conversacion_id, canal_mensaje_id)
  where canal_mensaje_id is not null;

-- >>>>>>>>>>>>>>>>>>>> 036_lo_que_sabia_el_bot_de_ambiente.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 036 · Datos que sabía el bot de Ambiente y nosotros no
-- ===========================================================================
-- El área de Ambiente había hecho su propio bot, en un solo archivo de Node
-- (Baileys + Ollama, sin base de datos). No sirve como sistema —los datos de
-- vecinos terminaban en JSON planos y en un repositorio de GitHub—, pero
-- ADENTRO tiene conocimiento operativo real que nosotros nunca tuvimos: lo
-- escribió gente que atiende el servicio todos los días.
--
-- Esta migración rescata SÓLO datos. Ni una capacidad nueva, ni un cambio de
-- comportamiento: cinco huecos que estaban esperando que alguien los llenara.
--
--   1. `feriados` estaba en '[]' desde la 009. El plazo que Migue promete
--      atravesaba Carnaval y Semana Santa como si fueran días hábiles.
--   2. Zona Norte cargaba los días equivocados.
--   3. La regla del SAT derivaba sin decir a dónde.
--   4. `reclamo_info_turnos` esperaba una URL desde la 020.
--   5. No teníamos los otros canales del municipio.
--
-- TODAS las actualizaciones van condicionadas al valor sembrado, como en la
-- 011: si el área ya lo editó desde el panel, esta migración no le pisa nada.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1 · Feriados 2026
--
-- `sla.ts` los usa para correr el vencimiento y `configSla()` los lee de acá.
-- La clave existe desde la 009 pero se sembró vacía, así que hasta hoy un
-- pedido tomado el jueves de Semana Santa vencía el lunes como si el municipio
-- hubiera trabajado el viernes.
--
-- LA LISTA VIENE DEL BOT DE AMBIENTE, CON DOS CORRECCIONES:
--
--   · Se QUITAN 2026-04-06 a 2026-04-10. La lista original los traía como
--     feriados y no lo son: Pascua 2026 cae el domingo 5 de abril, así que
--     Semana Santa termina el viernes 3. Son cinco días hábiles comunes, y
--     dárselos por feriados le agrega una semana al plazo de cada vecino.
--     PENDIENTE: preguntarle a Ambiente si no quisieron anotar un receso
--     municipal en esa semana. Si existe, se vuelven a cargar desde el panel.
--
--   · Se AGREGA 2026-09-24, Batalla de Tucumán. Es feriado provincial y la
--     lista original no lo tenía, así que el bot de ellos prometía retiros para
--     un día en que la ciudad no trabaja.
--
-- PENDIENTES DE CONFIRMAR contra el decreto del Poder Ejecutivo, que sale año a
-- año y todavía no verificamos:
--   · 2026-03-23 — figura como puente turístico. Los puentes no están en la
--     ley: los fija un decreto.
--   · 2026-11-20 — Soberanía Nacional cae viernes. Es feriado trasladable, así
--     que podría correrse al lunes 23.
--
-- Mientras tanto la lista es mejor que estar vacía, y se corrige desde
-- Reglas → Plazos sin deploy.
-- ---------------------------------------------------------------------------
update public.configuracion
   set valor = '[
         "2026-01-01",
         "2026-02-16",
         "2026-02-17",
         "2026-03-23",
         "2026-03-24",
         "2026-04-02",
         "2026-04-03",
         "2026-05-01",
         "2026-05-25",
         "2026-06-15",
         "2026-06-20",
         "2026-07-09",
         "2026-08-17",
         "2026-09-24",
         "2026-10-12",
         "2026-11-20",
         "2026-12-08",
         "2026-12-25"
       ]'::jsonb,
       descripcion = 'Feriados en formato YYYY-MM-DD que corren el vencimiento del plazo. Cargados para 2026: nacionales más la Batalla de Tucumán (24/9), que es provincial. PENDIENTE de verificar contra el decreto: 2026-03-23 (puente turístico) y 2026-11-20 (trasladable, podría correrse al lunes 23). HAY QUE RECARGARLOS CADA AÑO.'
 where clave = 'feriados'
   and valor = '[]'::jsonb;

-- ---------------------------------------------------------------------------
-- 2 · Zona Norte carga lunes, MIÉRCOLES y viernes
--
-- La 008 sembró Norte con «lunes, martes, viernes», tomándolo del Anexo de
-- Datos de la spec. El bot de Ambiente —que es el que viene funcionando contra
-- el operativo real— usa lunes, miércoles y viernes.
--
-- Lo que inclina la balanza no es cuál de los dos documentos gana, sino que con
-- «martes» el martes queda en las DOS zonas y el miércoles en ninguna. Con
-- miércoles el esquema alterna sin huecos y coincide exactamente con Zona Sur,
-- donde los dos documentos ya decían lo mismo (martes, jueves, sábado).
--
-- Se toma el dato del operativo. Queda anotado igual para que Ambiente lo
-- confirme: si la spec tenía razón, se revierte desde Reglas → Puntos y Zonas.
-- ---------------------------------------------------------------------------
update public.zonas_recoleccion
   set dias = array['lunes','miercoles','viernes'],
       observaciones = 'Los residuos se sacan a las 14:30 hs del día que corresponde, y sólo después de la confirmación del retiro. Días corregidos según el operativo real (la spec decía martes; con martes el miércoles quedaba sin zona).'
 where nombre = 'Zona Norte'
   and dias = array['lunes','martes','viernes'];

-- El texto de confirmación del retiro repite los días escritos a mano, así que
-- si no se corrige acá el vecino recibe un dato y el catálogo dice otro.
-- `replace` y no un texto nuevo: así no importa si la 011 ya lo reescribió con
-- marcadores, y cualquier otra edición del área se conserva.
update public.textos_bot
   set texto = replace(texto,
                       'Zona Norte: recolección Lun, Mar, Vie.',
                       'Zona Norte: recolección Lun, Mié, Vie.')
 where clave = 'retiro_confirmacion'
   and texto like '%Zona Norte: recolección Lun, Mar, Vie.%';

-- ---------------------------------------------------------------------------
-- 3 · La derivación al SAT dice a dónde llamar
--
-- La regla existe desde la 008 y cierra la conversación con «corresponde al
-- SAT». Es correcto y es inútil: el vecino queda con el problema y sin el
-- teléfono. El bot de Ambiente sí daba los datos, y son los oficiales.
--
-- El 0800 es lo que importa: atiende 24 hs, y las pérdidas de agua no esperan
-- al horario de oficina.
-- ---------------------------------------------------------------------------
update public.reglas_exclusion
   set respuesta = E'Te informamos que ese tipo de reclamo no corresponde a la competencia municipal. Corresponde al SAT (Aguas del Tucumán).\n\n📞 0800-444-1726 — línea gratuita, las 24 hs\n🌐 https://www.sat.com.ar'
 where nombre = 'Agua y cloacas (SAT)'
   and respuesta = 'Te informamos que ese tipo de reclamo no corresponde a la competencia municipal. Corresponde al SAT (Aguas del Tucumán).';

-- ---------------------------------------------------------------------------
-- 4 · El mapa de recorridos, que esperábamos desde la 020
--
-- `reclamo_info_turnos` se creó vacía a propósito porque Ambiente no nos había
-- pasado la URL, y `reclamoRecoleccion.ts` la lee con `tieneTexto()`: vacía, el
-- bot saltea el mensaje. El bot de ellos la tenía.
--
-- Va como segundo mensaje del diagnóstico: el vecino que reclama porque no pasó
-- el camión muchas veces está mirando el día equivocado, y con el mapa se
-- responde solo sin esperar las 72 hs.
-- ---------------------------------------------------------------------------
update public.textos_bot
   set texto = E'Mientras tanto podés confirmar qué día y en qué turno le toca a tu domicilio:\nhttps://smtendatos.gob.ar/mapa-interactivo-de-recoleccion-de-residuos-por-turno/',
       descripcion = 'Enlace al mapa interactivo de recolección por turno. Se envía como segundo mensaje del diagnóstico del reclamo. Sigue siendo opcional: vaciarlo desde el panel apaga el mensaje.'
 where clave = 'reclamo_info_turnos'
   and coalesce(texto, '') = '';

-- ---------------------------------------------------------------------------
-- 5 · Los otros canales del municipio
--
-- Dato nuevo: no lo teníamos en ninguna tabla. El bot de Ambiente cerraba todo
-- lo que no era suyo ofreciendo la App Ciudad Digital y el teléfono de Atención
-- Ciudadana.
--
-- Va como RESPUESTA FIJA y no como texto del bot por dos razones. Una: un
-- número de teléfono y una URL son exactamente el caso de «redacción que el
-- modelo no puede parafrasear», que es para lo que existe esta tabla. Dos: NO
-- toca la política de derivación que el área definió en la 026 —lo que no es de
-- Ambiente sigue yendo a Migue—; esto contesta al vecino que pregunta
-- puntualmente por esos canales.
--
-- `where not exists` en lugar de `on conflict`: `respuestas_fijas.nombre` no
-- tiene índice único, y no se lo agrego porque los operadores crean fijas desde
-- el resolver de «sin responder» y nada les impide repetir un nombre.
--
-- Prioridad 80: menor gana, y esto es informativo. Cualquier fija que el área
-- cargue con el default 50 se evalúa antes.
-- ---------------------------------------------------------------------------
insert into public.respuestas_fijas (nombre, disparadores, modo, respuesta, prioridad, notas)
select
  'Otros canales del municipio',
  array['ciudad digital','atencion ciudadana','app del municipio','app de la muni'],
  'contiene',
  E'Para trámites y reclamos de otras áreas del municipio tenés dos canales:\n\n📱 App Ciudad Digital\nhttps://ciudaddigital.smt.gob.ar/#/registro\n\n☎️ Atención Ciudadana\n381 223-0573',
  80,
  'Datos rescatados del bot propio de la Secretaría de Ambiente. No reemplaza la derivación a Migue: contesta al vecino que pregunta por estos canales en particular.'
where not exists (
  select 1 from public.respuestas_fijas where nombre = 'Otros canales del municipio'
);

-- >>>>>>>>>>>>>>>>>>>> 037_veredicto_de_foto_y_pedido_de_asesor.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 037 · Veredicto de foto y pedido de asesor
-- ===========================================================================
-- Dos capacidades nuevas del bot que el panel tiene que poder ver:
--
--   1. El bot ahora MIRA la foto del retiro y del reclamo con un modelo de
--      visión (`modelo_vision`) y deja el veredicto en el ticket. El panel lo
--      muestra junto a la foto y marca en la bandeja los casos donde la foto
--      no acompaña lo declarado. Si la foto claramente no corresponde, el bot
--      repregunta UNA vez; nunca bloquea el trámite, y cuando no puede evaluar
--      lo dice (`no_evaluada`) en lugar de mentir «valida».
--
--   2. El vecino puede pedir hablar con una persona. Hasta hoy ese pedido caía
--      al azar: «no tengo esa información», el menú, o —peor— derivado a Migue,
--      el bot general. Ahora genera una fila en `alertas_asesor` y el panel la
--      muestra hasta que alguien la atiende. No se le pide teléfono: la
--      respuesta le llega por el mismo chat, y cuando el bot migre a WhatsApp
--      el número va a venir solo con el mensaje.
--
-- Sin Realtime, a propósito: el proyecto ya decidió en worker/bucle.ts que un
-- websocket permanente es un modo de falla nuevo; el panel consulta cada
-- tanto, que para responder un pedido alcanza y sobra.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1 · El veredicto de la foto, en el ticket
--
-- En inglés como toda columna de `tickets` (regla de la 001: cada tabla es
-- internamente coherente con su idioma). Los VALORES en castellano: son datos
-- que el panel muestra, igual que `status`.
-- ---------------------------------------------------------------------------
alter table public.tickets
  add column if not exists photo_verdict  text,
  add column if not exists photo_category text,
  add column if not exists photo_detail   text;

-- Drop-first para poder ajustar la lista sin una migración de renombre.
-- NULL pasa cualquier CHECK, así que las filas viejas no necesitan `not valid`.
alter table public.tickets drop constraint if exists tickets_photo_verdict_valido;
alter table public.tickets
  add constraint tickets_photo_verdict_valido
    check (photo_verdict in ('valida','dudosa','no_corresponde','no_evaluada'));

alter table public.tickets drop constraint if exists tickets_photo_category_valida;
alter table public.tickets
  add constraint tickets_photo_category_valida
    check (photo_category in ('basural','volcadero','rnh','barrido','limpieza_cestos','otros'));

comment on column public.tickets.photo_verdict is
  'Lo escribe el BOT con service_role al mirar la foto con modelo_vision. '
  'valida = se ve lo que el vecino declaró. dudosa = no se puede confirmar. '
  'no_corresponde = la foto muestra otra cosa (el bot repreguntó una vez). '
  'no_evaluada = el bot intentó y no pudo (falló el proveedor o la visión está '
  'apagada). NULL = ticket sin foto o anterior a la 037. El panel NO lo edita: '
  'es la opinión del modelo, y corregirla a mano sería falsificar la evidencia.';

comment on column public.tickets.photo_category is
  'Qué vio el modelo en la foto (taxonomía del área: basural, volcadero, rnh, '
  'barrido, limpieza_cestos, otros). Lo escribe el bot con service_role.';

comment on column public.tickets.photo_detail is
  'Explicación corta del modelo, en castellano. Es lo que se interpola en '
  '{detalle} cuando el bot repregunta por la foto.';

-- ---------------------------------------------------------------------------
-- 2 · Pedidos de asesor
--
-- El teléfono queda como columna para el futuro WhatsApp (ahí el número viene
-- con el mensaje). En Telegram va null: decidimos no pedírselo al vecino.
-- La tabla contiene únicamente lo necesario para responder el pedido, y la
-- lee sólo el padrón, por RLS.
-- ---------------------------------------------------------------------------
create table if not exists public.alertas_asesor (
  id              uuid primary key default gen_random_uuid(),
  conversacion_id uuid references public.conversaciones(id) on delete set null,
  canal           text not null check (canal in ('telegram','whatsapp','web')),
  nombre_usuario  text,
  telefono        text,
  motivo          text,
  estado          text not null default 'pendiente'
                    check (estado in ('pendiente','atendida','descartada')),
  -- uuid SIN foreign key, como revisada_por (004) y creada_por (002): el
  -- nombre se resuelve con personal_nombres() y la fila no debe depender de
  -- que la cuenta siga existiendo en auth.users.
  atendida_por    uuid,
  atendida_en     timestamptz,
  notas           text,
  creado_en       timestamptz not null default now(),
  actualizado_en  timestamptz not null default now()
);

comment on table public.alertas_asesor is
  'Vecinos que pidieron hablar con una persona. Inserta el BOT con '
  'service_role; el panel las lee y las cierra vía atender_alerta().';

comment on column public.alertas_asesor.telefono is
  'Teléfono de contacto. En Telegram es null (el canal no lo da y no se pide); '
  'en WhatsApp va a venir con el mensaje. Sólo lo lee el padrón (RLS).';
comment on column public.alertas_asesor.motivo is
  'El mensaje del vecino que disparó el pedido, para dar contexto al responder.';

-- Sirve al badge (count de pendientes) y a la lista de trabajo.
create index if not exists alertas_asesor_pendientes_idx
  on public.alertas_asesor (creado_en desc) where estado = 'pendiente';

drop trigger if exists alertas_asesor_tocar on public.alertas_asesor;
create trigger alertas_asesor_tocar before update on public.alertas_asesor
  for each row execute function public.tocar_actualizado_en();

alter table public.alertas_asesor enable row level security;

-- Sólo LECTURA directa. La escritura va por atender_alerta(): una política de
-- UPDATE dejaría editar telefono y motivo —reescribir lo que dijo el vecino—
-- y no puede garantizar el invariante atendida_por/atendida_en.
drop policy if exists panel_lee on public.alertas_asesor;
create policy panel_lee on public.alertas_asesor
  for select to authenticated
  using (public.es_personal_panel());
-- SIN insert (inserta el bot con service_role, que saltea RLS) y SIN delete:
-- descartar es un estado, no un borrado.

-- ---------------------------------------------------------------------------
-- 3 · Cerrar una alerta, con quién y cuándo sellados adentro
--     (patrón de la 021: drop por firma + definer + guardia + revoke)
-- ---------------------------------------------------------------------------
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as firma
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'atender_alerta'
  loop
    execute format('drop function if exists %s cascade', r.firma);
  end loop;
end $$;

create function public.atender_alerta(
  p_alerta_id uuid,
  p_estado    text,
  p_notas     text default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
begin
  if not public.es_personal_panel() then
    raise exception 'no autorizado' using errcode = '42501';
  end if;
  if p_estado not in ('pendiente','atendida','descartada') then
    raise exception 'estado invalido: %', p_estado;
  end if;

  update public.alertas_asesor
     set estado       = p_estado,
         -- Reabrir limpia el sello; cerrar lo pone. Nunca lo elige el cliente.
         atendida_por = case when p_estado = 'pendiente' then null else auth.uid() end,
         atendida_en  = case when p_estado = 'pendiente' then null else now() end,
         notas        = coalesce(nullif(trim(coalesce(p_notas, '')), ''), notas)
   where id = p_alerta_id;

  if not found then raise exception 'no existe esa alerta'; end if;
end $$;

revoke all on function public.atender_alerta(uuid, text, text) from public, anon;
grant execute on function public.atender_alerta(uuid, text, text) to authenticated;

comment on function public.atender_alerta(uuid, text, text) is
  'Cierra o reabre una alerta de asesor. Sella atendida_por/atendida_en con '
  'auth.uid() y now(): dejárselo al cliente garantiza alertas atendidas sin '
  'fecha ni responsable.';

-- ---------------------------------------------------------------------------
-- 4 · Configuración y textos nuevos
-- ---------------------------------------------------------------------------
insert into public.configuracion (clave, valor, descripcion, categoria) values
  ('modelo_vision', '"anthropic/claude-haiku-4.5"'::jsonb,
   'Modelo de OpenRouter con visión que mira la foto del retiro y del reclamo '
   'y deja el veredicto en el ticket. Vaciarlo APAGA la evaluación sin deploy: '
   'los tickets quedan con photo_verdict en no_evaluada y el flujo sigue como '
   'antes. Corre sólo cuando llega una foto dentro del paso que la espera.',
   'ia')
on conflict (clave) do nothing;

-- Los textos: la confirmación del pedido de asesor y la repregunta de foto.
-- El pedido de asesor NO pide teléfono. Decisión del área: en Telegram no hay
-- a quién llamar desde afuera igual (el canal no da número), la respuesta le
-- llega al vecino por el mismo chat, y cuando el bot migre a WhatsApp el
-- número va a venir solo con el mensaje.
--
-- El formato de estas tuplas es parseado por catalogo.claves.test.ts: cada una
-- abre su propia línea con ('clave', — no lo cambies (ver 033).
insert into public.textos_bot (clave, texto, descripcion, opcional) values
  ('asesor_confirmacion',
   'Listo, ya le avisé al equipo de Ambiente: una persona va a ver tu pedido y te responden por acá en el horario de atención. Si mientras tanto necesitás otra cosa, escribime.',
   'Confirmación cuando el vecino pide hablar con una persona. La alerta queda en el panel; la respuesta del equipo llega por el mismo chat.',
   false),

  ('retiro_foto_no_corresponde',
   E'Mirá, en la foto no llego a ver residuos: {detalle}.\n\n¿Podés mandar otra donde se vea lo que hay que retirar? Si es la única que tenés, mandámela de nuevo y sigo igual.',
   'Retiro: repregunta única cuando el modelo de visión dice que la foto no corresponde. {detalle} se reemplaza por la explicación del modelo. VACIARLO apaga la repregunta: el bot acepta la foto y sólo marca el ticket.',
   true)
on conflict (clave) do nothing;

-- Limpieza por si se aplicó la versión anterior de ESTA misma migración, que
-- sembraba un flujo de pedir teléfono con tres textos más y una confirmación
-- con {telefono}. Los delete y el update van condicionados al texto EXACTO
-- sembrado: si el área ya escribió algo propio en esas claves, no se toca.
delete from public.textos_bot
 where clave in ('asesor_pedir_telefono', 'asesor_reintento_telefono', 'asesor_sin_telefono')
   and texto in (
     E'Dale, le aviso al equipo de Ambiente para que se contacten con vos.\n\n¿Me dejás un teléfono para que te llamen? Escribilo con característica, por ejemplo 381 5123456. Si preferís no darlo, decime «no» y paso el pedido igual.',
     'No llegué a encontrar un teléfono en tu mensaje. ¿Me lo escribís con característica? Por ejemplo: 381 5123456. Si preferís no darlo, decime «no» y paso el pedido igual.',
     'Listo, ya avisé al equipo igual. Como no tengo un teléfono tuyo, la respuesta te va a llegar por acá. Si mientras tanto necesitás otra cosa de Ambiente, escribime.'
   );

update public.textos_bot
   set texto = 'Listo, ya le avisé al equipo de Ambiente: una persona va a ver tu pedido y te responden por acá en el horario de atención. Si mientras tanto necesitás otra cosa, escribime.',
       descripcion = 'Confirmación cuando el vecino pide hablar con una persona. La alerta queda en el panel; la respuesta del equipo llega por el mismo chat.'
 where clave = 'asesor_confirmacion'
   and texto = 'Listo, ya avisé al equipo. Te van a contactar al {telefono} en el horario de atención. Si mientras tanto necesitás otra cosa de Ambiente, escribime.';

-- ---------------------------------------------------------------------------
-- 5 · Mejor pluma, sólo si nadie la eligió ya
--     (condición sobre el valor sembrado, como la 009, la 011 y la 036)
-- ---------------------------------------------------------------------------
update public.configuracion
   set valor = '"anthropic/claude-sonnet-5"'::jsonb,
       descripcion = 'Modelo de OpenRouter para redactar la respuesta final. '
         'claude-sonnet-5 redacta mejor el rioplatense; con el corpus actual '
         'sigue costando centavos por respuesta. Alternativa más barata: '
         'anthropic/claude-haiku-4.5. Verificado contra el catálogo real de '
         'OpenRouter.'
 where clave = 'modelo_respuesta'
   and valor = '"anthropic/claude-haiku-4.5"'::jsonb;

update public.configuracion
   set valor = to_jsonb(
     '- Español rioplatense, voseo. Cordial y directo, como quien atiende bien un mostrador.' || chr(10) ||
     '- Breve: dos o tres frases salvo que la pregunta pida un listado.' || chr(10) ||
     '- Dá el dato primero. Si hace falta aclarar algo, después.' || chr(10) ||
     '- Nada de muletillas de asistente («¡Claro!», «¡Por supuesto!», «¡Excelente pregunta!»): arrancá por la respuesta.' || chr(10) ||
     '- Si la respuesta es un no, decilo sin vueltas y ofrecé la alternativa que haya en el contexto.' || chr(10) ||
     '- No cites números de fragmento ni nombres de archivo: al vecino no le sirven.' || chr(10) ||
     '- Si el contexto tiene direcciones u horarios, transcribilos exactos.')
 where clave = 'estilo_respuesta'
   -- El texto EXACTO que sembró la 032, byte a byte. Si el área ya lo editó
   -- desde el panel, esta migración no le pisa la redacción.
   and valor = to_jsonb('- Español rioplatense, voseo. Tratamiento cordial y directo.' || chr(10) ||
    '- Breve: dos o tres frases salvo que la pregunta pida un listado.' || chr(10) ||
    '- Dá el dato primero. Si hace falta aclarar algo, después.' || chr(10) ||
    '- No cites números de fragmento ni nombres de archivo: al vecino no le sirven.' || chr(10) ||
    '- Si el contexto tiene direcciones u horarios, transcribilos exactos.');

-- >>>>>>>>>>>>>>>>>>>> 038_la_presentacion_y_otra_consulta.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 038 · La presentación, y «Otra consulta» que no preguntaba nada
-- ===========================================================================
-- Las dos salen de leer una conversación real de arranque, que era ésta:
--
--   Migue  Hola, soy Migue Ambiente 🌱 de la Municipalidad de San Miguel de
--          Tucumán.
--          Puedo ayudarte con retiro de residuos especiales, reclamos de
--          recolección, programas ambientales y Puntos Verdes.
--          Contame qué necesitás.
--   Migue  Decime con qué necesitás que te ayude.
--          [Retirar escombros, poda o muebles]
--          [El camión no pasó]
--          [Reciclables y SEPARÁ]
--          [Taller o charla para una institución (EDUCÁ)]
--          [Mural o intervención en un espacio (TRANSFORMÁ)]
--          [Otra consulta]
--   Vecino (toca «Otra consulta»)
--   Migue  No tengo esa información con la certeza suficiente para
--          respondértela. Ya la registré para que el equipo de Ambiente la
--          revise.
--
-- 1 · LA PRESENTACIÓN DICE TRES VECES LO MISMO. La bienvenida enumera en prosa
--     las cuatro cosas que Migue hace, y abajo las mismas cosas vuelven como
--     seis opciones; y encima se le pregunta dos veces qué necesita («Contame
--     qué necesitás» y «Decime con qué necesitás que te ayude»). Enumerar en
--     prosa tenía sentido cuando el menú era un texto numerado; desde la 020 el
--     menú se manda con opciones de verdad, así que la prosa quedó de más.
--
--     Se resuelve repartiendo: la bienvenida PRESENTA (una línea) y el menú
--     PREGUNTA (una vez), avisando además que puede escribir directamente —lo
--     que decía el texto de la 008 y se perdió al quitarle la lista numerada—.
--     Las etiquetas se acortaron en `opciones.ts`, que es donde viven porque
--     tienen que corresponderse con los ids de intención.
--
-- 2 · «OTRA CONSULTA» CONTESTABA UNA DISCULPA. El toque del botón deja el id
--     interno como texto del mensaje, así que el bot buscaba en el corpus la
--     frase «consulta_libre», no encontraba nada y se disculpaba — sin que el
--     vecino hubiera preguntado nada todavía. Además pagaba una llamada al
--     modelo y dejaba una fila en `sin_respuesta` con la pregunta
--     «consulta_libre»: el área veía como hueco de conocimiento algo que ningún
--     vecino preguntó nunca.
--
--     El arreglo del camino está en `orquestador.ts` (corta antes de la cadena
--     de conocimiento e invita a escribir). Acá va el texto de esa invitación,
--     que es lo que lee el vecino y por lo tanto tiene que poder editarse sin
--     un deploy.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1 · El texto nuevo: la invitación a escribir la consulta
--
-- OBLIGATORIO (opcional = false) y por una razón concreta: el bot corta el
-- camino de la cadena de conocimiento y este mensaje es lo ÚNICO que manda en
-- ese turno. Vaciarlo dejaría al vecino sin respuesta después de tocar un botón.
-- Los ejemplos que enumera son los que la bienvenida dejó de enumerar: acá
-- sirven —le dicen qué clase de cosa puede preguntar— y allá sobraban.
--
-- El formato de estas tuplas lo parsea catalogo.claves.test.ts: cada una abre
-- su propia línea con ('clave', — no lo cambies (ver 033).
-- ---------------------------------------------------------------------------
insert into public.textos_bot (clave, texto, descripcion, opcional) values
  ('consulta_invitacion',
   'Dale, escribime tu consulta y te busco la información. Puede ser sobre horarios de recolección, Puntos Verdes, reciclado o cualquier otro tema de Ambiente.',
   'Cuando el vecino elige «Otra consulta» en el menú todavía no preguntó nada: esto lo invita a escribir y el bot espera. La respuesta se la da recién con el mensaje siguiente.',
   false)
on conflict (clave) do nothing;

-- ---------------------------------------------------------------------------
-- 2 · La bienvenida PRESENTA y el menú PREGUNTA
--
-- Los dos updates van condicionados al texto EXACTO que sembró la migración que
-- los puso —la 008 y la 020—, byte a byte. Es la regla de la 009, la 011, la
-- 036 y la 037: si el área ya reescribió el mensaje desde el panel, esta
-- migración no le pisa la redacción.
-- ---------------------------------------------------------------------------
update public.textos_bot
   set texto = E'Hola, soy Migue Ambiente \U0001F331, de la Municipalidad de San Miguel de Tucumán.',
       descripcion = 'Primer mensaje, y sólo la presentación: el menú va detrás y es el que pregunta. Enumerar acá lo que Migue hace repetía las opciones que el vecino ve abajo.'
 where clave = 'bienvenida'
   and texto = E'Hola, soy Migue Ambiente \U0001F331 de la Municipalidad de San Miguel de Tucumán.\n\nPuedo ayudarte con retiro de residuos especiales, reclamos de recolección, programas ambientales y Puntos Verdes.\n\nContame qué necesitás.';

-- `menu_principal` es la excepción a la comparación byte a byte, y la razón es
-- la que hizo falta esta migración: en producción la fila decía
--
--   «Decime con qué necesitás que te ayudeeeee»
--
-- Cinco «e» y sin el punto final — una tecla repetida al editarla desde el
-- panel, guardada tal cual. La comparación exacta contra el texto de la 020 no
-- la reconocía, así que la guarda «no le pises la redacción al área» protegía
-- justamente el typo que se venía a corregir, y en silencio: el update no
-- coincidía y la migración terminaba bien.
--
-- Por eso acá se compara con una expresión regular anclada que admite la «e»
-- repetida y el punto opcional. Sigue siendo estrecha —tiene que ser ESA frase
-- de punta a punta— así que un texto que el área haya reescrito de verdad no
-- entra. Verificado contra el valor real de producción antes de escribirla.
update public.textos_bot
   set texto = '¿Con qué necesitás que te ayude? Elegí una de estas opciones, o escribime directamente lo que necesitás.',
       descripcion = 'Acompaña al menú de opciones. Es la ÚNICA pregunta de la presentación, y avisa que también puede escribir sin elegir nada. Las opciones no salen de acá: viven en el código porque cada una es una intención del router.'
 where clave = 'menu_principal'
   and texto ~ '^Decime con qué necesitás que te ayude+\.?$';

-- >>>>>>>>>>>>>>>>>>>> 039_a_quien_avisarle_cuando_piden_asesor.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 039 · A quién avisarle cuando un vecino pide hablar con una persona
-- ===========================================================================
-- Hoy, cuando alguien pide un asesor, el bot registra el pedido en
-- `alertas_asesor` y le contesta que ya avisó. Pero no avisa a nadie: el único
-- aviso que existe es el contador de la barra del panel, y ése sólo sirve si
-- alguien ya lo tiene abierto. El vecino se va con una promesa y del otro lado
-- puede no haber nadie mirando.
--
-- Esta migración siembra a QUIÉN hay que avisarle, y nada más. El envío todavía
-- no existe, y no por falta de código: para escribirle a alguien que no le
-- escribió primero al bot, la Cloud API de WhatsApp exige el alta con Meta y
-- una plantilla aprobada por ellos, y el canal arranca apagado mientras falten
-- las cuatro credenciales. Sembrar la clave ahora deja que el área cargue los
-- números cuando los tenga decididos —que es un trámite de ellos, no nuestro— y
-- que el día del alta el aviso empiece a salir sin volver a tocar la base.
--
-- Por eso el panel la muestra MARCADA como no conectada, con la columna que ya
-- existe para eso. Un campo que se guarda y no hace nada, sin decirlo, es peor
-- que no tenerlo: alguien carga su número, se queda tranquilo, y el pedido
-- sigue esperando a que alguien abra el panel.
--
-- NACE VACÍA a propósito. No se siembra ningún número: cuáles son, y si sus
-- dueños aceptan recibir avisos ahí, es una decisión del área — y la política de
-- mensajería de Meta además exige ese consentimiento documentado.
--
-- El formato que se guarda son los DÍGITOS en formato internacional
-- (5493812067777), que es lo que pide la API para mandar. El área los escribe
-- como los tiene en la agenda y el panel los normaliza al guardar, con el mismo
-- parseo que ya usa `enlace_migue`: ahí están resueltas las tres trampas del
-- formato argentino —el 9 que no se marca, el 15 que no va, el 0 de larga
-- distancia—.
-- ===========================================================================

insert into public.configuracion (clave, valor, descripcion, categoria) values
  ('asesor_avisar_a', '[]'::jsonb,
   'Telefonos del area a los que avisarle cuando un vecino pide hablar con una '
   'persona, en formato internacional (5493812067777). Los carga el panel en '
   'Reglas, uno por linea, y los normaliza al guardar. Vacio significa no '
   'avisarle a nadie: el pedido queda igual en «Pedidos de asesor», que es '
   'donde vive de verdad. TODAVIA NO SALE NINGUN AVISO: falta el alta de '
   'WhatsApp con Meta y una plantilla aprobada por ellos.',
   'negocio')
on conflict (clave) do nothing;

-- >>>>>>>>>>>>>>>>>>>> 040_la_encuesta_de_cierre_no_veia_los_tramites.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 040 · La encuesta de cierre no le llegaba a quien hizo un trámite
-- ===========================================================================
-- `conversaciones_para_encuestar` (031) exige que en la charla haya habido «una
-- respuesta de verdad» antes de preguntar si sirvió. La idea es buena: a quien
-- dijo «hola» y se fue no hay nada que preguntarle.
--
-- Pero «de verdad» se definió como una respuesta de la cadena de conocimiento:
--
--     origen_respuesta in ('faq','documentos','respuesta_fija','exclusion')
--
-- y ahí falta `flujo`, que es TODO lo que el bot dice durante un trámite:
-- pedir la foto, pedir la dirección, confirmar el pedido con su fecha. O sea
-- que el vecino que completó un retiro —la interacción que más nos interesa
-- medir— nunca recibía la encuesta. Sólo la recibía quien hizo una consulta.
--
-- Medido en producción el 2026-09-25, sobre los salientes de toda la base:
--
--     flujo 31 · null 14 · fallback 3 · exclusion 2 · respuesta_fija 2
--
-- Las cuatro conversaciones de prueba de ese día, todas de trámite, daban cero
-- en la función aunque cumplían las otras cuatro condiciones: abiertas, sin
-- encuesta enviada, en silencio hacía quince minutos y sin voto previo. En un
-- mes la encuesta había salido dos veces, las dos en charlas de consulta.
--
-- LO QUE NO SE AGREGA, Y ES A PROPÓSITO
--
-- `fallback` —el «no tengo esa información con la certeza suficiente»— sigue
-- afuera. Preguntarle «¿pudiste resolver lo que necesitabas?» a alguien a quien
-- se le acaba de admitir que no se sabía es sal en la herida, y el voto no
-- agregaría nada: esa falla ya quedó registrada en `sin_respuesta`. Es el mismo
-- criterio que usa el orquestador para no ofrecer los pulgares tras un
-- `sin_respuesta`.
--
-- `null` tampoco: son los salientes sin traza, como el menú.
-- ===========================================================================

create or replace function public.conversaciones_para_encuestar(
  p_minutos int,
  p_limite  int default 20
)
returns table (
  id               uuid,
  canal            text,
  canal_usuario_id text
)
language sql
security definer
set search_path = public
as $$
  select c.id, c.canal, c.canal_usuario_id
    from public.conversaciones c
   where c.estado = 'abierta'
     and c.encuesta_enviada_en is null
     -- Silencio suficiente.
     and c.ultima_actividad_en < now() - make_interval(mins => p_minutos)
     -- Y no tanto silencio como para que preguntar sea raro. Sin este techo, al
     -- activar la función el bot le escribiría de golpe a todos los vecinos que
     -- pasaron alguna vez, meses después.
     and c.ultima_actividad_en > now() - interval '24 hours'
     -- Hubo algo que valorar: una respuesta de la cadena de conocimiento, una
     -- derivación, o un TRÁMITE. Lo último faltaba y es lo que más se usa.
     and exists (
       select 1 from public.mensajes m
        where m.conversacion_id = c.id
          and m.direccion = 'saliente'
          and m.origen_respuesta in ('faq','documentos','respuesta_fija','exclusion','flujo')
     )
     -- Y todavía no votó nada en esta charla.
     and not exists (
       select 1 from public.valoraciones v where v.conversacion_id = c.id
     )
   order by c.ultima_actividad_en
   limit p_limite;
$$;

comment on function public.conversaciones_para_encuestar(int, int) is
  'Conversaciones en silencio que merecen la encuesta de cierre. Las cinco condiciones estan comentadas en el cuerpo. Un tramite (origen flujo) cuenta como respuesta valorable; un fallback no.';

-- `create or replace` conserva los permisos, pero se repite para que la
-- migracion sea legible sola: esta funcion no la ejecuta nadie desde el
-- navegador, sólo el bot con la service_role.
revoke all on function public.conversaciones_para_encuestar(int, int) from public, anon, authenticated;

-- >>>>>>>>>>>>>>>>>>>> 041_la_encuesta_interrumpia_el_tramite.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 041 · La encuesta de cierre interrumpia al vecino en medio del tramite
-- ===========================================================================
-- El 14 de diciembre de 2026, con tres vecinos probando el bot en la misma
-- manana, la encuesta de cierre fallo de dos maneras distintas. Las dos se ven
-- en `mensajes` y las dos vienen de aca.
--
-- CASO 1 · Daniel estaba pidiendo un retiro no habitual. Migue le dijo que en
-- la foto no veia residuos y le pidio otra, a las 12:09:13. A las 12:10:20
-- --sesenta y siete segundos despues-- le llego «¿Pudiste resolver lo que
-- necesitabas?». Estaba buscando la segunda foto. La mando a las 12:10:52 y el
-- tramite termino bien, con ticket, a las 12:11:31 -- y ahi le llego la
-- SEGUNDA pregunta, «¿Te resultó fácil hacer el pedido?». Dos encuestas en
-- setenta y un segundos, una de ellas arriba de un tramite en curso.
--
-- CASO 2 · «F B» escribio /start, vio el menu, y ochenta y siete segundos
-- despues recibio la encuesta sin haber hecho nada todavia.
--
-- Hay dos causas, y se arreglan las dos.
--
-- ---------------------------------------------------------------------------
-- CAUSA A · `encuesta_final_minutos` valia 1
-- ---------------------------------------------------------------------------
-- La 031 la sembro en 1 y nadie la movio nunca: no fue una decision del area,
-- fue el valor con el que nacio. La ficha del panel ya advertia exactamente
-- esto --«Muy bajo molesta: alguien que tarda dos minutos en escribir la
-- direccion no termino la charla y va a recibir la pregunta en el medio»--
-- asi que la advertencia estaba escrita antes de que pasara. Pasa a 20.
--
-- El reloj cuenta desde `ultima_actividad_en`, que tambien mueven los mensajes
-- del propio bot. Con un minuto, Migue se interrumpia a si mismo: preguntaba
-- algo y encuestaba antes de que al vecino le diera el tiempo de contestar.
--
-- ---------------------------------------------------------------------------
-- CAUSA B · «hubo un flujo» no es lo mismo que «hay algo que preguntar»
-- ---------------------------------------------------------------------------
-- La 040 agrego `flujo` a la lista de origenes que cuentan como «hubo algo que
-- valorar», para que un tramite no quedara sin encuesta. La intencion era
-- buena y el proxy estaba mal, por dos lados a la vez:
--
--   · Por arriba: un tramite COMPLETADO ya tiene su propia encuesta. El
--     orquestador manda `seguimiento_tras_tramite` --«¿Te resultó fácil hacer
--     el pedido?»-- justo cuando se crea el ticket, que es el momento en que
--     la pregunta tiene sentido. La de cierre encima de esa es repetir.
--
--   · Por abajo: el SALUDO tambien es `origen = 'flujo'`. El menu de
--     bienvenida alcanzaba para que la charla calificara. Por eso «F B»
--     recibio la pregunta sin haber pedido nada. La 031 prometia, y el panel
--     todavia promete, que a quien solo saluda no se le pregunta nada: desde
--     la 040 eso era falso.
--
-- La senal correcta no es «hubo un flujo». Es «quedo PARADA en un flujo y se
-- fue»: `flujo_activo is not null`. Eso es exactamente un tramite abandonado a
-- la mitad, que es el unico caso de flujo donde «¿pudiste resolver?» aporta
-- algo que no sepamos. Un tramite terminado deja `flujo_activo` en null --lo
-- limpia el orquestador-- y queda afuera solo. Un saludo nunca lo prende.
--
-- Que esto siga valiendo depende de que cancelar y completar sigan limpiando
-- `flujo_activo`. Hoy lo hacen los dos, en `actualizarFlujo(id, null, null)`.
-- ===========================================================================

create or replace function public.conversaciones_para_encuestar(
  p_minutos int,
  p_limite  int default 20
)
returns table (
  id               uuid,
  canal            text,
  canal_usuario_id text
)
language sql
security definer
set search_path = public
as $$
  select c.id, c.canal, c.canal_usuario_id
    from public.conversaciones c
   where c.estado = 'abierta'
     and c.encuesta_enviada_en is null
     -- Silencio suficiente.
     and c.ultima_actividad_en < now() - make_interval(mins => p_minutos)
     -- Y no tanto silencio como para que preguntar sea raro. Sin este techo, al
     -- activar la funcion el bot le escribiria de golpe a todos los vecinos que
     -- pasaron alguna vez, meses despues.
     and c.ultima_actividad_en > now() - interval '24 hours'
     -- Hubo algo que preguntar. Dos formas, y ninguna es el saludo:
     and (
       -- Una respuesta de la cadena de conocimiento, o una derivacion.
       exists (
         select 1 from public.mensajes m
          where m.conversacion_id = c.id
            and m.direccion = 'saliente'
            and m.origen_respuesta in ('faq','documentos','respuesta_fija','exclusion')
       )
       -- O un tramite que quedo a la mitad: sigue parada en un paso y no
       -- volvio. Un tramite completado NO entra: ya recibio
       -- `seguimiento_tras_tramite` al crearse el ticket.
       or c.flujo_activo is not null
     )
     -- Y todavia no voto nada en esta charla.
     and not exists (
       select 1 from public.valoraciones v where v.conversacion_id = c.id
     )
   order by c.ultima_actividad_en
   limit p_limite;
$$;

comment on function public.conversaciones_para_encuestar(int, int) is
  'Conversaciones en silencio que merecen la encuesta de cierre. Entra quien recibio una respuesta de conocimiento o una derivacion, y quien quedo parado a la mitad de un tramite. NO entra el que solo saludo, el que recibio un fallback, ni el que COMPLETO un tramite: ese ya recibio seguimiento_tras_tramite.';

-- `create or replace` conserva los permisos, pero se repite para que la
-- funcion no dependa de que la 031 se haya aplicado antes en este entorno.
revoke all on function public.conversaciones_para_encuestar(int, int) from public, anon, authenticated;
grant execute on function public.conversaciones_para_encuestar(int, int) to service_role;

-- ---------------------------------------------------------------------------
-- El minuto que nadie eligio
-- ---------------------------------------------------------------------------
-- Se pisa sin condicion a proposito: 1 no fue una eleccion del area, fue el
-- valor sembrado por la 031. Si manana el area quiere otro numero, lo cambia
-- desde Reglas y ninguna migracion se lo vuelve a tocar.
update public.configuracion
   set valor = '20'::jsonb
 where clave = 'encuesta_final_minutos';

-- >>>>>>>>>>>>>>>>>>>> 042_el_chat_web.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 042 · WhatsApp y Telegram invitan al chat web
-- ===========================================================================
-- Desde ahora Migue puede atender en una página propia, con el aspecto de un
-- chat de WhatsApp. WhatsApp y Telegram quedan como puerta de entrada: a lo que
-- el vecino escriba ahí se le contesta con un botón que abre esa página.
--
-- NO HACE FALTA TOCAR NINGÚN CHECK. `conversaciones.canal` y
-- `alertas_asesor.canal` admiten 'web' desde la 004 y la 037: el canal estaba
-- previsto y lo que faltaba era construirlo.
--
-- Lo único que se siembra es el texto que acompaña al botón, para que el área
-- lo pueda redactar desde el panel como todos los demás. El enlace NO va en el
-- texto —viaja adentro del botón y es distinto para cada vecino— así que esta
-- clave no admite marcadores.
--
-- Aplicar esto no cambia nada solo: cada canal invita recién cuando figura en la
-- CHAT_INVITAR_DESDE del bot. Mientras tanto sigue conversando como hasta ahora.
--
-- Idempotente: `do nothing` no pisa una redacción que el área haya editado.
-- ===========================================================================

-- La forma de la tupla importa: la parsea `catalogo.claves.test.ts`. Ver la 033.
insert into public.textos_bot (clave, texto, descripcion, opcional) values
  ('invitacion_al_chat',
   E'¡Hola! Soy Migue Ambiente \U0001F331\n\nTe atiendo en nuestro chat web: ahí podés hacer consultas, pedir un retiro o avisar que no pasó el camión.\n\nTocá el botón y empezamos.',
   'Lo que Migue contesta en WhatsApp y en Telegram cuando ese canal invita al chat web. Debajo va el botón «Abrir el chat» con el enlace: no hace falta escribirlo acá.',
   false)
on conflict (clave) do nothing;

-- >>>>>>>>>>>>>>>>>>>> 043_basurales_y_ubicacion_de_maps.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 043 · Basurales y volcaderos, y la ubicación de Google Maps
-- ===========================================================================
-- Lo que pidió el área en diciembre de 2026, después de probar el chat:
--
--   1. «No estaría la opción de volcadero o basural». Un vecino que avisaba de
--      un basural en una esquina terminaba registrado como «no pasó el
--      camión», y uno que pedía «que limpien un volcadero» recibía «no tengo
--      esa información». Ahora es un trámite propio: el ticket sale como
--      «Basural o Volcadero».
--
--   2. «Hay personas que viven en lugares que las calles no tienen nombre y
--      altura; lo que se le suele pedir es la ubicación de Google Maps». La
--      spec había descartado el GPS («el usuario debe escribirla»); el bot
--      repetía «necesito la dirección exacta» tres veces y abandonaba. Ahora
--      toma la ubicación compartida, un enlace de Maps, una esquina, o una
--      referencia («barrio tal, frente a la escuela»). Si aun así no se puede,
--      registra el pedido igual y le avisa a una persona del equipo.
--
-- NO HACE FALTA TOCAR NINGÚN CHECK. `tickets.ticket_type` es texto libre (tabla
-- heredada) y `mensajes.media_tipo` admite 'ubicacion' desde la 004.
--
-- Todos los textos tienen respaldo en el código: si esta migración llega
-- después que el bot, el vecino no ve «[falta texto: …]». Sembrarlos es lo que
-- los hace editables desde Conocimiento.
--
-- Idempotente: `do nothing` no pisa una redacción del área, y los dos
-- `update` sólo tocan el texto si sigue siendo el sembrado en la 008.
-- ===========================================================================

-- La forma de la tupla importa: la parsea `catalogo.claves.test.ts`. Ver la 033.
insert into public.textos_bot (clave, texto, descripcion, opcional) values
  ('basural_pedir_ubicacion',
   'Para que una cuadrilla lo encuentre necesito saber dónde está: una esquina (por ejemplo, 9 de Julio y Matheu), calle y altura, o la ubicación de Google Maps. Si tenés una foto del lugar, mandala también.',
   'Aviso de basural o volcadero: lo primero que pregunta, si el vecino todavía no dijo dónde es.',
   false),
  ('basural_pedir_foto',
   '¿Tenés una foto del lugar? Ayuda al equipo a saber qué hace falta para limpiarlo. Si no tenés, escribí «sin foto» y lo registro igual.',
   'Aviso de basural o volcadero: pide una foto cuando ya sabe dónde es. Si lo dejan VACÍO, no pide foto y registra el aviso apenas sabe el lugar.',
   true),
  ('basural_confirmacion',
   '✅ Listo, registré el aviso del basural en {direccion}. El equipo de Ambiente lo va a revisar para programar la limpieza.',
   'Aviso de basural o volcadero: la confirmación. Acepta {direccion}, {plazo}, {vencimiento} y {empresa}. A propósito no promete fecha: la limpieza de un basural no tiene el plazo de la recolección.',
   false),
  ('ubicacion_sin_direccion',
   'No hay problema. Mandame la ubicación del lugar: {como} Si no podés, contame cómo llegar: el barrio y algo que esté cerca, como una escuela, una plaza o un negocio.',
   'Cuando el vecino dice que su calle no tiene nombre o número, o pregunta si puede mandar la ubicación. {como} se reemplaza por las instrucciones del canal (en el chat web, el botón 📍; en WhatsApp y Telegram, el clip). Vale para todos los trámites que piden un lugar.',
   false),
  ('ubicacion_sin_salida',
   'No te preocupes: registré tu pedido y le avisé a una persona del equipo de Ambiente para que te ayude a ubicar el lugar. Te responden por este chat en el horario de atención.',
   'Si después de varios intentos no se pudo saber el lugar: el pedido queda registrado sin dirección y se crea una alerta en Alertas con lo que el vecino fue diciendo.',
   false),
  ('reclamo_foto_parece_basural',
   'En la foto veo {detalle}. Eso parece un basural o volcadero, y no la basura de tu casa sin retirar. ¿Qué querés reportar?',
   'Reclamo por recolección: si la foto muestra un volcadero, pregunta con dos botones si es un basural o si de verdad no pasó el camión. {detalle} es lo que vio el modelo de visión. Si lo dejan VACÍO, no pregunta y sigue como reclamo.',
   true)
on conflict (clave) do nothing;

-- Los dos pedidos de dirección del principio ahora avisan que se puede mandar
-- la ubicación: es justo ahí donde el vecino sin calle se traba. Sólo si el
-- área no los cambió desde la 008.
update public.textos_bot
   set texto = E'Para verificar el recorrido del camión necesito tres cosas:\n\n- Tu dirección exacta (si tu calle no tiene nombre ni número, mandame la ubicación de Google Maps)\n- Una foto de la basura no recolectada (opcional, pero ayuda)\n- ¿Desde cuándo no pasa el servicio?'
 where clave = 'reclamo_diagnostico'
   and texto = E'Para verificar el recorrido del camión necesito tres cosas:\n\n- Tu dirección exacta\n- Una foto de la basura no recolectada (opcional, pero ayuda)\n- ¿Desde cuándo no pasa el servicio?';

update public.textos_bot
   set texto = 'Indicame la Dirección Exacta (Calle y Número) y entre qué calles se encuentra. Si tu calle no tiene nombre ni número, mandame la ubicación de Google Maps.'
 where clave = 'retiro_pedir_direccion'
   and texto = 'Indicame la Dirección Exacta (Calle y Número) y entre qué calles se encuentra.';

-- >>>>>>>>>>>>>>>>>>>> 044_el_registro_no_se_reescribe.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 044 · El registro de lo que pasó no se reescribe
-- ===========================================================================
-- SALIÓ DE LA AUDITORÍA de diciembre de 2026 (docs/auditoria/2026-12-base-y-rls.md,
-- hallazgo M1), probado contra una base de Supabase y no deducido.
--
-- La 017 le dio `UPDATE` sobre TODAS las columnas a cualquiera del padrón
-- —operadores incluidos— en las cinco tablas con datos de vecinos. Un operador
-- podía:
--
--   · reescribir el texto de lo que dijo un vecino o de lo que le contestó el bot;
--   · cambiar la dirección de un ticket;
--   · cambiar el veredicto del modelo sobre la foto, que `registros.ts` describe
--     así: «corregirlo a mano sería falsificar la evidencia».
--
-- Esas tablas ya estaban protegidas contra el BORRADO porque son el respaldo
-- documental de un reclamo municipal. Faltaba protegerlas contra la reescritura,
-- que es peor: un borrado se nota, una edición no.
--
-- LO QUE EL PANEL NECESITA, verificado en `platform/panel/src`, y nada más:
--
--   tickets            status, resolved_at   (cambiar el estado de un caso)
--                      notes                 (las notas internas del equipo)
--   program_requests   status, resolved_at
--   sin_respuesta      nada directo: la descarta y la resuelve con funciones
--                      SECURITY DEFINER (021), que corren como dueño
--   mensajes           nada
--   conversaciones     nada
--
-- El bot y el worker no se enteran: usan `service_role`, que tiene sus propios
-- permisos y no pasa por estas políticas.
--
-- DOS CAPAS, a propósito. En `mensajes`, `conversaciones` y `sin_respuesta` se
-- quita la política Y el privilegio: si algún día alguien vuelve a crear una
-- política de UPDATE por costumbre, el privilegio sigue cerrado. En `tickets` y
-- `program_requests` la política queda —sigue exigiendo estar en el padrón— y lo
-- que se limita son las columnas, que RLS no sabe limitar.
--
-- Idempotente: `drop policy if exists`, y el `revoke` de tabla se lleva también
-- los permisos por columna antes de volver a darlos (así lo define Postgres),
-- así que correrla dos veces deja exactamente lo mismo.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1 · La bitácora: nadie la edita desde el panel
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['mensajes', 'conversaciones', 'sin_respuesta']
  loop
    execute format('drop policy if exists panel_actualiza on public.%I', t);
    execute format('revoke update on public.%I from authenticated, anon', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 2 · Los pedidos: sólo lo que el equipo gestiona
-- ---------------------------------------------------------------------------
revoke update on public.tickets from authenticated, anon;
grant update (status, resolved_at, notes) on public.tickets to authenticated;

revoke update on public.program_requests from authenticated, anon;
grant update (status, resolved_at) on public.program_requests to authenticated;

comment on policy panel_actualiza on public.tickets is
  'Exige estar en el padron. Las columnas que se pueden cambiar las limita el GRANT de la 044: status, resolved_at y notes. El resto es el registro del pedido y no se edita.';

comment on policy panel_actualiza on public.program_requests is
  'Exige estar en el padron. Las columnas que se pueden cambiar las limita el GRANT de la 044: status y resolved_at.';

-- >>>>>>>>>>>>>>>>>>>> 045_reglas_del_bot_del_area_y_zonas.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 045 · Las reglas del bot de WhatsApp del área, y la zona de cada pedido
-- ===========================================================================
-- En diciembre de 2026 el área mandó dos documentos: las reglas con las que
-- respondía su bot de WhatsApp anterior, y una lista de lo que Migue todavía no
-- cubría. También ofreció «los mapas para que el bot detecte zona norte o zona
-- sur», con el enlace a su mapa de zonas de recolección. Esta migración guarda
-- lo que el código nuevo necesita en la base:
--
--   1. LA ZONA DE UN PUNTO. `zonas_recoleccion.poligono` guarda la forma de cada
--      zona en GeoJSON (en grados, WGS84). Con eso el bot sabe de qué zona es
--      una ubicación de Google Maps o una dirección que encontró en el mapa, y
--      le dice al vecino qué día entra su pedido en la orden. Los polígonos de
--      Norte y Sur se sembraron desde el mapa del área (capa
--      «zona_norte», reproyectada de EPSG:5345). Sólo se cargan si la zona no
--      tiene polígono: si alguien carga otro, no se pisa.
--
--      OJO: ese mapa trae también una frecuencia por zona (Norte «Mar, Mie y
--      Sáb», Sur «Lun, Mie y Vie») que NO coincide con los días de carga de
--      Reglas (Norte lunes, miércoles y viernes; Sur martes, jueves y sábado).
--      Parece la frecuencia de la recolección domiciliaria y no la de los
--      residuos no habituales, pero no está confirmado. El bot usa SIEMPRE los
--      días de Reglas; esta migración no los toca.
--
--   2. LO QUE SE SUPO DEL PEDIDO. `tickets` suma la zona, el punto, el día de
--      la orden, y el seguimiento: cuándo se le preguntó al vecino si el
--      servicio se hizo y qué contestó. El panel las lee; no las edita (la 044
--      dejó al panel cambiar sólo estado, fecha de resolución y notas, y lo que
--      dijo el vecino es evidencia, como el veredicto de la foto).
--
--   3. LAS REGLAS DEL BOT DEL ÁREA, como configuración editable: la hora de
--      corte de la orden (12:50), desde qué hora del día de carga corre el plazo
--      (16 h), el horario de los asesores (lunes a viernes de 8 a 13 h) y si se
--      buscan en el mapa las direcciones escritas.
--
--   4. «OTRO TIPO DE RESIDUO», la cuarta opción del retiro en el bot del área:
--      hasta 1 m³, y no lo que necesite equipamiento especial. Es una categoría
--      más de `limites_volumen`, así que hay que ampliar su CHECK.
--
--   5. COMPUTADORAS Y ELECTRÓNICOS como voluminosos, que pidió el área. Se
--      suman sólo las palabras que falten.
--
--   6. «ALGUIEN TIRA BASURA» SE TOMA COMO RECLAMO. Hasta ahora la regla
--      «Infracciones» contestaba «no se gestiona por este canal» a quien
--      escribía «tira basura», «mi vecino» o «denuncia», incluso si estaba
--      avisando de un volcadero. El bot del área lo tomaba como reclamo, con
--      foto, lugar, fecha y hora, y ahora Migue también. Se quitan esas tres
--      palabras de la regla; «multa», «infraccion» y «auto abandonado» siguen.
--
--   7. LOS TEXTOS de todo lo anterior, editables desde Conocimiento.
--
-- Todo tiene respaldo en el código: el deploy puede llegar antes que esta
-- migración, y el bot funciona como antes de la 045 hasta que se aplique.
--
-- Idempotente: `if not exists`, `on conflict do nothing`, y los `update` sólo
-- tocan lo que sigue como lo dejó la semilla.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1 · La forma de cada zona
-- ---------------------------------------------------------------------------
alter table public.zonas_recoleccion
  add column if not exists poligono jsonb;

comment on column public.zonas_recoleccion.poligono is
  'Forma de la zona en GeoJSON (Polygon o MultiPolygon, en grados WGS84: [longitud, latitud]). Con esto el bot sabe de qué zona es una ubicación. Vacío: la zona existe pero el bot no puede ubicar a nadie en ella.';

-- Norte y Sur, del mapa del área. Sólo si la zona todavía no tiene forma.
update public.zonas_recoleccion
   set poligono = '{"type":"MultiPolygon","coordinates":[[[[-65.232196,-26.824947],[-65.23241,-26.824976],[-65.247992,-26.821582],[-65.251038,-26.820939],[-65.25836,-26.819581],[-65.26304,-26.818723],[-65.265015,-26.818363],[-65.263041,-26.811418],[-65.260269,-26.801538],[-65.258695,-26.796906],[-65.256893,-26.791971],[-65.25001,-26.784406],[-65.249416,-26.783785],[-65.237051,-26.786825],[-65.227707,-26.788452],[-65.222901,-26.789406],[-65.222188,-26.788555],[-65.220186,-26.787178],[-65.21957,-26.786894],[-65.218931,-26.78676],[-65.218338,-26.786663],[-65.217356,-26.786849],[-65.216547,-26.787299],[-65.215887,-26.787944],[-65.21547,-26.788657],[-65.214926,-26.789553],[-65.214504,-26.790259],[-65.214132,-26.790635],[-65.213834,-26.791058],[-65.213864,-26.79132],[-65.209315,-26.792239],[-65.206709,-26.792774],[-65.20309,-26.793466],[-65.199368,-26.794237],[-65.19898,-26.793054],[-65.189527,-26.795327],[-65.188715,-26.795497],[-65.187316,-26.795478],[-65.186333,-26.795369],[-65.185418,-26.795014],[-65.184526,-26.794296],[-65.183909,-26.793529],[-65.183326,-26.792643],[-65.182969,-26.792516],[-65.182042,-26.792656],[-65.179995,-26.7931],[-65.179008,-26.793319],[-65.178253,-26.793179],[-65.177496,-26.792826],[-65.17638,-26.791854],[-65.175685,-26.791327],[-65.174143,-26.793415],[-65.173701,-26.794215],[-65.173273,-26.794861],[-65.172944,-26.795239],[-65.172653,-26.79554],[-65.173811,-26.800516],[-65.17584,-26.800149],[-65.176361,-26.802323],[-65.178592,-26.801876],[-65.181887,-26.809457],[-65.171297,-26.811585],[-65.173533,-26.821186],[-65.173818,-26.821835],[-65.174149,-26.822245],[-65.174242,-26.822809],[-65.174733,-26.824957],[-65.174636,-26.825585],[-65.174652,-26.826302],[-65.175008,-26.827772],[-65.176778,-26.836468],[-65.182882,-26.835301],[-65.189522,-26.833968],[-65.195185,-26.832859],[-65.203948,-26.831023],[-65.20467,-26.830903],[-65.204813,-26.830922],[-65.208979,-26.83019],[-65.21154,-26.829707],[-65.215713,-26.828916],[-65.218618,-26.828207],[-65.215467,-26.81621],[-65.215169,-26.816102],[-65.209541,-26.817154],[-65.207735,-26.817497],[-65.2075,-26.816292],[-65.207191,-26.81502],[-65.206877,-26.813625],[-65.223499,-26.793149],[-65.22362,-26.793589],[-65.224024,-26.795128],[-65.229022,-26.812846],[-65.229181,-26.813284],[-65.229792,-26.81453],[-65.23073,-26.817862],[-65.232196,-26.824947]]]]}'::jsonb
 where nombre = 'Zona Norte'
   and poligono is null;

update public.zonas_recoleccion
   set poligono = '{"type":"MultiPolygon","coordinates":[[[[-65.265018,-26.818366],[-65.258376,-26.819586],[-65.250286,-26.821089],[-65.243254,-26.822625],[-65.232421,-26.825018],[-65.232118,-26.824902],[-65.231343,-26.82067],[-65.230742,-26.817926],[-65.229781,-26.814536],[-65.229165,-26.813301],[-65.228404,-26.810943],[-65.224008,-26.795124],[-65.223486,-26.793175],[-65.212885,-26.806339],[-65.206884,-26.81363],[-65.207325,-26.815545],[-65.2075,-26.816272],[-65.207739,-26.817486],[-65.209536,-26.817141],[-65.212694,-26.816538],[-65.215174,-26.816094],[-65.215474,-26.816203],[-65.218623,-26.828208],[-65.215684,-26.828925],[-65.213777,-26.82928],[-65.208447,-26.830297],[-65.206342,-26.830662],[-65.204818,-26.830926],[-65.204667,-26.830907],[-65.203445,-26.831131],[-65.201827,-26.831542],[-65.192136,-26.833483],[-65.190169,-26.833872],[-65.176768,-26.836527],[-65.177557,-26.839242],[-65.177916,-26.840716],[-65.178801,-26.842734],[-65.180004,-26.844742],[-65.185144,-26.852939],[-65.187057,-26.85539],[-65.187796,-26.855216],[-65.188292,-26.85659],[-65.191072,-26.856023],[-65.191158,-26.855849],[-65.191445,-26.855629],[-65.191704,-26.855664],[-65.192138,-26.855839],[-65.192708,-26.855736],[-65.192969,-26.855511],[-65.193234,-26.855493],[-65.193318,-26.855724],[-65.192737,-26.85624],[-65.192557,-26.85644],[-65.192262,-26.856788],[-65.192128,-26.857528],[-65.192503,-26.858491],[-65.19255,-26.858978],[-65.192441,-26.859415],[-65.192397,-26.859804],[-65.19241,-26.860179],[-65.19294,-26.860951],[-65.194461,-26.862357],[-65.201621,-26.861047],[-65.204715,-26.869246],[-65.201109,-26.870094],[-65.202411,-26.871516],[-65.205775,-26.87552],[-65.212384,-26.874279],[-65.213633,-26.876335],[-65.215525,-26.876042],[-65.216769,-26.877421],[-65.217483,-26.878262],[-65.218594,-26.878923],[-65.219859,-26.879423],[-65.221912,-26.88578],[-65.222199,-26.886601],[-65.222174,-26.88855],[-65.221991,-26.889572],[-65.221695,-26.89071],[-65.221566,-26.890999],[-65.221541,-26.89148],[-65.222171,-26.891539],[-65.222618,-26.891592],[-65.223862,-26.892048],[-65.224773,-26.892579],[-65.225374,-26.892448],[-65.226132,-26.891797],[-65.226503,-26.891471],[-65.224014,-26.887126],[-65.228904,-26.886323],[-65.229916,-26.884654],[-65.229961,-26.876976],[-65.235657,-26.875547],[-65.241629,-26.874555],[-65.240118,-26.872774],[-65.262389,-26.868659],[-65.2628,-26.869272],[-65.267725,-26.868378],[-65.264762,-26.858254],[-65.264468,-26.857172],[-65.26716,-26.856644],[-65.266803,-26.855546],[-65.268049,-26.855434],[-65.267664,-26.854029],[-65.270365,-26.853453],[-65.271937,-26.853074],[-65.271009,-26.849236],[-65.271922,-26.849144],[-65.273176,-26.848958],[-65.273024,-26.848626],[-65.27235,-26.847464],[-65.271981,-26.84715],[-65.271689,-26.847021],[-65.270661,-26.846545],[-65.270208,-26.846478],[-65.269986,-26.846253],[-65.269597,-26.846031],[-65.269477,-26.845698],[-65.269249,-26.845033],[-65.268975,-26.844667],[-65.268777,-26.84446],[-65.268661,-26.844168],[-65.268562,-26.843814],[-65.268211,-26.843529],[-65.268235,-26.843176],[-65.268049,-26.842848],[-65.267777,-26.842196],[-65.266756,-26.841308],[-65.264324,-26.840064],[-65.266481,-26.839668],[-65.26988,-26.837898],[-65.269923,-26.837634],[-65.270004,-26.837056],[-65.270116,-26.836928],[-65.270312,-26.836753],[-65.270371,-26.836297],[-65.270233,-26.836006],[-65.270319,-26.834746],[-65.270516,-26.834571],[-65.270574,-26.834225],[-65.270947,-26.833742],[-65.271043,-26.83247],[-65.270907,-26.832199],[-65.270853,-26.831973],[-65.270204,-26.83185],[-65.270019,-26.831783],[-65.26993,-26.831539],[-65.269785,-26.831298],[-65.26953,-26.830956],[-65.269502,-26.830286],[-65.267843,-26.826833],[-65.26693,-26.825036],[-65.265838,-26.821618],[-65.265018,-26.818366]]]]}'::jsonb
 where nombre = 'Zona Sur'
   and poligono is null;

-- ---------------------------------------------------------------------------
-- 2 · Lo que se supo del pedido, y su seguimiento
-- ---------------------------------------------------------------------------
alter table public.tickets add column if not exists zone             text;
alter table public.tickets add column if not exists latitude         double precision;
alter table public.tickets add column if not exists longitude        double precision;
alter table public.tickets add column if not exists pickup_date      date;
alter table public.tickets add column if not exists followup_sent_at timestamptz;
alter table public.tickets add column if not exists fulfillment      text;
alter table public.tickets add column if not exists fulfillment_at   timestamptz;

-- El nombre del CHECK es explícito para poder pegarla dos veces.
alter table public.tickets drop constraint if exists tickets_fulfillment_check;
alter table public.tickets add constraint tickets_fulfillment_check
  check (fulfillment is null or fulfillment in ('cumplido', 'incumplido'));

comment on column public.tickets.zone is
  'Zona de recolección del lugar del pedido, si el bot la supo (por la ubicación de Google Maps o por la dirección encontrada en el mapa).';
comment on column public.tickets.pickup_date is
  'Día de la orden en que entra el pedido, según la zona y la hora de corte. Vacío si no se supo la zona.';
comment on column public.tickets.followup_sent_at is
  'Cuándo se le preguntó al vecino, al vencer el plazo, si el servicio se hizo. Se marca ANTES de enviar: es el candado que evita preguntar dos veces.';
comment on column public.tickets.fulfillment is
  'Lo que contestó el vecino: cumplido o incumplido. Un «cumplido» pasa el pedido a Resuelto si seguía En Proceso.';

-- El barrido del seguimiento busca pedidos En Proceso, sin preguntar, con el
-- plazo recién vencido. Este índice es exactamente esa consulta.
create index if not exists tickets_seguimiento_idx
  on public.tickets (sla_deadline)
  where status = 'En Proceso' and followup_sent_at is null;

-- El saludo busca el pedido en curso de ESTE vecino.
create index if not exists tickets_del_vecino_idx
  on public.tickets (channel, chat_id, created_at desc);

-- ---------------------------------------------------------------------------
-- 3 · Las reglas del bot del área, editables desde Reglas
-- ---------------------------------------------------------------------------
insert into public.configuracion (clave, valor, descripcion, categoria) values
  ('orden_hora_corte', '"12:50"'::jsonb,
   'Hasta qué hora un pedido de retiro entra en la orden del mismo día, si ese día es de carga en su zona. Después, va a la del próximo día de carga. Del bot de WhatsApp del área.',
   'negocio'),
  ('plazo_desde_hora', '16'::jsonb,
   'Cuando se sabe la zona, el plazo del retiro corre desde esta hora del día de carga, y no desde el momento del pedido. Del bot de WhatsApp del área.',
   'negocio'),
  ('geocodificar_direcciones', 'true'::jsonb,
   'Buscar en OpenStreetMap la dirección escrita por el vecino para saber su zona. Sólo sale la calle y la altura. Apagado, sólo se sabe la zona de quien manda la ubicación.',
   'negocio'),
  ('asesor_dias', '["lunes","martes","miercoles","jueves","viernes"]'::jsonb,
   'Días con atención de asesores. Fuera de estos días u horas, Migue avisa al vecino que su pedido quedó registrado.',
   'negocio'),
  ('asesor_desde', '8'::jsonb,
   'Hora en que empieza la atención de asesores.',
   'negocio'),
  ('asesor_hasta', '13'::jsonb,
   'Hora en que termina la atención de asesores.',
   'negocio')
on conflict (clave) do nothing;

-- ---------------------------------------------------------------------------
-- 4 · «Otro tipo de residuo»
-- ---------------------------------------------------------------------------
-- El CHECK de la 003 no tiene nombre propio: Postgres lo llamó
-- `limites_volumen_categoria_check`. Se rehace con «otro».
alter table public.limites_volumen drop constraint if exists limites_volumen_categoria_check;
alter table public.limites_volumen add constraint limites_volumen_categoria_check
  check (categoria in ('escombros', 'poda', 'voluminosos', 'otro'));

-- Sin palabras propias: «otro» se elige con el botón, no se adivina del texto.
insert into public.limites_volumen
  (categoria, etiqueta, limite_valor, limite_unidad, peso_max_bolsa_kg, accion_al_exceder, texto_exceso, palabras) values
  ('otro', 'Otro tipo de residuo', 1, 'm3', null, 'parcial_con_ticket',
   'Tu pedido excede 1 m³, que es el límite del servicio gratuito. Retiraremos hasta el máximo permitido; el resto debés gestionarlo por Punto Verde o contenedor privado.',
   '{}')
on conflict (categoria) do nothing;

-- ---------------------------------------------------------------------------
-- 5 · Computadoras y electrónicos son voluminosos
-- ---------------------------------------------------------------------------
-- Sólo las que falten, así no se duplican ni se pisa lo que haya sumado el área.
update public.limites_volumen
   set palabras = palabras || array(
         select p
           from unnest(array[
             'computadora','computadoras','impresora','impresoras','monitor','monitores',
             'notebook','notebooks','cpu','electronico','electronicos'
           ]) as p
          where not (p = any(palabras))
       )
 where categoria = 'voluminosos'
   and not (array[
             'computadora','computadoras','impresora','impresoras','monitor','monitores',
             'notebook','notebooks','cpu','electronico','electronicos'
           ] <@ palabras);

-- ---------------------------------------------------------------------------
-- 6 · Alguien tirando basura ya no es «fuera de alcance»
-- ---------------------------------------------------------------------------
update public.reglas_exclusion
   set palabras = array_remove(array_remove(array_remove(palabras, 'tira basura'), 'mi vecino'), 'denuncia')
 where nombre = 'Infracciones de vecinos o vehiculos'
   and palabras && array['tira basura', 'mi vecino', 'denuncia'];

-- ---------------------------------------------------------------------------
-- 7 · Los textos
-- ---------------------------------------------------------------------------
-- La forma de la tupla importa: la parsea `catalogo.claves.test.ts`. Ver la 033.
insert into public.textos_bot (clave, texto, descripcion, opcional) values
  ('retiro_confirmacion_zona',
   E'✅ Solicitud registrada.\n\n📍 {direccion} está en {zona}.\n📋 Tu pedido entra en la orden del {dia_carga}. Ese día sacá los residuos a la vereda a las {hora_sacar}.\n⏱️ Plazo máximo: {vencimiento}.\n\nCuando pase el servicio, escribime «listo» ✅',
   'Retiro: la confirmación cuando Migue sabe la zona. Acepta {direccion}, {zona}, {dia_carga} (el día de la orden), {hora_sacar} (de la zona), {vencimiento}, {plazo} y {empresa}. Sin zona se manda la confirmación de siempre.',
   false),
  ('retiro_otro_aviso',
   'Para «otro tipo de residuo» el retiro gratuito es de hasta 1 m³, y no incluye lo que necesite equipamiento especial para cargarlo.',
   'Retiro: lo que se le aclara al vecino que elige «Otro tipo de residuo».',
   false),
  ('asesor_fuera_de_horario',
   'Gracias por escribirnos 🙏 En este momento estamos fuera del horario de atención con asesores, que es {horario}. Tu pedido quedó registrado y te respondemos por este chat en cuanto estemos disponibles.',
   'Cuando piden un asesor fuera del horario de atención (Reglas). {horario} se arma con los días y horas de Reglas. Si lo dejan VACÍO, se confirma igual a cualquier hora.',
   true),
  ('pedido_activo_menu',
   'Tenés un pedido en curso: {tipo} en {direccion}. ¿Qué necesitás?',
   'Cuando saluda alguien con un retiro o un reclamo todavía abierto. Va con tres botones: hacer otro pedido, ver el pedido, hablar con un asesor. Acepta {tipo}, {direccion}, {zona}, {dia_carga} y {vencimiento}.',
   false),
  ('pedido_activo_detalle',
   E'📋 {tipo}\n📍 {direccion}\n{orden}⏱️ Plazo máximo: {vencimiento}\n\nCuando pase el servicio, escribime «listo» ✅',
   'El detalle del pedido en curso, cuando el vecino toca «Ver mi pedido». {orden} es el renglón del día de la orden, o nada si no se supo la zona.',
   false),
  ('seguimiento_plazo_pregunta',
   'Hola 👋 El plazo de tu pedido ({tipo} en {direccion}) venció el {vencimiento}. ¿El servicio ya se realizó?',
   'Lo que Migue pregunta cuando vence el plazo de un retiro o un reclamo, con dos botones. Sale por Telegram y por el chat web; por WhatsApp no, porque Meta exige una plantilla aprobada. Si lo dejan VACÍO, no se pregunta.',
   true),
  ('seguimiento_cumplido',
   '¡Muchas gracias por avisarnos! 🙏💚 Nos alegra que el servicio se haya realizado. Cualquier otra cosa que necesites, escribime.',
   'Cuando el vecino confirma que el servicio se hizo (con el botón o escribiendo «listo»). El pedido pasa a Resuelto.',
   false),
  ('seguimiento_incumplido',
   'Lamentamos que todavía no se haya hecho 🙏 Ya le avisé al equipo de Ambiente: una persona va a tomar tu caso y te responde por este chat.',
   'Cuando el vecino dice que el servicio NO se hizo. Queda como incumplido y se crea un pedido de asesor.',
   false),
  ('arrojo_pedir_tipo',
   'Contame, ¿quién estaba tirando la basura?',
   'Alguien tira basura: la primera pregunta, con dos botones (un vehículo, una persona).',
   false),
  ('arrojo_pedir_foto_vehiculo',
   'Mandame una foto del vehículo donde se lea la patente. Si no tenés, escribí «sin foto» y contame la patente o cómo era.',
   'Alguien tira basura, si es un vehículo: pide la foto con la patente.',
   false),
  ('arrojo_pedir_foto_persona',
   'Mandame una foto donde se vea a la persona o de dónde salió (la casa, el negocio). Si no tenés, escribí «sin foto» y lo registro igual.',
   'Alguien tira basura, si es una persona: pide una foto que ayude a identificar de dónde es.',
   false),
  ('arrojo_pedir_ubicacion',
   '¿Dónde pasó? Una dirección con altura, una esquina o la ubicación de Google Maps.',
   'Alguien tira basura: pide el lugar.',
   false),
  ('arrojo_pedir_cuando',
   '¿Qué día y a qué hora pasó? Si sabés algo más —la patente, quién fue, de qué casa salió—, contámelo también.',
   'Alguien tira basura: pide la fecha, la hora y cualquier otro dato. Lo que conteste va a las notas del ticket.',
   false),
  ('arrojo_confirmacion',
   '✅ Registré tu reclamo en {direccion}. El equipo de Ambiente lo va a revisar. Gracias por avisar.',
   'Alguien tira basura: la confirmación. Acepta {direccion}. A propósito no promete plazo.',
   false)
on conflict (clave) do nothing;

-- >>>>>>>>>>>>>>>>>>>> 046_lo_que_ya_dijo_no_se_pregunta.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 046 · Lo que el vecino ya dijo no se le vuelve a preguntar
-- ===========================================================================
-- Al probar los trámites en diciembre de 2026, el bot le preguntaba al vecino
-- lo que acababa de escribirle. «No pasa el camión por Lamadrid 550 hace 3
-- días» recibía igual la lista de las tres cosas que hacen falta para el
-- reclamo, empezando por la dirección: el reclamo por falta de recolección
-- no leía el mensaje con que el vecino lo pedía.
--
-- Ahora lo lee (`reclamoRecoleccion.ts`). Si ya trae el lugar y falta algo
-- opcional —la foto, desde cuándo no pasa—, el bot le confirma el lugar y le
-- pide sólo eso. No registra el reclamo sin darle ese turno: el aviso de
-- `reclamo_info_turnos` le ofrece cancelar si sólo quería saber su turno.
--
-- Esta migración siembra ese único texto nuevo, para que el área lo pueda
-- editar desde Conocimiento. Lleva dos marcadores: {direccion} (cómo se nombra
-- el lugar) y {faltante} (lo que falta, armado con los textos `dato_foto_reclamo`
-- y `dato_dias` de la 033, que el área ya edita).
--
-- El código tiene el mismo texto de respaldo: el deploy puede llegar antes que
-- esta migración.
--
-- Idempotente: `on conflict do nothing`, para no pisar lo que el área haya
-- editado si se pega dos veces.
-- ===========================================================================

insert into public.textos_bot (clave, texto, descripcion, opcional) values
  ('reclamo_completar',
   'Anoté el lugar: {direccion}. Para completar el reclamo, ¿me pasás {faltante}? Si no tenés, contestame igual y lo registro con lo que hay.',
   'No pasó el camión: cuando el vecino ya dijo dónde al pedirlo, se le confirma el lugar y se le pide sólo lo que falta. Acepta {direccion} y {faltante} (la foto y desde cuándo, con los textos de «dato_foto_reclamo» y «dato_dias»). Con lo que conteste, se registra el reclamo.',
   false)
on conflict (clave) do nothing;

-- >>>>>>>>>>>>>>>>>>>> 047_barrio_y_distrito.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 047 · El barrio y el distrito de cada pedido, con el mapa de CIMBA
-- ===========================================================================
-- Migue sabía la zona de recolección de un pedido y nada más. El área ve los
-- pedidos por barrio —es como los vecinos dicen dónde viven— y la Municipalidad
-- se organiza en distritos. CIMBA, el sistema de bacheo de la Dirección de
-- Obras Viales, ya trabaja con las dos capas del GIS municipal (327 barrios y
-- 20 distritos) y con reglas probadas para ubicar un punto en ellas. En
-- diciembre de 2026 se unificó: Migue usa las mismas capas, así un pedido de
-- Ambiente y un bache de Obras Viales dicen el mismo barrio.
--
-- Las capas NO están en la base: son la geografía de la ciudad, no una decisión
-- del área, y viajan en el código (`platform/packages/migue-dominio/src/
-- territorio/`). Lo que guarda esta migración es lo que el bot supo de cada
-- pedido, y la regla nueva que sí es del área:
--
--   1. `tickets.neighborhood` y `tickets.district`: el barrio (por nombre) y el
--      número de distrito del lugar. Salen del punto —el pin o la dirección
--      que encontró el mapa—, o del barrio que nombró el vecino («barrio Oeste
--      II, manzana C»). Como la zona, el panel los lee y no los edita: el GRANT
--      por columna de la 044 no las incluye, y así se queda.
--
--      En inglés, como el resto de `tickets`: la tabla viene de ManyChat y la
--      traducción vive en un solo lugar (`datos/registros.ts`).
--
--   2. `ubicar_por_barrio`: si el barrio que nombró el vecino, cuando no hay
--      punto, puede decidir la zona —y con ella el día de la orden que se le
--      dice—. Sólo cuando el barrio cae ENTERO en una zona; si cruza el borde,
--      no se decide. Es lo único de esta migración que cambia lo que lee el
--      vecino, por eso es configuración: se apaga desde Reglas.
--
-- El deploy puede llegar antes: sin estas columnas el bot guarda el pedido como
-- en la 045 (reintenta sin ellas), y sin la regla usa su respaldo, encendido.
--
-- Idempotente: `if not exists`, `drop constraint if exists` y
-- `on conflict do nothing`.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1 · El barrio y el distrito del pedido
-- ---------------------------------------------------------------------------
alter table public.tickets add column if not exists neighborhood text;
alter table public.tickets add column if not exists district     smallint;

alter table public.tickets drop constraint if exists tickets_district_check;
alter table public.tickets add constraint tickets_district_check
  check (district is null or district > 0);

comment on column public.tickets.neighborhood is
  'Barrio del lugar del pedido, con la capa del GIS municipal que usa CIMBA. Por el punto, o por el barrio que nombró el vecino. Vacío si no se supo.';
comment on column public.tickets.district is
  'Número de distrito municipal del lugar, con la capa del GIS municipal que usa CIMBA. Por el punto, o si el barrio nombrado cae entero en un distrito. Vacío si no se supo.';

-- ---------------------------------------------------------------------------
-- 2 · La zona por el barrio, editable desde Reglas
-- ---------------------------------------------------------------------------
insert into public.configuracion (clave, valor, descripcion, categoria) values
  ('ubicar_por_barrio', 'true'::jsonb,
   'Si el vecino no tiene calle y altura ni manda la ubicación, pero nombra su barrio («barrio Oeste II, manzana C»), y ese barrio cae entero en una zona, Migue le dice el día de la orden de esa zona. Apagado, sin punto no hay zona.',
   'negocio')
on conflict (clave) do nothing;

-- >>>>>>>>>>>>>>>>>>>> 048_mensajes_largos_en_renglones.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 048 · Los mensajes largos, en renglones y con íconos
-- ===========================================================================
-- En diciembre de 2026 el área pidió que los mensajes con mucho texto dejaran
-- de llegar como un bloque: «reorganizalo, agregale alguno que otro icono,
-- dejalo bonito», SIN MODIFICAR EL TEXTO. En un teléfono, una enumeración de
-- seis datos en un solo renglón («tu nombre, teléfono, dirección exacta, una
-- foto…») no se lee: el vecino contesta la mitad.
--
-- Esta migración cambia sólo la forma:
--
--   · Cada ítem de una enumeración va en su propio renglón, con un ícono.
--     Las comas que los separaban, y la «y» que unía el último, pasan a ser el
--     salto de renglón. Es lo único que se va: en `retiro_requisitos`,
--     `separa_fuera_de_avenidas` y `educa_requisitos`.
--   · Las frases que dicen cosas distintas van en párrafos separados.
--   · Un ícono al principio de cada renglón o párrafo. Nunca en el medio de una
--     frase, para no tocar su puntuación.
--
-- Las palabras son las mismas y en el mismo orden. Se verificó con un script
-- que compara cada texto nuevo con el de la base, palabra por palabra, y que
-- los marcadores ({empresa}, {plazo}, {como}…) son los mismos.
--
-- Los tres canales muestran los saltos de renglón y los íconos tal cual:
-- Telegram (sin `parse_mode`), WhatsApp y el chat web (`whitespace-pre-wrap`).
--
-- NO PISA LO QUE EL ÁREA EDITÓ. Cada `update` sólo cambia el texto si sigue
-- exactamente como lo dejó la semilla. Uno que el área reescribió desde el
-- panel queda como está, y se puede ordenar desde ahí mismo.
--
-- Idempotente: pegada dos veces, la segunda no encuentra el texto viejo y no
-- hace nada.
--
-- Los textos de respaldo del código cambian igual en el mismo commit (los del
-- basural, la ubicación y el asesor fuera de horario), así el vecino ve la
-- misma forma aunque el deploy llegue antes que esta migración. Las respuestas
-- del modelo a las consultas libres no están en la base: su forma la pide el
-- prompt de `conocimiento/responder.ts`.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1 · Los textos del bot que pasan de ~140 caracteres o enumeran varias cosas
--
-- Los que ya estaban ordenados en renglones con íconos (la confirmación con
-- zona, la invitación al chat, el detalle del pedido en curso) no se tocan.
-- ---------------------------------------------------------------------------

update public.textos_bot
   set texto = E'Eso no lo atiende la Secretaría de Ambiente, pero no te quedes sin respuesta: escribile a Migue, el asistente general de la Municipalidad.\n\n👉 {migue}\n\n🌱 Si lo que necesitás es algo de Ambiente —retiro de residuos, un reclamo de recolección, Puntos Verdes o los programas— contame de nuevo y lo vemos.'
 where clave = 'derivar_a_migue'
   and texto = E'Eso no lo atiende la Secretaría de Ambiente, pero no te quedes sin respuesta: escribile a Migue, el asistente general de la Municipalidad.\n\n{migue}\n\nSi lo que necesitás es algo de Ambiente —retiro de residuos, un reclamo de recolección, Puntos Verdes o los programas— contame de nuevo y lo vemos.';

update public.textos_bot
   set texto = E'Para gestionar este pedido especial (no es el retiro diario), necesito que tengas a mano:\n\n📸 una foto de lo que hay que retirar\n📍 tu dirección exacta\n\n⚠️ Regla de Oro: NO saques los residuos a la vereda todavía.\n⏳ Esperá nuestra confirmación de día y horario (usualmente a las 14:30 hs según tu zona).'
 where clave = 'retiro_requisitos'
   and texto = E'Para gestionar este pedido especial (no es el retiro diario), necesito que tengas a mano una foto de lo que hay que retirar y tu dirección exacta.\n\n⚠️ Regla de Oro: NO saques los residuos a la vereda todavía. Esperá nuestra confirmación de día y horario (usualmente a las 14:30 hs según tu zona).';

update public.textos_bot
   set texto = E'✅ Solicitud registrada.\n⏱️ {empresa} tiene un plazo de hasta {plazo} (vence el {vencimiento}).\n\n🗓️ Zona Norte: recolección Lun, Mié, Vie.\n🗓️ Zona Sur: recolección Mar, Jue, Sáb.\n\n🕝 Podrás sacar los residuos a las 14:30 hs del día que corresponda a tu zona una vez que te confirmemos.'
 where clave = 'retiro_confirmacion'
   and texto = E'✅ Solicitud registrada. {empresa} tiene un plazo de hasta {plazo} (vence el {vencimiento}).\n\nZona Norte: recolección Lun, Mié, Vie.\nZona Sur: recolección Mar, Jue, Sáb.\n\nPodrás sacar los residuos a las 14:30 hs del día que corresponda a tu zona una vez que te confirmemos.';

update public.textos_bot
   set texto = E'Para verificar el recorrido del camión necesito tres cosas:\n\n📍 Tu dirección exacta (si tu calle no tiene nombre ni número, mandame la ubicación de Google Maps)\n📸 Una foto de la basura no recolectada (opcional, pero ayuda)\n📅 ¿Desde cuándo no pasa el servicio?'
 where clave = 'reclamo_diagnostico'
   and texto = E'Para verificar el recorrido del camión necesito tres cosas:\n\n- Tu dirección exacta (si tu calle no tiene nombre ni número, mandame la ubicación de Google Maps)\n- Una foto de la basura no recolectada (opcional, pero ayuda)\n- ¿Desde cuándo no pasa el servicio?';

update public.textos_bot
   set texto = E'🏠 Tu domicilio está fuera de las 4 avenidas.\n\nPara coordinar el retiro necesito:\n\n👤 tu nombre\n📞 teléfono\n📍 dirección exacta\n📸 una foto de los reciclables limpios\n♻️ qué materiales son\n🕐 en qué franja horaria estás'
 where clave = 'separa_fuera_de_avenidas'
   and texto = E'Tu domicilio está fuera de las 4 avenidas. Para coordinar el retiro necesito: tu nombre, teléfono, dirección exacta, una foto de los reciclables limpios, qué materiales son y en qué franja horaria estás.';

update public.textos_bot
   set texto = E'Para que una cuadrilla lo encuentre necesito saber dónde está:\n\n📍 una esquina (por ejemplo, 9 de Julio y Matheu)\n🏠 calle y altura\n🗺️ o la ubicación de Google Maps\n\n📸 Si tenés una foto del lugar, mandala también.'
 where clave = 'basural_pedir_ubicacion'
   and texto = E'Para que una cuadrilla lo encuentre necesito saber dónde está: una esquina (por ejemplo, 9 de Julio y Matheu), calle y altura, o la ubicación de Google Maps. Si tenés una foto del lugar, mandala también.';

update public.textos_bot
   set texto = E'Gracias por escribirnos 🙏\n\n🕐 En este momento estamos fuera del horario de atención con asesores, que es {horario}.\n\n✅ Tu pedido quedó registrado y te respondemos por este chat en cuanto estemos disponibles.'
 where clave = 'asesor_fuera_de_horario'
   and texto = E'Gracias por escribirnos 🙏 En este momento estamos fuera del horario de atención con asesores, que es {horario}. Tu pedido quedó registrado y te respondemos por este chat en cuanto estemos disponibles.';

update public.textos_bot
   set texto = E'🤔 No tengo esa información con la certeza suficiente para respondértela.\n\n📝 Ya la registré para que el equipo de Ambiente la revise.\n📩 Si es urgente, podés escribir a la Dirección de Ambiente.'
 where clave = 'sin_respuesta'
   and texto = E'No tengo esa información con la certeza suficiente para respondértela. Ya la registré para que el equipo de Ambiente la revise. Si es urgente, podés escribir a la Dirección de Ambiente.';

update public.textos_bot
   set texto = E'✅ No te preocupes: registré tu pedido y le avisé a una persona del equipo de Ambiente para que te ayude a ubicar el lugar.\n\n💬 Te responden por este chat en el horario de atención.'
 where clave = 'ubicacion_sin_salida'
   and texto = E'No te preocupes: registré tu pedido y le avisé a una persona del equipo de Ambiente para que te ayude a ubicar el lugar. Te responden por este chat en el horario de atención.';

update public.textos_bot
   set texto = E'✅ Listo, ya le avisé al equipo de Ambiente: una persona va a ver tu pedido y te responden por acá en el horario de atención.\n\n💬 Si mientras tanto necesitás otra cosa, escribime.'
 where clave = 'asesor_confirmacion'
   and texto = E'Listo, ya le avisé al equipo de Ambiente: una persona va a ver tu pedido y te responden por acá en el horario de atención. Si mientras tanto necesitás otra cosa, escribime.';

update public.textos_bot
   set texto = E'🔎 Mirá, en la foto no llego a ver residuos: {detalle}.\n\n📸 ¿Podés mandar otra donde se vea lo que hay que retirar?\nSi es la única que tenés, mandámela de nuevo y sigo igual.'
 where clave = 'retiro_foto_no_corresponde'
   and texto = E'Mirá, en la foto no llego a ver residuos: {detalle}.\n\n¿Podés mandar otra donde se vea lo que hay que retirar? Si es la única que tenés, mandámela de nuevo y sigo igual.';

update public.textos_bot
   set texto = E'No hay problema.\n\n📍 Mandame la ubicación del lugar: {como}\n\n🧭 Si no podés, contame cómo llegar: el barrio y algo que esté cerca, como una escuela, una plaza o un negocio.'
 where clave = 'ubicacion_sin_direccion'
   and texto = E'No hay problema. Mandame la ubicación del lugar: {como} Si no podés, contame cómo llegar: el barrio y algo que esté cerca, como una escuela, una plaza o un negocio.';

update public.textos_bot
   set texto = E'🔎 Dale, escribime tu consulta y te busco la información.\n\nPuede ser sobre horarios de recolección, Puntos Verdes, reciclado o cualquier otro tema de Ambiente.'
 where clave = 'consulta_invitacion'
   and texto = E'Dale, escribime tu consulta y te busco la información. Puede ser sobre horarios de recolección, Puntos Verdes, reciclado o cualquier otro tema de Ambiente.';

update public.textos_bot
   set texto = E'📍 Indicame la Dirección Exacta (Calle y Número) y entre qué calles se encuentra.\n\n🗺️ Si tu calle no tiene nombre ni número, mandame la ubicación de Google Maps.'
 where clave = 'retiro_pedir_direccion'
   and texto = E'Indicame la Dirección Exacta (Calle y Número) y entre qué calles se encuentra. Si tu calle no tiene nombre ni número, mandame la ubicación de Google Maps.';

update public.textos_bot
   set texto = E'📚 Para solicitar un taller o una visita del programa EDUCÁ necesito:\n\n🏫 nombre de la institución\n📍 dirección\n👤 responsable a cargo\n👥 cantidad de alumnos'
 where clave = 'educa_requisitos'
   and texto = E'Para solicitar un taller o una visita del programa EDUCÁ necesito: nombre de la institución, dirección, responsable a cargo y cantidad de alumnos.';

update public.textos_bot
   set texto = E'✅ Reclamo generado para {direccion}.\n\n🛰️ Verificaremos el GPS del interno.\n⏱️ Si hubo una falla, {empresa} tiene {plazo} para normalizar el servicio.'
 where clave = 'reclamo_confirmacion'
   and texto = E'Reclamo generado para {direccion}. Verificaremos el GPS del interno. Si hubo una falla, {empresa} tiene {plazo} para normalizar el servicio.';

-- ---------------------------------------------------------------------------
-- 2 · Las respuestas de las derivaciones largas
--
-- Neumáticos, infracciones y alumbrado son de una o dos frases cortas y quedan
-- como están.
-- ---------------------------------------------------------------------------

update public.reglas_exclusion
   set respuesta = E'⚠️ Si sentís olor a gas, alejate del lugar y no acciones interruptores.\n\n📞 Este tipo de reclamo no corresponde a la competencia municipal: comunicate de inmediato con Naturgy o Gasnor.'
 where nombre = 'Fuga de gas'
   and respuesta = E'Si sentís olor a gas, alejate del lugar y no acciones interruptores. Este tipo de reclamo no corresponde a la competencia municipal: comunicate de inmediato con Naturgy o Gasnor.';

update public.reglas_exclusion
   set respuesta = E'💧 Te informamos que ese tipo de reclamo no corresponde a la competencia municipal. Corresponde al SAT (Aguas del Tucumán).\n\n📞 0800-444-1726 — línea gratuita, las 24 hs\n🌐 https://www.sat.com.ar'
 where nombre = 'Agua y cloacas (SAT)'
   and respuesta = E'Te informamos que ese tipo de reclamo no corresponde a la competencia municipal. Corresponde al SAT (Aguas del Tucumán).\n\n📞 0800-444-1726 — línea gratuita, las 24 hs\n🌐 https://www.sat.com.ar';

update public.reglas_exclusion
   set respuesta = E'🌳 Por las dimensiones, esto corresponde al área de Arbolado y Limpieza Urbana, no al retiro de residuos no habituales.\n\n👷 Lo derivamos para que lo evalúe una cuadrilla.'
 where nombre = 'Arbol caido o rama de gran porte'
   and respuesta = E'Por las dimensiones, esto corresponde al área de Arbolado y Limpieza Urbana, no al retiro de residuos no habituales. Lo derivamos para que lo evalúe una cuadrilla.';

update public.reglas_exclusion
   set respuesta = E'⚠️ Ese tipo de residuo requiere un tratamiento especial y no se retira por este circuito.\n\n📞 Un agente de Ambiente va a contactarte para indicarte cómo gestionarlo.'
 where nombre = 'Residuos peligrosos o patogenicos'
   and respuesta = E'Ese tipo de residuo requiere un tratamiento especial y no se retira por este circuito. Un agente de Ambiente va a contactarte para indicarte cómo gestionarlo.';

-- ---------------------------------------------------------------------------
-- 3 · El aviso de cuando un retiro pasa el límite
-- ---------------------------------------------------------------------------

update public.limites_volumen
   set texto_exceso = E'⚠️ Tu pedido excede el límite del servicio gratuito.\n\n🚛 Retiraremos hasta el máximo permitido.\n♻️ El resto debés llevarlo a un Punto Verde o contratar un contenedor privado.'
 where categoria = 'escombros'
   and texto_exceso = E'Tu pedido excede el límite del servicio gratuito. Retiraremos hasta el máximo permitido. El resto debés llevarlo a un Punto Verde o contratar un contenedor privado.';

update public.limites_volumen
   set texto_exceso = E'⚠️ Tu pedido excede el límite del servicio gratuito de poda.\n\n🚛 Retiraremos hasta el máximo permitido.\n♻️ El excedente podés acercarlo a un Punto Verde.'
 where categoria = 'poda'
   and texto_exceso = E'Tu pedido excede el límite del servicio gratuito de poda. Retiraremos hasta el máximo permitido. El excedente podés acercarlo a un Punto Verde.';

update public.limites_volumen
   set texto_exceso = E'⚠️ Tu pedido excede 1 m³, que es el límite del servicio gratuito.\n\n🚛 Retiraremos hasta el máximo permitido; el resto debés gestionarlo por Punto Verde o contenedor privado.'
 where categoria = 'voluminosos'
   and texto_exceso = E'Tu pedido excede 1 m³, que es el límite del servicio gratuito. Retiraremos hasta el máximo permitido; el resto debés gestionarlo por Punto Verde o contenedor privado.';

update public.limites_volumen
   set texto_exceso = E'⚠️ Tu pedido excede 1 m³, que es el límite del servicio gratuito.\n\n🚛 Retiraremos hasta el máximo permitido; el resto debés gestionarlo por Punto Verde o contenedor privado.'
 where categoria = 'otro'
   and texto_exceso = E'Tu pedido excede 1 m³, que es el límite del servicio gratuito. Retiraremos hasta el máximo permitido; el resto debés gestionarlo por Punto Verde o contenedor privado.';

-- >>>>>>>>>>>>>>>>>>>> 049_la_foto_contra_lo_declarado.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 049 · La foto del retiro contra lo que declaró el vecino
-- ===========================================================================
-- Desde la 037 el modelo de visión mira la foto de cada retiro, pero sólo
-- decía si mostraba residuos, de qué categoría y una frase de qué se ve. No
-- contaba nada: «unas bolsitas» que en la foto eran cincuenta pasaban igual, y
-- el escombro suelto declarado como embolsado también. Lo trajo el área en
-- diciembre de 2026.
--
-- Ahora, en el retiro, a la MISMA llamada se le piden dos datos más: cuánto se
-- ve y si está embolsado o suelto. No es otra llamada al modelo: son unos
-- tokens de salida más en la que ya se hacía con cada foto. El bot compara eso
-- con lo declarado (`reglas/fotoYDeclarado.ts`) y, si no coincide, el pedido
-- sale marcado en el panel con el motivo.
--
-- MARCA, NO RECHAZA. La conversación con el vecino no cambia: es la
-- estimación de un modelo mirando una foto, y qué hacer con un pedido que no
-- coincide —avisarle al vecino, derivarlo— lo tiene que decidir el área.
--
-- Cuatro columnas en `tickets`, en inglés como el resto de la tabla (viene de
-- ManyChat; la traducción vive en `datos/registros.ts`):
--
--   · `photo_estimate_value` y `photo_estimate_unit`: la cantidad que estimó
--     el modelo, en bolsas, metros cúbicos o unidades (muebles).
--   · `photo_packaging`: embolsado, suelto o mixto.
--   · `photo_mismatch`: por qué la foto no coincide con lo declarado, en una
--     frase para el área. Vacía si coincide o no hubo con qué comparar.
--
-- Como el veredicto de la 037, son la opinión del modelo sobre la evidencia
-- que mandó el vecino: el panel las muestra y no las edita. El GRANT por
-- columna de la 044 no las incluye, y así se queda.
--
-- El deploy puede llegar antes: sin estas columnas el bot guarda el pedido
-- como en la 047 (reintenta sin ellas), y la marca se pierde.
--
-- Idempotente: `if not exists` y `drop constraint if exists`.
-- ===========================================================================

alter table public.tickets add column if not exists photo_estimate_value numeric;
alter table public.tickets add column if not exists photo_estimate_unit  text;
alter table public.tickets add column if not exists photo_packaging      text;
alter table public.tickets add column if not exists photo_mismatch       text;

-- La cantidad va con su unidad o no va. Los `is not null` no sobran: con la
-- unidad en null, `photo_estimate_unit in (...)` da null, y un check que da
-- null PASA. Sin ellos se podía guardar «50» sin decir 50 de qué.
alter table public.tickets drop constraint if exists tickets_photo_estimate_valida;
alter table public.tickets add constraint tickets_photo_estimate_valida
  check (
    (photo_estimate_value is null and photo_estimate_unit is null)
    or (
      photo_estimate_value is not null and photo_estimate_value > 0
      and photo_estimate_unit is not null and photo_estimate_unit in ('bolsas', 'm3', 'unidades')
    )
  );

alter table public.tickets drop constraint if exists tickets_photo_packaging_valido;
alter table public.tickets add constraint tickets_photo_packaging_valido
  check (photo_packaging is null or photo_packaging in ('embolsado', 'suelto', 'mixto'));

comment on column public.tickets.photo_estimate_value is
  'Retiro: cuánto estimó el modelo de visión que se ve en la foto, en la unidad de photo_estimate_unit. Es una estimación, no una medida. Vacío si no se pudo estimar.';
comment on column public.tickets.photo_estimate_unit is
  'Unidad de photo_estimate_value: bolsas, m3 o unidades (muebles, electrodomésticos).';
comment on column public.tickets.photo_packaging is
  'Retiro: cómo se ven los residuos en la foto, según el modelo de visión: embolsado, suelto o mixto. Vacío si no aplica o no se distingue.';
comment on column public.tickets.photo_mismatch is
  'Retiro: por qué la foto no coincide con lo que declaró el vecino (más que el límite, mucho más de lo declarado, escombro suelto). Marca para el área, no rechaza. Vacío si coincide o no hubo con qué comparar.';

-- >>>>>>>>>>>>>>>>>>>> 050_direccion_exacta_domingos_y_patentes.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 050 · La dirección exacta, sólo San Miguel de Tucumán, los domingos y las
--       patentes
-- ===========================================================================
-- El 21/12/2026 el área mandó «Correcciones al bot de WhatsApp», 21 puntos que
-- salieron de probar el bot ese día. Esta migración siembra los textos de los
-- que no dependían de ninguna definición pendiente y ya están en el código:
--
--   · `ubicacion_altura_exacta` (punto 11). El bot aceptaba «Jujuy al 4000» y
--     «25 de mayo al 2000»: una cuadra, no una casa. Ahora una altura que
--     termina en 00, sin «entre qué calles», se repregunta. Lo usan todos los
--     trámites que piden dónde (`ubicacionEnFlujo.ts`).
--   · `ubicacion_fuera_de_la_ciudad` (punto 13). Una ubicación que mandó el
--     vecino fuera de los distritos de la ciudad, o una dirección que nombra
--     otro municipio como su localidad, no se carga.
--   · `reclamo_domingo` (punto 14). «El recolector no pasa los domingos»
--     generaba un reclamo con plazo a la empresa, y los domingos no hay
--     recolección. Ahora se le aclara y, si nombra otro día, se registra.
--   · `arrojo_pedir_patente` (punto 10). El reclamo por un vehículo aceptó
--     «patente 21312321423». Ahora pide la patente escrita, con formato
--     argentino, y si no lo tiene la pide de nuevo.
--
-- Los textos son los que propuso el área, tal cual. El código tiene el mismo
-- texto de respaldo para cada uno: el deploy puede llegar antes que esta
-- migración. El menú de tipos de residuo (punto 1) no necesita migración: sus
-- opciones viven en el código.
--
-- Idempotente: `on conflict do nothing`, para no pisar lo que el área haya
-- editado si se pega dos veces.
-- ===========================================================================

insert into public.textos_bot (clave, texto, descripcion, opcional) values
  ('ubicacion_altura_exacta',
   'Necesitamos la dirección exacta, con el número de la casa (por ejemplo: Jujuy 4035). Si no sabés el número, indicanos entre qué calles está.',
   'Todos los trámites: cuando el vecino da una altura redonda («Jujuy al 4000»), que es una cuadra y no una casa. Se le pide el número exacto o entre qué calles está.',
   false),
  ('ubicacion_fuera_de_la_ciudad',
   'La dirección que nos enviaste no pertenece a San Miguel de Tucumán, por eso no podemos cargar el pedido. Te recomendamos comunicarte con el municipio que corresponde a tu domicilio.',
   'Todos los trámites: cuando la ubicación que mandó el vecino cae fuera de la ciudad, o nombra otro municipio. El trámite termina sin cargar nada.',
   false),
  ('reclamo_domingo',
   E'Te informamos que los domingos no hay servicio de recolección. Si el recolector no pasó otro día, contanos qué día fue y lo registramos.\n\nPodés consultar los horarios de tu zona acá:\nhttps://smtendatos.gob.ar/mapa-interactivo-de-recoleccion-de-residuos-por-turno/',
   'No pasó el camión: cuando el reclamo es por un domingo. No se registra; si el vecino nombra otro día, sí.',
   false),
  ('arrojo_pedir_patente',
   E'Para poder labrar la multa necesitamos que en la foto se vea la patente del vehículo y que el número se lea con claridad.\n\nEscribinos también la patente. Por ejemplo: AB 123 CD o ABC 123.',
   'Alguien tira basura, si es un vehículo: después de la foto se pide la patente escrita. Si no tiene formato argentino, se manda de nuevo este mismo texto.',
   false)
on conflict (clave) do nothing;

-- >>>>>>>>>>>>>>>>>>>> 051_retiros_al_asesor_y_su_respuesta.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 051 · Los retiros que decide un asesor, y su respuesta desde el panel
-- ===========================================================================
-- El 21/12/2026 el área definió qué retiros carga el bot solo y cuáles no
-- (puntos 2 a 7 de «Correcciones al bot de WhatsApp»):
--
--   · escombros: embolsados y hasta 7 bolsas se cargan. Sueltos, más de 7, o
--     con una foto que no coincide con lo que dijo el vecino, los ve un asesor;
--   · poda: embolsada y hasta 10 bolsas se carga. Suelta o con troncos, o más
--     de 10, la ve un asesor;
--   · muebles y artefactos: hasta 2 se cargan. Desde 3, o si la foto no se
--     puede analizar, los ve un asesor;
--   · «otro tipo»: hasta 5 bolsas se carga, más que eso lo ve un asesor.
--
-- «Lo ve un asesor» quiere decir que NO se carga ningún pedido: se registra un
-- pedido de asesor con todo lo que el vecino ya contó, y una persona decide.
-- Hasta hoy pasarse del límite cargaba un retiro parcial, y nadie en el área
-- quería eso.
--
-- Para que sirva hacen falta tres cosas que la base no tenía:
--
--   1. La acción. `accion_al_exceder` admite `derivar_a_asesor`. Las otras dos
--      siguen existiendo: qué hacer al pasarse lo decide el área desde Reglas.
--
--   2. Los datos. `alertas_asesor` guardaba nombre, canal y una frase. Ahora un
--      retiro que pasa al asesor lleva por qué pasó, el tipo, la cantidad, la
--      foto, la dirección y, si el vecino lo dejó en el chat web, el mail.
--
--   3. La respuesta. El asesor no tenía cómo contestar: en Telegram no hay
--      teléfono y el panel no puede escribirle a nadie. La escribe en el panel,
--      queda en `respuestas_asesor`, y la entrega el BOT, que es el único que
--      tiene las credenciales de los canales. El panel nunca toca Telegram.
--
-- POR QUÉ RESPONDER ES UNA FUNCIÓN Y NO UN INSERT. Lo mismo que
-- `atender_alerta` en la 037: quién la escribió y cuándo los sella la base con
-- `auth.uid()` y `now()`. Con una política de INSERT, un operador podría firmar
-- la respuesta con el nombre de otro, o crearla ya «entregada» sin que le haya
-- llegado a nadie.
--
-- LOS LÍMITES SE CAMBIAN UNA SOLA VEZ, la primera vez que corre. Este archivo
-- va adentro de `aplicar_todo.sql`, que se pega entero en cada actualización:
-- si los reescribiera siempre, un límite que el área corrigió desde Reglas
-- volvería solo al valor de hoy. La señal de que ya corrió es el propio CHECK.
--
-- El orden con el deploy no importa. El bot viejo trata una acción que no
-- conoce como retiro parcial, que es lo que hacía; y el bot nuevo, sin esta
-- migración, guarda el pedido de asesor con los datos resumidos en `motivo`.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1 · La acción «pasar al asesor» y los límites que definió el área
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.limites_volumen'::regclass
       and conname = 'limites_volumen_accion_al_exceder_check'
       and pg_get_constraintdef(oid) like '%derivar_a_asesor%'
  ) then
    alter table public.limites_volumen
      drop constraint if exists limites_volumen_accion_al_exceder_check;
    alter table public.limites_volumen
      add constraint limites_volumen_accion_al_exceder_check
      check (accion_al_exceder in ('parcial_con_ticket','derivar_sin_ticket','derivar_a_asesor'));

    update public.limites_volumen set accion_al_exceder = 'derivar_a_asesor';

    -- El área ya lo había cambiado a 7 desde Reglas; esto es para una base que
    -- siga con la semilla.
    update public.limites_volumen
       set limite_valor = 7
     where categoria = 'escombros' and limite_valor = 5 and limite_unidad = 'bolsas';

    -- Nada en metros cúbicos (punto 7): el vecino no sabe cuánto es un m³.
    update public.limites_volumen
       set limite_valor = 2, limite_unidad = 'unidades'
     where categoria = 'voluminosos' and limite_unidad = 'm3';
    update public.limites_volumen
       set limite_valor = 5, limite_unidad = 'bolsas'
     where categoria = 'otro' and limite_unidad = 'm3';
  end if;
end $$;

comment on column public.limites_volumen.accion_al_exceder is
  'Qué hace el bot cuando el pedido se pasa. derivar_a_asesor = no carga nada: '
  'registra un pedido de asesor con todos los datos (lo que definió el área el '
  '21/12/2026). parcial_con_ticket = carga un retiro parcial. derivar_sin_ticket '
  '= no carga nada y muestra los Puntos Verdes.';

comment on column public.limites_volumen.texto_exceso is
  'Lo que se le dice al vecino cuando se pasa, con parcial_con_ticket y '
  'derivar_sin_ticket. Con derivar_a_asesor no se usa: el texto es '
  'retiro_pasa_al_asesor, el mismo para todas las categorías.';

-- ---------------------------------------------------------------------------
-- 2 · Lo que el asesor necesita ver
--
-- Todas pueden ir en null: un vecino que pide hablar con una persona no trae
-- nada de esto. Las escribe el bot con service_role; el panel las lee y no las
-- edita, porque la tabla no tiene política de UPDATE (037).
-- ---------------------------------------------------------------------------
alter table public.alertas_asesor
  add column if not exists origen         text not null default 'pedido',
  add column if not exists razon          text,
  add column if not exists tipo_residuo   text,
  add column if not exists presentacion   text,
  add column if not exists cantidad_valor numeric,
  add column if not exists cantidad_unidad text,
  add column if not exists cantidad_dicha text,
  add column if not exists foto_ref       text,
  add column if not exists foto_url       text,
  add column if not exists foto_detalle   text,
  add column if not exists direccion      text,
  add column if not exists zona           text,
  add column if not exists barrio         text,
  add column if not exists distrito       smallint,
  add column if not exists latitud        double precision,
  add column if not exists longitud       double precision,
  add column if not exists email          text;

alter table public.alertas_asesor drop constraint if exists alertas_asesor_origen_valido;
alter table public.alertas_asesor add constraint alertas_asesor_origen_valido
  check (origen in ('pedido','retiro'));

alter table public.alertas_asesor drop constraint if exists alertas_asesor_tipo_residuo_valido;
alter table public.alertas_asesor add constraint alertas_asesor_tipo_residuo_valido
  check (tipo_residuo in ('escombros','poda','voluminosos','otro'));

alter table public.alertas_asesor drop constraint if exists alertas_asesor_presentacion_valida;
alter table public.alertas_asesor add constraint alertas_asesor_presentacion_valida
  check (presentacion in ('embolsado','suelto'));

-- La cantidad va con su unidad o no va. Con `is null` explícito: `in (...)`
-- sobre un null da null y el CHECK pasaría, que es lo que encontró la 049.
alter table public.alertas_asesor drop constraint if exists alertas_asesor_cantidad_valida;
alter table public.alertas_asesor add constraint alertas_asesor_cantidad_valida
  check (
    (cantidad_valor is null and cantidad_unidad is null)
    or (cantidad_valor is not null and cantidad_valor > 0
        and cantidad_unidad is not null
        and cantidad_unidad in ('bolsas','m3','kg','unidades'))
  );

comment on column public.alertas_asesor.origen is
  'pedido = el vecino pidió hablar con una persona, o el bot avisa de algo. '
  'retiro = un retiro que el bot no carga solo y decide un asesor.';
comment on column public.alertas_asesor.razon is
  'Por qué un retiro pasó al asesor: está suelto, se pasa del límite, la foto no '
  'coincide o no se pudo analizar. Es para el área: al vecino no se le dice.';
comment on column public.alertas_asesor.cantidad_dicha is
  'La cantidad con las palabras del vecino, cuando está suelto y no se cuenta en '
  'bolsas: «media camioneta».';
comment on column public.alertas_asesor.foto_ref is
  'Referencia de la foto en el canal. El worker la baja y completa foto_url, '
  'igual que photo_ref y photo_url en tickets.';
comment on column public.alertas_asesor.email is
  'El mail que dejó el vecino en el chat web, si quiso. Es opcional y sólo lo '
  'lee el padrón (RLS). El bot todavía no manda mails: le escribe el asesor.';

-- El worker busca por la referencia para anotar dónde guardó la foto.
create index if not exists alertas_asesor_foto_ref_idx
  on public.alertas_asesor (foto_ref) where foto_ref is not null;

-- ---------------------------------------------------------------------------
-- 3 · Lo que contesta el asesor
-- ---------------------------------------------------------------------------
create table if not exists public.respuestas_asesor (
  id            uuid primary key default gen_random_uuid(),
  alerta_id     uuid not null references public.alertas_asesor(id) on delete cascade,
  texto         text not null check (char_length(btrim(texto)) between 1 and 2000),
  -- uuid SIN foreign key, como atendida_por (037): el nombre se resuelve con
  -- personal_nombres() y la fila no depende de que la cuenta siga existiendo.
  -- Puede ser null sólo en una base restaurada (herramientas/restaurar.mjs) si
  -- esa cuenta no se volvió a crear: responder_alerta() siempre lo sella.
  escrita_por   uuid,
  creada_en     timestamptz not null default now(),
  entrega       text not null default 'pendiente'
                  check (entrega in ('pendiente','enviando','entregada','fallida')),
  tomada_en     timestamptz,
  entregada_en  timestamptz,
  error_entrega text
);

comment on table public.respuestas_asesor is
  'Lo que el asesor le contesta al vecino desde el panel. La escribe '
  'responder_alerta(); la entrega el BOT con service_role, que es el único con '
  'credenciales de los canales, y anota cómo le fue.';
comment on column public.respuestas_asesor.entrega is
  'pendiente = todavía no la tomó el bot. enviando = la tomó y está en eso; se '
  'marca ANTES de mandar, para que dos barridos no la manden dos veces. '
  'entregada = salió; en el chat web, quedó esperando a que el vecino vuelva a '
  'entrar. fallida = no se pudo, y error_entrega dice por qué.';

create index if not exists respuestas_asesor_alerta_idx
  on public.respuestas_asesor (alerta_id, creada_en);
create index if not exists respuestas_asesor_pendientes_idx
  on public.respuestas_asesor (creada_en) where entrega = 'pendiente';

alter table public.respuestas_asesor enable row level security;

-- Supabase le da todos los permisos sobre una tabla nueva a anon y a
-- authenticated. Se sacan y se devuelve sólo la lectura: sin INSERT, UPDATE ni
-- DELETE directos no hay nada que una política floja pueda dejar abierto.
revoke all on table public.respuestas_asesor from anon, authenticated;
grant select on table public.respuestas_asesor to authenticated;
grant all on table public.respuestas_asesor to service_role;

drop policy if exists panel_lee on public.respuestas_asesor;
create policy panel_lee on public.respuestas_asesor
  for select to authenticated
  using (public.es_personal_panel());

-- ---------------------------------------------------------------------------
-- 4 · Contestar, con quién y cuándo sellados adentro
--     (patrón de la 021 y la 037: drop por firma + definer + guardia + revoke)
-- ---------------------------------------------------------------------------
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as firma
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'responder_alerta'
  loop
    execute format('drop function if exists %s cascade', r.firma);
  end loop;
end $$;

create function public.responder_alerta(
  p_alerta_id uuid,
  p_texto     text
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_canal text;
  v_texto text := btrim(coalesce(p_texto, ''));
  v_id    uuid;
begin
  if not public.es_personal_panel() then
    raise exception 'no autorizado' using errcode = '42501';
  end if;

  select canal into v_canal from public.alertas_asesor where id = p_alerta_id;
  if not found then raise exception 'no existe esa alerta'; end if;

  -- WhatsApp sólo deja contestar dentro de las 24 horas del último mensaje del
  -- vecino, y el canal todavía no está dado de alta. Rechazarla acá es mejor que
  -- dejar una respuesta esperando para siempre: ahí el asesor tiene el número.
  if v_canal = 'whatsapp' then
    raise exception 'por WhatsApp todavía no se puede responder desde el panel';
  end if;

  if v_texto = '' then raise exception 'la respuesta está vacía'; end if;
  if char_length(v_texto) > 2000 then
    raise exception 'la respuesta tiene más de 2000 caracteres';
  end if;

  insert into public.respuestas_asesor (alerta_id, texto, escrita_por)
  values (p_alerta_id, v_texto, auth.uid())
  returning id into v_id;
  return v_id;
end $$;

revoke all on function public.responder_alerta(uuid, text) from public, anon;
grant execute on function public.responder_alerta(uuid, text) to authenticated;

comment on function public.responder_alerta(uuid, text) is
  'Deja una respuesta para que el bot se la entregue al vecino. Sella '
  'escrita_por con auth.uid() y nace siempre pendiente. No cierra la alerta: '
  'contestar y dar por atendido son cosas distintas.';

-- ---------------------------------------------------------------------------
-- 5 · Los textos
--
-- El formato de estas tuplas lo parsea catalogo.claves.test.ts: cada una abre
-- su propia línea con ('clave', — no lo cambies (ver 033).
-- ---------------------------------------------------------------------------
insert into public.textos_bot (clave, texto, descripcion, opcional) values
  ('retiro_pedir_presentacion',
   '¿Está en bolsas o suelto?',
   'Retiro de escombros o de poda: se pregunta si está embolsado o suelto. Lo suelto lo decide un asesor.',
   false),
  ('retiro_pedir_cantidad_suelto',
   '¿Cuánto es, más o menos? Decilo como te salga: por ejemplo «una carretilla» o «media camioneta».',
   'Retiro de algo suelto: se pide una idea de la cantidad para el asesor. Se guarda con las palabras del vecino.',
   false),
  ('retiro_pasa_al_asesor',
   'Este retiro lo tiene que ver un asesor del área. Te pido un par de datos más, así le llega completo.',
   'Retiro que no se carga solo (suelto, o se pasa del límite): se avisa antes de pedir la foto y la dirección. VACIARLO apaga el aviso.',
   true),
  ('retiro_asesor_confirmacion',
   E'✅ Listo, le pasé tu pedido a un asesor.\n\n👤 Un asesor se va a comunicar con vos.\n\n⚠️ Mientras tanto, NO saques los residuos a la vereda.',
   'Retiro que pasa a un asesor: el mensaje final. No se cargó ningún pedido, así que no promete día ni plazo.',
   false),
  ('retiro_asesor_volver_al_chat',
   '💬 Si te contesta por acá, vas a ver la respuesta cuando vuelvas a entrar a este chat desde el mismo navegador, dentro de los próximos 30 días.',
   'Chat web: se suma al mensaje final de un retiro que pasa a un asesor. VACIARLO lo saca.',
   true),
  ('retiro_pedir_mail',
   'Si querés, dejame un mail para que el asesor también te pueda escribir ahí. Si preferís no darlo, tocá «Seguir sin mail».',
   'Chat web: se pide antes de pasarle el retiro a un asesor. Es opcional para el vecino. VACIARLO apaga la pregunta.',
   true),
  ('retiro_mail_no_valido',
   'No me quedó claro el mail. Escribilo así: nombre@ejemplo.com. O tocá «Seguir sin mail».',
   'Chat web: cuando lo que escribió el vecino no tiene forma de mail. Se pregunta una vez más y después se sigue sin mail.',
   false),
  ('asesor_respuesta',
   E'👤 Te responde el equipo de Ambiente:\n\n{respuesta}',
   'Cómo le llega al vecino lo que el asesor escribe en Pedidos de asesor. {respuesta} se reemplaza por lo que escribió: no lo borres.',
   false)
on conflict (clave) do nothing;

-- «Otro tipo de residuo» ya no se mide en m³. El límite va como marcador, para
-- que cambiarlo en Reglas no deje al texto diciendo el número viejo. Sólo si el
-- área no lo editó.
update public.textos_bot
   set texto = 'Para «otro tipo de residuo», el retiro es de hasta {limite}. Si es más, te contacta un asesor. No incluye lo que necesite equipamiento especial para cargarlo.',
       descripcion = 'Retiro: lo que se le aclara al vecino que elige «Otro tipo de residuo». {limite} se reemplaza por el límite cargado en Reglas.'
 where clave = 'retiro_otro_aviso'
   and texto = 'Para «otro tipo de residuo» el retiro gratuito es de hasta 1 m³, y no incluye lo que necesite equipamiento especial para cargarlo.';

-- >>>>>>>>>>>>>>>>>>>> 052_corregir_la_direccion_y_sin_verificar.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 052 · Corregir la dirección de un pedido, y la que el mapa no encontró
-- ===========================================================================
-- Tres puntos de «Correcciones al bot de WhatsApp» que el área terminó de
-- definir el 23/12/2026. Los tres hablan de lo mismo: que la dirección con la
-- que sale el camión sea la buena, y que se sepa cuándo no lo es.
--
--   · Punto 9. Cada respuesta de Migue que no es parte de un trámite le recuerda
--     al vecino el pedido que tiene en curso. No necesita columnas, sólo el
--     texto.
--
--   · Punto 12. Cuando el mapa no encuentra la dirección, el bot pide la
--     ubicación. Si el vecino no puede mandarla, el pedido se carga igual con lo
--     que escribió, y `address_unverified` avisa que nadie la comprobó. Está en
--     las tres tablas donde termina una dirección: los tickets, las solicitudes
--     de los programas y los retiros que van a un asesor.
--
--   · Punto 17. El vecino corrige la dirección de un retiro mientras no haya
--     pasado el camión. Antes hacía otro pedido, y quedaban dos para la misma
--     vereda. `previous_address` y `address_corrected_at` le dicen a la
--     cuadrilla que la planilla impresa ayer puede tener la vieja.
--
-- SE GUARDA LA ANTERIOR Y NO EL HISTORIAL. Si corrige dos veces, queda la última
-- que tenía: lo que el área pidió ver es «antes: …», y la charla completa ya
-- está en `mensajes`.
--
-- QUIÉN ESCRIBE ESTAS COLUMNAS: sólo el bot, con service_role. No hace falta
-- quitarle nada al panel. La 044 le dejó UPDATE sobre `status`, `resolved_at` y
-- `notes`, y una columna nueva nace afuera de ese permiso; en `alertas_asesor`
-- no hay política de UPDATE. Las pruebas funcionales lo comprueban asumiendo el
-- rol, que es lo único que prueba que cierra.
--
-- CONVIENE PEGARLA ANTES DEL DEPLOY, como siempre. Si el deploy llega primero no
-- se rompe nada, pero se pierde información: el bot guarda el pedido sin la marca,
-- y una corrección con la dirección anterior en las notas, porque no tiene dónde
-- ponerlas; y el panel no muestra lo que no está.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1 · Las columnas
-- ---------------------------------------------------------------------------
alter table public.tickets
  add column if not exists address_unverified   boolean not null default false,
  add column if not exists previous_address     text,
  add column if not exists address_corrected_at timestamptz;

alter table public.program_requests
  add column if not exists address_unverified boolean not null default false;

alter table public.alertas_asesor
  add column if not exists direccion_sin_verificar boolean not null default false;

-- Las dos van juntas: una fecha sin la dirección de antes no dice qué cambió.
alter table public.tickets drop constraint if exists tickets_correccion_completa;
alter table public.tickets add constraint tickets_correccion_completa
  check ((previous_address is null) = (address_corrected_at is null));

comment on column public.tickets.address_unverified is
  'El mapa no encontró la dirección y el vecino no pudo mandar su ubicación. No '
  'quiere decir que esté mal: el mapa conoce muchas calles sin la altura de cada '
  'casa. Falso también en los pedidos anteriores a la 052, donde no se sabía.';
comment on column public.tickets.previous_address is
  'La dirección que tenía el pedido antes de que el vecino la corrigiera. Si la '
  'corrigió más de una vez, la última que tenía.';
comment on column public.tickets.address_corrected_at is
  'Cuándo la corrigió. null: nunca.';
comment on column public.program_requests.address_unverified is
  'Igual que en tickets: el mapa no encontró la dirección.';
comment on column public.alertas_asesor.direccion_sin_verificar is
  'Igual que tickets.address_unverified, para el retiro que decide un asesor.';

-- ---------------------------------------------------------------------------
-- 2 · Los textos
--
-- El formato de estas tuplas lo parsea catalogo.claves.test.ts: cada una abre
-- su propia línea con ('clave', — no lo cambies (ver 033).
-- ---------------------------------------------------------------------------
insert into public.textos_bot (clave, texto, descripcion, opcional) values
  ('pedido_activo_aviso',
   '📌 Tenés un pedido en curso: {pedido} en {direccion}{cuando}.',
   'Va detrás de cada respuesta de Migue que no es parte de un trámite, si el vecino tiene un retiro o un reclamo por recolección en curso. {cuando} se reemplaza por «, para el jueves 24/12», o por nada si el pedido no tiene día o ya pasó. En los retiros lleva el botón «Corregir la dirección». VACIARLO apaga el aviso y ese botón.',
   true),
  ('ubicacion_no_encontrada',
   E'No encontré esa dirección en el mapa: {direccion}.\n\n📍 ¿Me mandás tu ubicación? Para mandarla, {como}\n\n✏️ Si la escribiste mal, mandámela de nuevo.',
   'Cuando el mapa no encuentra la dirección que escribió el vecino, o dio una esquina. {como} explica cómo mandar la ubicación en cada canal. Lleva el botón «No puedo»: con eso el pedido se carga con lo que escribió, marcado «sin verificar en el mapa». VACIARLO apaga la pregunta: se carga siempre así.',
   true),
  ('correccion_pedir_direccion',
   E'✏️ Tu pedido tiene esta dirección: {direccion}.\n\n¿Cuál es la correcta? Calle y altura, una esquina, o la ubicación de Google Maps.',
   'Corregir la dirección de un retiro: la pregunta. {direccion} es la que tiene cargada.',
   false),
  ('correccion_confirmacion',
   E'✅ Listo, corregí la dirección de tu pedido.\n\n📍 {direccion}{orden}',
   'Corregir la dirección de un retiro: cuando queda en la misma zona, o no se sabe la zona. {orden} se reemplaza por un renglón con el día de la orden, o por nada si no se puede asegurar.',
   false),
  ('correccion_confirmacion_zona',
   E'✅ Listo, corregí la dirección de tu pedido.\n\n📍 {direccion} está en {zona}.\n📋 Ahora tu pedido entra en la orden del {dia_carga}. Ese día sacá los residuos a la vereda a las {hora_sacar}.\n⏱️ Plazo máximo: {vencimiento}.',
   'Corregir la dirección de un retiro: cuando la nueva está en otra zona y cambian el día de la orden y el plazo.',
   false),
  ('correccion_sin_cambios',
   'Tu pedido sigue en curso, con la dirección que tenía: {direccion}.',
   'Corregir la dirección de un retiro: cuando el vecino cancela, repite la misma dirección, no puede decir la nueva o ésta es de otro municipio.',
   false),
  ('correccion_sin_pedido',
   'Ese pedido ya no está en curso, así que no le puedo cambiar la dirección. Si necesitás otro retiro, escribime «hola» y lo cargamos.',
   'Corregir la dirección de un retiro: tocó el botón de un pedido que ya se hizo o se cerró.',
   false),
  ('correccion_en_tramite',
   'Primero terminemos lo que estamos haciendo. Si preferís dejarlo, escribí «cancelar», y después volvé a tocar «Corregir la dirección».',
   'Corregir la dirección de un retiro: tocó el botón en medio de otro trámite.',
   false),
  ('correccion_no_se_pudo',
   'No pude cambiar la dirección de tu pedido 😕 Ya le pasé la nueva al equipo de Ambiente: una persona lo revisa y te responde por este chat.',
   'Corregir la dirección de un retiro: cuando falla el guardado, o el pedido se cerró justo antes. Se crea un pedido de asesor con las dos direcciones.',
   false)
on conflict (clave) do nothing;

-- >>>>>>>>>>>>>>>>>>>> 053_avisos_sin_evidencia_clara.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 053 · Avisos sin evidencia clara, y cuándo avisó el vecino
-- ===========================================================================
-- Puntos 18 y 19 de «Correcciones al bot de WhatsApp» (21/12/2026), con lo que
-- se terminó de definir el 23/12/2026.
--
-- EL PROBLEMA. El reclamo por alguien que tira basura se registraba igual sin
-- foto, o con la foto de un basural donde no hay nadie. Sin una prueba no se
-- puede labrar la multa, y en la bandeja esos reclamos se mezclaban con los que
-- sí se pueden trabajar.
--
-- LO QUE SE DECIDIÓ. Sin una foto donde se vea quién fue, el vecino recibe un
-- «Registramos tu aviso. Gracias por avisarnos» y no se crea ningún reclamo:
-- queda un aviso que mira sólo el área. Al vecino NO se le dice que le falta
-- evidencia. Una persona lo revisa y lo pasa a reclamo, si el análisis de la foto
-- se equivocó, o lo descarta.
--
-- POR QUÉ UNA TABLA APARTE Y NO UN ESTADO EN `tickets`. Los tickets los leen la
-- bandeja, la orden del día, el mapa, las métricas, el tablero y el pedido en
-- curso del bot. Un estado nuevo obligaría a excluirlo en cada una, y la que se
-- olvidara volvería a mezclarlos en silencio. En su propia tabla no aparecen en
-- ningún lado donde nadie los haya puesto.
--
-- PASAR A RECLAMO CREA EL TICKET EN LA BASE, dentro de una función. El panel no
-- tiene permiso de INSERT sobre `tickets` y así tiene que seguir: la función
-- copia lo que el vecino contó sin dejar que nadie lo cambie en el camino, sella
-- quién lo pasó, y con el candado sobre la fila dos personas que tocan el botón a
-- la vez no crean dos reclamos.
--
-- LA FECHA Y LA HORA SE GUARDAN SOLAS. `avisado_en` acá y `reported_at` en el
-- ticket son el momento en que el vecino mandó la foto, o en que empezó a avisar
-- si no mandó. Ojo con lo que NO son: el momento del hecho. Telegram y el chat
-- web le borran a la foto su fecha original, así que una foto vieja de la galería
-- lleva la hora en que se mandó. No alcanza con `created_at`: en un aviso que se
-- pasa a reclamo tres días después, ésa es la fecha del pase.
--
-- CONVIENE PEGARLA ANTES DEL DEPLOY. Si el deploy llega primero, el bot no tiene
-- dónde guardar el aviso y lo registra como un reclamo común, con la advertencia
-- en las notas; el panel nuevo muestra la lista vacía y avisa que falta esto.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1 · Cuándo avisó, en el reclamo
-- ---------------------------------------------------------------------------
alter table public.tickets add column if not exists reported_at timestamptz;

comment on column public.tickets.reported_at is
  'Alguien tira basura: cuándo mandó la foto el vecino. No es la hora del hecho: '
  'los canales le borran a la foto su fecha original. Lo escribe el bot, o '
  'pasar_aviso_a_reclamo().';

-- ---------------------------------------------------------------------------
-- 2 · Los avisos
-- ---------------------------------------------------------------------------
create table if not exists public.avisos_sin_evidencia (
  id                      uuid primary key default gen_random_uuid(),
  conversacion_id         uuid references public.conversaciones(id) on delete set null,
  canal                   text not null check (canal in ('telegram','whatsapp','web')),
  canal_usuario_id        text,
  nombre_usuario          text,
  quien                   text not null check (quien in ('vehiculo','persona')),
  -- Lo que contó, con sus palabras. Cuándo pasó, si lo dijo, está acá.
  relato                  text,
  patente                 text,
  direccion               text,
  direccion_sin_verificar boolean not null default false,
  nota                    text,
  zona                    text,
  barrio                  text,
  distrito                smallint,
  latitud                 double precision,
  longitud                double precision,
  foto_ref                text,
  foto_url                text,
  foto_veredicto          text check (foto_veredicto in ('valida','dudosa','no_corresponde','no_evaluada')),
  foto_categoria          text,
  foto_detalle            text,
  avisado_en              timestamptz not null,
  estado                  text not null default 'pendiente'
                            check (estado in ('pendiente','reclamo','descartado')),
  -- El reclamo que se creó. Si alguna vez se borra, el aviso sigue diciendo que
  -- se pasó: por eso `estado` no se deduce de esta columna.
  ticket_id               uuid references public.tickets(id) on delete set null,
  -- uuid SIN foreign key, como atendida_por (037): el nombre se resuelve con
  -- personal_nombres() y la fila no depende de que la cuenta siga existiendo.
  resuelto_por            uuid,
  resuelto_en             timestamptz,
  creado_en               timestamptz not null default now(),
  actualizado_en          timestamptz not null default now()
);

comment on table public.avisos_sin_evidencia is
  'Avisos de alguien que tira basura sin una foto que sirva de prueba: sin foto, '
  'sin nadie a la vista, o que no se pudo analizar. NO son reclamos. Los inserta '
  'el bot con service_role; el panel los lee, y los resuelve con '
  'pasar_aviso_a_reclamo() o resolver_aviso(). Al vecino no se le dice que falta '
  'evidencia.';
comment on column public.avisos_sin_evidencia.avisado_en is
  'Cuándo mandó la foto o, si no mandó, cuándo empezó a avisar. No es la hora del '
  'hecho.';
comment on column public.avisos_sin_evidencia.foto_veredicto is
  'Lo que dijo la visión. Una valida no llega acá: es un reclamo.';

create index if not exists avisos_sin_evidencia_pendientes_idx
  on public.avisos_sin_evidencia (avisado_en desc) where estado = 'pendiente';
-- El worker busca por la referencia para anotar dónde guardó la foto.
create index if not exists avisos_sin_evidencia_foto_ref_idx
  on public.avisos_sin_evidencia (foto_ref) where foto_ref is not null;

drop trigger if exists avisos_sin_evidencia_tocar on public.avisos_sin_evidencia;
create trigger avisos_sin_evidencia_tocar before update on public.avisos_sin_evidencia
  for each row execute function public.tocar_actualizado_en();

alter table public.avisos_sin_evidencia enable row level security;

-- Supabase le da todos los permisos sobre una tabla nueva a anon y a
-- authenticated. Se sacan y se devuelve sólo la lectura (patrón de la 051).
revoke all on table public.avisos_sin_evidencia from anon, authenticated;
grant select on table public.avisos_sin_evidencia to authenticated;
grant all on table public.avisos_sin_evidencia to service_role;

drop policy if exists panel_lee on public.avisos_sin_evidencia;
create policy panel_lee on public.avisos_sin_evidencia
  for select to authenticated
  using (public.es_personal_panel());

-- ---------------------------------------------------------------------------
-- 3 · Pasarlo a reclamo, o descartarlo
--     (patrón de la 021 y la 037: drop por firma + definer + guardia + revoke)
-- ---------------------------------------------------------------------------
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as firma
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname in ('pasar_aviso_a_reclamo','resolver_aviso')
  loop
    execute format('drop function if exists %s cascade', r.firma);
  end loop;
end $$;

-- El vencimiento lo calcula el panel, con la misma función que usa el bot
-- (`calcularVencimiento`: días hábiles, feriados, la jornada de Reglas).
-- Repetirla acá en SQL sería tener dos cuentas que algún día no coincidan.
create function public.pasar_aviso_a_reclamo(
  p_aviso_id    uuid,
  p_vencimiento timestamptz default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  a      public.avisos_sin_evidencia%rowtype;
  v_id   uuid;
begin
  if not public.es_personal_panel() then
    raise exception 'no autorizado' using errcode = '42501';
  end if;

  select * into a from public.avisos_sin_evidencia where id = p_aviso_id for update;
  if not found then raise exception 'no existe ese aviso'; end if;
  if a.estado = 'reclamo' then raise exception 'ese aviso ya se pasó a reclamo'; end if;
  if a.estado = 'descartado' then
    raise exception 'ese aviso está descartado: recuperalo antes de pasarlo a reclamo';
  end if;

  insert into public.tickets (
    ticket_type, status, address, address_unverified, zone, neighborhood, district,
    latitude, longitude, photo_ref, photo_url, photo_verdict, photo_category, photo_detail,
    notes, reported_at, sla_deadline, channel, chat_id, user_name, conversation_id
  ) values (
    case a.quien when 'vehiculo' then 'Vehículo arrojando basura' else 'Persona arrojando basura' end,
    'En Proceso', coalesce(a.direccion, ''), a.direccion_sin_verificar, a.zona, a.barrio, a.distrito,
    a.latitud, a.longitud, a.foto_ref, a.foto_url, a.foto_veredicto, a.foto_categoria, a.foto_detalle,
    concat_ws(' ',
      'Pasado desde «Avisos sin evidencia clara».',
      a.nota,
      'Patente: ' || a.patente || '.',
      'Lo que contó el vecino: «' || a.relato || '»'),
    a.avisado_en, p_vencimiento, a.canal, a.canal_usuario_id, a.nombre_usuario, a.conversacion_id
  ) returning id into v_id;

  update public.avisos_sin_evidencia
     set estado = 'reclamo', ticket_id = v_id, resuelto_por = auth.uid(), resuelto_en = now()
   where id = p_aviso_id;
  return v_id;
end $$;

revoke all on function public.pasar_aviso_a_reclamo(uuid, timestamptz) from public, anon;
grant execute on function public.pasar_aviso_a_reclamo(uuid, timestamptz) to authenticated;

comment on function public.pasar_aviso_a_reclamo(uuid, timestamptz) is
  'Crea el reclamo con lo que tiene el aviso y lo marca, con quién y cuándo. No se '
  'puede deshacer: el reclamo ya existe, y se cierra desde la bandeja.';

create function public.resolver_aviso(
  p_aviso_id uuid,
  p_estado   text
)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_estado text;
begin
  if not public.es_personal_panel() then
    raise exception 'no autorizado' using errcode = '42501';
  end if;
  -- «reclamo» no se pone acá: sólo pasar_aviso_a_reclamo(), que crea el ticket.
  -- El `is null` va explícito: `null not in (...)` da null y no entraría al if.
  if p_estado is null or p_estado not in ('pendiente','descartado') then
    raise exception 'estado invalido: %', p_estado;
  end if;

  select estado into v_estado from public.avisos_sin_evidencia where id = p_aviso_id for update;
  if not found then raise exception 'no existe ese aviso'; end if;
  if v_estado = 'reclamo' then raise exception 'ese aviso ya se pasó a reclamo'; end if;

  update public.avisos_sin_evidencia
     set estado       = p_estado,
         -- Recuperarlo limpia el sello; descartarlo lo pone.
         resuelto_por = case when p_estado = 'pendiente' then null else auth.uid() end,
         resuelto_en  = case when p_estado = 'pendiente' then null else now() end
   where id = p_aviso_id;
end $$;

revoke all on function public.resolver_aviso(uuid, text) from public, anon;
grant execute on function public.resolver_aviso(uuid, text) to authenticated;

comment on function public.resolver_aviso(uuid, text) is
  'Descarta un aviso, o lo recupera. Descartar es un estado y no un borrado. Sella '
  'quién y cuándo, igual que atender_alerta().';

-- ---------------------------------------------------------------------------
-- 4 · Los textos
--
-- El formato de estas tuplas lo parsea catalogo.claves.test.ts: cada una abre
-- su propia línea con ('clave', — no lo cambies (ver 033).
-- ---------------------------------------------------------------------------
insert into public.textos_bot (clave, texto, descripcion, opcional) values
  ('arrojo_recordar_foto',
   'Me falta la foto 📸 Si la tenés, mandámela. Si no, contame qué viste.',
   'Alguien tira basura: si contesta otra cosa cuando se le pide la foto, se le recuerda una vez. Después se sigue sin ella.',
   false),
  ('arrojo_foto_no_sirve_vehiculo',
   'En la foto veo {detalle}, y no llego a leer la patente. ¿Tenés otra donde se lea?',
   'Alguien tira basura, si es un vehículo: cuando en la foto no se lee la patente. Se pide otra una sola vez. {detalle} es lo que el modelo dice que se ve.',
   false),
  ('arrojo_foto_no_sirve_persona',
   'En la foto veo {detalle}. ¿Tenés otra donde se vea a la persona, o la casa o el negocio de donde salió?',
   'Alguien tira basura, si es una persona: cuando en la foto no se ve quién fue ni de dónde salió. Se pide otra una sola vez. {detalle} es lo que el modelo dice que se ve.',
   false),
  ('arrojo_aviso_confirmacion',
   '✅ Registramos tu aviso. Gracias por avisarnos.',
   'Alguien tira basura: el mensaje final cuando no hay una foto que sirva de prueba. No se carga ningún reclamo: queda en «Avisos sin evidencia clara». A propósito no le dice al vecino que falta evidencia.',
   false)
on conflict (clave) do nothing;

-- Los dos pedidos de foto dejan de ofrecer «sin foto». Sólo si siguen como los
-- dejó la 045: lo que haya escrito el área queda como está.
update public.textos_bot
   set texto = '📸 Mandame una foto del vehículo donde se lea la patente. La necesitamos para poder hacer la multa.'
 where clave = 'arrojo_pedir_foto_vehiculo'
   and texto = 'Mandame una foto del vehículo donde se lea la patente. Si no tenés, escribí «sin foto» y contame la patente o cómo era.';
update public.textos_bot
   set texto = '📸 Mandame una foto donde se vea a la persona, o la casa o el negocio de donde salió. La necesitamos para poder hacer la multa.'
 where clave = 'arrojo_pedir_foto_persona'
   and texto = 'Mandame una foto donde se vea a la persona o de dónde salió (la casa, el negocio). Si no tenés, escribí «sin foto» y lo registro igual.';

-- «¿Qué día y a qué hora pasó?» ya no se pregunta. Se borra, porque un texto que
-- el panel deja editar y el bot no lee es un control roto (033). Se borra aunque
-- el área lo haya cambiado: dejarlo la haría creer que se sigue preguntando.
delete from public.textos_bot where clave = 'arrojo_pedir_cuando';

-- >>>>>>>>>>>>>>>>>>>> 054_modelos_de_diciembre_de_2026.sql <<<<<<<<<<<<<<<<<<<<

-- ===========================================================================
-- 054 · Los modelos de IA, al día
-- ===========================================================================
-- EL PROBLEMA. Migue clasificaba los mensajes con un modelo de julio de 2024 y
-- miraba las fotos con uno de octubre de 2025. Los de fines de 2026 aciertan más
-- y, para las fotos, cuestan la novena parte.
--
-- LO QUE SE MIDIÓ el 29/12/2026, con frases, preguntas y fotos INVENTADAS (nada
-- de vecinos), corriendo el código del bot contra OpenRouter:
--
--   clasificar   gpt-4o-mini       158 de 159   casi 1 s      US$ 0,00013
--                claude-haiku-5.5  159 de 159   medio s       US$ 0,00026
--   fotos        claude-haiku-4.5   39 de 42    2,8 s         US$ 0,0026
--                claude-haiku-5.5   42 de 42    1,1 s         US$ 0,0003
--   redactar     claude-sonnet-5    24 de 24    3,4 s         US$ 0,0042
--                claude-sonnet-5.6  24 de 24    2,6 s         US$ 0,0046
--
-- Para redactar los dos aciertan todo. Se elige el nuevo porque, cuando el
-- material no traía un dato, lo aclaró siempre; el anterior mandó una vez a un
-- vecino con un televisor a un Punto Verde que nadie dijo que lo recibiera.
--
-- POR QUÉ NO HAIKU TAMBIÉN PARA REDACTAR, que es diez veces más barato: 1 de
-- cada 24 respuestas la escribió bien pero sin el JSON que el bot espera, y eso
-- le llega al vecino como «no tengo esa información».
--
-- *** VA DESPUÉS DEL DEPLOY, NUNCA ANTES. *** Estos modelos razonan antes de
-- contestar, y ese razonamiento sale del mismo cupo que la respuesta. El código
-- anterior les da un cupo chico y no les dice cuánto razonar: medido así, el bot
-- no clasificó 22 de 53 mensajes y no pudo evaluar 26 de 42 fotos, sin ningún
-- error a la vista. El código nuevo, en cambio, anda igual con los modelos
-- viejos, así que entre el deploy y esta migración no se rompe nada.
--
-- NO PISA LO QUE ELIGIÓ UNA PERSONA. Sólo cambia una fila que tiene el valor
-- sembrado y que nadie guardó desde el panel (`actualizado_por is null`, igual
-- que la 033). Y no pasa dos veces por la misma fila, lo que se ve en la
-- descripción: si alguien vuelve al modelo anterior con SQL, que no deja firma,
-- la próxima vez que se pegue aplicar_todo.sql no se lo vuelve a cambiar.
--
-- PARA VOLVER ATRÁS no hace falta un deploy: alcanza con poner el modelo
-- anterior, que queda escrito en la descripción de cada fila. El de las fotos
-- se cambia en Supabase: la pantalla Reglas lo muestra de sólo lectura.
-- ===========================================================================

update public.configuracion c
   set valor = to_jsonb(n.nuevo), descripcion = n.descripcion
  from (values
    ('modelo_router', 'openai/gpt-4o-mini', 'anthropic/claude-haiku-5.5',
     'Modelo de OpenRouter que clasifica cada mensaje. Corre siempre, así que '
     'tiene que ser rápido y barato. Elegido midiendo el 29/12/2026 (054). '
     'Anterior: openai/gpt-4o-mini.'),
    ('modelo_respuesta', 'anthropic/claude-sonnet-5', 'anthropic/claude-sonnet-5.6',
     'Modelo de OpenRouter para redactar la respuesta final. Elegido midiendo el '
     '29/12/2026 (054). Anterior: anthropic/claude-sonnet-5.'),
    ('modelo_vision', 'anthropic/claude-haiku-4.5', 'anthropic/claude-haiku-5.5',
     'Modelo de OpenRouter con visión que mira la foto del retiro y del reclamo '
     'y deja el veredicto en el ticket. Vaciarlo APAGA la evaluación sin deploy: '
     'los tickets quedan con photo_verdict en no_evaluada. Elegido midiendo el '
     '29/12/2026 (054). Anterior: anthropic/claude-haiku-4.5.')
  ) as n (clave, viejo, nuevo, descripcion)
 where c.clave = n.clave
   and c.valor = to_jsonb(n.viejo)
   and c.actualizado_por is null
   and c.descripcion not like '%(054)%';

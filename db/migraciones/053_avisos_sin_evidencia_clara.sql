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

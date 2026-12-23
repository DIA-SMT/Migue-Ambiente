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

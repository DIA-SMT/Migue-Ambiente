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

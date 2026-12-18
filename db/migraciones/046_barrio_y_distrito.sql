-- ===========================================================================
-- 046 · El barrio y el distrito de cada pedido, con el mapa de CIMBA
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

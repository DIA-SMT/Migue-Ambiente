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

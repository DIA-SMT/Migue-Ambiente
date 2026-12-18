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

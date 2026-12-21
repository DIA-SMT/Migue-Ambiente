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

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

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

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

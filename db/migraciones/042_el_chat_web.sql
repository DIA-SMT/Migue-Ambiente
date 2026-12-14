-- ===========================================================================
-- 042 · WhatsApp y Telegram invitan al chat web
-- ===========================================================================
-- Desde ahora Migue puede atender en una página propia, con el aspecto de un
-- chat de WhatsApp. WhatsApp y Telegram quedan como puerta de entrada: a lo que
-- el vecino escriba ahí se le contesta con un botón que abre esa página.
--
-- NO HACE FALTA TOCAR NINGÚN CHECK. `conversaciones.canal` y
-- `alertas_asesor.canal` admiten 'web' desde la 004 y la 037: el canal estaba
-- previsto y lo que faltaba era construirlo.
--
-- Lo único que se siembra es el texto que acompaña al botón, para que el área
-- lo pueda redactar desde el panel como todos los demás. El enlace NO va en el
-- texto —viaja adentro del botón y es distinto para cada vecino— así que esta
-- clave no admite marcadores.
--
-- Aplicar esto no cambia nada solo: cada canal invita recién cuando figura en la
-- CHAT_INVITAR_DESDE del bot. Mientras tanto sigue conversando como hasta ahora.
--
-- Idempotente: `do nothing` no pisa una redacción que el área haya editado.
-- ===========================================================================

-- La forma de la tupla importa: la parsea `catalogo.claves.test.ts`. Ver la 033.
insert into public.textos_bot (clave, texto, descripcion, opcional) values
  ('invitacion_al_chat',
   E'¡Hola! Soy Migue Ambiente \U0001F331\n\nTe atiendo en nuestro chat web: ahí podés hacer consultas, pedir un retiro o avisar que no pasó el camión.\n\nTocá el botón y empezamos.',
   'Lo que Migue contesta en WhatsApp y en Telegram cuando ese canal invita al chat web. Debajo va el botón «Abrir el chat» con el enlace: no hace falta escribirlo acá.',
   false)
on conflict (clave) do nothing;

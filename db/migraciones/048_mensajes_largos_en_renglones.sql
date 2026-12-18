-- ===========================================================================
-- 048 · Los mensajes largos, en renglones y con íconos
-- ===========================================================================
-- En diciembre de 2026 el área pidió que los mensajes con mucho texto dejaran
-- de llegar como un bloque: «reorganizalo, agregale alguno que otro icono,
-- dejalo bonito», SIN MODIFICAR EL TEXTO. En un teléfono, una enumeración de
-- seis datos en un solo renglón («tu nombre, teléfono, dirección exacta, una
-- foto…») no se lee: el vecino contesta la mitad.
--
-- Esta migración cambia sólo la forma:
--
--   · Cada ítem de una enumeración va en su propio renglón, con un ícono.
--     Las comas que los separaban, y la «y» que unía el último, pasan a ser el
--     salto de renglón. Es lo único que se va: en `retiro_requisitos`,
--     `separa_fuera_de_avenidas` y `educa_requisitos`.
--   · Las frases que dicen cosas distintas van en párrafos separados.
--   · Un ícono al principio de cada renglón o párrafo. Nunca en el medio de una
--     frase, para no tocar su puntuación.
--
-- Las palabras son las mismas y en el mismo orden. Se verificó con un script
-- que compara cada texto nuevo con el de la base, palabra por palabra, y que
-- los marcadores ({empresa}, {plazo}, {como}…) son los mismos.
--
-- Los tres canales muestran los saltos de renglón y los íconos tal cual:
-- Telegram (sin `parse_mode`), WhatsApp y el chat web (`whitespace-pre-wrap`).
--
-- NO PISA LO QUE EL ÁREA EDITÓ. Cada `update` sólo cambia el texto si sigue
-- exactamente como lo dejó la semilla. Uno que el área reescribió desde el
-- panel queda como está, y se puede ordenar desde ahí mismo.
--
-- Idempotente: pegada dos veces, la segunda no encuentra el texto viejo y no
-- hace nada.
--
-- Los textos de respaldo del código cambian igual en el mismo commit (los del
-- basural, la ubicación y el asesor fuera de horario), así el vecino ve la
-- misma forma aunque el deploy llegue antes que esta migración. Las respuestas
-- del modelo a las consultas libres no están en la base: su forma la pide el
-- prompt de `conocimiento/responder.ts`.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1 · Los textos del bot que pasan de ~140 caracteres o enumeran varias cosas
--
-- Los que ya estaban ordenados en renglones con íconos (la confirmación con
-- zona, la invitación al chat, el detalle del pedido en curso) no se tocan.
-- ---------------------------------------------------------------------------

update public.textos_bot
   set texto = E'Eso no lo atiende la Secretaría de Ambiente, pero no te quedes sin respuesta: escribile a Migue, el asistente general de la Municipalidad.\n\n👉 {migue}\n\n🌱 Si lo que necesitás es algo de Ambiente —retiro de residuos, un reclamo de recolección, Puntos Verdes o los programas— contame de nuevo y lo vemos.'
 where clave = 'derivar_a_migue'
   and texto = E'Eso no lo atiende la Secretaría de Ambiente, pero no te quedes sin respuesta: escribile a Migue, el asistente general de la Municipalidad.\n\n{migue}\n\nSi lo que necesitás es algo de Ambiente —retiro de residuos, un reclamo de recolección, Puntos Verdes o los programas— contame de nuevo y lo vemos.';

update public.textos_bot
   set texto = E'Para gestionar este pedido especial (no es el retiro diario), necesito que tengas a mano:\n\n📸 una foto de lo que hay que retirar\n📍 tu dirección exacta\n\n⚠️ Regla de Oro: NO saques los residuos a la vereda todavía.\n⏳ Esperá nuestra confirmación de día y horario (usualmente a las 14:30 hs según tu zona).'
 where clave = 'retiro_requisitos'
   and texto = E'Para gestionar este pedido especial (no es el retiro diario), necesito que tengas a mano una foto de lo que hay que retirar y tu dirección exacta.\n\n⚠️ Regla de Oro: NO saques los residuos a la vereda todavía. Esperá nuestra confirmación de día y horario (usualmente a las 14:30 hs según tu zona).';

update public.textos_bot
   set texto = E'✅ Solicitud registrada.\n⏱️ {empresa} tiene un plazo de hasta {plazo} (vence el {vencimiento}).\n\n🗓️ Zona Norte: recolección Lun, Mié, Vie.\n🗓️ Zona Sur: recolección Mar, Jue, Sáb.\n\n🕝 Podrás sacar los residuos a las 14:30 hs del día que corresponda a tu zona una vez que te confirmemos.'
 where clave = 'retiro_confirmacion'
   and texto = E'✅ Solicitud registrada. {empresa} tiene un plazo de hasta {plazo} (vence el {vencimiento}).\n\nZona Norte: recolección Lun, Mié, Vie.\nZona Sur: recolección Mar, Jue, Sáb.\n\nPodrás sacar los residuos a las 14:30 hs del día que corresponda a tu zona una vez que te confirmemos.';

update public.textos_bot
   set texto = E'Para verificar el recorrido del camión necesito tres cosas:\n\n📍 Tu dirección exacta (si tu calle no tiene nombre ni número, mandame la ubicación de Google Maps)\n📸 Una foto de la basura no recolectada (opcional, pero ayuda)\n📅 ¿Desde cuándo no pasa el servicio?'
 where clave = 'reclamo_diagnostico'
   and texto = E'Para verificar el recorrido del camión necesito tres cosas:\n\n- Tu dirección exacta (si tu calle no tiene nombre ni número, mandame la ubicación de Google Maps)\n- Una foto de la basura no recolectada (opcional, pero ayuda)\n- ¿Desde cuándo no pasa el servicio?';

update public.textos_bot
   set texto = E'🏠 Tu domicilio está fuera de las 4 avenidas.\n\nPara coordinar el retiro necesito:\n\n👤 tu nombre\n📞 teléfono\n📍 dirección exacta\n📸 una foto de los reciclables limpios\n♻️ qué materiales son\n🕐 en qué franja horaria estás'
 where clave = 'separa_fuera_de_avenidas'
   and texto = E'Tu domicilio está fuera de las 4 avenidas. Para coordinar el retiro necesito: tu nombre, teléfono, dirección exacta, una foto de los reciclables limpios, qué materiales son y en qué franja horaria estás.';

update public.textos_bot
   set texto = E'Para que una cuadrilla lo encuentre necesito saber dónde está:\n\n📍 una esquina (por ejemplo, 9 de Julio y Matheu)\n🏠 calle y altura\n🗺️ o la ubicación de Google Maps\n\n📸 Si tenés una foto del lugar, mandala también.'
 where clave = 'basural_pedir_ubicacion'
   and texto = E'Para que una cuadrilla lo encuentre necesito saber dónde está: una esquina (por ejemplo, 9 de Julio y Matheu), calle y altura, o la ubicación de Google Maps. Si tenés una foto del lugar, mandala también.';

update public.textos_bot
   set texto = E'Gracias por escribirnos 🙏\n\n🕐 En este momento estamos fuera del horario de atención con asesores, que es {horario}.\n\n✅ Tu pedido quedó registrado y te respondemos por este chat en cuanto estemos disponibles.'
 where clave = 'asesor_fuera_de_horario'
   and texto = E'Gracias por escribirnos 🙏 En este momento estamos fuera del horario de atención con asesores, que es {horario}. Tu pedido quedó registrado y te respondemos por este chat en cuanto estemos disponibles.';

update public.textos_bot
   set texto = E'🤔 No tengo esa información con la certeza suficiente para respondértela.\n\n📝 Ya la registré para que el equipo de Ambiente la revise.\n📩 Si es urgente, podés escribir a la Dirección de Ambiente.'
 where clave = 'sin_respuesta'
   and texto = E'No tengo esa información con la certeza suficiente para respondértela. Ya la registré para que el equipo de Ambiente la revise. Si es urgente, podés escribir a la Dirección de Ambiente.';

update public.textos_bot
   set texto = E'✅ No te preocupes: registré tu pedido y le avisé a una persona del equipo de Ambiente para que te ayude a ubicar el lugar.\n\n💬 Te responden por este chat en el horario de atención.'
 where clave = 'ubicacion_sin_salida'
   and texto = E'No te preocupes: registré tu pedido y le avisé a una persona del equipo de Ambiente para que te ayude a ubicar el lugar. Te responden por este chat en el horario de atención.';

update public.textos_bot
   set texto = E'✅ Listo, ya le avisé al equipo de Ambiente: una persona va a ver tu pedido y te responden por acá en el horario de atención.\n\n💬 Si mientras tanto necesitás otra cosa, escribime.'
 where clave = 'asesor_confirmacion'
   and texto = E'Listo, ya le avisé al equipo de Ambiente: una persona va a ver tu pedido y te responden por acá en el horario de atención. Si mientras tanto necesitás otra cosa, escribime.';

update public.textos_bot
   set texto = E'🔎 Mirá, en la foto no llego a ver residuos: {detalle}.\n\n📸 ¿Podés mandar otra donde se vea lo que hay que retirar?\nSi es la única que tenés, mandámela de nuevo y sigo igual.'
 where clave = 'retiro_foto_no_corresponde'
   and texto = E'Mirá, en la foto no llego a ver residuos: {detalle}.\n\n¿Podés mandar otra donde se vea lo que hay que retirar? Si es la única que tenés, mandámela de nuevo y sigo igual.';

update public.textos_bot
   set texto = E'No hay problema.\n\n📍 Mandame la ubicación del lugar: {como}\n\n🧭 Si no podés, contame cómo llegar: el barrio y algo que esté cerca, como una escuela, una plaza o un negocio.'
 where clave = 'ubicacion_sin_direccion'
   and texto = E'No hay problema. Mandame la ubicación del lugar: {como} Si no podés, contame cómo llegar: el barrio y algo que esté cerca, como una escuela, una plaza o un negocio.';

update public.textos_bot
   set texto = E'🔎 Dale, escribime tu consulta y te busco la información.\n\nPuede ser sobre horarios de recolección, Puntos Verdes, reciclado o cualquier otro tema de Ambiente.'
 where clave = 'consulta_invitacion'
   and texto = E'Dale, escribime tu consulta y te busco la información. Puede ser sobre horarios de recolección, Puntos Verdes, reciclado o cualquier otro tema de Ambiente.';

update public.textos_bot
   set texto = E'📍 Indicame la Dirección Exacta (Calle y Número) y entre qué calles se encuentra.\n\n🗺️ Si tu calle no tiene nombre ni número, mandame la ubicación de Google Maps.'
 where clave = 'retiro_pedir_direccion'
   and texto = E'Indicame la Dirección Exacta (Calle y Número) y entre qué calles se encuentra. Si tu calle no tiene nombre ni número, mandame la ubicación de Google Maps.';

update public.textos_bot
   set texto = E'📚 Para solicitar un taller o una visita del programa EDUCÁ necesito:\n\n🏫 nombre de la institución\n📍 dirección\n👤 responsable a cargo\n👥 cantidad de alumnos'
 where clave = 'educa_requisitos'
   and texto = E'Para solicitar un taller o una visita del programa EDUCÁ necesito: nombre de la institución, dirección, responsable a cargo y cantidad de alumnos.';

update public.textos_bot
   set texto = E'✅ Reclamo generado para {direccion}.\n\n🛰️ Verificaremos el GPS del interno.\n⏱️ Si hubo una falla, {empresa} tiene {plazo} para normalizar el servicio.'
 where clave = 'reclamo_confirmacion'
   and texto = E'Reclamo generado para {direccion}. Verificaremos el GPS del interno. Si hubo una falla, {empresa} tiene {plazo} para normalizar el servicio.';

-- ---------------------------------------------------------------------------
-- 2 · Las respuestas de las derivaciones largas
--
-- Neumáticos, infracciones y alumbrado son de una o dos frases cortas y quedan
-- como están.
-- ---------------------------------------------------------------------------

update public.reglas_exclusion
   set respuesta = E'⚠️ Si sentís olor a gas, alejate del lugar y no acciones interruptores.\n\n📞 Este tipo de reclamo no corresponde a la competencia municipal: comunicate de inmediato con Naturgy o Gasnor.'
 where nombre = 'Fuga de gas'
   and respuesta = E'Si sentís olor a gas, alejate del lugar y no acciones interruptores. Este tipo de reclamo no corresponde a la competencia municipal: comunicate de inmediato con Naturgy o Gasnor.';

update public.reglas_exclusion
   set respuesta = E'💧 Te informamos que ese tipo de reclamo no corresponde a la competencia municipal. Corresponde al SAT (Aguas del Tucumán).\n\n📞 0800-444-1726 — línea gratuita, las 24 hs\n🌐 https://www.sat.com.ar'
 where nombre = 'Agua y cloacas (SAT)'
   and respuesta = E'Te informamos que ese tipo de reclamo no corresponde a la competencia municipal. Corresponde al SAT (Aguas del Tucumán).\n\n📞 0800-444-1726 — línea gratuita, las 24 hs\n🌐 https://www.sat.com.ar';

update public.reglas_exclusion
   set respuesta = E'🌳 Por las dimensiones, esto corresponde al área de Arbolado y Limpieza Urbana, no al retiro de residuos no habituales.\n\n👷 Lo derivamos para que lo evalúe una cuadrilla.'
 where nombre = 'Arbol caido o rama de gran porte'
   and respuesta = E'Por las dimensiones, esto corresponde al área de Arbolado y Limpieza Urbana, no al retiro de residuos no habituales. Lo derivamos para que lo evalúe una cuadrilla.';

update public.reglas_exclusion
   set respuesta = E'⚠️ Ese tipo de residuo requiere un tratamiento especial y no se retira por este circuito.\n\n📞 Un agente de Ambiente va a contactarte para indicarte cómo gestionarlo.'
 where nombre = 'Residuos peligrosos o patogenicos'
   and respuesta = E'Ese tipo de residuo requiere un tratamiento especial y no se retira por este circuito. Un agente de Ambiente va a contactarte para indicarte cómo gestionarlo.';

-- ---------------------------------------------------------------------------
-- 3 · El aviso de cuando un retiro pasa el límite
-- ---------------------------------------------------------------------------

update public.limites_volumen
   set texto_exceso = E'⚠️ Tu pedido excede el límite del servicio gratuito.\n\n🚛 Retiraremos hasta el máximo permitido.\n♻️ El resto debés llevarlo a un Punto Verde o contratar un contenedor privado.'
 where categoria = 'escombros'
   and texto_exceso = E'Tu pedido excede el límite del servicio gratuito. Retiraremos hasta el máximo permitido. El resto debés llevarlo a un Punto Verde o contratar un contenedor privado.';

update public.limites_volumen
   set texto_exceso = E'⚠️ Tu pedido excede el límite del servicio gratuito de poda.\n\n🚛 Retiraremos hasta el máximo permitido.\n♻️ El excedente podés acercarlo a un Punto Verde.'
 where categoria = 'poda'
   and texto_exceso = E'Tu pedido excede el límite del servicio gratuito de poda. Retiraremos hasta el máximo permitido. El excedente podés acercarlo a un Punto Verde.';

update public.limites_volumen
   set texto_exceso = E'⚠️ Tu pedido excede 1 m³, que es el límite del servicio gratuito.\n\n🚛 Retiraremos hasta el máximo permitido; el resto debés gestionarlo por Punto Verde o contenedor privado.'
 where categoria = 'voluminosos'
   and texto_exceso = E'Tu pedido excede 1 m³, que es el límite del servicio gratuito. Retiraremos hasta el máximo permitido; el resto debés gestionarlo por Punto Verde o contenedor privado.';

update public.limites_volumen
   set texto_exceso = E'⚠️ Tu pedido excede 1 m³, que es el límite del servicio gratuito.\n\n🚛 Retiraremos hasta el máximo permitido; el resto debés gestionarlo por Punto Verde o contenedor privado.'
 where categoria = 'otro'
   and texto_exceso = E'Tu pedido excede 1 m³, que es el límite del servicio gratuito. Retiraremos hasta el máximo permitido; el resto debés gestionarlo por Punto Verde o contenedor privado.';

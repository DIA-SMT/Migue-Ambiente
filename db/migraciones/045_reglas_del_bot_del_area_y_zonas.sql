-- ===========================================================================
-- 045 · Las reglas del bot de WhatsApp del área, y la zona de cada pedido
-- ===========================================================================
-- En diciembre de 2026 el área mandó dos documentos: las reglas con las que
-- respondía su bot de WhatsApp anterior, y una lista de lo que Migue todavía no
-- cubría. También ofreció «los mapas para que el bot detecte zona norte o zona
-- sur», con el enlace a su mapa de zonas de recolección. Esta migración guarda
-- lo que el código nuevo necesita en la base:
--
--   1. LA ZONA DE UN PUNTO. `zonas_recoleccion.poligono` guarda la forma de cada
--      zona en GeoJSON (en grados, WGS84). Con eso el bot sabe de qué zona es
--      una ubicación de Google Maps o una dirección que encontró en el mapa, y
--      le dice al vecino qué día entra su pedido en la orden. Los polígonos de
--      Norte y Sur se sembraron desde el mapa del área (capa
--      «zona_norte», reproyectada de EPSG:5345). Sólo se cargan si la zona no
--      tiene polígono: si alguien carga otro, no se pisa.
--
--      OJO: ese mapa trae también una frecuencia por zona (Norte «Mar, Mie y
--      Sáb», Sur «Lun, Mie y Vie») que NO coincide con los días de carga de
--      Reglas (Norte lunes, miércoles y viernes; Sur martes, jueves y sábado).
--      Parece la frecuencia de la recolección domiciliaria y no la de los
--      residuos no habituales, pero no está confirmado. El bot usa SIEMPRE los
--      días de Reglas; esta migración no los toca.
--
--   2. LO QUE SE SUPO DEL PEDIDO. `tickets` suma la zona, el punto, el día de
--      la orden, y el seguimiento: cuándo se le preguntó al vecino si el
--      servicio se hizo y qué contestó. El panel las lee; no las edita (la 044
--      dejó al panel cambiar sólo estado, fecha de resolución y notas, y lo que
--      dijo el vecino es evidencia, como el veredicto de la foto).
--
--   3. LAS REGLAS DEL BOT DEL ÁREA, como configuración editable: la hora de
--      corte de la orden (12:50), desde qué hora del día de carga corre el plazo
--      (16 h), el horario de los asesores (lunes a viernes de 8 a 13 h) y si se
--      buscan en el mapa las direcciones escritas.
--
--   4. «OTRO TIPO DE RESIDUO», la cuarta opción del retiro en el bot del área:
--      hasta 1 m³, y no lo que necesite equipamiento especial. Es una categoría
--      más de `limites_volumen`, así que hay que ampliar su CHECK.
--
--   5. COMPUTADORAS Y ELECTRÓNICOS como voluminosos, que pidió el área. Se
--      suman sólo las palabras que falten.
--
--   6. «ALGUIEN TIRA BASURA» SE TOMA COMO RECLAMO. Hasta ahora la regla
--      «Infracciones» contestaba «no se gestiona por este canal» a quien
--      escribía «tira basura», «mi vecino» o «denuncia», incluso si estaba
--      avisando de un volcadero. El bot del área lo tomaba como reclamo, con
--      foto, lugar, fecha y hora, y ahora Migue también. Se quitan esas tres
--      palabras de la regla; «multa», «infraccion» y «auto abandonado» siguen.
--
--   7. LOS TEXTOS de todo lo anterior, editables desde Conocimiento.
--
-- Todo tiene respaldo en el código: el deploy puede llegar antes que esta
-- migración, y el bot funciona como antes de la 045 hasta que se aplique.
--
-- Idempotente: `if not exists`, `on conflict do nothing`, y los `update` sólo
-- tocan lo que sigue como lo dejó la semilla.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1 · La forma de cada zona
-- ---------------------------------------------------------------------------
alter table public.zonas_recoleccion
  add column if not exists poligono jsonb;

comment on column public.zonas_recoleccion.poligono is
  'Forma de la zona en GeoJSON (Polygon o MultiPolygon, en grados WGS84: [longitud, latitud]). Con esto el bot sabe de qué zona es una ubicación. Vacío: la zona existe pero el bot no puede ubicar a nadie en ella.';

-- Norte y Sur, del mapa del área. Sólo si la zona todavía no tiene forma.
update public.zonas_recoleccion
   set poligono = '{"type":"MultiPolygon","coordinates":[[[[-65.232196,-26.824947],[-65.23241,-26.824976],[-65.247992,-26.821582],[-65.251038,-26.820939],[-65.25836,-26.819581],[-65.26304,-26.818723],[-65.265015,-26.818363],[-65.263041,-26.811418],[-65.260269,-26.801538],[-65.258695,-26.796906],[-65.256893,-26.791971],[-65.25001,-26.784406],[-65.249416,-26.783785],[-65.237051,-26.786825],[-65.227707,-26.788452],[-65.222901,-26.789406],[-65.222188,-26.788555],[-65.220186,-26.787178],[-65.21957,-26.786894],[-65.218931,-26.78676],[-65.218338,-26.786663],[-65.217356,-26.786849],[-65.216547,-26.787299],[-65.215887,-26.787944],[-65.21547,-26.788657],[-65.214926,-26.789553],[-65.214504,-26.790259],[-65.214132,-26.790635],[-65.213834,-26.791058],[-65.213864,-26.79132],[-65.209315,-26.792239],[-65.206709,-26.792774],[-65.20309,-26.793466],[-65.199368,-26.794237],[-65.19898,-26.793054],[-65.189527,-26.795327],[-65.188715,-26.795497],[-65.187316,-26.795478],[-65.186333,-26.795369],[-65.185418,-26.795014],[-65.184526,-26.794296],[-65.183909,-26.793529],[-65.183326,-26.792643],[-65.182969,-26.792516],[-65.182042,-26.792656],[-65.179995,-26.7931],[-65.179008,-26.793319],[-65.178253,-26.793179],[-65.177496,-26.792826],[-65.17638,-26.791854],[-65.175685,-26.791327],[-65.174143,-26.793415],[-65.173701,-26.794215],[-65.173273,-26.794861],[-65.172944,-26.795239],[-65.172653,-26.79554],[-65.173811,-26.800516],[-65.17584,-26.800149],[-65.176361,-26.802323],[-65.178592,-26.801876],[-65.181887,-26.809457],[-65.171297,-26.811585],[-65.173533,-26.821186],[-65.173818,-26.821835],[-65.174149,-26.822245],[-65.174242,-26.822809],[-65.174733,-26.824957],[-65.174636,-26.825585],[-65.174652,-26.826302],[-65.175008,-26.827772],[-65.176778,-26.836468],[-65.182882,-26.835301],[-65.189522,-26.833968],[-65.195185,-26.832859],[-65.203948,-26.831023],[-65.20467,-26.830903],[-65.204813,-26.830922],[-65.208979,-26.83019],[-65.21154,-26.829707],[-65.215713,-26.828916],[-65.218618,-26.828207],[-65.215467,-26.81621],[-65.215169,-26.816102],[-65.209541,-26.817154],[-65.207735,-26.817497],[-65.2075,-26.816292],[-65.207191,-26.81502],[-65.206877,-26.813625],[-65.223499,-26.793149],[-65.22362,-26.793589],[-65.224024,-26.795128],[-65.229022,-26.812846],[-65.229181,-26.813284],[-65.229792,-26.81453],[-65.23073,-26.817862],[-65.232196,-26.824947]]]]}'::jsonb
 where nombre = 'Zona Norte'
   and poligono is null;

update public.zonas_recoleccion
   set poligono = '{"type":"MultiPolygon","coordinates":[[[[-65.265018,-26.818366],[-65.258376,-26.819586],[-65.250286,-26.821089],[-65.243254,-26.822625],[-65.232421,-26.825018],[-65.232118,-26.824902],[-65.231343,-26.82067],[-65.230742,-26.817926],[-65.229781,-26.814536],[-65.229165,-26.813301],[-65.228404,-26.810943],[-65.224008,-26.795124],[-65.223486,-26.793175],[-65.212885,-26.806339],[-65.206884,-26.81363],[-65.207325,-26.815545],[-65.2075,-26.816272],[-65.207739,-26.817486],[-65.209536,-26.817141],[-65.212694,-26.816538],[-65.215174,-26.816094],[-65.215474,-26.816203],[-65.218623,-26.828208],[-65.215684,-26.828925],[-65.213777,-26.82928],[-65.208447,-26.830297],[-65.206342,-26.830662],[-65.204818,-26.830926],[-65.204667,-26.830907],[-65.203445,-26.831131],[-65.201827,-26.831542],[-65.192136,-26.833483],[-65.190169,-26.833872],[-65.176768,-26.836527],[-65.177557,-26.839242],[-65.177916,-26.840716],[-65.178801,-26.842734],[-65.180004,-26.844742],[-65.185144,-26.852939],[-65.187057,-26.85539],[-65.187796,-26.855216],[-65.188292,-26.85659],[-65.191072,-26.856023],[-65.191158,-26.855849],[-65.191445,-26.855629],[-65.191704,-26.855664],[-65.192138,-26.855839],[-65.192708,-26.855736],[-65.192969,-26.855511],[-65.193234,-26.855493],[-65.193318,-26.855724],[-65.192737,-26.85624],[-65.192557,-26.85644],[-65.192262,-26.856788],[-65.192128,-26.857528],[-65.192503,-26.858491],[-65.19255,-26.858978],[-65.192441,-26.859415],[-65.192397,-26.859804],[-65.19241,-26.860179],[-65.19294,-26.860951],[-65.194461,-26.862357],[-65.201621,-26.861047],[-65.204715,-26.869246],[-65.201109,-26.870094],[-65.202411,-26.871516],[-65.205775,-26.87552],[-65.212384,-26.874279],[-65.213633,-26.876335],[-65.215525,-26.876042],[-65.216769,-26.877421],[-65.217483,-26.878262],[-65.218594,-26.878923],[-65.219859,-26.879423],[-65.221912,-26.88578],[-65.222199,-26.886601],[-65.222174,-26.88855],[-65.221991,-26.889572],[-65.221695,-26.89071],[-65.221566,-26.890999],[-65.221541,-26.89148],[-65.222171,-26.891539],[-65.222618,-26.891592],[-65.223862,-26.892048],[-65.224773,-26.892579],[-65.225374,-26.892448],[-65.226132,-26.891797],[-65.226503,-26.891471],[-65.224014,-26.887126],[-65.228904,-26.886323],[-65.229916,-26.884654],[-65.229961,-26.876976],[-65.235657,-26.875547],[-65.241629,-26.874555],[-65.240118,-26.872774],[-65.262389,-26.868659],[-65.2628,-26.869272],[-65.267725,-26.868378],[-65.264762,-26.858254],[-65.264468,-26.857172],[-65.26716,-26.856644],[-65.266803,-26.855546],[-65.268049,-26.855434],[-65.267664,-26.854029],[-65.270365,-26.853453],[-65.271937,-26.853074],[-65.271009,-26.849236],[-65.271922,-26.849144],[-65.273176,-26.848958],[-65.273024,-26.848626],[-65.27235,-26.847464],[-65.271981,-26.84715],[-65.271689,-26.847021],[-65.270661,-26.846545],[-65.270208,-26.846478],[-65.269986,-26.846253],[-65.269597,-26.846031],[-65.269477,-26.845698],[-65.269249,-26.845033],[-65.268975,-26.844667],[-65.268777,-26.84446],[-65.268661,-26.844168],[-65.268562,-26.843814],[-65.268211,-26.843529],[-65.268235,-26.843176],[-65.268049,-26.842848],[-65.267777,-26.842196],[-65.266756,-26.841308],[-65.264324,-26.840064],[-65.266481,-26.839668],[-65.26988,-26.837898],[-65.269923,-26.837634],[-65.270004,-26.837056],[-65.270116,-26.836928],[-65.270312,-26.836753],[-65.270371,-26.836297],[-65.270233,-26.836006],[-65.270319,-26.834746],[-65.270516,-26.834571],[-65.270574,-26.834225],[-65.270947,-26.833742],[-65.271043,-26.83247],[-65.270907,-26.832199],[-65.270853,-26.831973],[-65.270204,-26.83185],[-65.270019,-26.831783],[-65.26993,-26.831539],[-65.269785,-26.831298],[-65.26953,-26.830956],[-65.269502,-26.830286],[-65.267843,-26.826833],[-65.26693,-26.825036],[-65.265838,-26.821618],[-65.265018,-26.818366]]]]}'::jsonb
 where nombre = 'Zona Sur'
   and poligono is null;

-- ---------------------------------------------------------------------------
-- 2 · Lo que se supo del pedido, y su seguimiento
-- ---------------------------------------------------------------------------
alter table public.tickets add column if not exists zone             text;
alter table public.tickets add column if not exists latitude         double precision;
alter table public.tickets add column if not exists longitude        double precision;
alter table public.tickets add column if not exists pickup_date      date;
alter table public.tickets add column if not exists followup_sent_at timestamptz;
alter table public.tickets add column if not exists fulfillment      text;
alter table public.tickets add column if not exists fulfillment_at   timestamptz;

-- El nombre del CHECK es explícito para poder pegarla dos veces.
alter table public.tickets drop constraint if exists tickets_fulfillment_check;
alter table public.tickets add constraint tickets_fulfillment_check
  check (fulfillment is null or fulfillment in ('cumplido', 'incumplido'));

comment on column public.tickets.zone is
  'Zona de recolección del lugar del pedido, si el bot la supo (por la ubicación de Google Maps o por la dirección encontrada en el mapa).';
comment on column public.tickets.pickup_date is
  'Día de la orden en que entra el pedido, según la zona y la hora de corte. Vacío si no se supo la zona.';
comment on column public.tickets.followup_sent_at is
  'Cuándo se le preguntó al vecino, al vencer el plazo, si el servicio se hizo. Se marca ANTES de enviar: es el candado que evita preguntar dos veces.';
comment on column public.tickets.fulfillment is
  'Lo que contestó el vecino: cumplido o incumplido. Un «cumplido» pasa el pedido a Resuelto si seguía En Proceso.';

-- El barrido del seguimiento busca pedidos En Proceso, sin preguntar, con el
-- plazo recién vencido. Este índice es exactamente esa consulta.
create index if not exists tickets_seguimiento_idx
  on public.tickets (sla_deadline)
  where status = 'En Proceso' and followup_sent_at is null;

-- El saludo busca el pedido en curso de ESTE vecino.
create index if not exists tickets_del_vecino_idx
  on public.tickets (channel, chat_id, created_at desc);

-- ---------------------------------------------------------------------------
-- 3 · Las reglas del bot del área, editables desde Reglas
-- ---------------------------------------------------------------------------
insert into public.configuracion (clave, valor, descripcion, categoria) values
  ('orden_hora_corte', '"12:50"'::jsonb,
   'Hasta qué hora un pedido de retiro entra en la orden del mismo día, si ese día es de carga en su zona. Después, va a la del próximo día de carga. Del bot de WhatsApp del área.',
   'negocio'),
  ('plazo_desde_hora', '16'::jsonb,
   'Cuando se sabe la zona, el plazo del retiro corre desde esta hora del día de carga, y no desde el momento del pedido. Del bot de WhatsApp del área.',
   'negocio'),
  ('geocodificar_direcciones', 'true'::jsonb,
   'Buscar en OpenStreetMap la dirección escrita por el vecino para saber su zona. Sólo sale la calle y la altura. Apagado, sólo se sabe la zona de quien manda la ubicación.',
   'negocio'),
  ('asesor_dias', '["lunes","martes","miercoles","jueves","viernes"]'::jsonb,
   'Días con atención de asesores. Fuera de estos días u horas, Migue avisa al vecino que su pedido quedó registrado.',
   'negocio'),
  ('asesor_desde', '8'::jsonb,
   'Hora en que empieza la atención de asesores.',
   'negocio'),
  ('asesor_hasta', '13'::jsonb,
   'Hora en que termina la atención de asesores.',
   'negocio')
on conflict (clave) do nothing;

-- ---------------------------------------------------------------------------
-- 4 · «Otro tipo de residuo»
-- ---------------------------------------------------------------------------
-- El CHECK de la 003 no tiene nombre propio: Postgres lo llamó
-- `limites_volumen_categoria_check`. Se rehace con «otro».
alter table public.limites_volumen drop constraint if exists limites_volumen_categoria_check;
alter table public.limites_volumen add constraint limites_volumen_categoria_check
  check (categoria in ('escombros', 'poda', 'voluminosos', 'otro'));

-- Sin palabras propias: «otro» se elige con el botón, no se adivina del texto.
insert into public.limites_volumen
  (categoria, etiqueta, limite_valor, limite_unidad, peso_max_bolsa_kg, accion_al_exceder, texto_exceso, palabras) values
  ('otro', 'Otro tipo de residuo', 1, 'm3', null, 'parcial_con_ticket',
   'Tu pedido excede 1 m³, que es el límite del servicio gratuito. Retiraremos hasta el máximo permitido; el resto debés gestionarlo por Punto Verde o contenedor privado.',
   '{}')
on conflict (categoria) do nothing;

-- ---------------------------------------------------------------------------
-- 5 · Computadoras y electrónicos son voluminosos
-- ---------------------------------------------------------------------------
-- Sólo las que falten, así no se duplican ni se pisa lo que haya sumado el área.
update public.limites_volumen
   set palabras = palabras || array(
         select p
           from unnest(array[
             'computadora','computadoras','impresora','impresoras','monitor','monitores',
             'notebook','notebooks','cpu','electronico','electronicos'
           ]) as p
          where not (p = any(palabras))
       )
 where categoria = 'voluminosos'
   and not (array[
             'computadora','computadoras','impresora','impresoras','monitor','monitores',
             'notebook','notebooks','cpu','electronico','electronicos'
           ] <@ palabras);

-- ---------------------------------------------------------------------------
-- 6 · Alguien tirando basura ya no es «fuera de alcance»
-- ---------------------------------------------------------------------------
update public.reglas_exclusion
   set palabras = array_remove(array_remove(array_remove(palabras, 'tira basura'), 'mi vecino'), 'denuncia')
 where nombre = 'Infracciones de vecinos o vehiculos'
   and palabras && array['tira basura', 'mi vecino', 'denuncia'];

-- ---------------------------------------------------------------------------
-- 7 · Los textos
-- ---------------------------------------------------------------------------
-- La forma de la tupla importa: la parsea `catalogo.claves.test.ts`. Ver la 033.
insert into public.textos_bot (clave, texto, descripcion, opcional) values
  ('retiro_confirmacion_zona',
   E'✅ Solicitud registrada.\n\n📍 {direccion} está en {zona}.\n📋 Tu pedido entra en la orden del {dia_carga}. Ese día sacá los residuos a la vereda a las {hora_sacar}.\n⏱️ Plazo máximo: {vencimiento}.\n\nCuando pase el servicio, escribime «listo» ✅',
   'Retiro: la confirmación cuando Migue sabe la zona. Acepta {direccion}, {zona}, {dia_carga} (el día de la orden), {hora_sacar} (de la zona), {vencimiento}, {plazo} y {empresa}. Sin zona se manda la confirmación de siempre.',
   false),
  ('retiro_otro_aviso',
   'Para «otro tipo de residuo» el retiro gratuito es de hasta 1 m³, y no incluye lo que necesite equipamiento especial para cargarlo.',
   'Retiro: lo que se le aclara al vecino que elige «Otro tipo de residuo».',
   false),
  ('asesor_fuera_de_horario',
   'Gracias por escribirnos 🙏 En este momento estamos fuera del horario de atención con asesores, que es {horario}. Tu pedido quedó registrado y te respondemos por este chat en cuanto estemos disponibles.',
   'Cuando piden un asesor fuera del horario de atención (Reglas). {horario} se arma con los días y horas de Reglas. Si lo dejan VACÍO, se confirma igual a cualquier hora.',
   true),
  ('pedido_activo_menu',
   'Tenés un pedido en curso: {tipo} en {direccion}. ¿Qué necesitás?',
   'Cuando saluda alguien con un retiro o un reclamo todavía abierto. Va con tres botones: hacer otro pedido, ver el pedido, hablar con un asesor. Acepta {tipo}, {direccion}, {zona}, {dia_carga} y {vencimiento}.',
   false),
  ('pedido_activo_detalle',
   E'📋 {tipo}\n📍 {direccion}\n{orden}⏱️ Plazo máximo: {vencimiento}\n\nCuando pase el servicio, escribime «listo» ✅',
   'El detalle del pedido en curso, cuando el vecino toca «Ver mi pedido». {orden} es el renglón del día de la orden, o nada si no se supo la zona.',
   false),
  ('seguimiento_plazo_pregunta',
   'Hola 👋 El plazo de tu pedido ({tipo} en {direccion}) venció el {vencimiento}. ¿El servicio ya se realizó?',
   'Lo que Migue pregunta cuando vence el plazo de un retiro o un reclamo, con dos botones. Sale por Telegram y por el chat web; por WhatsApp no, porque Meta exige una plantilla aprobada. Si lo dejan VACÍO, no se pregunta.',
   true),
  ('seguimiento_cumplido',
   '¡Muchas gracias por avisarnos! 🙏💚 Nos alegra que el servicio se haya realizado. Cualquier otra cosa que necesites, escribime.',
   'Cuando el vecino confirma que el servicio se hizo (con el botón o escribiendo «listo»). El pedido pasa a Resuelto.',
   false),
  ('seguimiento_incumplido',
   'Lamentamos que todavía no se haya hecho 🙏 Ya le avisé al equipo de Ambiente: una persona va a tomar tu caso y te responde por este chat.',
   'Cuando el vecino dice que el servicio NO se hizo. Queda como incumplido y se crea un pedido de asesor.',
   false),
  ('arrojo_pedir_tipo',
   'Contame, ¿quién estaba tirando la basura?',
   'Alguien tira basura: la primera pregunta, con dos botones (un vehículo, una persona).',
   false),
  ('arrojo_pedir_foto_vehiculo',
   'Mandame una foto del vehículo donde se lea la patente. Si no tenés, escribí «sin foto» y contame la patente o cómo era.',
   'Alguien tira basura, si es un vehículo: pide la foto con la patente.',
   false),
  ('arrojo_pedir_foto_persona',
   'Mandame una foto donde se vea a la persona o de dónde salió (la casa, el negocio). Si no tenés, escribí «sin foto» y lo registro igual.',
   'Alguien tira basura, si es una persona: pide una foto que ayude a identificar de dónde es.',
   false),
  ('arrojo_pedir_ubicacion',
   '¿Dónde pasó? Una dirección con altura, una esquina o la ubicación de Google Maps.',
   'Alguien tira basura: pide el lugar.',
   false),
  ('arrojo_pedir_cuando',
   '¿Qué día y a qué hora pasó? Si sabés algo más —la patente, quién fue, de qué casa salió—, contámelo también.',
   'Alguien tira basura: pide la fecha, la hora y cualquier otro dato. Lo que conteste va a las notas del ticket.',
   false),
  ('arrojo_confirmacion',
   '✅ Registré tu reclamo en {direccion}. El equipo de Ambiente lo va a revisar. Gracias por avisar.',
   'Alguien tira basura: la confirmación. Acepta {direccion}. A propósito no promete plazo.',
   false)
on conflict (clave) do nothing;

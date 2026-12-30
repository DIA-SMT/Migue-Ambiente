# Cómo está armado Migue Ambiente

El mapa para quien llega nuevo: qué procesos corren, por dónde pasa un mensaje
de un vecino, dónde queda cada dato y qué quiere decir cada palabra que se usa
en el código. No reemplaza a los README de cada carpeta: les dice dónde entrar.

> Verificado contra el código el 16/12/2026 (commit `e2a655d`). Lo que trajo la
> migración 045 —zonas con forma, el pedido en curso, el seguimiento del plazo,
> el reclamo por alguien que tira basura y el mapa del panel— se verificó el
> 17/12/2026, y lo de la 047 —los barrios y distritos de CIMBA y el
> geocodificador con sus reglas— el 18/12/2026. La orden del día del panel y lo
> de la 049 —la foto del retiro contra lo declarado— se verificaron el
> 21/12/2026 con las pruebas y el panel contra datos inventados, no en
> producción; lo de la 050 —la dirección exacta, sólo la ciudad, los domingos
> y las patentes—, el mismo día y sólo con las pruebas. Lo de la 051 —los
> retiros que decide un asesor y la respuesta desde el panel— se verificó el
> 23/12/2026 con las pruebas, y con el chat web y el panel en un navegador
> contra datos inventados; la entrega por Telegram, sólo con las pruebas. La
> orden de servicio en Word y los pendientes en la orden del día se verificaron
> el 29/12/2026 con las pruebas, el panel en un navegador contra datos
> inventados y el archivo contra el esquema de Word; el 30/12/2026, ya en
> producción, se bajó una orden del panel y se abrió bien en Word. Lo del
> número oculto en WhatsApp se verificó el mismo día con las pruebas y contra la
> guía de Meta, no con un WhatsApp real: el canal todavía no está encendido. Si
> cambiás algo de lo que se cuenta acá —un proceso, un canal, una tabla, el
> orden de resolución—, actualizá esta página en el mismo PR.

---

## En una imagen

```mermaid
flowchart LR
  vecino(["Vecino"])
  personal(["Personal del área"])

  subgraph vps["VPS compartida · PM2 detrás de nginx"]
    chat["migue-chat<br/>Next.js :3034"]
    bot["migue-ambiente<br/>canales + @migue/dominio"]
    worker["migue-worker<br/>cola de trabajos"]
    panel["migue-panel<br/>Next.js :3001"]
    redis[("Redis<br/>estado de flujo<br/>sesiones del chat")]
  end

  subgraph supabase["Supabase · São Paulo"]
    pg[("Postgres + RLS")]
    st[("Storage<br/>documentos · media")]
    auth["Auth"]
  end

  tg["Telegram"]
  wa["WhatsApp Cloud API"]
  or["OpenRouter<br/>router · respuesta · visión"]
  osm["OpenStreetMap<br/>Nominatim · mosaicos"]

  vecino --> tg
  vecino --> wa
  vecino -->|navegador| chat
  tg <-->|long polling| bot
  wa -->|"webhook :3002"| bot
  chat -->|"/api/chat/* → :3033"| bot
  bot <--> redis
  bot -->|service_role| pg
  bot --> st
  bot --> or
  bot -->|"sólo calle y altura"| osm
  worker -->|service_role| pg
  worker <--> st
  personal --> panel
  panel --> auth
  panel -->|"clave anon + RLS"| pg
  panel --> st
  personal -.->|"mosaicos del mapa"| osm
```

Tres cosas para retener de la imagen:

- **Hay un solo cerebro.** Telegram, WhatsApp y el chat web entran al mismo
  proceso y terminan en la misma función, `procesarMensaje`. Los canales sólo
  traducen.
- **La base no está en la VPS.** Es Supabase, y se usan su Postgres, su Auth y su
  Storage. Ver [`infra/subir-otro-proyecto.md`](../infra/subir-otro-proyecto.md).
- **Hay dos niveles de acceso a la base.** El bot y el worker usan la clave
  `service_role`, que pasa por encima de RLS. El panel usa la clave anónima más
  la sesión de la persona, y RLS decide qué ve. El chat no tiene ninguna clave.

---

## Los procesos

Los cuatro están registrados en [`platform/bots.json`](../platform/bots.json), que
genera la configuración de PM2. Todos con `instances: 1`; más abajo está por qué.

| Proceso PM2 | Código | Qué hace | Escucha en | Credenciales |
|---|---|---|---|---|
| `migue-ambiente` | [`bots/migue-ambiente/src/index.ts`](../platform/bots/migue-ambiente/src/index.ts) | Atiende los tres canales y corre los barridos de la encuesta de cierre, del seguimiento del plazo y de las respuestas de los asesores | `:3033` API del chat (si `CHAT_URL`) · `:3002` webhook de WhatsApp (si está encendido) | `service_role`, Telegram, OpenRouter, WhatsApp |
| `migue-worker` | [`bots/migue-ambiente/src/worker/index.ts`](../platform/bots/migue-ambiente/src/worker/index.ts) | Indexa documentos y archiva fotos | nada: consulta la cola | `service_role`, tokens de canal para bajar fotos |
| `migue-panel` | [`platform/panel`](../platform/panel) | El panel de gestión del área | `:3001` | clave anónima + Supabase Auth |
| `migue-chat` | [`platform/chat`](../platform/chat) | La página pública del chat | `:3034` | ninguna |

Todos los puertos escuchan sólo en `127.0.0.1`. Lo que llega de afuera entra por
nginx. La VPS la comparten una veintena de proyectos de otros equipos: antes de
tocar algo ahí, leé [`infra/subir-otro-proyecto.md`](../infra/subir-otro-proyecto.md).

**Por qué `instances: 1`.** El límite de frecuencia por vecino vive en la memoria
del proceso ([`canal/limite.ts`](../platform/bots/migue-ambiente/src/canal/limite.ts)),
y los puertos `3002` y `3033` los puede tomar un solo proceso. Con dos
instancias, la segunda no arranca y el límite se parte en dos.

**Los canales se encienden con variables**, todas en el `.env` del bot (la
lista completa está en [`.env.example`](../.env.example)):

| Canal | Se enciende con | Si falta |
|---|---|---|
| Telegram | `TELEGRAM_BOT_TOKEN` | el bot no arranca |
| WhatsApp | las cuatro `WHATSAPP_*`: `APP_SECRET`, `VERIFY_TOKEN`, `TOKEN`, `PHONE_NUMBER_ID` | el canal queda apagado; con algunas sí y otras no, avisa fuerte en el log |
| Chat web | `CHAT_URL` | el chat queda apagado |
| Invitación al chat | `CHAT_INVITAR_DESDE=telegram,whatsapp` | los canales conversan normalmente |

Un canal que **invita** deja de conversar: a todo lo que el vecino escriba le
contesta con un botón que abre el chat web, con un enlace sólo suyo
([`canal/invitacion.ts`](../platform/bots/migue-ambiente/src/canal/invitacion.ts)).

**En WhatsApp el vecino puede ocultar su número.** Si usa un nombre de usuario y
nunca nos escribió con el número a la vista, Meta no lo manda: llega un
identificador («AR.1349…»), que es lo que se guarda como usuario del canal, y el
teléfono queda vacío. Se le contesta igual, pero Meta pide ese identificador en
otro campo: lo resuelve `cuerpoDeEnvio`
([`whatsapp/cliente.ts`](../platform/bots/migue-ambiente/src/canal/whatsapp/cliente.ts)),
así la encuesta de cierre también le llega. Si más adelante el número aparece,
para Migue es otro vecino y la charla empieza de nuevo. La
[guía de Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids/)
dice cuándo manda el número y cuándo no.

**El geocodificador no necesita credencial.** Para saber en qué zona cae una
dirección escrita, el bot le pregunta a Nominatim, el buscador de
OpenStreetMap
([`geocodificador.ts`](../platform/bots/migue-ambiente/src/geocodificador.ts)).
Sale sólo la calle y la altura, nunca el nombre, el teléfono ni el departamento;
se acepta sólo la casa con la altura pedida, se respeta el límite de una
consulta por segundo del servicio público y lo ya buscado se recuerda en
memoria. Distingue dos respuestas: **«no la encontré»**, y el trámite le pide al
vecino su ubicación (ver [los trámites](#los-trámites)), y **no pude
preguntar**, y el trámite sigue sin zona y sin pedirle nada, porque el problema es
nuestro. OpenStreetMap no tiene todas las alturas: medido el 23/12/2026 con
cuarenta alturas inventadas sobre calles conocidas, encontró 28; en las otras 12
conoce la calle y no el número. Qué dirección se busca lo decide cada trámite (`lugarParaElMapa`): la misma que va a guardar como lugar,
y nada más. En «Alguien tira basura», mientras se pide la foto de la patente,
se busca sólo lo que el vecino presenta como lugar («fue en Lamadrid 550»),
para no mandar afuera la descripción de un vehículo. `NOMINATIM_URL` apunta a
otra instancia si algún día hace falta; vacía, usa la pública. Se apaga desde
Reglas con `geocodificar_direcciones`.

Cómo pregunta lo aprendió CIMBA, el sistema de bacheo de la Municipalidad, con
miles de direcciones de esta misma ciudad, y se trajo en diciembre de 2026: la
consulta estructurada (calle y altura por separado) con varios candidatos, y si
no trae nada, el texto libre; «Av.» como Avenida, y los nombres que ningún
buscador reconoce, como «Cris Alvarez» por Crisóstomo Álvarez
([`reglas/calles.ts`](../platform/packages/migue-dominio/src/reglas/calles.ts)).
Antes se aceptaba cualquier resultado a nivel casa, y «Gral. Paz 1200» caía en
una casa de otra calle que tenía «Gral.» en el nombre.

---

## El camino de un mensaje

```mermaid
flowchart TD
  entra["El canal recibe y normaliza<br/>a un MensajeEntrante"] --> dup{"¿Reintento ya visto?"}
  dup -->|sí| fin0["No hace nada"]
  dup -->|no| exc{"1 · ¿Coincide una regla<br/>de exclusión?"}
  exc -->|sí| deriva["Deriva al organismo que corresponde<br/>(gas, agua, alumbrado…)"]
  exc -->|no| voto{"2 · ¿Tocó un botón de voto?"}
  voto -->|sí| registra["Registra el voto"]
  voto -->|no| pedido{"2c · ¿Contesta por su pedido?<br/>(sí / no al vencer, «ya pasaron»)"}
  pedido -->|sí| cumple["Registra si se cumplió;<br/>si no, avisa al área"]
  pedido -->|no| corrige{"2d · ¿Quiere corregir la<br/>dirección de su retiro?"}
  corrige -->|sí| cambia["Le pide la nueva y la cambia"]
  corrige -->|no| flujo{"3 · ¿Hay un trámite a medias?"}
  flujo -->|sí| sigue["Avanza el flujo"]
  flujo -->|no| router["4 · El router clasifica"]
  router --> tramite["Empieza un trámite"]
  router --> conoc["5 · Busca en el conocimiento"]
  router --> otros["Saludo, despedida,<br/>pedido de asesor, menú"]
  conoc --> responde["Responde"]
  conoc --> nosabe["Admite que no sabe<br/>y lo anota en sin_respuesta"]
```

Paso a paso, con el archivo donde vive cada cosa:

1. **El canal recibe y traduce.** Cada canal tiene un `normalizar.ts` que
   convierte lo que llega en un `MensajeEntrante` igual para todos
   ([`mensajeria.ts`](../platform/packages/migue-dominio/src/mensajeria.ts)), y
   pasa por el límite de frecuencia. Telegram pregunta por mensajes nuevos (*long
   polling*); WhatsApp recibe un POST de Meta por cada mensaje, contesta 200 y
   recién después procesa
   ([`whatsapp/webhook.ts`](../platform/bots/migue-ambiente/src/canal/whatsapp/webhook.ts));
   el chat web recibe el turno por HTTP.
2. **El orquestador decide.** `procesarMensaje`
   ([`nucleo/orquestador.ts`](../platform/packages/migue-dominio/src/nucleo/orquestador.ts))
   trae el catálogo, abre o retoma la conversación, guarda el mensaje y descarta
   los reintentos (mismo id de mensaje del canal, ver la migración 035). Después
   resuelve en el orden de la figura. **El orden es la política**: un «hay olor
   a gas» en medio de un pedido de escombros se deriva en el acto, no al terminar
   el pedido. El paso 2c atiende la respuesta a la pregunta del vencimiento y
   el «ya pasaron» escrito (ver [el pedido en curso](#el-pedido-en-curso-y-el-seguimiento-del-plazo)):
   va antes del trámite a medias porque el botón trae el id de un pedido ya
   registrado y no tiene nada que ver con lo que se esté pidiendo ahora. El 2d,
   que [corrige la dirección de un retiro](#corregir-la-dirección-de-un-retiro),
   va ahí por lo mismo, pero no pisa el trámite: le dice al vecino que lo termine
   primero.
3. **Los flujos devuelven efectos como datos.** Un trámite es un reductor puro
   ([`flujos/motor.ts`](../platform/packages/migue-dominio/src/flujos/motor.ts)):
   recibe el estado y el mensaje, y devuelve el próximo paso, los mensajes y una
   lista de efectos —«crear este ticket», «guardar esta foto»—. El estado del
   flujo se guarda en Redis
   ([`nucleo/almacen.ts`](../platform/packages/migue-dominio/src/nucleo/almacen.ts)).
4. **Los efectos se aplican en serie.**
   [`datos/efectos.ts`](../platform/packages/migue-dominio/src/datos/efectos.ts)
   es el único lugar donde la lógica pura se vuelve escritura. Un efecto que
   falla no corta la conversación: el vecino ya recibió su confirmación, y el
   fallo queda registrado para revisarlo. La excepción es corregir una dirección:
   ahí los efectos se aplican antes de contestar, y si falla no se confirma. Un
   vecino que cree que la corrigió no vuelve a avisar, y el camión va a la otra
   casa.
5. **El canal entrega.** Cada canal tiene un `renderizar.ts` que traduce los
   `MensajeSaliente` a botones de Telegram, listas de WhatsApp o burbujas del
   chat. Cada saliente queda guardado en `mensajes` con su traza: intención,
   origen de la respuesta, modelo, tokens, costo y latencia.

Gracias a esa separación, el bucle completo —incluida la creación de tickets—
se prueba sin Telegram, sin Redis y sin base: los tests usan los puertos falsos
de [`nucleo/_puertos.ts`](../platform/packages/migue-dominio/src/nucleo/_puertos.ts).

### Las consultas libres

- **El router** ([`ia/router.ts`](../platform/packages/migue-dominio/src/ia/router.ts))
  primero prueba atajos sin modelo (`/start`, un saludo, una despedida, un
  pedido de hablar con una persona) y, si no alcanza, le pregunta al modelo de
  `modelo_router`. Con la intención y la
  confianza, `decidir()` elige qué hacer.
- **Cuánto razona cada modelo lo fija el código, no el panel.** Los modelos de
  2026 razonan antes de contestar y lo descuentan del mismo cupo que la
  respuesta: con un cupo chico devuelven un texto vacío, sin error. Por eso cada
  tarea declara su razonamiento y su cupo
  ([`ia/cliente.ts`](../platform/packages/migue-dominio/src/ia/cliente.ts)):
  poco para clasificar y redactar, nada para ampliar la búsqueda y mirar fotos.
  A un modelo que no deja apagarlo se le pide poco. Así se puede cambiar de
  modelo sin tocar el código, aunque conviene medirlo antes con
  [`medir-clasificador.mjs`](../platform/packages/migue-dominio/herramientas/medir-clasificador.mjs).
- **El conocimiento** ([`conocimiento/`](../platform/packages/migue-dominio/src/conocimiento))
  busca con la función `buscar_conocimiento` de la base (texto completo en
  español sin tildes, más tolerancia a errores de tipeo) en una escala de
  confianza:
  1. **respuesta fija**: el texto exacto que escribió el área, enviado sin pasar
     por el modelo;
  2. **FAQ**: una respuesta escrita por una persona, que el modelo adapta;
  3. **fragmento de documento**: el modelo sintetiza, y ahí es donde se puede
     equivocar.
- **Ante la duda, no responder.** El modelo de `modelo_respuesta` devuelve un
  JSON con un campo explícito para decir que no puede responder. Lo que no se
  supo contestar queda en `sin_respuesta`, que en el panel es la lista de
  trabajo para escribir FAQs.
- **Cómo se ve la respuesta.** El prompt de
  [`conocimiento/responder.ts`](../platform/packages/migue-dominio/src/conocimiento/responder.ts)
  fija, fuera del estilo que se edita en el panel, la forma del texto: plano,
  sin markdown, y cuando enumera tres cosas o más, una por renglón con un ícono
  y todos sus detalles. Está fijo en el código porque la forma la deciden los
  canales, que muestran los saltos de renglón y los íconos pero no el markdown,
  y porque un estilo propio cargado en el panel la borraría sin que nadie lo
  note. Se sumó el 18/12/2026, cuando el área mostró una respuesta que
  enumeraba ocho servicios en un solo párrafo. Los textos fijos del bot siguen
  la misma forma desde la migración 048.
- **El menú, una vez.** Si el vecino insiste con algo que sigue sin encajar, se
  lo deriva a Migue, el asistente general del municipio (`enlace_migue`). Ver la
  migración 026.

### Los trámites

| Flujo | Archivo | Genera | Mira la foto en el paso |
|---|---|---|---|
| `retiro_no_habitual` | [`retiroNoHabitual.ts`](../platform/packages/migue-dominio/src/flujos/retiroNoHabitual.ts) | ticket «Pedido No Habitual», o un pedido de asesor si no lo carga solo | en cualquiera hasta tener la foto: `residuo`, `presentacion`, `cantidad`, `foto` |
| `reclamo_recoleccion` | [`reclamoRecoleccion.ts`](../platform/packages/migue-dominio/src/flujos/reclamoRecoleccion.ts) | ticket «Falta de Recolección» | `diagnostico`, `ubicacion` |
| `reclamo_basural` | [`reclamoBasural.ts`](../platform/packages/migue-dominio/src/flujos/reclamoBasural.ts) | ticket «Basural o Volcadero» | `ubicacion`, `foto` |
| `reclamo_arrojo` | [`reclamoArrojo.ts`](../platform/packages/migue-dominio/src/flujos/reclamoArrojo.ts) | ticket «Vehículo arrojando basura» o «Persona arrojando basura»; sin una foto que sirva, un [aviso sin evidencia clara](#los-avisos-sin-evidencia-clara) | `foto_vehiculo` (la patente), `foto_persona`, `ubicacion` (si todavía no hay una que sirva) |
| `programa_educa`, `programa_transforma`, `programa_separa` | [`programas.ts`](../platform/packages/migue-dominio/src/flujos/programas.ts) | solicitud en `program_requests` | — |
| `pedido_activo` | [`pedidoActivo.ts`](../platform/packages/migue-dominio/src/flujos/pedidoActivo.ts) | nada: muestra el pedido en curso o pasa al asesor | — |
| `corregir_direccion` | [`corregirDireccion.ts`](../platform/packages/migue-dominio/src/flujos/corregirDireccion.ts) | nada nuevo: cambia la dirección de un retiro ya cargado | — |

**El retiro: qué carga Migue y qué decide un asesor.** Lo definió el área el
23/12/2026. Pregunta en este orden: qué es, si está embolsado o suelto
(escombros y poda), cuánto, la foto y la dirección. Lo que el vecino ya dijo no se
vuelve a preguntar.

| Tipo | Se carga | Lo decide un asesor |
|---|---|---|
| Escombros | Embolsados y hasta el límite | Sueltos, por encima del límite, o si la foto no coincide con lo declarado |
| Poda | Embolsada y hasta el límite | Suelta o con troncos, o por encima del límite |
| Muebles y artefactos | Hasta el límite, contados de a uno | Por encima del límite, o si la foto no se puede analizar |
| Otro | Hasta el límite | Por encima del límite |

Los límites, su unidad y qué hacer al pasarse salen de Reglas. Cuando lo decide
un asesor **no se carga ningún ticket**: Migue le avisa al vecino, le pide igual la
foto y la dirección y crea un pedido de asesor con todo eso (ver
[el pedido de asesor](#el-pedido-de-asesor-y-su-respuesta)). Al vecino no se le
promete día ni plazo, y si la foto no coincidió no se le dice, porque es la
estimación de un modelo.

**La zona y el día de la orden.** Con un pin, o con una dirección que el
geocodificador ubicó, el trámite sabe en qué zona cae el lugar: lo compara con
los polígonos de `zonas_recoleccion`
([`reglas/zonas.ts`](../platform/packages/migue-dominio/src/reglas/zonas.ts)). El
retiro le dice al vecino qué día entra en la orden de su zona —el primero de
sus días de carga, hoy incluido si escribe antes de la hora de corte— y el
plazo corre desde las 16 h de ese día, como hacía el bot de WhatsApp del área.
Los reclamos guardan la zona y el punto, para el mapa del panel. Un pin
impreciso (más de 150 m) no decide la zona, y sin zona todo sigue como antes de
la 045: el plazo corre desde el pedido.

**El barrio y el distrito.** Desde la 047 cada pedido guarda también su barrio
y su distrito, con las capas del GIS municipal que usa CIMBA
([`territorio/`](../platform/packages/migue-dominio/src/territorio),
[`reglas/territorio.ts`](../platform/packages/migue-dominio/src/reglas/territorio.ts)):
salen del punto, con 50 m de tolerancia en el borde como en CIMBA, o del barrio
que nombró el vecino («barrio Oeste II, manzana C casa 14»). Sin punto, si ese
barrio cae entero en una zona, también dice la zona y con ella el día de la
orden: es para quien vive donde las calles no tienen nombre ni altura. Si el
barrio cruza el borde, no se decide. Se apaga desde Reglas con
`ubicar_por_barrio`.

**Cuando el mapa no encuentra la dirección.** Vale para todos los trámites que
piden una (052, punto 12 de las correcciones del área). El bot dice que no la
encontró, pide la ubicación con las instrucciones de cada canal y ofrece «No
puedo». Con la ubicación, el pedido guarda las dos: lo escrito y el enlace del
mapa. Con «No puedo», se carga lo escrito y queda **sin verificar en el mapa**, que
se ve en la bandeja, en la ficha, en el pedido de asesor y en la orden del día. Si
el vecino escribe otra dirección, se busca esa. La pregunta no gasta los intentos
del paso, y un «no» o un «no quiero» ahí es «no puedo», no «cancelar». Vaciar
`ubicacion_no_encontrada` desde el panel la apaga: se carga siempre con la
marca. Una manzana y casa no se pregunta, porque no es algo que un mapa tenga.

Las esquinas todavía no se ubican en el mapa, así que **a quien da una esquina
siempre se le pide la ubicación**. CIMBA las ubica cruzando el trazado de las
calles de OpenStreetMap, que baja una vez de Overpass; el 18/12/2026 no se pudo
bajar desde el entorno de trabajo, y queda pendiente.

**Lo que el vecino ya dijo no se le vuelve a preguntar.** Los trámites que piden
un lugar leen el mensaje con que el vecino los pidió (`iniciar`) y lo que manda
mientras se le pide otra cosa: «no pasa el camión por Lamadrid 550 hace 3
días» ya dice dónde y desde cuándo, y el epígrafe de la foto de un retiro puede
traer la dirección y la cantidad. Cuando lo anotan, se lo confirman («Anoté el
lugar: …») y siguen con lo que falta. Hay dos cuidados:

- **El reclamo por falta de recolección no se registra sin darle un turno al
  vecino.** Si ya dijo dónde, el bot le pide sólo lo que falta (`reclamo_completar`, de
  la 046) y le deja el aviso para cancelar si sólo quería saber su turno.
- **Antes de la pregunta del lugar, se toma sólo lo inequívoco.** El retiro no
  toma una esquina suelta, porque «ropero y cama» tiene esa forma. «Alguien tira
  basura» no toma calle y altura sueltas mientras se pide la foto de la
  patente, porque «un Corsa 2008» también tiene esa forma. Ver
  [el README del dominio](../platform/packages/migue-dominio/README.md#la-dirección-escrita-se-busca-afuera-con-lo-mínimo).

**Lo que no se acepta, y por qué** (correcciones del área del 21/12/2026). El
paso «¿dónde es?» que comparten todos los trámites
([`ubicacionEnFlujo.ts`](../platform/packages/migue-dominio/src/flujos/ubicacionEnFlujo.ts))
no acepta dos cosas:

- **Una altura redonda** («Jujuy al 4000»), que es una cuadra y no una casa. Se
  le pide el número exacto o entre qué calles está. Si contesta sólo la altura
  o el «entre», se arma con la calle que ya dijo.
- **Un lugar fuera de San Miguel de Tucumán.** Termina el trámite sin cargar
  nada. Se decide cuando nombra otro municipio como la localidad de la
  dirección, o cuando la ubicación que mandó él cae fuera de todos los
  distritos de la ciudad. El punto que pone el geocodificador no alcanza para
  rechazar: busca en un rectángulo que abarca municipios vecinos y puede
  confundir una calle de acá con una homónima de allá.

Un lugar dicho antes de que se le pregunte dónde, que no se acepta, no se anota:
el paso de la dirección lo pide y, si lo repite, le explica por qué.

En el reclamo por falta de recolección, un reclamo por un domingo no se carga:
los domingos no hay recolección. Lo que el vecino ya dijo queda, y si nombra
otro día se registra. En «alguien tira basura», si la foto sirve, a un vehículo
se le pide además la patente escrita, con formato argentino
([`reglas/patente.ts`](../platform/packages/migue-dominio/src/reglas/patente.ts));
si no lo tiene, se le pide de nuevo. A la tercera, el reclamo se carga igual con la
que el modelo leyó en la foto, y las notas piden confirmarla.

Las reglas que usan los flujos —cantidades, volumen, plazos, direcciones,
ubicación de Google Maps, zonas, horario de los asesores— están en
[`reglas/`](../platform/packages/migue-dominio/src/reglas), y sus decisiones
están explicadas en el
[README del dominio](../platform/packages/migue-dominio/README.md).

### Las fotos

Hay dos momentos distintos, y conviene no confundirlos:

1. **Durante el turno, el bot mira la foto.** Si el paso lo justifica (ver la
   tabla), [`vision.ts`](../platform/bots/migue-ambiente/src/vision.ts) baja los
   bytes del canal y se los pasa al modelo de `modelo_vision`. El veredicto queda
   en el ticket. Nunca bloquea: si algo falla, el veredicto es `no_evaluada` y el
   trámite sigue. Vaciar `modelo_vision` apaga la visión; se hace en
   Supabase, porque el panel lo muestra de sólo lectura.
   En el retiro, la misma llamada estima además cuánto se ve (bolsas, metros
   cúbicos o unidades) y si está embolsado, suelto o mixto. Al cerrar el
   trámite, [`reglas/fotoYDeclarado.ts`](../platform/packages/migue-dominio/src/reglas/fotoYDeclarado.ts)
   lo compara con lo declarado. No coincide si la foto pasa el límite y lo
   declarado no, si muestra el triple o más de lo declarado, o si algo que el
   vecino dijo embolsado se ve suelto. **En escombros, eso lo decide un asesor**
   (051). **En el resto, marca y no frena**: el ticket sale con el motivo
   (`photo_mismatch`, de la 049), que se ve en la bandeja, en la ficha y en la
   orden del día. En muebles, además, una foto que no se pudo analizar pasa al
   asesor; por eso, **con la visión apagada o caída, todos los retiros de muebles
   pasan por una persona**. Al vecino no se le dice nada de esto. Se sumó el
   21/12/2026, cuando el área mostró «bolsitas» que en la foto eran cincuenta.
2. **Después, el worker la archiva.** El efecto `guardar_media` encola un trabajo
   `descargar_media`, que va antes que los documentos porque hay un vecino del
   otro lado. El worker baja la foto, la guarda en el bucket `media`, en la
   carpeta del trámite, y la enlaza en el ticket, en la solicitud del programa,
   en el pedido de asesor o en el aviso sin evidencia: en el que tenga esa
   referencia.

En Telegram y en WhatsApp la foto vive en sus servidores y guardamos una
referencia. En el chat web el canal somos nosotros: la foto se sube primero a
`media/entrada-web/`
([`canal/web/fotos.ts`](../platform/bots/migue-ambiente/src/canal/web/fotos.ts)).

### Los avisos sin evidencia clara

Sin una foto donde se vea quién tiró la basura no se puede labrar una multa. El
área pidió no tomar esos reclamos, y tampoco decírselo al vecino (puntos 18 y 19 de
las correcciones del 21/12/2026, 053). Entonces, en «alguien tira basura», **la foto
decide qué se crea**:

| La foto | Qué se crea | Qué lee el vecino |
|---|---|---|
| Se lee la patente, o se ve a la persona o de qué casa o negocio salió | Un ticket, como siempre | «Registré tu reclamo en…» |
| No mandó, no se ve quién fue, o no se pudo analizar | Una fila en `avisos_sin_evidencia` | «Registramos tu aviso. Gracias por avisarnos» |

- **Una foto que no sirve se pide de nuevo una sola vez.** Una que no se pudo
  analizar, no: el problema es nuestro. Por eso, **con la visión apagada o caída,
  todo entra como aviso** y ninguno como reclamo.
- **El bot ya no ofrece seguir «sin foto».** La pide y se la recuerda una vez; si el
  vecino dice que no tiene, sigue. Le pide igual el lugar, que sirve para ver dónde
  se repite. La patente no, porque no hay multa que labrar.
- **El vecino no se entera de cuál de las dos fue.** Tampoco por omisión: después del
  aviso va la misma pregunta de «¿te resultó fácil?» que después de un reclamo.
- **La fecha y la hora se guardan solas** y ya no se pregunta cuándo pasó. Es el
  momento en que **mandó** la foto, no el del hecho: Telegram y el chat web le borran
  a la foto su fecha original. Si el vecino cuenta cuándo fue («Lamadrid 550,
  anoche»), queda en lo que contó, y no en la dirección
  ([`reglas/cuando.ts`](../platform/packages/migue-dominio/src/reglas/cuando.ts)).
- **Los resuelve una persona**, en «Avisos sin evidencia» del panel: lo pasa a
  reclamo, si el modelo se equivocó, o lo descarta. Pasarlo crea el ticket en la base
  (`pasar_aviso_a_reclamo()`), con lo que contó el vecino y la hora en que avisó, y no
  se deshace. Descartar es un estado, y se recupera.
- **Están en su propia tabla**, y no en `tickets` con otro estado, para que no
  aparezcan en la bandeja, la orden, el mapa ni las métricas sin que nadie tenga que
  acordarse de excluirlos.

### La encuesta de cierre

Cuando una charla se apaga, el bot le pregunta al vecino una sola vez si le
sirvió. No es un temporizador por conversación, que se perdería en cada
reinicio: es un barrido periódico que consulta la base
([`encuestaFinal.ts`](../platform/bots/migue-ambiente/src/encuestaFinal.ts) para
la entrega, [`encuestaCierre.ts`](../platform/packages/migue-dominio/src/encuestaCierre.ts)
para el contenido). Los votos van a `valoraciones`, y el primero que toca el
vecino es el que cuenta (migración 029).

### El pedido en curso y el seguimiento del plazo

Las dos cosas las hacía el bot de WhatsApp del área, y llegaron con la 045. Sólo
alcanzan a los pedidos con plazo prometido, «Pedido No Habitual» y «Falta de
Recolección», mientras siguen En Proceso.

- **Quien vuelve, vuelve por su pedido.** Si el vecino saluda y tiene un pedido
  en curso de los últimos 30 días, en vez del menú ve ese pedido y sus
  salidas: verlo (con el día de la orden y el vencimiento), hacer otro, hablar
  con una persona y, si es un retiro, corregir la dirección. Si escribe otra cosa,
  el menú lo suelta y el mensaje sigue su curso.
- **Se le recuerda con cada respuesta.** Desde la 052 (punto 9 de las correcciones
  del área), detrás de cada respuesta que no es parte de un trámite va una línea:
  «📌 Tenés un pedido en curso: retiro de escombros en Lavalle 523, para el jueves
  24/12». Nombra sólo el último, y el día sólo si no pasó. En los retiros lleva el
  botón para corregir la dirección. Va detrás de la respuesta y antes de «¿te
  sirvió?», y se guarda con la intención `pedido_activo_aviso` y sin origen, para
  que las métricas no lo cuenten como otra respuesta. **No va** al saludar, donde el
  menú ya lo nombra; en medio de un trámite; al agradecer un voto; ni debajo de un
  aviso por olor a gas, que no tiene que competir con nada. Vaciar
  `pedido_activo_aviso` desde el panel lo apaga. Si la consulta a la base falla,
  la respuesta sale sin el aviso.
- **Al vencer el plazo, se pregunta.** Un barrido cada cinco minutos
  ([`seguimientoPlazo.ts`](../platform/bots/migue-ambiente/src/seguimientoPlazo.ts)
  para la entrega,
  [`seguimientoPlazo.ts`](../platform/packages/migue-dominio/src/seguimientoPlazo.ts)
  del dominio para el texto) le pregunta al vecino, una sola vez, si el servicio
  se hizo. Toma sólo los pedidos vencidos en los últimos tres días, para que el
  primer barrido después del deploy no le escriba a todos los que tienen un
  pedido viejo. Marca el pedido antes de mandar, así dos barridos no preguntan
  dos veces.
- **La respuesta.** «Sí» —el botón, un «sí» escrito después de la pregunta o
  un «ya pasaron»— deja el pedido Resuelto, salvo que el área ya lo haya movido
  a otro estado. «No» no
  cambia el estado: lo marca como incumplido y crea un pedido de asesor, que es
  la lista que el área ya mira todos los días. Las dos quedan en
  `fulfillment` del ticket. Un «listo» escrito cuenta sólo si el servicio ya
  pudo haber pasado: no antes de una hora del pedido ni antes del día de la
  orden.
- **Sólo Telegram y el chat web.** WhatsApp no deja escribirle a alguien que no
  habló en las últimas 24 horas si no es con una plantilla aprobada por Meta, y
  esa plantilla no existe. En el chat web la pregunta espera un día en el
  buzón de novedades: si el vecino no vuelve a abrir el chat en ese tiempo, no
  la ve. En cualquier canal, un pedido preguntado y sin respuesta aparece así en
  su ficha del panel.

### Corregir la dirección de un retiro

Lo pidió el área (punto 17 de las correcciones del 21/12/2026, 052). Sólo el
retiro, que es el trámite con zona y día de la orden, y mientras el pedido siga En
Proceso: hasta que pasa el camión. Se llega con el botón «Corregir la dirección»
del aviso o del menú, o escribiéndolo («puse mal la dirección, es Lavalle 532»;
[`reglas/correccion.ts`](../platform/packages/migue-dominio/src/reglas/correccion.ts)).

- **La nueva pasa por los mismos controles que la primera:** altura redonda, otro
  municipio y mapa.
- **Si cambia de zona, cambian el día de la orden y el plazo**, y el bot le dice el
  día nuevo. En la misma zona no cambia nada. Si no se sabe la zona nueva, el
  pedido queda en la orden que tenía —sacarlo lo dejaría en ninguna— y no se le
  promete el día.
- **Queda el rastro.** El ticket guarda la dirección anterior y cuándo se corrigió,
  y el panel lo muestra en la ficha y en la orden del día. Si se corrige dos
  veces, queda la última.
- **Un vecino corrige sólo lo suyo.** El botón trae el id del pedido, pero se busca
  siempre por el canal y el usuario que escribe, y la escritura lo vuelve a
  exigir junto con el estado: si el pedido se resolvió un segundo antes, no se
  cambia.
- **Si no se pudo guardar, no se le dice que sí.** Se le avisa, y le llega a una
  persona con las dos direcciones.

La orden del día se arma en el momento: una hoja impresa antes de la corrección
tiene la dirección vieja. Por eso el buscador de «Pedidos y reclamos» encuentra el
pedido también por la anterior.

---

### El pedido de asesor y su respuesta

Un pedido de asesor es una fila de `alertas_asesor`: el vecino pidió hablar con
una persona, o su retiro no lo carga Migue solo. El segundo trae por qué llegó, el
tipo, la cantidad, la foto, la dirección y, en el chat web, el mail si el vecino
quiso dejarlo.

```mermaid
sequenceDiagram
  participant V as Vecino
  participant B as Bot
  participant DB as Postgres
  participant P as Panel
  V->>B: retiro suelto, foto y dirección
  B->>DB: alertas_asesor
  B-->>V: «Un asesor se va a comunicar con vos»
  P->>DB: responder_alerta()
  loop cada veinte segundos
    B->>DB: ¿hay respuestas pendientes?
  end
  B->>V: la respuesta, por el mismo canal
  B->>DB: entregada, o por qué no
```

- **El panel no le escribe a nadie.** No tiene las credenciales de los canales.
  La respuesta queda en `respuestas_asesor` y la entrega el bot
  ([`respuestasAsesor.ts`](../platform/bots/migue-ambiente/src/respuestasAsesor.ts)
  para la entrega,
  [`datos/respuestasAsesor.ts`](../platform/packages/migue-dominio/src/datos/respuestasAsesor.ts)
  para la base). La toma antes de mandarla, así dos barridos no la mandan dos
  veces; si el bot se reinicia en el medio queda como fallida, y el asesor decide
  si la vuelve a mandar.
- **En el chat web no hay a quién mandarle.** La respuesta queda en el buzón de
  novedades 30 días, que es lo que dura la sesión del navegador, y el vecino la ve
  al volver a entrar desde el mismo navegador. Por eso ahí se le ofrece dejar un
  mail: el bot no manda mails, le escribe el asesor.
- **WhatsApp, todavía no.** La base rechaza la respuesta. Ahí el asesor tiene el
  número, salvo que el vecino lo tenga oculto: a ése hoy no hay cómo
  contestarle. No pasa si WhatsApp sólo invita al chat web, porque el pedido de
  asesor entra por el chat. Si WhatsApp va a conversar, hay que resolverlo antes
  de encenderlo.
- **No es una charla con el asesor.** Si el vecino contesta, le responde Migue
  como a cualquier mensaje, y lo que dijo queda en Interacciones.
- **Contestar no cierra el pedido.** Son dos cosas distintas: se puede pedir un
  dato y seguir esperando.

---

## Documentos: del panel al buscador

```mermaid
sequenceDiagram
  participant P as Panel
  participant S as Storage
  participant DB as Postgres
  participant W as Worker
  P->>S: sube el PDF al bucket documentos
  P->>DB: inserta en documentos y en trabajos
  loop cada pocos segundos
    W->>DB: tomar_trabajo()
  end
  W->>S: baja el archivo
  W->>W: extrae el texto y lo parte en fragmentos
  W->>DB: reemplazar_fragmentos()
  W->>DB: terminar_trabajo()
```

- La cola es la tabla `trabajos`. La toma usa `FOR UPDATE SKIP LOCKED`, así dos
  workers nunca agarran el mismo trabajo (migración 006).
- Tipos de trabajo: `ingestar_documento`, `reindexar_documento`,
  `borrar_documento`, `reindexar_todo` y `descargar_media`
  ([`ingesta/procesar.ts`](../platform/packages/migue-dominio/src/ingesta/procesar.ts)).
- El worker no abre ningún puerto. Es un proceso aparte para que extraer un PDF
  largo no demore los mensajes de los vecinos.
- Si un trabajo queda colgado, `recuperar_trabajos_colgados` lo devuelve a la
  cola.

---

## El chat web

```
navegador ──► migue-chat (:3034) ──/api/chat/*──► migue-ambiente (:3033)
```

- **La página no tiene credenciales**: ni siquiera sabe que existe Supabase.
  Reenvía `/api/chat/*` al bot ([`chat/next.config.mjs`](../platform/chat/next.config.mjs)),
  así la cookie es de un solo sitio y el puerto del bot no sale de la máquina.
- **Cuatro rutas**, en [`canal/web/adaptador.ts`](../platform/bots/migue-ambiente/src/canal/web/adaptador.ts):
  `sesion` (abre la charla), `mensaje` (un turno), `foto` (sube una imagen) y
  `novedades` (lo que Migue dijo sin que le preguntaran: la encuesta, la
  pregunta del plazo, la respuesta de un asesor).
- **El buzón de novedades vive en Redis y cada mensaje vence por su cuenta**: un
  día la encuesta y la pregunta del plazo, 30 días la respuesta de un asesor. La
  página lo consulta al abrirse, al volver a la pestaña y cada 30 segundos
  mientras hay actividad.
- **Enlace no es sesión** ([`canal/web/sesiones.ts`](../platform/bots/migue-ambiente/src/canal/web/sesiones.ts)).
  El *enlace* es el código al azar que viaja en el botón de invitación: le
  presta al chat el nombre y el teléfono del vecino, que quedan en Redis y nunca
  en la URL. La *sesión* es la cookie del navegador. Si alguien reenvía el
  enlace, quien lo abra tiene su propia charla y no entra al pedido a medias del
  vecino.
- **Se prueba sin credenciales**: `pnpm demo:chat` levanta el canal web real sobre
  puertos en memoria ([`demo.ts`](../platform/bots/migue-ambiente/src/demo.ts)).

---

## El panel

Next.js 16. **El control de acceso es RLS, no el código del panel.** Las
políticas exigen `es_personal_panel()` —estar en la tabla `personal_panel`— y
`es_admin_panel()` para administrar al personal. El
[`proxy.ts`](../platform/panel/src/proxy.ts) sólo manda al login a quien no tiene
sesión: es comodidad, no seguridad. La clave `service_role` no existe en este
paquete.

| Grupo | Pantalla | Ruta | Para qué |
|---|---|---|---|
| Lo que Migue sabe | Documentos | `/documentos` | Subir PDFs y documentos; ver su indexado |
| | Conocimiento | `/conocimiento` | Lo que no supo contestar, FAQs, respuestas fijas y textos del bot |
| | Reglas | `/reglas` | Configuración, exclusiones, límites, Puntos Verdes y zonas |
| El día a día | Clima | `/clima` | Los votos del vecino, con la respuesta que valoró al lado |
| | Interacciones | `/interacciones` | Cada consulta, con la charla completa desplegable |
| | Pedidos de asesor | `/alertas` | Vecinos que pidieron hablar con una persona, y retiros que decide un asesor, con todos los datos. Desde la ficha se le contesta y se ve si la respuesta le llegó |
| | Pedidos y reclamos | `/casos` | Tickets y solicitudes, con la foto y su veredicto, si la foto no coincide con lo declarado, la zona, el barrio, el distrito, el día de la orden, si la dirección se corrigió o quedó sin verificar en el mapa, y lo que contestó el vecino al vencer el plazo. Se filtra por zona |
| | Avisos sin evidencia | `/avisos` | Alguien que tira basura, sin una foto que sirva de prueba. Se ve la foto, si hay, y se pasa a reclamo o se descarta |
| | Orden del día | `/orden` | Los retiros de un día por zona, más los atrasados y todos los basurales, volcaderos y faltas de recolección pendientes, para bajar en Word con el formato de la orden de servicio del área, en planilla (CSV) o imprimir |
| | Mapa de zonas | `/zonas` | Las zonas Norte y Sur con sus días, los barrios y distritos de CIMBA y los pedidos en curso que tienen punto |
| | Métricas | `/metricas` | A cuánta gente atendió, cómo resolvió, qué documentos usó, costo y velocidad |
| Administración | Personal | `/personal` | Quién entra al panel |

Además: `/ingresar` (login), `/salud` (para el monitoreo) y `/conversaciones`,
que sólo redirige a Interacciones para no romper enlaces viejos.

El mapa de zonas usa Leaflet con los mosaicos de OpenStreetMap: los pide el
navegador de quien lo mira, no el servidor. Al navegador llegan, de cada pedido,
el tipo, la dirección, la zona, el barrio, el distrito, las fechas y el punto;
ni el nombre ni el chat del vecino. Las zonas se dibujan con la misma función con
la que el bot decide la zona de un punto (`compartido.ts`), así lo que se ve es
lo que el bot usa. Los barrios y los distritos, igual: el panel los sirve desde
el dominio en `/mapa/barrios.geojson` y `/mapa/distritos.geojson`
([`app/mapa/[capa]/route.ts`](../platform/panel/src/app/mapa/[capa]/route.ts)),
armados en el build, y el clic en el mapa dice zona, barrio y distrito con las
funciones del bot.

La orden del día lee los retiros por `pickup_date`, no los últimos 200 como la
bandeja, para que una orden grande no quede cortada. Los retiros sin zona no
tienen día —el bot no supo dónde caían— y por eso salen en un grupo aparte en
todas las órdenes, hasta que alguien los resuelva.

Los **basurales, volcaderos y faltas de recolección** van todos los que sigan En
Proceso, en todas las órdenes y sin tope de antigüedad: lo definió el área el
29/12/2026. No tienen día asignado, así que si entraran una sola vez, el que no
se hizo ese día se perdería. Salen de la orden cuando alguien los marca como
resueltos en Pedidos y reclamos. No entran quien arroja basura, que es una multa,
ni el barrido y los cestos, que el bot no toma.

Un **retiro que no se hizo** el día que le tocaba también sigue saliendo, marcado
«atrasado» con el día que era, hasta que se resuelve (mismo día, misma razón).
Atrasado es el de un día que ya pasó: al armar hoy la orden de mañana, los de hoy
no entran, porque todavía se están haciendo.

La pantalla, la hoja impresa, el Word y la planilla leen los mismos datos con las
mismas funciones ([`lib/orden.ts`](../platform/panel/src/lib/orden.ts)):

- **El Word** ([`lib/ordenWord.ts`](../platform/panel/src/lib/ordenWord.ts)) y la
  hoja impresa siguen la orden de servicio del área, que llegó el 28/12/2026:
  tareas numeradas de corrido, el servicio, la ubicación y los casilleros de
  «Cumplió», que se marcan a mano. Es Word y no PDF porque el área le suma las
  tareas que no llegan por el bot. No llevan el nombre del vecino, porque el papel
  anda en la calle. Tampoco llevan su teléfono: el 30/12/2026 se decidió que va,
  y falta construirlo (ver
  [los pendientes](../db/README.md#pendientes-de-definición-de-ambiente)).
- **La planilla** trae un dato por columna para filtrar en Excel, incluido lo que
  en el papel sobra.

El Word se arma sin librería, escribiendo el XML y comprimiéndolo con `fflate`,
como ya hace el extractor de la ingesta al revés. Todo lo que escribió el vecino
pasa por una función que lo limpia: un carácter inválido no se ve mal, hace que
Word no abra el archivo. La planilla, por lo mismo, neutraliza las celdas que
Excel tomaría como fórmula. Las dos descargas
([`orden/descarga.ts`](../platform/panel/src/app/orden/descarga.ts)) exigen estar
en el padrón, no se guardan en ninguna caché y no bajan nada si la lista vino
incompleta.

Un cambio en el panel llega al bot en menos de un minuto sin reiniciar nada: el
bot cachea el catálogo 60 segundos.

---

## Dónde queda cada dato

| Dónde | Qué | Si se pierde |
|---|---|---|
| Supabase Postgres | Todo lo durable: catálogo, conversaciones, tickets, votos | Es lo que se respalda |
| Supabase Storage | Bucket `documentos` (PDFs) y bucket `media` (fotos de vecinos) | Se respalda |
| Supabase Auth | Las cuentas del personal del panel | — |
| Redis en la VPS | Estado de los trámites a medias; sesiones y enlaces del chat web. Prefijo de clave por proceso | El vecino vuelve a empezar el trámite. Molesto, no grave |
| Memoria del bot | Límite de frecuencia; caché del catálogo (60 s) | Nada |

### Las tablas

Hay migraciones numeradas en [`db/migraciones/`](../db/migraciones); acá va la
que crea cada tabla. Cómo se aplican y se prueban está en
[`db/README.md`](../db/README.md).

| Grupo | Tabla | Qué guarda | La escribe | Creada en |
|---|---|---|---|---|
| **Catálogo**: lo edita el panel, el bot lo lee cada 60 s | `configuracion` | Parámetros sueltos: modelos, plazos, enlaces, interruptores | panel | 001 |
| | `textos_bot` | Cada frase que Migue le dice al vecino | panel | 001 |
| | `reglas_exclusion` | Palabras que derivan a otro organismo (gas, agua, alumbrado…) | panel | 003 |
| | `limites_volumen` | Hasta cuánto carga Migue un retiro, en qué unidad y qué hace si se pasa | panel | 003 |
| | `puntos_verdes`, `zonas_recoleccion` | Lugares y recorridos. Desde la 045 cada zona tiene su forma (`poligono`, GeoJSON) | panel | 003 |
| **Conocimiento** | `documentos` | Los documentos subidos y su estado de indexado | panel | 002 |
| | `fragmentos` | El texto de cada documento, partido para buscar | worker | 002 |
| | `faqs` | Preguntas y respuestas escritas por el área | panel | 002 |
| | `respuestas_fijas` | Textos que se mandan tal cual, sin modelo. Viajan con el catálogo | panel | 002 |
| **Conversación** | `conversaciones` | Una fila por charla, con su canal y su estado | bot | 004 |
| | `mensajes` | Cada mensaje, entrante o saliente, con su traza | bot | 004 |
| | `sin_respuesta` | Preguntas que no se pudieron contestar, agrupadas | bot (el panel las resuelve) | 004 |
| | `valoraciones` | Votos y comentarios del vecino | bot | 022 |
| **Pedidos** | `tickets` | Retiros y reclamos. Desde la 045, también la zona, el punto, el día de la orden y lo que contestó el vecino al vencer el plazo; desde la 047, el barrio y el distrito; desde la 049, lo que la visión estimó de la foto del retiro y si coincide con lo declarado; desde la 052, si la dirección quedó sin verificar en el mapa y, si el vecino la corrigió, la anterior y cuándo; desde la 053, cuándo mandó la foto quien denuncia que alguien tira basura | bot (el panel cambia el estado) | 000 |
| | `program_requests` | Solicitudes de programas (Educa, Transforma, Separa) | bot | 000 |
| | `alertas_asesor` | Pedidos de hablar con una persona y, desde la 051, retiros que decide un asesor, con sus datos | bot (el panel los atiende) | 037 |
| | `respuestas_asesor` | Lo que el asesor le contestó al vecino y si le llegó | panel, con `responder_alerta()` (el bot anota la entrega) | 051 |
| | `avisos_sin_evidencia` | Alguien que tira basura, sin una foto que sirva de prueba. No son reclamos | bot (el panel los resuelve, con `pasar_aviso_a_reclamo()` y `resolver_aviso()`) | 053 |
| **Operación** | `trabajos` | La cola del worker | panel y bot | 006 |
| | `personal_panel` | Quién puede entrar al panel y con qué rol | panel (sólo admins) | 017 |

`tickets` y `program_requests` vienen del bot anterior, hecho en ManyChat, y
conservan sus columnas en inglés. La traducción entre las dos convenciones está
concentrada en un solo archivo,
[`datos/registros.ts`](../platform/packages/migue-dominio/src/datos/registros.ts).

Vistas que lee el panel: `v_conversaciones` y `v_sin_respuesta`. Vistas para
consultar a mano en el editor SQL: `v_derivaciones` (lo que se derivó a Migue,
para revisar si era nuestro), `v_auditoria_rls` (toda tabla con RLS activo y sin
acceso `anon`) y `v_auditoria_funciones`.

Claves de `configuracion` que conviene conocer:

| Clave | Qué hace |
|---|---|
| `modelo_router`, `modelo_respuesta`, `modelo_vision` | Qué modelo de OpenRouter usa cada tarea. Vaciar `modelo_vision` apaga la visión |
| `enlace_migue` | A dónde se deriva lo que no es de Ambiente. Vacío, no se deriva |
| `exclusiones_durante_flujo` | Si una exclusión puede interrumpir un trámite a medias |
| `orden_hora_corte`, `plazo_desde_hora` | Hasta qué hora un retiro entra en la orden del día, y desde qué hora de ese día corre el plazo |
| `asesor_dias`, `asesor_desde`, `asesor_hasta` | El horario de los asesores. Fuera de él, el pedido de asesor se toma igual y se le dice al vecino que lo atienden al volver |
| `geocodificar_direcciones` | Si una dirección escrita se manda a OpenStreetMap para saber su zona. Apagada, tampoco se le pide la ubicación a quien escribe una que el mapa no tiene |
| `ubicar_por_barrio` | Si, sin punto, el barrio que nombra el vecino puede decidir la zona (cuando cae entero en una) |

---

## Glosario

| Palabra | Qué quiere decir acá |
|---|---|
| **Vecino** | Quien le escribe al bot |
| **El área** | La Secretaría de Ambiente y Desarrollo Sustentable, dueña del contenido |
| **Migue** | El asistente general del municipio, en [t.me/MigueSMT_bot](https://t.me/MigueSMT_bot). **Migue Ambiente** es este bot. Lo que no es de Ambiente se deriva a Migue |
| **Canal** | Por dónde llega el vecino: `telegram`, `whatsapp` o `web` |
| **Adaptador** | El código de un canal: traduce en las dos direcciones y no decide nada |
| **Mensaje canónico** | `MensajeEntrante` y `MensajeSaliente`: la forma única que conoce el dominio, sin rastros del canal |
| **Orquestador** | `procesarMensaje`: decide qué se responde a cada mensaje |
| **Puertos** | Las dependencias con efectos —base, Redis, modelos— que entran por parámetro al orquestador. En los tests son falsas |
| **Catálogo** | Lo que el bot consulta en cada mensaje —configuración, textos, reglas, Puntos Verdes, zonas y respuestas fijas—, cargado junto y cacheado 60 s |
| **Flujo / trámite** | Una conversación con pasos que termina en un pedido: retiro, reclamo o programa |
| **Efecto** | Lo que un flujo pide hacer en el mundo, devuelto como dato: `crear_ticket`, `crear_solicitud_programa`, `crear_aviso`, `guardar_media`, `crear_alerta_asesor`, `registrar_cumplimiento`, `corregir_direccion`, `cerrar_conversacion` |
| **Procedencia** | Canal, usuario y conversación de un efecto: de quién es el ticket |
| **Exclusión** | Un tema con dueño conocido fuera de Ambiente (gas, agua, alumbrado…). Se deriva antes que cualquier otra cosa |
| **Derivar** | Mandar al vecino a otro lado. A otro organismo, por una exclusión; a Migue, por estar fuera de alcance |
| **Pedido de asesor** | El vecino pidió hablar con una persona, o su retiro no lo carga Migue solo. Crea una alerta, que el panel muestra hasta que alguien la atiende |
| **Respuesta del asesor** | Lo que alguien del área le escribe al vecino desde un pedido de asesor. La entrega el bot. No confundir con la *respuesta fija* |
| **Buzón de novedades** | En el chat web, lo que Migue le dejó al vecino mientras no estaba: lo ve al volver a entrar |
| **Respuesta fija** | Texto del área que se envía tal cual, sin modelo |
| **FAQ** | Pregunta y respuesta del área que el modelo lee para redactar |
| **Fragmento** | Un pedazo de un documento indexado |
| **Sin respuesta** | Una pregunta que el bot no supo contestar. Es la lista de trabajo del área |
| **Voto / valoración** | El pulgar del vecino sobre una respuesta o un trámite |
| **Encuesta de cierre** | La pregunta única, al final de la charla, de si le sirvió |
| **Veredicto de foto** | Lo que dijo el modelo de visión sobre la foto: si corresponde, de qué categoría es, o `no_evaluada`. En el retiro, también cuánto se ve y si está embolsado |
| **Embolsado / suelto** | Cómo están los residuos de un retiro. Lo dice el vecino en escombros y en poda (`Presentacion` en `reglas/presentacion.ts`), y lo estima la visión de la foto, que además puede ver `mixto`. No confundir con `nucleo/presentacion.ts`, que es cómo saluda Migue |
| **La foto no coincide** | La foto de un retiro muestra otra cosa que lo declarado: más que el límite, el triple o más, o suelto lo que se dijo embolsado. En escombros lo decide un asesor; en el resto marca el pedido y no lo frena |
| **Trabajo** | Una tarea en la cola del worker |
| **Ticket** | Un retiro o reclamo registrado, con el plazo que se le prometió al vecino |
| **Zona** | Norte o Sur: el recorrido de recolección que pasa por un lugar. Se sabe por el punto, contra la forma de la zona |
| **Orden / día de carga** | El día en que un retiro entra en el recorrido de su zona. El plazo del retiro corre desde ese día. La pantalla **Orden del día** del panel junta los retiros de un día y lo que esté pendiente para dárselo a la cuadrilla |
| **Orden de servicio** | El documento del área con las tareas numeradas de la cuadrilla y los casilleros de «Cumplió». El panel lo arma desde **Orden del día** |
| **RNH** | Residuo no habitual, en la orden de servicio: lo que el código llama «Pedido No Habitual» |
| **Pedido en curso** | Un «Pedido No Habitual» o «Falta de Recolección» del vecino que sigue En Proceso |
| **Seguimiento del plazo** | La pregunta, al vencer el plazo, de si el servicio se hizo |
| **Cumplimiento** | Lo que contestó el vecino a esa pregunta: `cumplido` o `incumplido` |
| **Geocodificar** | Buscar el punto de una dirección escrita, para saber su zona |
| **Sin verificar en el mapa** | La dirección que el mapa no encontró, o una esquina, de un vecino que no pudo mandar la ubicación. El pedido se cargó con lo que escribió y alguien del área la tiene que mirar |
| **Aviso sin evidencia clara** | Alguien que tira basura, sin una foto donde se vea quién fue o se lea la patente. No es un reclamo, y al vecino no se le dice. No confundir con el *aviso del pedido en curso* ni con el de un basural, que sí es un ticket |
| **Aviso del pedido en curso** | La línea que va detrás de cada respuesta a quien tiene un pedido En Proceso |
| **Altura redonda** | Una altura que termina en 00 («Jujuy al 4000»): una cuadra, no una casa. No se acepta sin decir entre qué calles está |
| **Barrio / distrito** | Las divisiones de la ciudad del GIS municipal, las mismas que usa CIMBA. Se guardan en cada pedido; un barrio que cae entero en una zona dice la zona |
| **CIMBA** | El sistema de bacheo de la Dirección de Obras Viales (repo DIA-SMT/CIMBA). Migue usa sus capas de barrios y distritos y sus reglas para buscar direcciones |
| **Invitación** | Un canal que, en vez de conversar, manda un botón al chat web |
| **Enlace / sesión** | En el chat web: el enlace presta los datos de contacto; la sesión (cookie) es la identidad |

---

## Decisiones que atraviesan todo

Cada una está explicada en detalle donde se aplica. Acá van juntas porque
romper cualquiera rompe algo en otro lado.

- **El dominio no conoce canales.** `@migue/dominio` no importa grammY ni nada de
  Meta. Sumar un canal es escribir un adaptador.
- **Textos y reglas son datos.** Ninguna frase al vecino, límite ni plazo vive en
  el código. Si para corregir una redacción hace falta un deploy, el sistema
  falló. La prueba `catalogo.claves.test.ts` verifica que cada clave de
  `textos_bot` la lea el dominio.
- **Efectos como datos.** Los flujos no escriben; devuelven qué escribir. Por eso
  se prueban sin base.
- **Ante la duda, preguntar o admitir que no se sabe.** Un dato inventado le
  arruina la semana al vecino; una pregunta más no.
- **Nada que falle tumba la conversación.** Ni un efecto, ni la visión, ni la
  encuesta, ni el geocodificador.
- **A un servicio de afuera, lo mínimo.** Al geocodificador le llega la calle y
  la altura, sin nombre ni teléfono; al navegador que dibuja el mapa del panel,
  el pedido sin quién lo hizo. El barrio y el distrito se calculan acá, sin
  salir a ningún lado.
- **La ciudad es la misma que la de CIMBA.** Barrios y distritos salen de la
  capa del GIS municipal que usa el sistema de bacheo, para que un pedido de
  Ambiente y un bache de Obras Viales digan el mismo barrio. Se actualizan con
  `herramientas/territorio-desde-cimba.mjs`, nunca a mano.
- **RLS es la seguridad.** `service_role` vive sólo en el bot y el worker. Toda
  tabla nueva se crea con RLS activo.
- **Lo caliente en Redis, lo durable en Supabase.** Si Redis se vacía, se pierden
  trámites a medias, no datos.

---

## Para seguir leyendo

| Dónde | Qué cuenta |
|---|---|
| [`platform/packages/migue-dominio/README.md`](../platform/packages/migue-dominio/README.md) | Reglas de negocio, catálogo y caché, y por qué de cada decisión |
| [`db/README.md`](../db/README.md) | Cómo se aplican y se prueban las migraciones |
| [`infra/README.md`](../infra/README.md) | La VPS, el runtime multibot y cómo publicar el chat |
| [`infra/subir-otro-proyecto.md`](../infra/subir-otro-proyecto.md) | Las reglas de convivencia en la VPS compartida |
| [`platform/packages/migue-dominio/herramientas/LEEME.md`](../platform/packages/migue-dominio/herramientas/LEEME.md) | Respaldos, restauración y diagnóstico |
| [`CLAUDE.md`](../CLAUDE.md) | Cómo se trabaja en el repo, y qué documento hay que revisar según lo que se cambie |

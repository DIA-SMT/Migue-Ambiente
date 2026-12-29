# `@migue/dominio`

Lógica de negocio de Migue Ambiente: el orquestador, los trámites, las reglas,
la búsqueda de conocimiento, la ingesta de documentos y la escritura en la base.
Cómo encaja con el bot, el worker y el panel está en
[`docs/arquitectura.md`](../../../docs/arquitectura.md).

Las pruebas son unitarias, más algunas de integración contra la Supabase real:
los archivos `*.integracion.test.ts`.

```bash
pnpm test        # node --test, descubrimiento automático
pnpm typecheck   # tsc --noEmit, strict completo
```

Los tests de integración se saltean solos si no hay credenciales, así la suite
corre en cualquier máquina. Para ejecutarlos, en la VPS:

```bash
cd /srv/bots/packages/migue-dominio
set -a; . /srv/bots/.secrets/migue.env; set +a
node --test
```

## Dos reglas que atraviesan todo el paquete

**No conoce ningún canal.** No importa grammY, ni Telegram, ni WhatsApp. Por eso
WhatsApp y el chat web son adaptadores en `bots/migue-ambiente/src/canal/`, y no
versiones aparte de los flujos.

**No decide textos.** Cada mensaje al vecino sale de `textos_bot`. Si un
operador necesita esperar un deploy para corregir una redacción, el sistema
falló.

## Módulos

| Módulo | Qué resuelve |
|---|---|
| `nucleo/orquestador.ts` | `procesarMensaje`: decide qué se responde a cada mensaje, en orden: exclusiones, voto, respuesta sobre su pedido, corrección de la dirección, flujo activo, router, conocimiento. Detrás de cada respuesta fuera de un trámite suma el aviso del pedido en curso. Al arrancar un trámite y en cada paso, busca en el mapa la dirección escrita, si el puerto `ubicarDireccion` existe y Reglas lo permite |
| `nucleo/almacen.ts` | Dónde vive el estado de un trámite a medias: Redis en producción, memoria en las pruebas |
| `nucleo/presentacion.ts` | Cómo se presenta Migue, igual al saludar en cualquier canal y al abrir el chat web |
| `flujos/motor.ts` | Aplica una transición de un flujo y devuelve el estado nuevo; no conoce ningún flujo en particular |
| `flujos/retiroNoHabitual.ts`, `reclamoRecoleccion.ts`, `reclamoBasural.ts`, `reclamoArrojo.ts`, `programas.ts` | Los trámites |
| `flujos/pedidoActivo.ts` | El menú de quien saluda con un pedido en curso —verlo, hacer otro, hablar con una persona o corregir la dirección— y el aviso de una línea que va con cada respuesta (`avisoDePedido`) |
| `flujos/corregirDireccion.ts` | Corregir la dirección de un retiro ya cargado, y qué pasa con la zona, el día de la orden y el plazo |
| `flujos/asesor.ts` | Lo que se le contesta a quien pide una persona, según esté o no en el horario de los asesores, y cómo le llega lo que el asesor le responde desde el panel |
| `flujos/ubicacionEnFlujo.ts` | El paso «¿dónde es?», compartido por todos los trámites, y la zona, el barrio y el distrito del lugar (`territorioDelLugar`). Decide qué lugar no se acepta (`problemaDelLugar`): una altura redonda o un lugar fuera de la ciudad. Si el mapa no encuentra la dirección, pide la ubicación o la deja sin verificar |
| `flujos/opciones.ts` | Relaciona lo que el vecino escribe («1», «la primera») con las opciones ofrecidas |
| `reglas/exclusiones.ts` | Derivaciones: gas, SAT, alumbrado, arbolado, neumáticos |
| `reglas/cantidad.ts` | Interpreta la cantidad declarada en texto libre |
| `reglas/muebles.ts` | Cuenta los muebles y artefactos que nombra el vecino: «un sillón y dos sillas» son tres. Lo usa el límite que va en unidades |
| `reglas/presentacion.ts` | Si el vecino dijo que los escombros o la poda están embolsados o sueltos. Poda con troncos cuenta como suelta |
| `reglas/volumen.ts` | Decide si el pedido entra en el límite, y qué hacer si se pasa: un asesor, un retiro parcial o derivar. `interpretarPara` lee la cantidad en la unidad del límite, igual en el bot y en el simulador de Reglas |
| `reglas/fotoYDeclarado.ts` | Si lo que la visión estima que se ve en la foto del retiro —cuánto, y si está embolsado o suelto— coincide con lo que declaró el vecino. Devuelve el motivo. Qué hacer con él lo decide el retiro: en escombros pasa a un asesor, en el resto marca el pedido |
| `reglas/sla.ts` | Calcula el plazo que el bot le promete al vecino |
| `reglas/zonas.ts` | En qué zona cae un punto, qué día entra un retiro en la orden de su zona y desde cuándo corre el plazo |
| `reglas/territorio.ts` | En qué barrio o distrito cae un punto (con 50 m de tolerancia en el borde, la regla de CIMBA), qué barrio nombra el vecino, en qué zona cae entero un barrio y si nombra otro municipio como su localidad (`otroMunicipioNombrado`) |
| `reglas/calles.ts` | Cómo se le pregunta una dirección al buscador: calle y altura sin lo que sigue, abreviaturas expandidas y los nombres que CIMBA juntó de datos reales |
| `territorio/capas.ts` | Los barrios y los distritos del GIS municipal, los mismos que usa CIMBA. Se importa como `@migue/dominio/territorio` |
| `reglas/horario.ts` | Si a esta hora hay asesores, y cómo se dice el horario |
| `reglas/cumplimiento.ts` | Si un mensaje dice que el servicio se hizo («ya pasaron», «listo») o contesta sí o no |
| `reglas/direccion.ts`, `reglas/ubicacion.ts` | Direcciones como las escribe la gente, y todo lo que alcanza para ubicar un caso: pin de Google Maps, coordenadas, esquinas, manzana y casa. Si una altura es redonda (`esAlturaRedonda`) |
| `reglas/correccion.ts` | Si un mensaje pide corregir la dirección («puse mal la dirección»), y cuál es la nueva cuando nombra las dos |
| `reglas/cuando.ts` | Si el vecino cuenta cuándo pasó («anoche», «ayer a las 20»). La dirección lo saca y el reclamo lo guarda |
| `reglas/patente.ts` | Si un texto trae una patente con formato argentino (AAA 123, AA 123 BB, A 123 BCD, 123 ABC), y cómo se escribe en la chapa |
| `ia/router.ts` | Clasifica la intención: primero atajos sin modelo, después el modelo |
| `ia/vision.ts` | Evalúa la foto del vecino; si falla, `no_evaluada`, nunca bloquea. En el retiro, en la misma llamada, estima además cuánto se ve y si está embolsado o suelto |
| `ia/cliente.ts` | Cliente de OpenRouter, con reintentos y tiempos de espera explícitos. Cada tarea le dice cuánto razonar, porque eso sale del mismo cupo que la respuesta |
| `conocimiento/` | Busca en respuestas fijas, FAQs y fragmentos, y redacta o admite que no sabe |
| `ingesta/` | De un archivo subido al panel a fragmentos buscables. Sólo lo usa el worker |
| `datos/cliente.ts` | Cliente de Supabase con la clave de servicio |
| `datos/cache.ts` | Caché con vencimiento y coalescencia de cargas |
| `datos/catalogo.ts` | Todo lo administrable, cargado y cacheado junto |
| `datos/conversaciones.ts`, `registros.ts`, `valoraciones.ts`, `encuesta.ts` | Escritura de la bitácora, los pedidos, los votos y la encuesta de cierre |
| `datos/respuestasAsesor.ts` | Las respuestas de los asesores que esperan salir, y cómo le fue a cada una. Cuándo y por dónde se mandan lo decide el barrido del bot |
| `datos/efectos.ts` | Aplica los efectos que devuelven los flujos: la única frontera donde la lógica pura se vuelve escritura |
| `texto.ts` | Normalización y coincidencia por palabra completa |
| `seguimientoPlazo.ts` | La pregunta que se le hace al vecino al vencer el plazo, con los botones que llevan el id del pedido. Cuándo y por dónde se manda lo decide el barrido del bot |
| `marcadores.ts` | Qué textos aceptan marcadores como `{plazo}`, para que el panel valide bien |
| `compartido.ts` | Lo único del dominio que también corre en el navegador, para el panel: los marcadores y la zona, el barrio y el distrito de un punto, que el mapa de zonas usa igual que el bot. Las funciones, no los datos: los polígonos los sirve el panel aparte |
| `demo.ts` | Puertos en memoria para levantar un canal sin credenciales. No va a producción |

## El catálogo

`obtenerCatalogo()` trae de una sola vez las siete colecciones que un operador
edita y que el bot consulta en cada mensaje: configuración, textos, reglas de
exclusión, límites, Puntos Verdes, zonas y respuestas fijas.

Se carga entero en vez de repositorio por repositorio porque el bot necesita
casi todo en el mismo mensaje: para responder «tengo 8 bolsas de escombros»
hacen falta las reglas, los límites, los textos y la configuración. Siete
consultas cacheadas juntas cuestan un viaje por minuto; siete cachés
independientes vencen en momentos distintos y pueden dejar al bot decidiendo con
una mezcla de datos viejos y nuevos.

**TTL de 60 segundos.** Es lo que hace que una edición del panel llegue a
producción sin reiniciar nada: el operador corrige un texto y en menos de un
minuto está en el aire.

Tres decisiones del caché que vale conocer:

- **Coalescencia de cargas.** Veinte mensajes simultáneos disparan **una** sola
  consulta, no veinte. Hay un test que lo verifica con veinte llamadas en
  paralelo.
- **Sirve el valor viejo si la recarga falla.** Ante una caída momentánea de
  Supabase, responder con reglas de hace dos minutos es mejor que dejar de
  responderle a los vecinos. Pero no refresca el reloj: cada pedido reintenta.
- **Los `numeric` se convierten a número.** Postgres devuelve `numeric` como
  string para no perder precisión. Sin ese `Number()`, la comparación de
  límites sería lexicográfica y `"10" < "5"` daría verdadero. Hay un test de
  integración que lo verifica contra el esquema desplegado, porque ningún mock
  puede detectarlo.

Un texto que falta devuelve `[falta texto: clave]` y no cadena vacía: un mensaje
vacío al vecino es un error silencioso, el marcador se ve en la primera prueba.
Un texto nuevo se lee con `textoConRespaldo`, que usa el del código si el deploy
llegó antes que la migración. Si el área lo puede apagar vaciándolo, con
`textoOpcional`: vacío devuelve null, y sólo si la clave no existe va el respaldo.

Las zonas viajan con su forma (`poligono`, desde la 045), ya leída por
`leerGeometria`: así cada mensaje no vuelve a interpretar el GeoJSON. Una forma
que no se entiende queda en null, y esa zona no ubica a nadie en vez de romper
el catálogo entero.

## Decisiones que conviene conocer

### Coincidencia por palabra completa, no por substring

La regla de gas tiene cargada la palabra `gas`. Con coincidencia por substring,
**«cuánto gasto en bolsas» derivaría al vecino a Naturgy**. También «pagas»,
«gaseosa» y «gasoil».

`contienePalabra()` usa límites de palabra y acepta el plural español (`pila`
agarra `pilas`), así el operador carga la forma singular y no una lista de
variantes. Hay tests explícitos para cada falso positivo.

### La normalización tiene que coincidir con Postgres

`normalizar()` replica lo que hace la configuración `es_sin_acentos` de la base:
minúsculas, sin tildes, `ñ`→`n`. Si las dos puntas normalizaran distinto, una
regla que coincide en el motor no coincidiría en la búsqueda, y el bot se
comportaría de forma inconsistente sin razón visible.

Dos casos que costaron un bug cada uno:

- **`m³` se convierte a `m3`.** Los superíndices son categoría *Number* en
  Unicode y sobreviven al filtro de puntuación, así que `m³` quedaba distinto de
  `m3` y el parser no los reconocía como la misma unidad.
- **El separador decimal se preserva entre dígitos.** Barrer toda la puntuación
  partía `0,2 m3` en los tokens `0` y `2`, y el resultado se leía como el
  **rango 0 a 2**. Ahora un punto o coma entre dígitos sobrevive; el punto de
  final de oración sigue barriéndose.

### Ante la duda, preguntar

`validarVolumen()` devuelve tres cosas: `dentro`, `excede` o `precisar`. Un
`dentro` equivocado le promete al vecino un retiro que no va a pasar y manda un
camión al lugar equivocado; un `excede` equivocado le niega un servicio al que
tiene derecho. Una pregunta más cuesta mucho menos que cualquiera de las dos.

Se pide precisión cuando la cantidad es vaga, cuando un rango cruza el límite,
cuando la unidad no se puede convertir con honestidad, y cuando una conversión
cae a menos de 25% del límite —ahí el factor aproximado no alcanza para decidir.

La conversión bolsa↔m³ usa **0,04 m³ por bolsa**, que es una aproximación
operativa, no una medida. Por eso existe el margen de duda.

Entre «tres sillas» y un metro cúbico **no hay factor honesto**, así que no se
convierte. Por eso, desde la 051, los muebles tienen su límite en unidades y se
cuentan: «una heladera, un sillón y dos sillas» son cuatro. Con un límite en m³,
que Reglas todavía admite si una fila ya lo tiene, se vuelve a preguntar siempre.

### Qué retiro carga el bot y cuál decide una persona

Está en `razonesDelAsesor` (`flujos/retiroNoHabitual.ts`), que devuelve la lista
de motivos: vacía, se carga. Es una lista y no un sí o no porque el asesor lee
**por qué** le llegó, y puede haber más de uno: suelto y además con una foto que
no coincide.

- **El motivo no se le dice al vecino.** Que la foto no coincide es la estimación
  de un modelo, y acusarlo sería peor que equivocarse.
- **Se le avisa apenas se sabe**, antes de pedirle la foto y la dirección, para que
  no crea que ya tiene día de retiro.
- **No se le pregunta si el trámite le resultó fácil.** Esa pregunta va cuando se
  creó un pedido, y acá todavía no hay ninguno.
- **El mail se pide sólo en el chat web**, que es donde puede cerrar la página y no
  enterarse. Es opcional, y con dos respuestas que no son un mail se sigue sin él.

Y una pregunta, no un cuestionario: `preguntaParaPrecisar()` devuelve una sola,
con el límite mencionado para que el vecino sepa contra qué se mide. La crítica
central del QA al bot anterior era que preguntaba de más antes de dar
información.

### El precedente número-sobre-adjetivo

`«muchas, unas 12 bolsas»` son **12**, no «mucho»: un número concreto le gana a
un adjetivo. Pero `«es mucho, un camión»` es **«mucho»**, no 1 — el «un» de «un
camión» no es una cantidad. La vaguedad se evalúa antes de recurrir a números
sueltos justamente por ese caso.

### El plazo: un bug heredado

El bot anterior calculaba el vencimiento como *creado + 72 horas corridas*. Un
ticket creado el jueves 12/02/2026 quedó con vencimiento el **domingo 15/02**,
para un servicio que la spec describe como «72 horas hábiles».

«72 horas hábiles» admite tres lecturas y entre ellas hay diez días de
diferencia:

| Modo | Resultado desde ese jueves |
|---|---|
| `dias_habiles` (default) | lunes 16/02 |
| `horas_corridas` | domingo 15/02 — lo que hacía el bot anterior |
| `horas_habiles` | miércoles 25/02 |

El default es `dias_habiles` porque en el uso administrativo argentino «72
horas hábiles» se entiende como tres días hábiles, y porque es la única de las
tres que da un plazo razonable para retirar residuos. **La decisión es de
Ambiente**; el modo está en `configuracion`.

Dos parámetros que no son obvios:

- **El sábado es hábil por defecto.** La recolección de Zona Sur trabaja los
  sábados según el anexo de la spec. Es distinto del calendario administrativo,
  y por eso es un parámetro y no una constante.
- **El offset horario es una constante `-3`, no `Intl`.** Argentina no aplica
  horario de verano desde 2009. Una constante explícita es más fácil de auditar
  y no depende de que la base de zonas del sistema esté actualizada.

Hay un test de barrido que verifica que, partiendo de cualquier día de la
semana y con cualquier configuración de sábado, **el vencimiento nunca cae en
día inhábil**.

### El plazo de un retiro corre desde la orden de su zona

Desde la 045, si se sabe la zona del lugar (por un pin, o por la dirección que
encontró el geocodificador), el plazo del retiro no corre desde el pedido sino
desde la **orden**: el primer día de carga de la zona, hoy incluido si el pedido
llega antes de `orden_hora_corte` (12:50), y desde `plazo_desde_hora` (16 h) de
ese día. Es como respondía el bot de WhatsApp del área: un pedido del jueves a
las 10 en Zona Sur entra en la orden del jueves; uno del jueves a las 13, en la
del sábado.

Sin punto, la zona puede salir del **barrio** que nombró el vecino («barrio
Oeste II, manzana C casa 14»): si ese barrio cae entero en una zona, es esa
zona. Es para quien vive donde las calles no tienen nombre ni altura, que era
justo quien se quedaba sin día de carga. Si el barrio cruza el borde entre dos
zonas, o hay dos barrios con ese nombre en zonas distintas, no se decide. Se
apaga desde Reglas con `ubicar_por_barrio` (047).

Sin zona —un pin impreciso, una dirección que no se encontró, una zona sin
forma, un barrio que cruza el borde— el plazo corre desde el pedido, como antes.
Así, que falle el mapa nunca deja un pedido sin plazo.

**Al corregir la dirección, el plazo se recalcula sólo si cambia la zona** (052).
Corre desde la próxima orden de la zona nueva, contada desde el momento de la
corrección. En la misma zona quedan el día y el plazo que ya se le prometieron: si
no, corregir un número de puerta sería una forma de perder el turno. Si el plazo
cambió, el seguimiento vuelve a preguntar cuando venza el nuevo.

### Los barrios y los distritos son los de CIMBA

`territorio/` tiene la capa de barrios y la de distritos del GIS municipal (327
y 20 al 18/12/2026), copiadas de CIMBA, el sistema de bacheo de la Dirección de Obras
Viales, con `herramientas/territorio-desde-cimba.mjs`. Así un pedido de Ambiente
y un bache de Obras Viales dicen el mismo barrio. Con ellas viajaron las reglas
que CIMBA ya había probado con miles de baches:

- **El borde no deja a nadie afuera.** Un punto que cae sobre el límite, o a
  pocos metros, es del lugar más cercano dentro de 50 m. Con contención pura, en
  CIMBA el bache de la avenida que separa dos distritos quedaba sin ninguno.
- **El barrio que nombra el vecino se reconoce por su nombre exacto**, sin
  tildes ni mayúsculas, con «II» igual a «2» y las siglas juntas («S.M.A.T.A.»),
  y sólo después de «barrio», «B°» o de un nombre que ya dice que es un barrio
  («Villa…», «Asentamiento…»). «San Martín 800» es una calle; «barrio San
  Martín», un barrio.
- **Un barrio está en una zona si cae entero**, con 30 m de gracia: las dos capas
  vienen de mapas distintos y donde el límite es una calle una la dibuja por el
  medio y la otra por el cordón. Medido el 18/12/2026, de 0 a 15 m se suman 44
  barrios y de 15 a 30 m, 5 más; ahí se aplana.

No están en la base porque no son una decisión del área: son la geografía de la
ciudad. Viajan versionadas, se prueban sin base y el bot no las vuelve a bajar
con el catálogo cada sesenta segundos. El panel las sirve desde acá, así el mapa
dibuja los mismos bordes con los que decide el bot.

### La dirección escrita se busca afuera, con lo mínimo

El dominio no sabe que existe OpenStreetMap: el orquestador llama al puerto
`ubicarDireccion` si lo tiene, y le pone al mensaje lo que encontró (`geo`, con
el texto que se buscó). El flujo usa ese punto sólo si el texto buscado es
exactamente la dirección que él leyó: mejor sin punto que con el de otra
cuadra. Por eso las pruebas lo prueban sin red, con un `geo` armado a mano.

`geo` dice tres cosas distintas, y confundirlas le pregunta de más al vecino:
**con punto**, el mapa la encontró; **con punto null**, la buscó y no está, y el
paso pide la ubicación; **sin `geo`**, nadie pudo buscarla —el servicio no
contesta, o está apagado— y el trámite sigue sin preguntar. Una esquina no se
manda al buscador, que todavía no las ubica: llega directamente con punto null
(`buscable: false`).

Lo que sí es del dominio es **qué** se pregunta (`reglas/calles.ts`), porque es
una regla sobre direcciones y no sobre la red: la calle y la altura sin el
departamento ni lo que va después de una coma, «Av.» como Avenida, y los nombres
que ningún buscador reconoce («Cris Alvarez» es Crisóstomo Álvarez), sacados de
los reportes de calidad de CIMBA.

Qué dirección se busca lo decide cada trámite con `lugarParaElMapa`, porque
tiene que ser exactamente la que el paso va a guardar: si no, el punto no se usa,
y además se mandó afuera algo que no era un lugar.

**Sin padrón de calles, el lector se cuida con lo que sabe que no es una calle.**
`reglas/direccion.ts` descarta las palabras que nunca forman el nombre de una
calle: las del reclamo («no pasa el camión»), las de contacto («tel 381…»), y
desde diciembre de 2026 las de un vehículo y su marca, los artículos
indefinidos, la hora («ayer a las 20») y lo que se pide retirar («ropero y
cama» no es una esquina). Al probar «alguien tira basura», «un Fiat 147» y
«una Hilux patente AE 456» se leían como calle y altura. También busca la
dirección después de «en», «por», «sobre» y, al final, «de»: en «una camioneta
tira escombros en Lamadrid 550» la frase entera tiene demasiadas palabras para
ser una calle.

La esquina que sigue a una altura («Lavalle 523 y Salta») pasa la misma prueba
que la segunda calle de una esquina suelta (`segundaCalleDeLaEsquina`). Hasta el
21/12/2026 se tomaba todo lo que venía después de la «y», y «vivo en Lavalle 523
y el recolector no pasó» llegaba al ticket como «Lavalle 523, esquina el
recolector no pasó». Ahora, si lo que sigue no parece una calle, se deja afuera.

Lo que va después de una coma se conserva como seña del lugar («Lavalle 523,
frente a la plaza»), salvo que traiga palabras que sólo usa la queja: el
recolector, «no pasa», «no vinieron», «el domingo». Ante la duda se queda:
«pasando el puente» o «no tiene número en la puerta» son señas, y perder una
le cuesta más a la cuadrilla que leer una queja de más.

Lo que va antes de la calle se saca (`sinPreambulo`): «vivo en Lavalle 500», «la
dirección es Lavalle 500» y, desde el 23/12/2026, el «es» de quien se corrige. Hasta
entonces «es Lavalle 532» se guardaba como la calle «es Lavalle», que ningún mapa
tiene.

**Antes de preguntar dónde, cada trámite lee según lo que le pidió al vecino**
(`reglas/ubicacion.ts`):

| Función | Toma | La usa |
|---|---|---|
| `ubicacionDelPrimerMensaje` | todo lo que lee el lector | el mensaje con que se pide un reclamo |
| `ubicacionEnUnRelato` | calle y altura, pin, enlace; una esquina sólo si viene presentada («en 9 de Julio y Matheu») | el retiro, que enumera cosas |
| `ubicacionNombrada` | pin, enlace, o lo que sigue a «en», «por», «sobre», «frente a» o «esquina» | «alguien tira basura» mientras pide la foto de la patente, donde se describe el vehículo |

Ninguna lista alcanza para todo lo que alguien puede escribir: por eso los
pasos que piden otra cosa leen menos, y el paso que pregunta dónde lee todo.

## Secretos

Viven en `/srv/bots/.secrets/migue.env` (permisos 600, dueño `bots`), fuera del
repositorio. La `SERVICE_ROLE` pasa por encima de RLS: da lectura y escritura
sobre toda la base, incluidos los datos personales de vecinos. **No debe llegar
al panel ni al navegador** — el panel usa la clave anónima más Supabase Auth, y
RLS es lo que lo limita a lo que el personal municipal puede ver.
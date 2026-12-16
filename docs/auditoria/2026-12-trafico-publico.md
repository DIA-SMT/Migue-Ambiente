# Auditoría del tráfico público — diciembre de 2026

Segunda área de la auditoría del repo. Cubre todo lo que llega de afuera **sin
cuenta**: el chat web, las fotos que se suben desde ahí y el webhook de
WhatsApp. Es la superficie que cualquiera en internet puede tocar.

La primera área, la base de datos, está en
[`2026-12-base-y-rls.md`](2026-12-base-y-rls.md).

> **Fecha:** 16/12/2026 · **Commit auditado:** `6b483e0` · **Alcance:** la API
> del chat web (`canal/web/`), la página del chat (`platform/chat`), el
> servidor HTTP compartido (`@bots/core`), el webhook de WhatsApp
> (`canal/whatsapp/`), las descargas de fotos de Telegram y WhatsApp, y la
> configuración de nginx que generan `infra/chat.sh` y `infra/panel.sh`.

## Resumen

**Lo que identifica y autentica está bien hecho.** El webhook de WhatsApp
verifica la firma de Meta sobre los bytes crudos y en tiempo constante. La
cookie del chat es un secreto de 192 bits, `HttpOnly` y `SameSite=Lax`, y lo que
se guarda en la base es un hash. Un vecino no puede colgar en su pedido la foto
de otro. La página no inserta HTML y saca de la barra de direcciones el código
del enlace apenas lo lee.

**Lo que falta es poner techo al volumen.** La página está abierta a cualquiera
y en el chat web una identidad no cuesta nada: alcanza con borrar la cookie. Los
límites por vecino no protegen nada por sí solos. El único freno real es el de
240 pedidos por minuto por IP, y alcanza para gastar modelo, Storage y Redis a
un ritmo que nadie vería hasta que algo se rompa.

| | Gravedad | Hallazgo |
|---|---|---|
| [M1](#m1--no-hay-techo-para-el-gasto-del-modelo) | Media | No hay techo para el gasto del modelo: una sola IP llega a unos 228 turnos por minuto |
| [M2](#m2--las-fotos-del-chat-web-pueden-llenar-storage) | Media | Desde una sola IP se pueden subir más de 1,5 GB de fotos por minuto, y nada las borra |
| [M3](#m3--abrir-la-página-deja-una-clave-en-redis-por-30-días) | Media | Cada apertura de la página deja una clave en Redis por 30 días, aunque no se escriba nada, y ese Redis lo comparten otros proyectos |
| [B1](#b1--un-vecino-detrás-de-la-misma-ip-que-muchos-otros-puede-quedar-frenado) | Baja | Detrás de la misma IP de una operadora móvil, muchos vecinos comparten los 240 pedidos por minuto |
| [B2](#b2--el-cuerpo-se-lee-entero-antes-de-mirar-el-límite) | Baja | El cuerpo de cualquier pedido del chat se lee entero, hasta 8 MB, antes de mirar el límite |
| [B3](#b3--un-enlace-reenviado-presta-el-teléfono-de-quien-lo-recibió-primero) | Baja | Un enlace reenviado le presta a otro el teléfono del vecino original durante 24 horas |
| [B4](#b4--cabeceras-de-seguridad) | Baja | Sin `Content-Security-Policy`, y las cabeceras de seguridad se aplican a todos los sitios de la VPS |

Ninguno expone datos de vecinos. Los tres medios son de **disponibilidad y
costo**: alguien con un script y unas pocas IP puede dejar sin respuesta a los
vecinos de los tres canales o generar una factura. Dos cosas importan para eso:
el bot corre en **un solo proceso** que atiende Telegram, WhatsApp y el chat
web a la vez, y comparte Redis con los demás proyectos de la VPS.

## Cómo se hizo

1. **Lectura del código** de cada ruta pública, de punta a punta: desde nginx
   hasta lo que se guarda en Redis, Storage o la base.
2. **Una sonda local** que monta las rutas reales del chat web
   (`crearCanalWeb` sobre `startHttpServer`, con el tope de cuerpo de
   producción) con Redis, Storage y el dominio reemplazados por dobles que
   cuentan lo que reciben. Con ella se midió cuántas sesiones, turnos y fotos
   pasan desde una sola IP. La sonda no quedó en el repo.
3. **El proxy de Next**, el mismo código (`proxy-request.js` de Next 16.3.2) que
   usa el rewrite de `/api/chat/*`, contra un servidor que devuelve las
   cabeceras que recibe. Sirvió para comprobar que `X-Real-IP` llega al bot.
4. **No se tocó producción.** Lo que depende de la VPS, de Supabase o de
   OpenRouter está en [A verificar en producción](#a-verificar-en-producción).

## Hallazgos

### M1 · No hay techo para el gasto del modelo

**Gravedad: media.** Costo, y disponibilidad si se agota el crédito.

**Qué pasa.** Cada turno del chat web puede llamar al modelo hasta tres veces:
para decidir a qué trámite va, para armar la búsqueda y para responder. Hay dos
límites ([`adaptador.ts:135-140`](../../platform/bots/migue-ambiente/src/canal/web/adaptador.ts)):

- 20 mensajes por minuto **por vecino**. Pero un vecino del chat web es una
  cookie, y una cookie nueva cuesta un pedido a `/chat/sesion`;
- 240 pedidos por minuto **por IP**. El comentario del código lo dice: «el
  límite por vecino solo no protege el gasto del modelo».

No hay un techo para el total del canal ni para el total del bot.

**Probado.** Desde una sola IP, cambiando de cookie cada 20 mensajes: en los
240 pedidos que permite un minuto, **228 turnos** llegaron al dominio, que es lo
que llama al modelo. Son unos 13.000 turnos por hora desde una sola IP, y se
multiplican por cada IP que se sume.

**Por qué importa más acá que en los otros canales.** En Telegram y en WhatsApp,
cada identidad es una cuenta o un número de teléfono. En el chat web es gratis.

**Qué hacer**, de lo más rápido a lo más completo:

1. **Ponerle un tope de crédito a la clave de OpenRouter** que usa el bot
   (`OPENROUTER_API_KEY`), desde el panel de OpenRouter. No toca el código, y es
   la única medida que acota la factura pase lo que pase. Si se agota, el bot
   se queda sin modelo en los tres canales hasta que alguien lo note. Es mejor
   que una factura sin techo, pero conviene que el tope sea holgado y que avise
   antes de llegar.
2. **Un techo global por minuto para el chat web**, además del de IP: si el
   canal entero pasa de N turnos por minuto, se contesta el aviso de frecuencia.
   Elegir N mirando el tráfico real del panel de Métricas.

---

### M2 · Las fotos del chat web pueden llenar Storage

**Gravedad: media.** Disponibilidad de Storage, que comparten el chat, los
trámites de todos los canales y los documentos que sube el panel.

**Qué pasa.** `POST /chat/foto` guarda la foto en el bucket `media`, en la
carpeta `entrada-web/`, **en el momento en que llega**, antes de que forme parte
de ningún pedido
([`adaptador.ts:256-271`](../../platform/bots/migue-ambiente/src/canal/web/adaptador.ts)).
El tope es de 8 MB por foto
([`fotos.ts:27`](../../platform/bots/migue-ambiente/src/canal/web/fotos.ts)) y
de 10 fotos por minuto por cookie. Las cookies son gratis, así que lo que
manda es el límite de 240 pedidos por minuto por IP.

Además, nada vacía `entrada-web/`. El comentario de `fotos.ts` dice que esa
carpeta «se puede vaciar por antigüedad», pero no hay ningún proceso que lo haga.

**Probado.** Desde una sola IP, cambiando de cookie cada 10 fotos: de 60
pedidos, 54 fueron fotos guardadas. Una foto de 8 MB también entra. A ese ritmo,
240 pedidos por minuto son unas 218 fotos, que **con 8 MB cada una pasan de
1,5 GB por minuto**.

**Qué hacer:**

- **un límite de fotos por IP**, aparte del general. Unas 30 por minuto es
  holgado para una casa o un comercio;
- **bajar el tope a 3 MB.** La página ya achica las fotos antes de subirlas, y lo
  normal es menos de 1 MB. Los 8 MB son el techo para quien no pasa por la
  página, y no hay por qué regalarlos. El tope de nginx
  ([`chat.sh:107`](../../infra/chat.sh)) y `MAXIMO_BYTES_FOTO` se cambian
  juntos;
- **una limpieza de `entrada-web/`** en el worker: borrar lo que tenga más de 7
  días. La copia definitiva de una foto que terminó en un pedido ya está en la
  carpeta del trámite. El panel muestra las fotos de las conversaciones desde
  `entrada-web/`
  ([`interacciones/acciones.ts:102`](../../platform/panel/src/app/interacciones/acciones.ts)),
  así que esa vista dejaría de mostrar las de más de 7 días. Hay que decidirlo
  con el área.

---

### M3 · Abrir la página deja una clave en Redis por 30 días

**Gravedad: media.** Disponibilidad, también para otros proyectos de la VPS.

**Qué pasa.** Cada `POST /chat/sesion` sin cookie crea una sesión nueva en Redis
con vencimiento a 30 días
([`sesiones.ts:54`](../../platform/bots/migue-ambiente/src/canal/web/sesiones.ts)),
aunque después no se escriba nada. La página lo hace al abrirse.

Ese Redis tiene 512 MB y la política `allkeys-lru`, y lo comparten todos los
bots de la VPS ([`infra/README.md:59`](../../infra/README.md)). Cuando se llena,
Redis no rechaza escrituras: **descarta las claves usadas hace más tiempo, de
cualquier proyecto**. Entre ellas están el paso en que va cada vecino en un
trámite, sus sesiones y los datos de los otros bots.

**Probado.** 300 aperturas desde una sola IP en un minuto: **240 claves nuevas**
de sesión, todas con 30 días de vida. Son unas 345.000 claves por día desde una
sola IP. A unos 200 bytes cada una, ocupan unos 70 MB por día, que se acumulan
durante un mes.

**Qué hacer:** que una sesión nueva viva **una hora**, y que pase a 30 días con
el primer mensaje. `renovar()` ya se llama con cada mensaje, así que alcanza
con que `crear()` use el vencimiento corto. Quien abre la página y se va deja
una clave que desaparece sola.

---

### B1 · Un vecino detrás de la misma IP que muchos otros puede quedar frenado

**Gravedad: baja.** Hoy, por el volumen que hay, no debería pasar.

Las operadoras móviles hacen salir a muchos clientes por la misma IP (CGNAT). El
límite por IP es uno solo para todos ellos, y lo consumen también las consultas
de novedades, que la página hace cada 30 segundos mientras hubo actividad en los
últimos 10 minutos
([`useChat.ts:15-17`](../../platform/chat/src/lib/useChat.ts)). Con unos 120
vecinos con la página abierta detrás de la misma IP, el límite se alcanza solo
con eso.

El comentario del código ya lo tiene en cuenta: por eso el límite es holgado. Si
algún día pasa, lo primero es **no contar las novedades** en el límite por IP:
esas consultas no tocan ni el modelo ni Storage.

---

### B2 · El cuerpo se lee entero antes de mirar el límite

**Gravedad: baja.**

El servidor del chat tiene un único tope de cuerpo para todas las rutas: los
8 MB de las fotos ([`index.ts:165`](../../platform/bots/migue-ambiente/src/index.ts)).
Además, lee e interpreta el cuerpo **antes** de que la ruta mire el límite por
IP. Un JSON de 8 MB a `/chat/mensaje`, desde una IP ya frenada, se lee y se
interpreta entero, y recién después se contesta con el aviso.

**Probado:** unos 12 ms por pedido; diez en paralelo, 145 ms. El cuello de
botella sería el ancho de banda antes que el proceso, por eso la gravedad es
baja. Igual, el mismo proceso atiende Telegram y WhatsApp.

**Qué hacer:** que `startHttpServer` acepte un tope por ruta, de unos 16 KB para
las rutas de JSON, y en nginx un `limit_req` sobre `/api/chat/` que corte antes
de que el pedido llegue a Node.

---

### B3 · Un enlace reenviado presta el teléfono de quien lo recibió primero

**Gravedad: baja.** Decisión de diseño, documentada en `sesiones.ts`.

El enlace que se manda por WhatsApp o Telegram sirve por 24 horas y para
cualquier navegador
([`sesiones.ts:57`](../../platform/bots/migue-ambiente/src/canal/web/sesiones.ts)).
Si el vecino lo reenvía, quien lo abre tiene su propia charla, pero con el
nombre y el teléfono del vecino original. El bot no se los muestra, pero los
pedidos y las alertas que cree van a llevar el teléfono del otro, y el equipo va
a llamar a la persona equivocada.

**Qué hacer**, si se quiere cerrar: que el enlace preste el perfil una sola vez.
El segundo navegador entraría como anónimo.

---

### B4 · Cabeceras de seguridad

**Gravedad: baja.**

- **El chat no tiene `Content-Security-Policy`.** Hoy no hace falta: la página
  no carga nada de terceros y React no inserta HTML. Una política mínima
  (`default-src 'self'`, más lo que pida Next) protegería si algún día se suma
  un script externo.
- **Las cabeceras de seguridad se aplican a toda la VPS.** `panel.sh` las
  escribe en `/etc/nginx/conf.d/seguridad-panel.conf`
  ([`panel.sh:229-244`](../../infra/panel.sh)), que cuelga del bloque `http` de
  nginx. Así, `X-Frame-Options: DENY` y HSTS por un año les llegan también a los
  sitios de otros proyectos que no definan sus propias cabeceras. No es un
  riesgo para Migue, pero cambia el comportamiento de sitios ajenos.

## A verificar en producción

No se miró la VPS ni los paneles de los servicios.

1. **El nginx del chat coincide con `chat.sh`**, sobre todo
   `proxy_set_header X-Real-IP $remote_addr`. Sin esa línea, el límite por IP
   queda apagado sin aviso: el código prefiere no limitar a meter a toda la
   ciudad en la misma cubeta.
   ```bash
   grep -n "X-Real-IP\|client_max_body_size" /etc/nginx/sites-enabled/migue-chat
   ```
2. **El tope de crédito de la clave de OpenRouter** (ver M1).
3. **El plan de Supabase y cuánto ocupa Storage**, sobre todo `media/entrada-web/`
   (ver M2).
4. **Cuánta memoria usa Redis** y cuántas sesiones del chat hay:
   ```bash
   redis-cli info memory | grep used_memory_human
   redis-cli --scan --pattern '*web:sesion:*' | wc -l
   ```
5. **Si WhatsApp está encendido.** Se lee en el log de arranque del bot:
   «webhook de WhatsApp escuchando» o «WhatsApp apagado».

## Lo que está bien

- **El webhook de WhatsApp** verifica `X-Hub-Signature-256` sobre los bytes
  crudos, con `timingSafeEqual`, y rechaza todo si falta el secreto. Contesta 200
  antes de procesar, y los reintentos de Meta se deduplican por
  `canal_mensaje_id`.
- **Las sesiones del chat:** el secreto de la cookie es de 192 bits y aleatorio,
  y lo que llega a la base es su hash: quien tiene acceso al panel no puede
  escribir como un vecino. El enlace no lleva el teléfono, y la página lo saca
  de la URL apenas lo lee. nginx no registra la consulta en el log.
- **Las fotos** se reconocen por su firma de bytes y no por el `content-type`, y
  la referencia lleva el dueño adelante: un vecino no puede colgar la foto de
  otro.
- **La IP es confiable:** se lee `X-Real-IP`, que nginx pisa con la conexión
  real, y no `X-Forwarded-For`. Se comprobó que el proxy de Next la deja pasar.
- **Todo escucha en loopback:** el bot, la página y el panel. Lo único expuesto
  es nginx.
- **La página no inserta HTML**, y sólo convierte en enlace lo que empieza con
  `http://` o `https://`.
- **Las descargas de Telegram y WhatsApp** tienen tope de 20 MB, tiempo límite,
  y no registran la URL con el token.
- **Los logs** identifican a los vecinos del chat por el hash de la sesión, no
  por su teléfono.

## Próximos pasos

1. **Tope de crédito en OpenRouter** (M1). Son cinco minutos y no toca el código.
2. **En el código, en un mismo PR:** la sesión corta hasta el primer mensaje
   (M3), el límite de fotos por IP con el tope en 3 MB (M2) y el techo global
   por minuto del chat (M1).
3. **Limpieza de `entrada-web/`** en el worker (M2), después de decidir con el
   área qué pasa con las fotos viejas en la vista de conversaciones.
4. **Verificar producción** con lo de arriba.
5. **La próxima área:** el panel, sus acciones de servidor y lo que se sube desde
   ahí.

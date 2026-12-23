# Migue Ambiente — cómo trabajar en este repo

Bot para vecinos y panel de gestión de la Secretaría de Ambiente y Desarrollo
Sustentable de San Miguel de Tucumán. Atiende por Telegram, por un chat web y,
con sus credenciales, por WhatsApp. Guarda nombres, teléfonos, direcciones y
fotos de vecinos: trabajá como quien tiene datos personales en las manos.

**Antes de cambiar algo que no conocés, leé [`docs/arquitectura.md`](docs/arquitectura.md)**:
qué procesos corren, por dónde pasa un mensaje, dónde queda cada dato y el
glosario de las palabras del código.

## Cómo se trabaja acá

- **Todo en español rioplatense, con voseo**: documentos, comentarios, commits,
  PR, mensajes al vecino y lo que le contestás al usuario. Los nombres del
  código también van en español (`crearTicket`, `textos_bot`).
- **Cada archivo empieza con un comentario que explica por qué existe** y por qué
  está hecho así. Leelo antes de cambiar el archivo. Si algo parece un error
  pero un comentario lo justifica, no lo «arregles»: preguntá.
- **Los comentarios explican el porqué**, no repiten el código. Si cambiás el
  comportamiento, cambiá el comentario en el mismo cambio. Un comentario que
  miente es peor que ninguno.
- **No inventes reglas del área.** Plazos, límites, qué se retira y qué no, a
  quién se deriva: eso lo decide la Secretaría. Lo que todavía no definieron
  está en [`db/README.md`](db/README.md#pendientes-de-definición-de-ambiente).
  Ante la duda, preguntá.
- **Hay dos Migue.** Este repo es Migue Ambiente. Migue general es otro bot del
  municipio que no está acá; lo que no es de Ambiente se deriva a él con un
  enlace que se edita desde el panel.
- **La imagen de Migue es el dibujo de la portada del panel**
  (`marca/fotos/migue-ambiente-fondo.png`). No generes personajes nuevos; usá lo
  que hay en [`marca/`](marca/LEEME.md).

## Reglas que no se negocian

1. **Ningún secreto en el repo.** Nada de `.env`, claves ni tokens en archivos,
   commits, PR o documentos. `.gitignore` excluye `.env*`; los ejemplos van en
   `.env.example` con valores vacíos.
2. **La clave `service_role` sólo la usan el bot y el worker.** Pasa por encima
   de RLS. El panel usa la clave anónima con Supabase Auth, y el chat web no
   tiene ninguna credencial: que siga así.
3. **Datos de vecinos, nunca fuera de su lugar.** Ni en pruebas, ni en ejemplos,
   ni en documentos, ni en PR. Para ejemplos usá datos inventados (teléfonos
   como `5493810000001`). Los respaldos van a `~/ambiente-respaldos`, fuera del
   repo, y no se suben a ningún lado.
4. **Nunca el token de Telegram de producción para probar.** Le sacaría los
   mensajes al bot real. Para eso está `TELEGRAM_TOKEN_PRUEBA`.
5. **La VPS es compartida con proyectos de otros equipos.** Antes de tocar
   cualquier cosa ahí, leé
   [`infra/subir-otro-proyecto.md`](infra/subir-otro-proyecto.md#4--reglas-duras-lo-que-no-se-toca).
   Nunca `pm2 restart all`, `pm2 delete all` ni `pm2 save` sin saber qué usuario
   sos, ni edites sitios de nginx ajenos.
6. **No filtres la salida de las pruebas con `grep`.** Ya escondió una falla
   completa. Leé la salida entera, o al menos el resumen final.
7. **Commit, push y PR sólo cuando el usuario lo pide.** Cada PR va en una rama
   nueva salida del `main` recién traído.

## Por área

### Lógica (`platform/packages/migue-dominio`)

- **No conoce ningún canal.** Nada de Telegram, WhatsApp ni HTTP acá: eso va en
  los adaptadores de `bots/migue-ambiente/src/canal/`.
- **Los flujos son reductores puros**: reciben estado y mensaje, y devuelven
  estado, mensajes y **efectos como datos**. Quien los ejecuta es
  `datos/efectos.ts`. Así se prueban sin base ni canal.
- **Los textos al vecino no se escriben en el código.** Salen de `textos_bot`,
  que se edita desde el panel. Un texto nuevo necesita las dos cosas:
  - una migración que lo siembre, con cada tupla en su propia línea, que es lo
    que lee `catalogo.claves.test.ts`, y `on conflict do nothing` para no pisar
    lo que haya editado el área;
  - un texto de respaldo en el código, para que el bot no muestre
    `[falta texto: …]` si el deploy llega antes que la migración.

### Bot y canales (`platform/bots/migue-ambiente`)

- Un solo proceso atiende los tres canales y corre con `instances: 1`: el límite
  de frecuencia vive en memoria.
- Cualquier ruta HTTP nueva del chat web es pública: necesita límite por IP y
  tope de tamaño. Leé
  [`docs/auditoria/2026-12-trafico-publico.md`](docs/auditoria/2026-12-trafico-publico.md)
  antes de sumar una.

### Panel (`platform/panel`)

- **Es Next.js 16 y no el que conocés.** Leé
  [`platform/panel/AGENTS.md`](platform/panel/AGENTS.md) y la guía que
  corresponda en `node_modules/next/dist/docs/` antes de escribir código.
- Un módulo `"use server"` sólo puede exportar funciones `async`. Cualquier otra
  cosa llega al navegador como una referencia rota, y ni el typecheck ni el
  build lo detectan.
- **Los permisos los decide la base (RLS); el panel sólo los refleja.** Si un rol
  tiene que poder algo nuevo, primero la migración y después la pantalla.
  Supervisor y admin administran el padrón, igual que `es_admin_panel()`.

### Base de datos (`db/`)

- **Una migración nueva** va en `db/migraciones/NNN_nombre.sql`, con el número
  siguiente. Necesita:
  - un comentario largo arriba que cuente el problema y por qué se resuelve así;
  - ser idempotente: se tiene que poder pegar dos veces sin error;
  - regenerar `db/aplicar_todo.sql` con `cd db && bash generar_aplicar_todo.sh`;
  - su línea en la tabla de [`db/README.md`](db/README.md#migraciones).
- **Si toca permisos o RLS**, sumá pruebas en
  `db/pruebas/010_pruebas_funcionales.sql` que asuman el rol con
  `set local role authenticated`. Leer la política no prueba que cierre.
- **El deploy no aplica migraciones.** El usuario pega `db/aplicar_todo.sql` en
  el editor SQL de Supabase. Cuando un cambio necesita una migración, decíselo
  con todas las letras al terminar.

### Infraestructura (`infra/`)

- `infra/deploy.sh` sube el código, reconstruye panel y chat en la VPS y recarga
  sólo nuestros procesos. Lo corre el usuario, o vos si te lo pide.
- **El deploy se corre desde la computadora del usuario**, no desde una sesión
  en la nube, que no tiene la clave. Desde el 21/12/2026 la clave autorizada en
  la VPS está en `~/.ssh/id_ed25519` y no en `~/.ssh/multibot_vps`, que es la
  que el script busca por defecto. El comando es:
  `SSH_KEY=$HOME/.ssh/id_ed25519 bash infra/deploy.sh` (con `--install` si
  cambiaron dependencias). La clave nunca se pega en el chat ni entra al repo.

## Antes de dar algo por terminado

Corré lo que corresponde a lo que tocaste, y leé el resultado entero:

| Si tocaste | Corré |
|---|---|
| `packages/migue-dominio` | `cd platform/packages/migue-dominio && pnpm test && pnpm typecheck` |
| `bots/migue-ambiente` | `cd platform/bots/migue-ambiente && pnpm test && pnpm typecheck` |
| `panel` | `cd platform/panel && node --test src/lib/*.test.ts && pnpm typecheck && pnpm build` |
| `chat` | `cd platform/chat && pnpm typecheck && pnpm build` |
| `db/` | `cd db && bash pruebas/validar.sh` (corre en la VPS), o el mismo arnés contra un Postgres de Supabase local |
| **cualquier documento** | `node docs/verificar.mjs` desde la raíz |

Al terminar, decile al usuario:
- qué probaste y qué no (por ejemplo: «no lo vi en el navegador»);
- **qué hace falta en producción**: una migración para pegar en Supabase, un
  deploy, un cambio en un panel externo.

## La documentación se actualiza con cada cambio

**Un cambio no está terminado hasta que la documentación dice lo mismo que el
código.** Es parte del mismo cambio y del mismo commit, no una tarea para
después.

### Cómo se hace

1. **Antes de cerrar la tarea**, mirá qué archivos cambiaste y buscalos en el
   mapa de abajo.
2. **Leé cada sección que indica el mapa** y corregí lo que haya dejado de ser
   cierto: lo que cambió de comportamiento, lo nuevo que falta y lo que ya no
   existe.
3. **Buscá referencias sueltas.** Si renombraste o moviste un archivo, una
   función, una tabla, una variable o una ruta, buscá el nombre viejo en todos
   los `.md` y en los comentarios:
   ```bash
   grep -rn "nombre_viejo" --include='*.md' --include='*.ts' --include='*.tsx' --include='*.sql' --exclude-dir=node_modules --exclude-dir=.next .
   ```
4. **Corré `node docs/verificar.mjs`** y arreglá lo que encuentre.
5. **En tu mensaje final**, decí qué documentos actualizaste, o por qué no hizo
   falta tocar ninguno.

Un cambio que no altera el comportamiento —una prueba nueva, un refactor que no
cambia nada visible, un error de tipeo— no necesita documentación, pero sí el
paso 3 si renombraste algo.

### El mapa: qué documento describe cada parte

| Si cambiás | Revisá |
|---|---|
| Procesos, puertos o variables de entorno (`platform/bots.json`, `.env.example`) | [arquitectura: los procesos](docs/arquitectura.md#los-procesos), [README: dónde corre](README.md#dónde-corre), [infra: los puertos del chat](infra/README.md#los-puertos-del-chat) |
| Cómo se arranca, se prueba o se despliega | [README: arrancarlo local](README.md#arrancarlo-local), [README: pruebas](README.md#pruebas), [infra: deploy](infra/README.md#deploy-desde-tu-máquina), y la tabla de pruebas de este archivo |
| El orquestador o el router (`migue-dominio/src/nucleo/`, `ia/`) | [arquitectura: el camino de un mensaje](docs/arquitectura.md#el-camino-de-un-mensaje) |
| Un trámite (`migue-dominio/src/flujos/`) | [arquitectura: los trámites](docs/arquitectura.md#los-trámites) |
| Las consultas libres o el buscador (`migue-dominio/src/conocimiento/`) | [arquitectura: las consultas libres](docs/arquitectura.md#las-consultas-libres) |
| El catálogo o su caché (`migue-dominio/src/datos/`) | [dominio: el catálogo](platform/packages/migue-dominio/README.md#el-catálogo) |
| Un archivo nuevo, borrado o renombrado en `migue-dominio/src/` | [dominio: módulos](platform/packages/migue-dominio/README.md#módulos) |
| Fotos o visión (`bots/migue-ambiente/src/vision.ts`, `worker/`) | [arquitectura: las fotos](docs/arquitectura.md#las-fotos) |
| La encuesta de cierre (`bots/migue-ambiente/src/encuestaFinal.ts`) | [arquitectura: la encuesta de cierre](docs/arquitectura.md#la-encuesta-de-cierre) |
| El pedido en curso o el seguimiento del plazo (`flujos/pedidoActivo.ts`, `seguimientoPlazo.ts` del dominio y del bot) | [arquitectura: el pedido en curso](docs/arquitectura.md#el-pedido-en-curso-y-el-seguimiento-del-plazo) |
| Corregir la dirección de un retiro (`flujos/corregirDireccion.ts`, `reglas/correccion.ts`) | [arquitectura: corregir la dirección](docs/arquitectura.md#corregir-la-dirección-de-un-retiro) |
| El reclamo por alguien que tira basura o los avisos sin evidencia clara (`flujos/reclamoArrojo.ts`, `/avisos`) | [arquitectura: los avisos sin evidencia clara](docs/arquitectura.md#los-avisos-sin-evidencia-clara) |
| El pedido de asesor o la respuesta que se manda desde el panel (`flujos/asesor.ts`, `respuestasAsesor.ts` del dominio y del bot, `/alertas`) | [arquitectura: el pedido de asesor](docs/arquitectura.md#el-pedido-de-asesor-y-su-respuesta) |
| Las zonas, el día de la orden o el geocodificador (`reglas/zonas.ts`, `reglas/calles.ts`, `bots/migue-ambiente/src/geocodificador.ts`) | [arquitectura: los trámites](docs/arquitectura.md#los-trámites), [arquitectura: los procesos](docs/arquitectura.md#los-procesos) y [dominio: el plazo de un retiro](platform/packages/migue-dominio/README.md#el-plazo-de-un-retiro-corre-desde-la-orden-de-su-zona) |
| Los barrios y distritos (`migue-dominio/src/territorio/`, `reglas/territorio.ts`) o cómo se traen de CIMBA | [arquitectura: los trámites](docs/arquitectura.md#los-trámites), [dominio: los barrios y los distritos](platform/packages/migue-dominio/README.md#los-barrios-y-los-distritos-son-los-de-cimba) y [herramientas/LEEME.md](platform/packages/migue-dominio/herramientas/LEEME.md) |
| La ingesta de documentos (`worker/`, la pantalla Documentos) | [arquitectura: documentos](docs/arquitectura.md#documentos-del-panel-al-buscador) |
| Un canal (`bots/migue-ambiente/src/canal/`) | [arquitectura: los procesos](docs/arquitectura.md#los-procesos) y, si es el chat web, [arquitectura: el chat web](docs/arquitectura.md#el-chat-web) |
| La página del chat (`platform/chat/`) | [arquitectura: el chat web](docs/arquitectura.md#el-chat-web), [infra: publicar el chat web](infra/README.md#publicar-el-chat-web) |
| Una pantalla del panel o qué puede cada rol (`platform/panel/`) | [arquitectura: el panel](docs/arquitectura.md#el-panel) |
| Una migración nueva (`db/migraciones/`) | [db: migraciones](db/README.md#migraciones) siempre; si crea una tabla, [arquitectura: las tablas](docs/arquitectura.md#las-tablas); si cambia RLS o permisos, [db: decisiones](db/README.md#decisiones-que-conviene-conocer) |
| Las pruebas del esquema (`db/pruebas/`) | [db: pruebas](db/README.md#pruebas) |
| Scripts de `infra/` o el estado de la VPS | [infra/README.md](infra/README.md) y [la foto del estado de la VPS](infra/subir-otro-proyecto.md#3--lo-que-está-ocupado--foto-del-2026-12-14) |
| Respaldos o herramientas (`migue-dominio/herramientas/`) | [herramientas/LEEME.md](platform/packages/migue-dominio/herramientas/LEEME.md) |
| Logos, colores o fotos (`marca/`) | [marca/LEEME.md](marca/LEEME.md) |
| Una palabra nueva que se usa en el código | [arquitectura: glosario](docs/arquitectura.md#glosario) |
| Una decisión que afecta a todo el sistema | [arquitectura: decisiones](docs/arquitectura.md#decisiones-que-atraviesan-todo) |

Si sumás una parte que el mapa no cubre, sumá la fila en el mismo cambio. Si
sumás un documento nuevo, enlazalo desde
[README: para leer más](README.md#para-leer-más).

### Cómo se escribe

- **Contá el porqué**, no sólo el qué. «Se carga entero para que todos los datos
  venzan juntos» le sirve a quien viene después; «se carga entero», no.
- **No anotes números que envejecen**: cuántas pruebas hay, cuántos sitios tiene
  nginx. Si hace falta una foto del momento, ponele fecha: «foto del 14/12/2026».
- **Fechas absolutas** (16/12/2026), nunca «ayer» ni «la semana pasada».
- **Afirmá sólo lo que verificaste.** Si algo no lo pudiste comprobar —por
  ejemplo, el estado de producción—, decilo así.
- **No escribas en un documento datos que no deben circular**: ni secretos ni
  datos de vecinos. Tampoco los identificadores de producción que ya tienen su
  lugar: enlazá a ese lugar, no los copies.

### Lo que no se reescribe

**Los informes de [`docs/auditoria/`](docs/auditoria/)** son la foto de un
momento. No los reescribas. Si un cambio resuelve un hallazgo, marcalo como
resuelto en la tabla del resumen, actualizá la línea «Estado al cierre» y agregá
debajo del hallazgo cómo se resolvió, con la fecha.

## Commits y PR

- **Título:** en castellano, y que diga qué cambia para alguien que no vio el
  código: «Basurales y volcaderos, y la ubicación de Google Maps para quien no
  tiene calle».
- **Cuerpo del commit:** qué cambió, por qué, y qué pruebas corriste con su
  resultado.
- **Descripción del PR:** qué trae, cómo se probó y qué tiene que saber quien lo
  revisa. Sobre todo, lo que hay que hacer en producción después del merge.
- **Antes de commitear, mirá qué entra.** Revisá `git status` y agregá los
  archivos por nombre, para que no se cuele un `.env` o un volcado.

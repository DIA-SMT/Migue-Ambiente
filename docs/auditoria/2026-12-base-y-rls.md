# Auditoría de la base de datos y RLS — diciembre de 2026

Primera área de la auditoría del repo. La base va primero porque es donde están
los datos personales de los vecinos: nombres, teléfonos, direcciones, fotos y
todo lo que escribieron.

> **Fecha:** 16/12/2026 · **Commit auditado:** `9b2e4ac` · **Alcance:** las 44
> migraciones, las políticas de RLS y de Storage, las funciones, las vistas, cómo
> usan la base el panel y el bot, los respaldos y el historial de git.
>
> **Estado al cierre:** A1 resuelto alineando el panel con la base. M1 corregido
> por la migración 044, que **falta aplicar en producción**. El resto, abierto.

## Resumen

**La puerta de afuera está bien cerrada.** Con la clave anónima, con una cuenta
que no está en el padrón o con una cuenta dada de baja no se lee ni se escribe
nada: se probó tabla por tabla. Que el registro público de Supabase Auth
estuviera abierto ya no alcanzaría para ver datos.

**Los problemas están adentro, entre roles del personal:**

| # | Gravedad | Hallazgo |
|---|---|---|
| [A1](#a1--un-supervisor-puede-tomar-el-control-del-padrón) | ~~Alta~~ **Resuelto** | Un supervisor puede dar de baja al admin y ascender a cualquiera a admin, aunque el panel diga que eso es sólo de administradores. La regla es que el supervisor también administra: se corrigió el panel |
| [M1](#m1--el-registro-de-lo-que-pasó-se-puede-reescribir) | Media · **corregido en la 044** | Cualquier persona del padrón puede reescribir lo que dijo un vecino, la dirección de un ticket o el veredicto de su foto |
| [M2](#m2--un-operador-cambia-lo-que-dice-el-bot-sin-revisión) | Media | Un operador cambia textos, modelo y reglas del bot sin revisión, mientras que para una FAQ hace falta un supervisor |
| [M3](#m3--los-respaldos-quedan-sin-cifrar-en-computadoras-personales) | Media | Los respaldos quedan sin cifrar en la carpeta personal de quien los corre |
| [M4](#m4--no-hay-política-de-retención-de-datos-personales) | Media | No hay política de retención: los datos personales se guardan para siempre |
| [B1](#b1--las-políticas-de-storage-pueden-faltar-sin-que-nadie-se-entere) | Baja | Las políticas de Storage pueden no haberse creado sin que nadie se entere |
| [B2](#b2--anon-conserva-privilegios-que-no-usa) | Baja | `anon` conserva privilegios sobre todas las tablas que no usa, como `TRUNCATE` |
| [B3](#b3--extensiones-en-el-esquema-public) | Baja | `pg_trgm` y `unaccent` están instaladas en el esquema `public` |

Hay además [seis cosas para verificar en producción](#a-verificar-en-producción),
que desde el repo no se pueden ver, y una lista de
[lo que está bien](#lo-que-está-bien), que también es parte del resultado.

---

## Cómo se hizo

1. **Lectura** de las 44 migraciones, de los accesos a la base del panel
   (`platform/panel/src`) y del dominio (`platform/packages/migue-dominio/src`),
   y de las herramientas de respaldo.
2. **Una base real para probar.** Se levantó un contenedor descartable con la
   imagen `supabase/postgres:15.8.1.085`, que trae los mismos roles (`anon`,
   `authenticated`, `service_role`) y los mismos permisos por defecto que un
   proyecto de Supabase. Sobre él se aplicó `db/aplicar_todo.sql` **dos veces**,
   sin errores. El archivo del repo coincide byte a byte con el que se genera de
   las migraciones.
3. **Inventario del estado final**, no de cada migración por separado: qué
   políticas quedaron, qué funciones puede ejecutar cada rol, qué vistas pasan
   por encima de RLS, qué privilegios tiene cada rol sobre cada tabla.
4. **Pruebas de acceso con cada rol.** Se crearon cinco cuentas —admin,
   supervisor, operador, una fuera del padrón y una dada de baja— y se simuló
   cada una como lo hace PostgREST: `set role authenticated` más el `sub` del
   JWT. Cada prueba corre en una transacción que se deshace al final.
5. **Historial de git**: se buscaron claves de Supabase, OpenRouter, Telegram y
   Meta, y claves privadas, en todos los commits de todas las ramas.

Los resultados de las pruebas están en [el anexo](#anexo-las-pruebas-de-acceso).

---

## Hallazgos

### A1 · Un supervisor puede tomar el control del padrón

**Gravedad: alta.** Afecta al control de acceso mismo.

**Qué pasa.** La función `es_admin_panel()` devuelve verdadero para `admin`
**y para `supervisor`**
([`017_cierra_acceso_autenticado.sql:106`](../../db/migraciones/017_cierra_acceso_autenticado.sql)).
La política que decide quién administra el padrón usa esa función
([`017:142`](../../db/migraciones/017_cierra_acceso_autenticado.sql)), y
también la usa `cuentas_sin_padron()`, que lista los correos de las cuentas de
Supabase ([`027_personal.sql:158`](../../db/migraciones/027_personal.sql)).

El panel, en cambio, sólo deja administrar el padrón a quien es `admin`
([`platform/panel/src/app/personal/acciones.ts:37`](../../platform/panel/src/app/personal/acciones.ts)).
La migración 027 dice lo mismo que el panel: «admin también borra y administra
el padrón» ([`027:228`](../../db/migraciones/027_personal.sql)).

El chequeo del panel no protege nada: la clave anónima está en el JavaScript que
baja el navegador, así que un supervisor puede llamar a la API de Supabase con su
sesión y saltear la pantalla. Es la regla que el propio proyecto escribió en
[`proxy.ts`](../../platform/panel/src/proxy.ts): lo que protege es RLS, no el
código del panel.

**Probado.** Con una cuenta de supervisor:

| Acción | Resultado |
|---|---|
| Dar de baja al admin | pasa: 1 fila |
| Ascender a un operador a admin | pasa: 1 fila |
| Dar de alta a una cuenta cualquiera como admin | pasa: 1 fila |
| `cuentas_sin_padron()` | pasa el control de permiso |
| Cambiarse el rol a sí mismo | bloqueado por el trigger de la 027 |

El trigger de la 027 impide tocarse a uno mismo, pero no impide que un
supervisor deje sin acceso al admin y se ponga otro a su gusto.

**Resolución (16/12/2026).** La regla confirmada es que **el supervisor también
administra el padrón**, así que la base estaba bien y lo que se corrigió fue lo
demás:

- el panel decide con `administraElPadron()`
  ([`lib/tipos.ts`](../../platform/panel/src/lib/tipos.ts)), que dice lo mismo que
  `es_admin_panel()`, y la pantalla Personal, sus mensajes y la descripción de
  los roles lo reflejan;
- el comentario de la columna `rol` en la 027 dice ahora la regla real;
- el bloque R de `db/pruebas/010_pruebas_funcionales.sql` la deja fijada, para
  que cambiarla sea una decisión y no un efecto lateral.

**Una consecuencia que conviene tener presente:** en la base, supervisor y admin
tienen hoy exactamente los mismos permisos. Un supervisor puede dar de baja a un
admin o nombrar admins nuevos. Si algún día se quiere una diferencia —por
ejemplo, que sólo un admin toque a otros admins—, hay que crearla en la base.

Lo que se había propuesto para el caso contrario, por si la regla cambia: en una
migración nueva,

- crear `es_admin_del_padron()`, verdadera sólo para `rol = 'admin'`;
- usarla en las dos políticas de `personal_panel` y en `cuentas_sin_padron()`;
- dejar `es_admin_panel()` como está para publicar y borrar respuestas, que la
  019 sí quiere abierto a supervisores, y renombrarla, o al menos comentarla,
  para que el nombre no vuelva a confundir;
- sumar a `db/pruebas/010_pruebas_funcionales.sql` las pruebas de la tabla de
  arriba.

Si la regla hubiera sido la contraria, lo que había que corregir era el panel
y el comentario de la 027, que decían lo contrario de lo que hace la base. Eso
es lo que se hizo.

---

### M1 · El registro de lo que pasó se puede reescribir

**Gravedad: media.** Integridad de los datos, no confidencialidad.

**Qué pasa.** La política `panel_actualiza`
([`017:159-165`](../../db/migraciones/017_cierra_acceso_autenticado.sql)) le da
`UPDATE` sobre **todas las columnas** a cualquiera del padrón, operadores
incluidos, en `conversaciones`, `mensajes`, `sin_respuesta`, `tickets` y
`program_requests`.

El proyecto protege esas tablas contra el borrado porque son «el respaldo
documental de un reclamo municipal». Pero no las protege contra la
reescritura. Y el código del dominio dice explícitamente que corregir a mano el
veredicto de una foto «sería falsificar la evidencia»
([`registros.ts:66`](../../platform/packages/migue-dominio/src/datos/registros.ts)).

El panel no necesita casi nada de eso. Sólo actualiza `status`, `resolved_at` y
`notes` en `tickets`, y `status` y `resolved_at` en `program_requests`
([`casos/acciones.ts`](../../platform/panel/src/app/casos/acciones.ts)).
`sin_respuesta` la cambia sólo con funciones propias, y `mensajes` y
`conversaciones` no las cambia nunca.

**Probado.** Con una cuenta de operador: reescribir el texto de un mensaje del
vecino, cambiar la dirección de un ticket y cambiar el veredicto de la foto
**pasan**. Borrar un ticket o un mensaje no pasa, como corresponde.

**Corregido** en [`044_el_registro_no_se_reescribe.sql`](../../db/migraciones/044_el_registro_no_se_reescribe.sql),
que **falta aplicar en producción**. La migración hace esto:

- quitar `panel_actualiza` de `mensajes`, `conversaciones` y `sin_respuesta`,
  y también el privilegio de `UPDATE`;
- en `tickets` y `program_requests`, limitar las columnas con
  `revoke update ... from authenticated` y un `grant update` sólo de lo que
  usa el panel: `(status, resolved_at, notes)` en `tickets` y
  `(status, resolved_at)` en `program_requests`. El bot no se entera: usa
  `service_role`, que tiene sus propios permisos.

---

### M2 · Un operador cambia lo que dice el bot sin revisión

**Gravedad: media.** Es una decisión del área, no un error de código.

**Qué pasa.** La 019 estableció que un operador carga respuestas como borrador y
un supervisor las publica, porque «un operador podía publicar sin revisión algo
que le llega a un vecino». Pero esa regla vale sólo para `faqs` y
`respuestas_fijas`.

En `textos_bot`, `configuracion`, `reglas_exclusion`, `limites_volumen`,
`puntos_verdes`, `zonas_recoleccion` y `documentos`, cualquiera del padrón
puede hacer todo, y el cambio llega a los vecinos en menos de un minuto. La 017
llama a escribir en `textos_bot` «suplantación de la voz oficial».

**Probado.** Con una cuenta de operador, cambiar `modelo_respuesta` en
`configuracion` **pasa**. Publicar una FAQ no pasa.

**Qué hacer.** Que el área decida quién puede cambiar los textos, el modelo, el
enlace de derivación y las reglas. Si la respuesta es «supervisor», es el mismo
patrón de la 019 aplicado a estas tablas.

---

### M3 · Los respaldos quedan sin cifrar en computadoras personales

**Gravedad: media.**

**Qué pasa.** `herramientas/respaldo.mjs` vuelca las tablas, los archivos del
Storage (fotos de vecinos incluidas) y la lista de cuentas del Auth en
`~/ambiente-respaldos/<fecha>`, en la computadora de quien lo corre. Escribe con
`fs.writeFileSync` sin indicar permisos
([`respaldo.mjs:88-89`](../../platform/packages/migue-dominio/herramientas/respaldo.mjs)),
así que los archivos quedan legibles para cualquier usuario de esa máquina (la
máscara habitual deja `644`). No se cifran, y nada dice cuánto tiempo se guardan
ni dónde debe vivir la copia.

El README hace bien en pedir que no se suban a ningún lado. Pero una notebook
que se pierde con una carpeta así es una filtración de datos personales.

**Qué hacer:**
- escribir con permisos `0o700` para la carpeta y `0o600` para los archivos;
- cifrar el volcado, por ejemplo con `age` y una clave que no viva en la misma
  máquina;
- definir dónde se guarda la copia oficial y cuándo se borran las locales.

---

### M4 · No hay política de retención de datos personales

**Gravedad: media.** Es una decisión del área.

**Qué pasa.** Las conversaciones, los mensajes, los tickets con direcciones y
las fotos se guardan sin fecha de vencimiento. La 018 lo reconoce: el borrado
«cuando haya política de retención, lo hará un proceso con service_role». Esa
política todavía no existe.

**Qué hacer.** Que el área defina, con asesoramiento legal, cuánto se guarda
cada cosa. Los datos personales están alcanzados por la Ley 25.326. Después,
un proceso que borre o anonimice por lote, con `service_role`, como ya prevé la
018.

---

### B1 · Las políticas de Storage pueden faltar sin que nadie se entere

**Gravedad: baja.**

La 018 crea las políticas de los buckets dentro de un bloque que, si algo falla,
sólo deja un aviso y sigue
([`018_panel.sql:82`](../../db/migraciones/018_panel.sql) y
[`:253`](../../db/migraciones/018_panel.sql)). Es a propósito, para que el resto
de la migración se aplique igual. Pero las vistas de auditoría del proyecto
miran sólo el esquema `public`, así que la falta de esas políticas no aparece en
ningún lado.

Las consecuencias no son graves: sin políticas, Storage falla cerrado y el panel
no puede subir documentos ni ver fotos. El problema es que hoy nadie puede
afirmar, desde el repo, que estén creadas en producción.

**Qué hacer:** sumar `storage.objects` a `v_auditoria_rls`, o documentar la
consulta que figura más abajo en [a verificar](#a-verificar-en-producción).

### B2 · `anon` conserva privilegios que no usa

**Gravedad: baja.** Defensa en profundidad.

Supabase les da a `anon` y `authenticated` todos los privilegios sobre cada
tabla nueva, `TRUNCATE`, `TRIGGER` y `REFERENCES` incluidos, y deja que RLS
filtre. Funciona porque las 19 tablas tienen RLS. Pero `TRUNCATE` no pasa por
RLS, y `anon` no tiene ninguna política, así que no necesita ningún privilegio.
Hoy no se puede explotar por la API: PostgREST no expone `TRUNCATE`. Sólo
importaría si alguien consiguiera ejecutar SQL con esos roles.

**Qué hacer:** `revoke all on all tables in schema public from anon`, y
`revoke truncate, trigger, references` de `authenticated`, más sus
`alter default privileges` para las tablas futuras. Hay que probarlo con el
arnés antes: las funciones que evalúan las políticas siguen necesitando
`EXECUTE`.

### B3 · Extensiones en el esquema `public`

**Gravedad: baja.**

`pg_trgm` y `unaccent` se crean en `public`
([`001_base.sql:12-13`](../../db/migraciones/001_base.sql)), así que sus unas
35 funciones quedan en el esquema que publica la API, ejecutables por
`anon`. Son inofensivas, pero ensucian el inventario y el linter de Supabase lo
marca. Moverlas al esquema `extensions` exige rehacer la configuración de
búsqueda `es_sin_acentos`, que depende de `unaccent`: sólo vale la pena junto
con otro cambio en esa zona.

---

## A verificar en producción

Desde el repo no se ven, y la auditoría no tuvo acceso a la base real. Hay
antecedentes de que producción y repo diverjan: la 018 cuenta que la 015 nunca
se había aplicado.

1. **Que las protecciones estén aplicadas.** En el editor SQL de Supabase:

   ```sql
   select * from public.v_auditoria_rls       where alerta is not null;
   select * from public.v_auditoria_funciones where alerta is not null;
   select policyname, cmd from pg_policies where schemaname = 'storage';
   select id, public from storage.buckets;
   ```

   Las dos primeras no deberían devolver filas, salvo «sin politicas: nadie
   accede». La tercera tiene que listar `panel_documentos_select`,
   `panel_documentos_insert`, `panel_documentos_update` y
   `panel_media_select`. En la cuarta, los dos buckets tienen que tener
   `public = false`.

2. **El registro público de Auth, apagado.** La 027 dice que lo está; la 017
   lo encontró abierto. Está en *Authentication → Sign In / Providers*.
3. **La función `keepalive`.** La 024 encontró en producción una función
   `public.keepalive` que no está en el repo. ¿Sigue ahí? ¿Quién la ejecuta?
4. **Contraseñas y MFA del personal.** El largo mínimo, la protección contra
   contraseñas filtradas y el segundo factor no están en el repo.
5. **GraphQL.** Si `pg_graphql` está activo, la clave anónima puede ver los
   nombres de tablas y columnas, aunque no sus datos. B2 lo resolvería.
6. **Fuera del alcance, pero urgente si sigue pendiente.**
   [`infra/README.md:27`](../../infra/README.md) dice que la clave de root de la
   VPS se compartió por chat y hay que cambiarla.

---

## Lo que está bien

Vale dejarlo escrito, porque es lo que no hay que romper:

- **RLS activo en las 19 tablas, y ninguna política para `anon`.** Probado: la
  clave anónima lee cero filas de todo y no puede escribir.
- **Fuera del padrón no se ve nada.** Una cuenta autenticada que no está en
  `personal_panel`, o que está dada de baja, lee cero filas y no puede darse de
  alta sola. La lección de la 017 está aplicada.
- **Las 18 funciones `SECURITY DEFINER` tienen el `search_path` fijo.** De las que
  puede llamar `authenticated`, las ocho que pasan por encima de RLS controlan
  adentro con `es_personal_panel()` o `es_admin_panel()`: se leyeron todas y se
  probaron dos. `transcripcion()` no pasa por encima de RLS.
- **Las vistas que leen datos usan `security_invoker`**, así que respetan RLS.
  `anon` no tiene permiso sobre ninguna vista.
- **Storage:** los dos buckets se crean privados, y sus políticas exigen estar en
  el padrón. Nadie borra desde el panel.
- **El trigger de la 027** impide que alguien se baje el rol o se dé de baja a
  sí mismo. Probado con admin y con supervisor.
- **Ningún secreto en git.** Ningún hallazgo en todo el historial, y nunca se
  versionó un `.env` que no fuera de ejemplo. La `service_role` no aparece en el
  panel ni en el chat.
- **El esquema es idempotente** y se aplica limpio sobre el Postgres de Supabase.
  Las vistas de auditoría del proyecto no marcan nada.

---

## Próximos pasos

1. ~~**A1:** decidir la regla del padrón.~~ Resuelto: el supervisor también
   administra, y el panel ya lo refleja.
2. **M1: aplicar la 044 en producción.** Hay que pegar `db/aplicar_todo.sql` en
   el editor SQL de Supabase. Se probó en una base de Supabase local: tres
   pasadas, actualización desde la versión anterior y todo el arnés.
3. **Verificar producción** con las consultas de arriba.
4. **M2 y M4:** llevarlas al área; son decisiones, no código.
5. **M3:** proteger los respaldos.
6. **B1 a B3**, cuando se toque esa zona.
7. **Siguiente área de la auditoría:** lo que recibe tráfico de afuera —el chat
   web y sus sesiones, la subida de fotos y el webhook de WhatsApp—.

---

## Anexo: las pruebas de acceso

Cada fila es una consulta hecha con ese rol, en una transacción que se deshace.
Un número es la cantidad de filas leídas o afectadas. Es el estado **antes** de
la 044; lo que cambió después está en la segunda tabla.

| Rol | Acción | Resultado |
|---|---|---|
| anon | leer `tickets`, `mensajes`, `personal_panel`, `configuracion` | 0 filas |
| anon | escribir en `textos_bot` | rechazado por RLS |
| anon | leer `v_conversaciones` | sin permiso |
| anon | leer `storage.objects` | 0 filas |
| anon | `buscar_conocimiento()` | sin permiso |
| fuera del padrón | leer `tickets`, `mensajes` | 0 filas |
| fuera del padrón | cambiar `textos_bot` | 0 filas |
| fuera del padrón | darse de alta en el padrón como admin | rechazado por RLS |
| fuera del padrón | `cuentas_sin_padron()`, `atender_alerta()` | «no autorizado» |
| fuera del padrón | `transcripcion()` de una charla | 0 filas |
| fuera del padrón | `buscar_conocimiento()` | sin permiso |
| dada de baja | leer `tickets`, `mensajes` | 0 filas |
| operador | leer `tickets` | 1 fila |
| operador | borrar un ticket o un mensaje | 0 filas |
| operador | **reescribir el texto de un mensaje del vecino** | **1 fila** |
| operador | **cambiar la dirección de un ticket** | **1 fila** |
| operador | **cambiar el veredicto de la foto de un ticket** | **1 fila** |
| operador | publicar una FAQ | rechazado por RLS |
| operador | **cambiar el modelo en `configuracion`** | **1 fila** |
| operador | ascenderse a admin en el padrón | 0 filas |
| operador | `cuentas_sin_padron()` | «no autorizado» |
| supervisor | **dar de baja al admin** | **1 fila** |
| supervisor | **ascender a un operador a admin** | **1 fila** |
| supervisor | **dar de alta a una cuenta como admin** | **1 fila** |
| supervisor | **`cuentas_sin_padron()`** | **pasa el control**¹ |
| supervisor | cambiarse el rol a sí mismo | bloqueado por el trigger |
| admin | dar de baja al supervisor | 1 fila |
| admin | cambiarse el rol a sí mismo | bloqueado por el trigger |

¹ En la base de prueba falla un paso después, porque su `auth.users` no tiene la
columna `email_confirmed_at`, que el Auth real sí tiene. Lo que importa es que
el control de permiso deja pasar al supervisor.

**Después de la 044**, las mismas pruebas, sobre una base nueva:

| Rol | Acción | Resultado |
|---|---|---|
| operador | reescribir el texto de un mensaje del vecino | sin permiso |
| operador | cambiar la dirección de un ticket | sin permiso |
| operador | cambiar el veredicto de la foto de un ticket | sin permiso |
| operador o supervisor | modificar una conversación o una pregunta sin responder | sin permiso |
| operador | cambiar estado, fecha de resolución y notas de un ticket | 1 fila |
| operador | cambiar el estado de una solicitud de programa | 1 fila |
| operador | descartar una pregunta sin responder, por su función | pasa |
| bot (`service_role`) | reescribir un mensaje | 1 fila |
| anon, fuera del padrón, dada de baja | todo lo de la primera tabla | igual que antes |

Esas pruebas están ahora en el bloque R de `db/pruebas/010_pruebas_funcionales.sql`.
Corrido contra el esquema sin la 044, el bloque R falla con «el panel pudo
reescribir un mensaje del vecino»; con la 044, pasa.

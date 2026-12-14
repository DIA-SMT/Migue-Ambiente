# Subir otro proyecto a la VPS sin romper lo que ya hay

Este documento es para pasárselo a un chat nuevo, que va a trabajar sobre un
repositorio distinto y **no conoce esta máquina**.

Revisado el **2026-12-14** mirando el servidor, no de memoria.

> **Lo primero: el inventario de este documento se pudre rápido.**
> La versión de octubre decía "tres proyectos de tres equipos" y listaba tres
> sitios de nginx y tres bases de datos. Dos meses después hay **43 sitios de
> nginx, 16 bases y una veintena de equipos**. Si alguien hubiera seguido esa
> lista para elegir un puerto "libre", se habría llevado puesto algo ajeno.
>
> Las secciones 1, 4, 5 y 9 (acceso, reglas, procedimiento, qué hacer si algo
> sale mal) envejecen bien. **La sección 3 es una foto con fecha, no una
> verdad.** Antes de usarla, volvé a sacarla con los comandos del Paso 0.

Lo importante en una frase: **esta VPS dejó de ser de un equipo y es la
plataforma de medio municipio**. El usuario con el que entrás tiene `sudo` sin
contraseña, y un comando de limpieza mal apuntado ya borró el código de otro
equipo una vez, el 2026-09-25.

---

## 1 · Acceso

```
ssh -i ~/.ssh/multibot_vps bots@195.35.42.168
```

- Usuario **`bots`** (uid 1000). No se entra como root directamente.
- `bots` está en el grupo `sudo` **con `NOPASSWD`** (`/etc/sudoers.d/90-bots`).
  O sea: cualquier `sudo` se ejecuta sin preguntar nada. No hay fricción que te
  frene si el comando está mal.
- Hostname: `srv1915283.hstgr.cloud` (Hostinger). Ubuntu 24.04.

**Capacidad al 2026-12-14:** 4 vCPU · 15 GB RAM (9 en uso, 5,6 disponibles) ·
193 GB de disco (123 usados, 71 libres, **64 %**).

La máquina creció desde octubre (era 2 vCPU / 7,9 GB / 96 GB), pero la ocupación
creció más rápido: el disco pasó de 7 GB a 123 GB.

**Carga promedio: 3,45 / 4,11 / 4,19 sobre 4 núcleos.** Eso es ~105 %: la
máquina trabaja a pleno de forma sostenida, no en ráfagas. Ya no hay margen para
meter algo que consuma CPU de verdad —un modelo de embeddings local, un Postgres
pesado, un build continuo— sin que se note en los proyectos de todos.

---

## 2 · Qué corre hoy: ya no son "tres mundos"

En octubre eran tres proyectos separados. Hoy conviven **más de veinte**, de
equipos distintos, con cuatro formas distintas de mantener procesos arriba:

| Mecanismo | Quién | Cómo se lista |
|---|---|---|
| **PM2 del usuario `bots`** | Migue Ambiente (3 procesos) + `cimba` | `pm2 list` |
| **PM2 de root** | Migue Turista | `sudo -n env PATH=/usr/bin:/bin pm2 list` |
| **systemd** | la mayoría de los proyectos nuevos | `systemctl list-units --type=service --state=running` |
| **Docker rootless** | `applaza`, `casaazul`, `estudia`, `plania` | ver sección 7 |

52 servicios de systemd corriendo. 10 procesos en el PM2 de `bots`.

### Lo nuestro: `/srv/bots` (usuario `bots`)

| Proceso | Qué es | Puerto |
|---|---|---|
| `migue-ambiente` | bot de Telegram de Ambiente | — |
| `migue-worker` | worker de fotos y documentos | — |
| `migue-panel` | panel Next.js | **3001** (loopback) |
| `cimba` | **bot de OTRO equipo** | **3300** |

El registro es `/srv/bots/bots.json`, y `ecosystem.config.cjs` se **genera** de
ahí. Se despliega con `infra/deploy.sh` del repo Migue-Ambiente.

La base de datos de Migue **no está en esta VPS**: es Supabase hosteado
(proyecto `zbudokglvsqgfvrxwesm`, São Paulo). Se evaluó traerla acá el
2026-12-14 y se decidió que no, justamente por lo lleno que está esto.

**El panel se entra por `https://srv1915283.hstgr.cloud/`.** No por
`panel.195-35-42-168.sslip.io`: ese nombre ya no lo atiende ningún bloque de
nginx. Ver la trampa del SNI más abajo.

---

## 3 · Lo que está ocupado · **foto del 2026-12-14**

### Puertos

```
22 ssh · 53 systemd-resolved · 80 y 443 nginx · 5432 postgres · 6379 redis
3000-3012 · 3014-3028 · 3030-3032 · 3090 · 3091 · 3095 · 3300
5433 y 8000-8004  (varios de éstos son Docker rootless)
```

**Libres hoy en el rango habitual: 3013, 3029 y de 3033 en adelante.**

El rango 3000-3032 está prácticamente lleno, y el 8000-8004 también. **No
asumas que un puerto está libre porque este documento no lo nombra:**
verificalo con `ss -tlnp | grep :<puerto>` en el momento.

**Firewall:** `ufw` activo, política `deny incoming`, abiertos sólo **22, 80 y
443**. Todo lo demás entra únicamente por nginx.

> **No abras puertos en ufw.** Si tu proyecto necesita ser accesible de afuera,
> se hace con un sitio de nginx, no agujereando el firewall.

### nginx: 43 sitios habilitados

Los nombres siguen tres patrones:

- `<proyecto>.195-35-42-168.sslip.io` — el más común
- `<proyecto>.195-35-42-168.nip.io` — equivalente, otro DNS comodín
- dominios propios: `agendacultural.smt.gob.ar`, `appplazas.smt.gob.ar`,
  `feria.smt.gob.ar`, `evaluador.smt.gob.ar`, `hub-ia.smt.gob.ar`

Para un proyecto nuevo, lo más barato sigue siendo un `sslip.io`: resuelve solo
a la IP, no hay que tocar DNS en ningún lado, y certbot lo valida sin problema.

> ### Trampa: en 443 no hay `default_server`
>
> El sitio `bots` es `listen 80 default_server; server_name _;` — **sólo en el
> puerto 80**. En 443 ningún bloque está marcado como default.
>
> Consecuencia: si pedís por HTTPS un nombre que **ningún** `server_name`
> atiende, nginx no te da un error claro: te contesta el **primer bloque 443 en
> orden alfabético**, que hoy es `agenda`. El navegador muestra un error de
> certificado (`SEC_E_WRONG_PRINCIPAL`) y parece que se cayó tu sitio, cuando en
> realidad **el bloque nunca existió**.
>
> Si tu dominio da error de certificado, antes de tocar certbot verificá que
> haya un `server_name` que lo nombre:
> `sudo grep -rl "<tu-dominio>" /etc/nginx/sites-enabled/`

### Datos

- **PostgreSQL 16.15** en `127.0.0.1:5432`, `max_connections = 100`,
  **32 conexiones en uso**. **16 bases**, de equipos distintos.
  Roles `anon` / `authenticated` / `service_role`: restos de un intento de
  Supabase local, **no los borres**.
- **Redis** en `127.0.0.1:6379`, compartido. Usá **prefijo de clave por
  proyecto**; Migue tiene TTL de 2 h en su estado de conversación.

Con 32 de 100 conexiones y 16 bases, un proyecto que abra un pool generoso
(20-30 conexiones) empieza a ser un problema para los demás. Pool chico y
explícito.

### Versiones

node 22.23.2 · pnpm 11.22.0 · npm 10.9.8 · python 3.12.3 · nginx 1.24.0 ·
postgres 16.15.

---

## 4 · Reglas duras: lo que no se toca

1. **No metas el proyecto nuevo adentro de `/srv/bots`.** Ese árbol lo barre
   `limpiar-sobrantes.sh` en cada deploy de Migue, borrando todo archivo que no
   esté en su manifiesto. Así se borró el código de `cimba` el 2026-09-25. Hay
   barreras ahora, pero la regla simple es: **carpeta propia, afuera.**
2. **No edites `/srv/bots/bots.json` ni `ecosystem.config.cjs`.** Los muta
   `botctl` en el servidor.
3. **Cuidado con PM2: hay DOS.** El de `bots` y el de `root`. Nunca corras
   `pm2 restart all`, `pm2 delete all` ni `pm2 save` sin saber bajo qué usuario
   estás parado: `pm2 save` con la lista equivocada deja a otro equipo sin
   arranque automático después de un reinicio.
4. **No edites ningún sitio de nginx que ya exista.** Son 43 y casi todos son
   de otro. Creá uno nuevo.
5. **No abras puertos en ufw.**
6. **No reuses ni toques las bases de datos existentes.** Base propia, rol
   propio, contraseña propia. Son 16 y no sabés de quién es cada una.
7. **No corras `certbot delete` ni `--force-renewal`** sobre los certificados
   que ya están. Pedí uno nuevo para tu dominio y listo.
8. **No corras scripts de limpieza, `rm -rf` ni `find -delete`** sobre
   directorios compartidos (`/srv`, `/var/www`, `/etc/nginx`).
9. **No instales nada global que cambie el comportamiento de todos** (otra
   versión de node por defecto, otro gestor de procesos, Docker con iptables).

---

## 5 · Procedimiento

### Paso 0 · Sacá la foto del estado, antes de tocar nada

Sin esto no hay forma de saber si algo se rompió por tu culpa. **Y además es
cómo actualizás la sección 3, que seguro ya está vieja:**

```bash
ssh -i ~/.ssh/multibot_vps bots@195.35.42.168 '
  echo "--- puertos";   sudo ss -tlnp
  echo "--- pm2 bots";  pm2 list
  echo "--- pm2 root";  sudo -n env PATH=/usr/bin:/bin pm2 list
  echo "--- systemd";   systemctl list-units --type=service --state=running --no-pager
  echo "--- nginx";     ls /etc/nginx/sites-enabled/
  echo "--- bases";     sudo -u postgres psql -qtA -c "select datname from pg_database where not datistemplate"
  echo "--- recursos";  free -h; df -h /; uptime
' > /tmp/antes.txt
```

Guardalo. Al final comparás.

### Paso 1 · Carpeta propia

```bash
sudo mkdir -p /srv/<proyecto>
sudo chown bots:bots /srv/<proyecto>
```

Fuera de `/srv/bots` y fuera de `/var/www/bots`.

### Paso 2 · Puerto libre, escuchando SOLO en loopback

Elegí uno **verificado en el momento** (3033+ es lo más seguro hoy), confirmá
con `ss -tlnp | grep :<puerto>`, y hacé que la app escuche en `127.0.0.1`, no en
`0.0.0.0`. El único proceso que debe atender de afuera es nginx.

### Paso 3 · Base de datos propia

```bash
sudo -u postgres createuser --pwprompt <proyecto>
sudo -u postgres createdb --owner=<proyecto> <proyecto>_db
```

Para **migrar una base existente**:

```bash
# en el origen
pg_dump --no-owner --no-acl -Fc -d <base_origen> -f dump.pgc
# subirla
scp -i ~/.ssh/multibot_vps dump.pgc bots@195.35.42.168:/tmp/
# en la VPS
sudo -u postgres pg_restore --no-owner --role=<proyecto> -d <proyecto>_db /tmp/dump.pgc
rm /tmp/dump.pgc        # el dump tiene datos: no lo dejes en /tmp
```

`--no-owner --no-acl` es a propósito: si el dump trae dueños y permisos de otra
instalación, `pg_restore` intenta crear roles que acá significan otra cosa.
Ojo especial si venís de Supabase: los roles `anon`, `authenticated` y
`service_role` **ya existen en esta máquina** y no son los de Supabase.

> **Antes de migrar, preguntate si conviene.** Postgres acá es *sólo* Postgres:
> no hay PostgREST, ni Auth, ni Storage, ni Realtime. Un proyecto que use
> Supabase de verdad —no como base pelada— no se muda con un `pg_dump`: hay que
> reemplazar esos tres o cuatro servicios a mano. Migue Ambiente evaluó mudarse
> y se quedó en Supabase hosteado por eso.

### Paso 4 · Cómo se mantiene el proceso arriba

**Recomendado: una unidad de systemd propia.** Queda aislada de los dos PM2, no
comparte `dump.pm2` con nadie, y arranca sola al reiniciar el servidor. Es lo
que eligieron casi todos los proyectos nuevos.

```ini
# /etc/systemd/system/<proyecto>.service
[Unit]
Description=<proyecto>
After=network.target postgresql.service

[Service]
Type=simple
User=bots
WorkingDirectory=/srv/<proyecto>
EnvironmentFile=/srv/<proyecto>/.env
ExecStart=/usr/bin/node src/index.js
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now <proyecto>
systemctl status <proyecto>
```

### Paso 5 · nginx: archivo nuevo, nunca editar los existentes

```nginx
# /etc/nginx/sites-available/<proyecto>
server {
    server_name <proyecto>.195-35-42-168.sslip.io;
    location /.well-known/acme-challenge/ { root /var/www/html; }
    client_max_body_size 5m;

    location / {
        proxy_pass http://127.0.0.1:<puerto>;
        proxy_http_version 1.1;
        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 90s;
    }
    listen 80;
}
```

```bash
sudo ln -s /etc/nginx/sites-available/<proyecto> /etc/nginx/sites-enabled/
sudo nginx -t                    # SIEMPRE antes de recargar
sudo systemctl reload nginx      # reload, NO restart
sudo certbot --nginx -d <proyecto>.195-35-42-168.sslip.io
```

`nginx -t` antes de recargar no es ceremonia: con 43 sitios, un archivo con un
error de sintaxis hace que `restart` deje **todo el municipio caído**. `reload`
no corta las conexiones en curso; `restart` sí.

`nginx -t` hoy ya emite warnings de `protocol options redefined` de varios
sitios ajenos. Son ruido preexistente: fijate que diga `syntax is ok` y
`test is successful`, no que no haya warnings.

### Paso 6 · Verificá que no rompiste nada ajeno

```bash
ssh -i ~/.ssh/multibot_vps bots@195.35.42.168 '
  pm2 list
  sudo -n env PATH=/usr/bin:/bin pm2 list
  systemctl list-units --type=service --state=failed --no-pager
  curl -s -o /dev/null -w "panel %{http_code}\n" -L http://127.0.0.1:3001/
'
```

Todos los procesos tienen que seguir `online`, ninguna unidad en `failed`, y
**los contadores de reinicio no deben haber subido**. Compará contra
`/tmp/antes.txt`.

---

## 6 · Si el proyecto nuevo es Next.js: dos trampas que ya nos costaron caro

Las dos aparecieron el 2026-12-14 mudando el panel de Migue de una base a otra,
y las dos tienen la misma forma: **el archivo de configuración decía lo
correcto, y la aplicación servía lo viejo igual.**

### `.env.local` le gana a `.env`, aunque `.env` sea un symlink

El panel tenía `/srv/bots/panel/.env` apuntando por symlink al archivo de
secretos de verdad… y al lado un `/srv/bots/panel/.env.local` olvidado, con los
valores viejos. **Next.js lee `.env.local` antes que `.env`.** El symlink era
decorativo: durante cuatro meses la app leyó el archivo equivocado, y nadie se
enteró porque los dos tenían los mismos valores.

Antes de dar por buena cualquier configuración:

```bash
ls -la /srv/<proyecto>/ | grep -i "env"
```

Si hay más de uno, el que manda es `.env.local`. Sacá los sobrantes
(renombralos, no los borres).

### La caché de Turbopack guarda las `NEXT_PUBLIC_*` ya incrustadas

Las variables `NEXT_PUBLIC_*` **no se leen al arrancar: se incrustan en el
bundle al compilar.** Hasta ahí, conocido. Lo que no es obvio: la caché
persistente de Turbopack (`.next/cache`, 258 MB en nuestro caso) **guarda
chunks ya compilados con el valor viejo adentro**. Cambiás el `.env`,
recompilás, el build dice `ok`… y sirve el valor anterior.

Cuando cambien variables `NEXT_PUBLIC_*`:

```bash
rm -rf /srv/<proyecto>/.next/cache
pnpm --filter <paquete> build
# y comprobá el RESULTADO, no el log del build:
grep -rho "tu-valor-nuevo" /srv/<proyecto>/.next/static /srv/<proyecto>/.next/server | head
```

**La regla general de las dos trampas:** no verifiques leyendo el archivo de
configuración. Verificá el artefacto que se sirve, o mejor todavía, el
comportamiento: pedile a la app que haga algo real y mirá si lo hizo contra el
destino nuevo.

---

## 7 · Docker: ahora sí hay, y es rootless por usuario

**Cambió desde octubre.** Ya no es cierto que "no está instalado".

Hoy corren **cuatro instancias de Docker rootless**, una por usuario:
`applaza`, `casaazul`, `estudia` y `plania`. Se ven como procesos
`rootlesskit`, y publican en 5433 y 8001-8004. El usuario `bots` **no** tiene
el binario en su PATH ni habla con ningún daemon.

Que sea **rootless** es la razón por la que esto es aceptable: un Docker
rootless **no escribe reglas de iptables del host**, así que no puede saltear
`ufw` como lo haría un Docker normal. Ése era exactamente el riesgo que
documentaba la versión anterior, y la solución que encontraron los otros
equipos fue ésa.

Si tu proyecto necesita Docker:

- **Usá rootless, bajo tu propio usuario.** Seguí lo que ya hicieron esos
  cuatro; no instales el Docker con daemon de root.
- Publicá **siempre** a loopback: `-p 127.0.0.1:8080:8080`, nunca `-p 8080:8080`.
- Avisale a Matías antes: con la carga en ~105 %, sumar contenedores no es
  gratis aunque la instalación sea limpia.

**Si no viene con compose**, no uses Docker: node 22 y python 3.12 ya están, y
una unidad de systemd hace el mismo trabajo sin sumar una capa más a una
máquina que ya tiene cuatro formas distintas de mantener procesos arriba.

---

## 8 · Preguntas que conviene hacerle al usuario antes de empezar

1. ¿Qué stack es y con qué comando arranca? (node, python, binario, compose)
2. ¿Necesita URL pública, o es interno y alcanza con loopback?
3. ¿La base se crea vacía o se migra una existente? ¿Cuánto pesa? ¿Usa
   Supabase de verdad (Auth, Storage, PostgREST) o sólo Postgres?
4. ¿Qué variables de entorno y secretos necesita, y de dónde salen?
5. ¿Hay tareas programadas o workers aparte del proceso principal?
6. ¿Cuánta CPU y RAM espera usar en régimen? (la máquina ya está a ~105 %)
7. ¿Qué tiene que seguir funcionando sí o sí mientras se sube esto?

---

## 9 · Si algo sale mal

| Qué pasó | Qué hacer |
|---|---|
| nginx no levanta | `sudo nginx -t` dice en qué línea. Sacá el symlink de `sites-enabled/` y `reload`. |
| Tu dominio da error de certificado | Antes de tocar certbot: ¿hay un `server_name` que lo nombre? Sin bloque, contesta el primer sitio alfabético en 443 con *su* certificado. |
| Se cayó un proceso ajeno | `pm2 resurrect` **bajo el usuario correcto**, o `systemctl restart <unidad>`. La lista de PM2 está en `~/.pm2/dump.pm2`. |
| Borraste algo compartido | Hay respaldos en `/srv/respaldos/`. Avisá al equipo dueño enseguida: ocultarlo es peor. |
| El puerto ya estaba tomado | `sudo ss -tlnp` dice quién lo tiene. Elegí otro, **no mates el proceso**. |
| Cambiaste el `.env` y la app sirve lo viejo | Sección 6. Buscá un `.env.local`, y borrá `.next/cache`. |

**Regla general:** si una orden toca algo fuera de `/srv/<proyecto>`, de
`/etc/systemd/system/<proyecto>.service` y de `/etc/nginx/sites-*/<proyecto>`,
pará y preguntá antes de ejecutarla. Con veinte equipos en la máquina, la
probabilidad de que lo compartido sea de otro es casi uno.

# VPS multibot — `195.35.42.168`

Infra para correr varios bots de Node.js en la misma VPS, aislados entre sí
pero compartiendo Redis, Postgres y un core común.

## Estado — aplicado y verificado el 2026-08-19

`srv1915283` · Ubuntu 24.04.4 LTS · 2 vCPU · 7.8 GB RAM · 96 GB disco
· kernel 6.8.0-137 · TZ `America/Argentina/Tucuman`

| Componente | Estado |
|---|---|
| Node | v22.23.2 |
| pnpm | 11.22.0 |
| PM2 | 7.0.3 + `pm2-logrotate` 3.0.0, systemd `pm2-bots` **enabled** |
| Redis | active, sólo `127.0.0.1` |
| PostgreSQL | active, base `botsdb` / rol `bots` |
| nginx | active, `/healthz` → HTTP 200 |
| ufw | active, sólo 22/80/443 |
| fail2ban | active, jail `sshd` operativa |
| SSH | `passwordauthentication no`, `permitrootlogin without-password` |
| Swap | 2 GB, swappiness 10 |

Acceso por clave: `~/.ssh/multibot_vps` (root y `bots`). La clave privada
nunca salió de la máquina local.

**Pendiente tuyo:** cambiar la clave de root — se compartió por chat, así que
hay que considerarla comprometida. El password auth ya está deshabilitado,
así que no es explotable por SSH, pero sigue sirviendo para la consola web
del panel de Hostinger.

### Verificado end-to-end

Se creó un bot de prueba, se levantó bajo PM2 y se borró. Quedó comprobado:
arranque, log JSON, `SIGINT` → cierre ordenado → salida limpia; y el camino
de error (falta `BOT_TOKEN` → muere al arrancar nombrando la variable, con
backoff de PM2 en vez de reintento en bucle).

La resurrección de PM2 tras reboot está habilitada (`systemctl is-enabled
pm2-bots` → `enabled`) pero todavía no ejercitada: con cero bots registrados
el `dump.pm2` está vacío, así que no había nada que restaurar. Se confirma
solo cuando haya un bot real corriendo.

## Qué hace `provision.sh`

Idempotente — se puede correr todas las veces que quieras.

| Área | Qué queda configurado |
|---|---|
| Base | apt actualizado, build-essential, git, jq, rsync, htop |
| Zona horaria | `America/Argentina/Tucuman` + NTP |
| Swap | 2 GB, `swappiness=10` |
| Usuario | `bots` (sin password, solo clave SSH, sudo NOPASSWD) |
| Node | 22 LTS vía NodeSource + pnpm por corepack |
| Orquestador | PM2 + `pm2-logrotate` (20 MB, 14 días, comprimido) + arranque por systemd |
| Layout | `/srv/bots/{bots,packages,scripts,logs,backups}` |
| Firewall | ufw: deny incoming, solo 22/80/443 |
| Anti brute-force | fail2ban en sshd (4 intentos → ban 1 h) |
| Redis | solo localhost, 512 MB, `allkeys-lru`, AOF |
| PostgreSQL | base `botsdb` + rol `bots`, credenciales en `/srv/bots/.db-credentials` |
| nginx | reverse proxy con drop-ins en `/etc/nginx/bots.d/` + certbot |
| SSH | password auth **off**, root solo por clave (último paso, y solo si ya hay clave cargada) |
| Extras | unattended-upgrades, `nofile` 65535 |

```bash
sudo bash provision.sh                    # todo
sudo bash provision.sh --no-postgres      # sin Postgres
sudo bash provision.sh --no-harden        # sin tocar SSH
```

El hardening de SSH va **último** a propósito: si algo falla antes, no
quedamos sin acceso. Y se saltea solo si no encuentra ninguna clave
autorizada, para no dejarte afuera.

## Estructura del runtime (`../platform` → `/srv/bots`)

```
/srv/bots/
├── bots.json               ← fuente de verdad: qué bots existen
├── ecosystem.config.cjs    ← config de PM2, generada desde bots.json
├── packages/core/          ← @bots/core, compartido por todos
├── bots/
│   ├── _template/          ← plantilla base
│   └── <bot>/              ← un bot = una carpeta = un .env propio
├── scripts/botctl.mjs      ← alta y diagnóstico
└── logs/
```

**`bots.json` es la única fuente de verdad.** `ecosystem.config.cjs` lo lee y
genera las apps de PM2, valida que el entry exista y que no haya nombres
duplicados. No se edita la lista de apps a mano, así el registro nunca se
desincroniza de lo que corre de verdad.

### No todo lo que hay en la VPS es nuestro

`/srv/bots` es una plataforma **multibot compartida**: conviven procesos de
otros equipos, que no están en este repo y cuyo registro mutan ellos en el
servidor. Que una carpeta no figure en nuestro manifiesto no significa que
sobre — puede significar que no es nuestra.

Esto no es teoría. El 2026-09-25 `limpiar-sobrantes.sh` borró el código de
`bots/cimba` justamente por eso. Desde entonces:

- `limpiar-sobrantes.sh` respeta entera cualquier subcarpeta de `bots/` o
  `packages/` que no aparezca ni una vez en el manifiesto.
- `botctl doctor --propios <dirs>` sólo falla por **nuestros** bots; los ajenos
  avisan y no frenan nada.
- `ecosystem.config.cjs` no explota al parsear si un bot ajeno quedó roto:
  saltea la entrada y sigue.
- `deploy.sh` recarga bot por bot con `botctl nombres --propios`, no
  `pm2 reload ecosystem.config.cjs`, que reiniciaría todo lo de la máquina.

El deploy **imprime qué está respetando**, para que sea verificable en vez de
tener que confiar.

Lo que hay hoy de otros equipos, según ellos (2026-09-25):

| Bot | Proceso PM2 | Carpeta | Config |
|---|---|---|---|
| cimba | `cimba`, bajo el PM2 del usuario `bots` | `/srv/bots/bots/cimba/` | `.env` → symlink a `.secrets/cimba.env` |

Su código ya vive en el repositorio de ellos con instrucciones de despliegue,
así que tienen con qué volver atrás. Aun así: para mover, tocar o parar algo
ajeno, se avisa primero.

### `@bots/core`

Lo que todo bot necesita y no conviene reescribir por bot:

- `createLogger(mod)` — pino, JSON en prod / coloreado en dev, con redacción
  automática de tokens y passwords
- `requireEnv([...])` — valida toda la config al arrancar y reporta **todas**
  las variables faltantes juntas, no una por corrida
- `onShutdown()` / `installShutdownHandlers()` — cierre ordenado en stack,
  con timeout, dentro del `kill_timeout` de 8 s de PM2
- `getRedis()` — cliente con `keyPrefix` por bot, así comparten Redis sin
  pisarse las claves
- `getDb()` / `query()` / `transaction()` — pool chico (5) a propósito: varios
  bots en una máquina agotan `max_connections` antes de necesitarlo
- `startHttpServer()` — `/healthz`, `/readyz` y webhooks, escuchando **solo**
  en `127.0.0.1` (nginx es el único que entra de afuera)

## Uso diario

```bash
# crear un bot
cd /srv/bots && node scripts/botctl.mjs new mibot --webhook
nano bots/mibot/.env          # cargar el token
pnpm install
pm2 start ecosystem.config.cjs --only mibot && pm2 save

# operar
node scripts/botctl.mjs list      # estado + memoria + reinicios
node scripts/botctl.mjs doctor    # valida entorno, registro, puertos, servicios
pm2 logs mibot
pm2 reload ecosystem.config.cjs --update-env

# dar de baja
node scripts/botctl.mjs rm mibot --purge   # baja de PM2 + registro + carpeta
pm2 save
```

### Deploy desde tu máquina

```bash
bash infra/deploy.sh --install
```

Sube `platform/` por `tar` sobre SSH (no necesita rsync en Windows), corre
`doctor` antes de tocar nada, y recarga sin downtime.

**La clave.** El script busca `~/.ssh/multibot_vps`. Si la clave autorizada en
la VPS está en otra ruta, se le pasa con `SSH_KEY`. Desde el 21/12/2026, en la
máquina desde la que se despliega es `~/.ssh/id_ed25519`:

```bash
SSH_KEY=$HOME/.ssh/id_ed25519 bash infra/deploy.sh
```

`--install` hace falta sólo si cambiaron dependencias. Se corre desde una
computadora con la clave: una sesión en la nube no la tiene, y la clave no se
pega en un chat ni entra al repo.

**Los bots se dan de alta en la VPS, no localmente.** `deploy.sh` excluye
`.env` y `bots.json` a propósito: los muta `botctl` en el servidor, así que si
el deploy los pisara desde local, cada subida desregistraría los bots dados de
alta allá — que es exactamente el bug que apareció la primera vez. El
`bots.json` local sólo se usa como semilla en el primer deploy, cuando la VPS
todavía no tiene registro.

## Publicar el chat web

El chat es una página pública (`platform/chat`) que habla con el bot. Publicarla
y mandar gente ahí son pasos **separados**: hasta el 5, `@MigueAmbienteBot`
sigue conversando como siempre.

Hace falta la clave `~/.ssh/multibot_vps` en la máquina desde la que se corre
esto, y haber leído [subir-otro-proyecto.md](subir-otro-proyecto.md): la VPS la
comparte medio municipio. La «foto de antes» de su Paso 0 sirve acá también.

**La dirección.** Para empezar alcanza con `migue-chat.195-35-42-168.sslip.io`,
que resuelve sola a esta VPS. Para pasar a una del municipio hace falta un
registro A a `195.35.42.168`, repetir el paso 3 con ese `--dominio` y cambiar
`CHAT_URL`.

**1 · El texto de la invitación.** Pegar `db/migraciones/042_el_chat_web.sql` en
el editor SQL de Supabase y ejecutar. Sin esto el paso 5 no tiene efecto: el bot
lo avisa en el log y sigue conversando.

**2 · El deploy.** Sube y compila la página, que todavía no se ve desde afuera.
Como siempre, también actualiza el bot y el panel:

```bash
bash infra/deploy.sh --install
```

**3 · La página.** Revisa la dirección y los puertos antes de tocar nada,
registra `migue-chat` en PM2, crea su sitio de nginx y pide el certificado:

```bash
bash infra/chat.sh --dominio migue-chat.195-35-42-168.sslip.io --correo alguien@ejemplo.gob.ar
```

**4 · Encender el chat en el bot y probarlo.** En `/srv/bots/.secrets/migue.env`:

```
CHAT_URL=https://migue-chat.195-35-42-168.sslip.io
```

```bash
pm2 reload migue-ambiente --update-env
```

Acá es la primera vez que la página habla con la IA y la base de verdad. Abrirla
desde un celular y hacer un pedido completo, **con foto**, y comprobar que
aparece en el panel. Los pedidos de prueba quedan guardados: avisar al área.

**5 · Mandar a la gente.** Recién con el paso 4 bien, en el mismo archivo:

```
CHAT_INVITAR_DESDE=telegram
```

y el mismo `pm2 reload`. Escribirle a `@MigueAmbienteBot`: tiene que contestar
con el botón «Abrir el chat». Los que estaban en medio de un pedido en Telegram
lo tienen que empezar de nuevo en la página, así que conviene hacerlo en un
horario tranquilo.

**Para volver atrás**, vaciar `CHAT_INVITAR_DESDE` y recargar: Telegram vuelve a
conversar. La página puede quedar publicada.

Si algo no anda:

| Qué se ve | Qué es |
|---|---|
| La página carga y dice que no hay conexión | El bot no atiende: falta `CHAT_URL` o no se recargó. `pm2 logs migue-ambiente` tiene que decir «chat web encendido» |
| Telegram sigue conversando después del paso 5 | El motivo está en `pm2 logs migue-ambiente`, al arrancar |
| `chat.sh` dice que un puerto está ocupado | Lo tomó otro equipo. Ver abajo |

### Los puertos del chat

Usa dos, los dos en `127.0.0.1`: el **3033** (el bot le contesta a la página) y
el **3034** (la página). Se eligieron porque el 2026-12-14 el rango 3000-3032
estaba casi lleno. El 3033 no figura en `bots.json`, porque es del mismo proceso
que Telegram.

Si alguno ya no está libre, `sudo ss -tlnp` dice cuál sí, y se cambia en:

- el del bot: `CHAT_API_PUERTO` en `.secrets/migue.env` **y** `CHAT_API_URL` en
  `/srv/bots/chat/.env`, y otro `deploy.sh`, porque la página lo lee al compilar;
- el de la página: `args` y `port` de `migue-chat` en `platform/bots.json`.

Ojo con lo mismo el día que se encienda WhatsApp: el 3002 de su webhook figura
hoy entre los ocupados.

## Decisiones que vale aclarar

- **PM2 y no systemd por bot**: `pm2 reload` recarga sin downtime, agrupa los
  logs y da métricas por bot con un solo comando. systemd queda igual abajo,
  para que todo levante solo al reiniciar la VPS.
- **pnpm workspaces**: cada bot declara sus propias dependencias y no hereda
  las de los demás, pero el core se comparte por link, sin duplicar.
- **`--env-file` nativo de Node**: cada bot lee sólo su `.env`, sin dotenv y
  sin riesgo de que un bot vea los secretos de otro.
- **`instances: 1` por defecto**: un bot con long polling o sesión de WhatsApp
  se rompe en cluster. Subilo sólo si el bot es realmente stateless.

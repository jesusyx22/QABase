# Handoff de QABase

- **Actualizado:** 2026-12-01 00:05 UTC (2026-11-30 19:05 en Perú)
- **Rama actual:** `dev` (sincronización directa de Mesa de Ayuda)
- **Ramas troncales:** `main`, `cert`, `dev`
- **Handoff anterior:** `docs/handoffs/2026-11-23-arranque-proxies.md`

Este documento describe el sistema completo, su estado real al cierre de esta
sesión, las decisiones que no deben revertirse sin motivo y los puntos abiertos.
Está pensado para que otro agente pueda operar y continuar sin reconstruir el
contexto desde cero.

## 1. Qué es QABase

Panel local del equipo de QA. Mantiene el catálogo de Personal QA, registra
méritos e incidencias, conserva una copia consultable de la Mesa de Ayuda,
administra el catálogo de accesos de firewall y publica servicios mediante
proxies operados desde la propia aplicación.

Principios que condicionan todo el diseño:

- Nada se borra: se desactiva, se anula o se conserva.
- La persona del catálogo no es la cuenta de acceso; no se crean juntas.
- Todo cambio de negocio deja un evento de auditoría en la misma transacción.
- Los permisos se resuelven en el servidor en cada petición.
- Méritos e incidencias se informan por separado; no hay saldo neto ni ranking.
- La Mesa de Ayuda institucional es la fuente de verdad de los tickets.
- El producto es local: el API solo escucha en loopback.

## 2. Estado operativo al 2026-11-30

| Componente | Estado | Evidencia |
|---|---|---|
| QABase (API + SPA) | Arriba | `http://127.0.0.1:3000/api/health` → `{"status":"ok"}`, PID 5552 |
| Tarea programada `QABase` | Activa | `data/logs/qabase.log`, pasada a las `23:30:13 UTC` |
| GitLab | Detenido | puerto `10.4.24.18:8081` sin listener |
| Mantis BT | Detenido | puertos `10.4.24.18:80` y `8080` sin listener |
| Sentinel | Detenido | puerto `10.4.24.18:3500` sin listener |
| MongoDB QA | Detenido | puerto `10.4.24.18:27017` sin listener |
| DocumentDB QA | Detenido | puerto `10.4.24.18:27018` sin listener |
| JaegerPayment2 | Detenido | puerto `10.4.24.18:16687` sin listener |

QABase vuelve solo tras un reinicio. Los proxies no: se arrancan desde la
pantalla **Proxies** o con el botón **Iniciar** del detalle. Es una decisión
deliberada del ADR 0015, no un fallo.

Si se arrancan desde la UI, QABase los registra en `proxy_runtime` y los
gobierna. Si se arrancan fuera, la UI los muestra activos pero marca que son
externos; detenerlos pide confirmación.

## 3. Stack y arquitectura

| Capa | Tecnología | Nota |
|---|---|---|
| Front | React 19 + Vite 8 + TypeScript + React Router | SPA sin SSR |
| Estilos | Tailwind 4 + shadcn/ui con Base UI | Preset `base-nova`, no Radix |
| API | Fastify 5 | Un solo proceso sirve SPA y `/api` |
| Base | SQLite con `node:sqlite` | Sin ORM, sin binarios nativos |
| Migraciones | Runner propio, SQL hacia adelante | `migrations/NNN-slug.sql` |
| Contratos | `packages/shared` | Tipos, permisos, validaciones |
| Build API | tsup, bundle ESM | `removeNodeProtocol: false` para `node:sqlite` |
| Tests | Vitest + Testing Library | SQLite real y efímera |
| Monorepo | npm workspaces | `apps/web`, `apps/api`, `packages/shared` |

Reglas estructurales que no se deben romper:

- Monolito modular: un proceso, una base, una instalación.
- Ruta → servicio → repositorio. El SQL vive solo en repositorios.
- El núcleo no importa módulos; los módulos sí pueden importar el núcleo.
- Los módulos no se llaman entre servicios; comparten datos o contratos.
- La autorización definitiva es del servidor; la UI solo oculta acciones.
- Las migraciones aplicadas no se editan. Una corrección va en una migración nueva.
- La escritura de negocio y su evento de auditoría comparten transacción.

## 4. Estructura del repositorio

```text
apps/web/src
  App.tsx                     rutas de la SPA
  pages/                      pantallas por módulo
  features/                   clientes, formularios y componentes por dominio
    modules/registry.ts       catálogo estático de módulos y permisos
    layout/                   shell, sidebar y cabecera
apps/api/src
  config.ts                   HOST, PORT, DATABASE_PATH, rutas del build
  server.ts                   composición de Fastify y módulos
  core/                       auditoría, errores, permisos, seguridad, sesiones
  db/                         apertura, migraciones y normalización SQLite
  modules/<dominio>/          servicio, repositorio, validación y tests
  routes/                     rutas HTTP por dominio
  plugins/auth.ts             sesión, CSRF, origen y guardia de permisos
packages/shared/src           contratos, permisos, validaciones y fechas
migrations/                   001 a 012
scripts/proxies/<slug>/       servicio, proxy y manifiesto versionados
scripts/windows/              tarea programada y lanzador idempotente
scripts/helpdesk-agent/       agente local de solo lectura para Termux
docs/adr/                     15 decisiones duraderas
docs/specs/                   12 especificaciones por módulo
docs/product/                 reglas de negocio
docs/handoffs/                relevos
data/                         base, logs, secretos y allowlists; ignorado por Git
```

## 5. Puesta en marcha y operación

```bash
npm install
npm run setup                 # primera cuenta admin + data/session-secret
npm run dev                   # Vite en 5173
npm run dev:api               # Fastify con recarga
npm run build                 # API + SPA
npm start                     # un solo proceso en 127.0.0.1:3000
npm run verify                # typecheck + lint + test + build
```

Reglas operativas:

- `npm run setup` exige TTY. Un agente no puede crear el administrador; lo
  ejecuta el usuario. Genera `data/session-secret`, sin el cual el API no arranca.
- `HOST` solo admite loopback. Cualquier otra dirección aborta el arranque.
- `PORT` por defecto es `3000`. Los orígenes permitidos se derivan del puerto.
- `DATABASE_PATH` permite mover la base; por defecto `data/qabase.sqlite`.
- La SPA se sirve desde `apps/web/dist`. Después de cambiar código hay que
  `npm run build` y reiniciar el proceso. El lanzador avisa si el build es viejo.
- El API se abre desde otra máquina solo con túnel SSH:
  `ssh -N -L 3000:127.0.0.1:3000 usuario@vps`.

### Arranque automático en Windows

- Tarea `QABase`, cuenta `SYSTEM`, disparador al iniciar el sistema con 30 s de
  retardo y comprobación cada 5 minutos.
- Ejecuta `scripts/windows/start-qabase.ps1`, idempotente: si el puerto 3000
  responde, no lanza una segunda instancia.
- Proceso: `node apps/api/dist/server.js`.
- Logs: `data/logs/qabase.log` (lanzador y vigilante) y
  `data/logs/qabase-app.log` (salida del proceso). Rotan a 5 MB.
- La tarea no se puede leer sin elevación: `schtasks /query /tn "\QABase"`
  devuelve acceso denegado. El log demuestra que corre.
- Los logs del lanzador están en UTC; parecen cinco horas adelantados respecto
  a la hora local de Perú.

## 6. Módulos funcionales

### 6.1 Identidad y sesiones

- Una cuenta tiene exactamente un rol. No hay registro público ni recuperación
  de contraseña desde el login.
- Contraseñas con Argon2id; nunca se devuelven, registran ni auditan.
- Sesión opaca firmada, 8 horas absolutas, cookie `HttpOnly` y
  `SameSite=Strict`. No usa `Secure` porque solo corre en loopback por HTTP.
- CSRF con token sincronizador en `X-CSRF-Token` para mutaciones autenticadas.
- Bloqueo de 5 intentos fallidos por usuario normalizado en 15 minutos; vive en
  memoria y se reinicia con el proceso.
- `npm run setup` crea la primera cuenta administradora, los 21 QAs, los 10
  niveles, los 3 roles y sus permisos. Solo funciona si no hay administrador activo.
- `npm run reset-admin-password` reinicia localmente la contraseña de un
  administrador e invalida todas sus sesiones.

### 6.2 Personal QA

- 21 personas cargadas por seed.
- Identificador estable, nombre, estado y versión. No hay borrado físico.
- Desactivar impide nuevos registros y asignaciones, pero no altera el historial.
- La consulta del historial exige `personal.gestionar`.

### 6.3 Méritos e incidencias

- Registro: QA, tipo (`mérito` o `incidencia`), fecha del hecho `AAAA-MM-DD`,
  nivel 1–5, detalle de 1 a 5000 caracteres y estado.
- La fecha no puede ser futura; no tiene límite inferior.
- El nivel se lee con la escala del tipo: 5 es “Excepcional” en mérito y
  “Crítico” en incidencia.
- Edición con versión optimista. Un registro anulado no se edita.
- Anulación irreversible, con motivo de 1 a 1000 caracteres y confirmación.
- Totales separados: cantidad y puntos de méritos, cantidad y puntos de
  incidencias. No hay saldo neto.
- Listado por fecha descendente, filtros combinables, búsqueda solo en detalle,
  paginación de 25/50/100.
- La vista de anulados exige `registros.historial`.

### 6.4 Mesa de Ayuda

- Copia local de tickets asignados al solicitante institucional. Es de solo lectura.
- El VPS no alcanza la web institucional. Un agente local en Termux inicia
  sesión, hace solo `GET`, extrae los tickets asignados y los envía por el túnel
  SSH a `POST /api/helpdesk/ingest` con `X-Sync-Token`.
- El token vive en `data/sync-token` (0600). Las credenciales de la web viven
  solo en `~/.qabase/helpdesk.env` del dispositivo del agente.
- La ingesta hace upsert por `referencia`, conserva la fecha de creación local y
  nunca borra tickets.
- QABase no crea, edita, cierra, asigna ni comenta tickets. El ADR 0005 eliminó
  la importación CSV y el reporte rápido.
- Estado actual: 0 tickets, 0 anexos y `helpdesk_sync_state.status = 'never'`.
- **Deuda documental:** `docs/product/qabase-reglas-de-negocio.md` todavía
  describe el reporte rápido y el permiso `mesa.crear` sigue en el catálogo,
  pero la implementación no tiene ruta de creación. La fuente vigente es el
  ADR 0005 y la spec 006.

### 6.5 Accesos

- Catálogo de destinos de firewall independiente de las personas.
- 173 accesos cargados desde el inventario real; el archivo fuente vive en
  `data/imports/` y no se versiona.
- Campos: dirección, puerto inicial y final, ambiente (`dev`, `qa`, `prod`,
  `unspecified`), protocolo (`tcp`, `udp`, `both`), aplicaciones, URLs, detalle,
  estado y versión.
- Clave única: dirección normalizada + puerto + puerto final + ambiente.
- La búsqueda conserva tildes y Ñ; escapa `%`, `_` y `\`.
- Desactivar no borra ni corta asignaciones existentes.
- Importación idempotente: `npm run import:firewall -- --dry-run`.

### 6.6 Asignaciones de accesos

- Una fila por QA + acceso. `expires_on` es fecha de calendario de Perú.
- Renovar es editar la misma fila; no se crea otra.
- Estado derivado: `current` (más de 30 días), `expiring` (30 o menos, no
  vencida) y `expired` (fecha pasada). Urgencia: `warning` 11–30 y `critical` 0–10.
- La lista principal es por QA; la vista inversa está en el detalle del acceso.
- Estado actual: 1 asignación.

### 6.7 Proxies

- Seis servicios versionados en `scripts/proxies/<slug>/` y sincronizados desde
  sus manifiestos al arrancar QABase.
- QABase inicia, detiene y reinicia procesos; no acepta comandos escritos en la
  base ni en la UI.
- El estado exige proceso esperado y puerto escuchando. Un puerto ocupado por
  otro proceso es conflicto, no activo.
- Los logs están en `data/logs/<slug>.log`.
- Los servicios TCP tienen allowlist por servicio; los HTTP no.
- El detalle está en la sección 9.

## 7. Modelo de datos

Conteos reales al 2026-11-30:

| Tabla | Filas | Propósito |
|---|---:|---|
| `schema_migrations` | 12 | Control de migraciones aplicadas |
| `roles` | 3 | Administrador, Editor, Consulta |
| `permissions` | 15 | Catálogo de permisos |
| `role_permissions` | 12 | Concesiones de los roles no administradores |
| `accounts` | 1 | Cuentas de acceso |
| `sessions` | 1 | Sesiones opacas |
| `personal_qa` | 21 | Catálogo de personas |
| `impact_levels` | 10 | 5 niveles por cada tipo |
| `records` | 1 | Méritos e incidencias |
| `accesses` | 173 | Catálogo de firewall |
| `access_assignments` | 1 | Asignaciones QA–acceso |
| `proxy_settings` | 1 | IP global del puente |
| `proxy_services` | 6 | Servicios de proxy |
| `proxy_ports` | 7 | Puertos publicados |
| `proxy_routes` | 7 | Rutas y destinos |
| `proxy_allowlist` | 4 | Entradas CIDR con nombre |
| `proxy_runtime` | 6 | PID y estado de arranque por servicio |
| `helpdesk_tickets` | 0 | Copia local de tickets |
| `helpdesk_attachments` | 0 | Metadatos de anexos |
| `helpdesk_sync_state` | 1 | Estado de la última sincronización |
| `audit_events` | 228 | Auditoría append-only |

Convenciones:

- Fechas del hecho: texto `AAAA-MM-DD`.
- Momentos del sistema: ISO-8601 UTC.
- Entidades editables: columna `version` y escritura `WHERE id = ? AND version = ?`.
- Sin borrado físico. Las referencias usan `RESTRICT`.
- La auditoría guarda snapshots antes/después; nunca contraseñas ni sesiones.

## 8. Permisos y roles

Tres roles iniciales:

- **Administrador** (`is_protected = 1`): recibe todos los permisos de forma
  implícita, incluidos los futuros. No se renombra ni se le editan permisos.
- **Editor**: ver, crear y editar registros; ver y reportar Mesa de Ayuda; ver
  accesos y proxies; operar proxies.
- **Consulta**: solo lectura de registros, Mesa de Ayuda, accesos y proxies.

| Permiso | Administrador | Editor | Consulta |
|---|:---:|:---:|:---:|
| `registros.ver` | Sí | Sí | Sí |
| `registros.crear` | Sí | Sí | No |
| `registros.editar` | Sí | Sí | No |
| `registros.anular` | Sí | No | No |
| `registros.historial` | Sí | No | No |
| `personal.gestionar` | Sí | No | No |
| `usuarios.gestionar` | Sí | No | No |
| `roles.gestionar` | Sí | No | No |
| `mesa.ver` | Sí | Sí | Sí |
| `mesa.crear` | Sí | Sí | No |
| `accesos.ver` | Sí | Sí | Sí |
| `accesos.gestionar` | Sí | No | No |
| `proxies.ver` | Sí | Sí | Sí |
| `proxies.operar` | Sí | Sí | No |
| `proxies.gestionar` | Sí | No | No |

`mesa.crear` no tiene ruta de creación en la implementación actual. Es una
deuda de coherencia entre permisos y producto.

## 9. Proxies en detalle

| Slug | Nombre | Protocolo | Puertos | Destino |
|---|---|---|---|---|
| `gitlab` | GitLab | HTTP | 8081 | `http://10.5.5.201:80` |
| `mantis` | Mantis BT | HTTP | 80, 8080 | `http://10.20.22.50:80` |
| `sentinel` | Proxy Sentinel | HTTP | 3500 | `/realms` → `10.5.81.60:8080`; `/customer-credit-rating-s` → `apps-test.losandes.pe` |
| `mongodb-qa` | MongoDB QA | TCP | 27017 | `tcp://10.5.83.84:27017` |
| `documentdb-qa` | DocumentDB QA | TCP | 27018 | `intqa-intinfra-primary-cluster...us-east-1.docdb.amazonaws.com:27017` |
| `jaeger-payment2` | JaegerPayment2 | HTTP | 16687 | `http://10.5.83.150:16686` |

### Allowlist TCP

Se guarda en `proxy_allowlist` con `cidr` y `label` obligatorio. Solo la edita
Administrador. El proxy la lee de `data/proxies/<slug>.allowlist.json` en cada
conexión, así que los cambios aplican sin reiniciar. Lista vacía deniega todo.
No se admiten hostnames ni IPv6.

| Servicio | Entradas |
|---|---|
| `mongodb-qa` | `10.4.24.18/32` (Admin), `172.16.78.93/32` (Percy2) |
| `documentdb-qa` | `10.4.24.18/32` (Admin), `10.4.24.24/32` (David Larota) |

El log de cada proxy registra `ALLOW <ip>` o `DENY <ip>`. Esa IP se cruza con la
allowlist para saber qué entrada autorizó una conexión.

### Operación

| Método | Ruta | Permiso |
|---|---|---|
| GET | `/api/proxies` | `proxies.ver` |
| PATCH | `/api/proxies/settings` | `proxies.gestionar` |
| POST | `/api/proxies/:id/start` | `proxies.operar` |
| POST | `/api/proxies/:id/stop` | `proxies.operar` |
| POST | `/api/proxies/:id/restart` | `proxies.operar` |
| GET | `/api/proxies/:id/logs` | `proxies.operar` |
| PATCH | `/api/proxies/:id/allowlist` | `proxies.gestionar` |

QABase lanza `node <entry>` detached, con `cwd` en la carpeta del servicio,
`BIND_HOST` igual a `proxy_settings.host` (`10.4.24.18`) y los puertos como
argumentos. El PID queda en `proxy_runtime`.

Estados: **Activo**, **Iniciando**, **Detenido**, **Conflicto**, **Error**. Se
calculan bajo demanda; la UI refresca cada 10 s mientras la página está visible.

### Problemas conocidos de los proxies

1. **Hyper-V reserva puertos.** Tras un reinicio, `winnat` puede reservar rangos
   que incluyen 27017/27018. El bind falla con `EACCES` aunque el puerto esté
   libre y aunque se ejecute como administrador. Solución:
   `net stop winnat`, arrancar los proxies y `net start winnat`. La reserva se
   recalcula fuera de los puertos en uso. Comprobar con
   `netsh int ipv4 show excludedportrange protocol=tcp`.
2. **JaegerPayment2 devuelve 502.** El destino `10.5.83.150:16686` responde
   `ECONNREFUSED`; el contenedor de Jaeger en QA está apagado. El proxy está
   bien y sirve en cuanto el destino responda.
3. **MongoDB QA es un replica set.** `losandesRSCert` tiene
   `testqa-mongodb01/02/03.losandes.pe` = `10.5.83.84/.85/.86`; el primario es
   `mongodb02` y el proxy publica `mongodb01`, que es secundario. Los clientes
   deben usar `directConnection=true`; sin eso el driver intenta ir directo a
   `10.5.83.x` y falla con `ETIMEDOUT`. Las lecturas funcionan; las escrituras
   fallan con `NotWritablePrimary`. Para escrituras hay que cambiar el destino
   del proxy a `10.5.83.85` y reiniciarlo.
4. **DocumentDB exige TLS y `directConnection=true`.** El proxy es un túnel
   transparente: no termina TLS ni sigue el descubrimiento de réplicas. El
   cliente debe cifrar contra el destino.
5. **Los proxies no se autoarrancan.** El lanzador de Windows solo levanta
   QABase. Si se quiere autoarranque, la vía correcta es una columna de
   arranque automático en `proxy_services` con su migración y lógica en
   `control.ts`, no un script paralelo.

## 10. Decisiones importantes

| ADR | Decisión |
|---|---|
| 0001 | Monolito modular: React 19 + Vite, Fastify 5, SQLite con `node:sqlite`, SQL explícito, sin ORM, Vitest. |
| 0002 | El producto se llama QABase; base en `data/qabase.sqlite`. |
| 0003 | Identidad: setup por CLI, Argon2id, sesión opaca, CSRF, bloqueo en memoria, permisos en español. |
| 0004 | Sustituido por 0005: la importación CSV no era viable. |
| 0005 | Mesa de Ayuda se alimenta de un agente local de solo lectura en Termux; nunca se crean tickets desde QABase. |
| 0006 | Accesos es un catálogo independiente de las asignaciones; sin borrado; versión optimista. |
| 0007 | Accesos va en Principal; el verde `--success` se reserva para el estado Activo. |
| 0008 | Fondo gris claro, cards blancas con sombra sutil; sin 3D ni glassmorphism. |
| 0009 | Asignaciones QA–acceso con fecha de Perú y semáforo `current`/`expiring`/`expired`. |
| 0010 | Movimiento de 120–160 ms, sin `transition: all`, respeta `prefers-reduced-motion`. |
| 0011 | Modelo extendido: rango de puertos, ambiente `unspecified`, aplicaciones y URLs. |
| 0012 | Catálogo de proxies publicados y una IP global de puente. |
| 0013 | QABase opera los proxies con comandos fijos y estado en SQLite; sin comandos arbitrarios. |
| 0014 | Proxy TCP transparente con allowlist por servicio; sin credenciales en QABase. |
| 0015 | Arranque automático de QABase con tarea programada como SYSTEM; los proxies no se autoarrancan. |

## 11. Convenciones de trabajo

- TypeScript estricto. Sin `any` sin justificar.
- Sin ORM y sin `SELECT *` en código de negocio.
- SQL solo en repositorios.
- Migraciones `migrations/NNN-slug.sql`, solo hacia adelante; una aplicada no se edita.
- Sin borrado físico: desactivar, anular o conservar.
- Auditoría en la misma transacción que la escritura de negocio.
- Permisos con formato `modulo.accion`; el servidor autoriza en cada petición.
- Dinero en centavos, fechas del hecho `AAAA-MM-DD`, momentos en ISO-8601 UTC.
- Nunca exponer secretos, credenciales ni sesiones en respuestas, logs o auditoría.
- Los módulos funcionales nuevos van al grupo `principal`; `configuracion` se
  reserva para Personal QA, Usuarios y Roles.
- El estado Activo usa `--success`; Inactivo queda neutro. El verde no es decoración.
- Movimiento de 120–160 ms, sin rebotes ni 3D.
- Antes de afirmar que algo está listo: `npm run verify` y leer la salida.
- Desde el agente, no ejecutar SQL de escritura sobre bases locales o remotas
  sin autorización explícita en ese turno.
- En ramas que no son `main`, hacer commit y push de cada cambio. En `main` se
  requiere autorización explícita.
- La verdad está en: `docs/product/`, `docs/adr/`, `docs/specs/`, `DESIGN.md` y
  `docs/handoffs/ACTIVE.md`.

## 12. Problemas conocidos y deuda técnica

1. **Documentación desalineada con la implementación.**
   - El documento de negocio habla de 10 permisos; la base y el código tienen 15.
   - Describe el reporte rápido de Mesa de Ayuda, que el ADR 0005 eliminó.
   - `mesa.crear` sigue existiendo sin ruta que lo use.
2. **Sin respaldos automáticos.** La aplicación no crea ni restaura copias. La
   protección de `data/qabase.sqlite` es externa. Para copiarla con seguridad,
   detener la API y usar `.backup` de SQLite o `Connection.backup()`; copiar solo
   el `.sqlite` con un `-wal` activo pierde transacciones confirmadas.
3. **Un solo proceso escritor.** SQLite en WAL y `node:sqlite` no están pensados
   para escritura concurrente distribuida. No arrancar dos instancias de QABase.
4. **El login no sobrevive al cierre del navegador** y la sesión dura 8 horas.
   Es una decisión, no un defecto.
5. **El bloqueo de intentos se pierde al reiniciar.** Vive en memoria.
6. **La contraseña de `jmaron` se compartió fuera del repositorio.** Rotarla y
   pasarla por un canal privado. QABase no la guarda.
7. **Los proxies arrancados fuera de QABase** aparecen como activos externos.
   Detenerlos pide confirmación; no es un error de estado.
8. **Tests dependientes del reloj.** Se corrigió
   `AccessAssignmentFormDialog.test.tsx` para calcular fechas con
   `peruToday()` y `addDaysToDateOnly()`. Revisar si quedan fechas fijas en otros
   tests antes de que caduquen.
9. **El inventario de firewall real no se versiona.** Vive en `data/imports/`,
   ignorado por Git, para no exponer direcciones internas.

## 13. Pendientes priorizados

1. Arrancar los seis proxies desde la pantalla **Proxies**. Si MongoDB o
   DocumentDB fallan con `EACCES`, aplicar el ciclo `stop winnat` → arrancar →
   `start winnat`.
2. Levantar el contenedor de Jaeger en `10.5.83.150:16686`; el proxy `16687`
   ya está listo.
3. Decidir si se implementa el arranque automático de proxies dentro de la app
   (columna + migración) o se mantienen manuales.
4. Rotar la contraseña de `jmaron`.
5. Si se quiere una solución permanente a las reservas de `winnat`, fijar el
   rango dinámico TCP en `49152-65535` o definir exclusiones que no toquen los
   puertos de los proxies. Requiere elevación y es un cambio de configuración
   del sistema.
6. Actualizar el documento de negocio para que refleje los 15 permisos, la
   ausencia de reporte rápido y el estado real de `mesa.crear`.

## 14. Verificación ejecutada

`npm run verify` ejecutado en `dev` (2026-12-02 15:20 UTC) tras ampliar el
buscador de **Accesos por QA** (`apps/api/src/modules/access-assignments/service.ts`
`listQaOverview` y `apps/web/src/pages/AccessesQaPage.tsx`) para filtrar también
por IP completa o parcial (`10.5.5.201`, `10.5.5`, `10.5.5.`), `IP:puerto`,
puerto, detalle, aplicación, URL o ticket origen de los accesos asignados a
cada QA, con nueva prueba en `apps/api/src/routes/access-assignments.test.ts`:

- `typecheck`: OK
- `lint`: OK
- `test`: 47 archivos, 372 pruebas, todas pasaron
- `build`: OK
- código de salida: 0

`scripts/windows/start-qabase.ps1` corregido y ejecutado (`exit=0`):

```text
2026-11-30 23:40:13 Arranque solicitado (raiz=D:\Deploy\QABase puerto=3000).
2026-11-30 23:40:14 OK QABase ya respondia en http://127.0.0.1:3000/api/health; no se inicia otro proceso.
```

## 15. Archivos clave

- `apps/api/src/server.ts`: composición de Fastify y módulos.
- `apps/api/src/config.ts`: `HOST`, `PORT`, `DATABASE_PATH`, rutas del build.
- `apps/api/src/plugins/auth.ts`: sesión, CSRF, origen y permisos.
- `apps/api/src/modules/proxies/`: catálogo, control, estado, procesos y allowlist.
- `apps/web/src/features/modules/registry.ts`: módulos visibles y permisos.
- `packages/shared/src/`: contratos y reglas compartidas.
- `migrations/001-identidad.sql` a `012-allowlist-labels.sql`.
- `scripts/proxies/<slug>/service.json` y `proxy.cjs` o `server.cjs`.
- `scripts/windows/start-qabase.ps1` e `install-qabase-task.ps1`.
- `scripts/helpdesk-agent/README.md`.
- `docs/product/qabase-reglas-de-negocio.md`.
- `docs/adr/0001` a `0015`.
- `docs/specs/001` a `012`.
- `data/qabase.sqlite`, `data/logs/`, `data/proxies/`, `data/sync-token`,
  `data/session-secret`.

## 16. Siguiente paso recomendado

Aplicar la migración `015-mongodb-centralita.sql` (`npm run db:migrate`), reiniciar el proceso de QABase y probar en `http://localhost:3000/mongodb` registrando el cluster `losandesRSCert` y creando/editando/rotando/suspendiendo/eliminando únicamente el usuario de prueba `testQABase`.

## 17. Centralita MongoDB (`/mongodb`) — Implementación completada

- **Migración:** `migrations/015-mongodb-centralita.sql` (`mongo_clusters`, `mongo_user_credentials`, permisos `mongodb.ver` y `mongodb.gestionar`).
- **Contratos:** `packages/shared/src/mongodb.ts` y `packages/shared/src/permissions.ts`.
- **Backend:** `apps/api/src/modules/mongodb/` (`vault.ts` AES-256-GCM derivado de `sessionSecret`, `repository.ts`, `client.ts` con driver oficial `mongodb`, `service.ts` con auditoría sin secretos) y `apps/api/src/routes/mongodb.ts`.
- **Frontend:** `apps/web/src/pages/MongoDbPage.tsx`, `apps/web/src/features/mongodb/` (`api.ts`, `format.ts`, `ClusterFormDialog.tsx`, `MongoUserDialogs.tsx`) y registro en `apps/web/src/features/modules/registry.ts`.
- **Verificación:** `npm run verify` ejecutado con éxito (exit 0: `typecheck`, `lint`, `test` 50 archivos / 380 tests, `build`).

## 18. Proxy `gateway-test` (`Gateway Test`)

- **Manifiesto y script:** `scripts/proxies/gateway-test/service.json` y `scripts/proxies/gateway-test/proxy.cjs` (`protocol: "http"`, puerto `8082`, destino `https://gateway-test.losandes.pe:443`).
- **Sin allowlist / libre:** al ser `protocol: "http"`, no aplica validación por IP y se enciende/apaga manualmente desde **Proxies**.
- **Salida por Ethernet:** `proxy.cjs` usa `localAddress` con `BIND_HOST` (`10.4.24.18`) para garantizar salida por Ethernet hacia `gateway-test.losandes.pe` (SNI `gateway-test.losandes.pe`).
- **Verificación:** `apps/api/src/modules/proxies/proxies.test.ts` actualizado a 7 servicios / 8 rutas / 8 puertos; `npm run verify` en verde (50 archivos, 380 tests) y prueba real contra `http://10.4.24.18:8082/constancianoadeudo-services/1.0/listar-credito?idTipoDocumento=1&cDocumento=41435122` (`200 OK`).
- **Pendiente operativo:** reiniciar el proceso de QABase (`PID 4008`) para cargar el build nuevo y sincronizar `gateway-test` en SQLite al arrancar.

## 19. Resiliencia de sincronización de Mesa de Ayuda (2026-12-29)

- **Diagnóstico:** el fallo de las 22:33 (`The operation was aborted due to timeout` tras 26.7 s) coincidió con el límite de `25 s` en `itop-client.ts` sobre el export `Attachment JOIN UserRequest`, que no capturaba timeouts y descartaba los tickets ya obtenidos sin limpiar `auth_blocked = 1`.
- **Cambio:** en `apps/api/src/modules/helpdesk/itop-client.ts` se subió el timeout por petición a `45 s`, se tradujo `TimeoutError`/`AbortError` a `ItopFetchError` en español y se protegió `fetchAttachmentsViaExport` para no abortar la ingesta de tickets ante timeouts transitorios del índice de adjuntos (solo relanza `ItopAuthError`).
- **Pruebas y verificación:** 2 nuevas pruebas en `apps/api/src/modules/helpdesk/helpdesk.test.ts`; `npm run verify` en verde (exit 0: `typecheck`, `lint`, 50 archivos / 382 tests, `build`).
- **Git:** cambios integrados en `main` y `dev` sincronizado.

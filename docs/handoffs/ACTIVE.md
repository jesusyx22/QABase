# Handoff activo — QABase

Actualizado: 2026-11-23 14:16 UTC

## Objetivo

Dejar QABase levantándose solo después de reiniciar la PC y publicar
JaegerPayment2 por reverse proxy HTTP.

## Estado

- Rama **`feat/proxy-jaeger-payment2`**, con el arranque automático ya
  integrado en commits anteriores.
- **Tarea programada `QABase` registrada** (SYSTEM, disparador *Al iniciar el
  sistema* con 30 s de retardo + comprobación repetida cada 5 minutos).
  Verificada: `LastTaskResult=0`, `node dist/server.js` corriendo como
  `NT AUTHORITY\SYSTEM`, `GET /api/health` → 200 y el vigilante dejando su
  pasada en el log sin lanzar una segunda instancia.
- `npm run verify` en verde el 2026-11-23. Incluye la corrección de un test de
  UI que usaba fechas fijas ya vencidas (`AccessAssignmentFormDialog.test.tsx`);
  ahora calcula las fechas con `peruToday()` y `addDaysToDateOnly()`.
- QABase arriba en `http://127.0.0.1:3000` (API y SPA compilada en el mismo
  puerto). El vigilante lo reinició solo a las `14:03 UTC` tras el arranque y
  sigue dejando su pasada cada 5 minutos.
- Los seis proxies están escuchando en `10.4.24.18`: GitLab `8081`, Mantis
  `80` y `8080`, Sentinel `3500`, MongoDB `27017`, DocumentDB `27018` y Jaeger
  `16687`. Este arranque fue manual, así que la UI los verá como iniciados
  fuera de QABase.
- Jaeger sigue devolviendo `502`: `10.5.83.150:16686` responde
  `ECONNREFUSED`. El proxy está bien; falta el contenedor de destino.
- MongoDB QA es el replica set **`losandesRSCert`**:
  `testqa-mongodb01/02/03.losandes.pe` = `10.5.83.84/.85/.86`; el primario es
  `mongodb02`. El proxy publica solo `10.5.83.84`, que es `mongodb01`
  (secundario). Un cliente con descubrimiento de replica set intenta ir directo
  a `10.5.83.x` y falla con `ETIMEDOUT`: hay que usar `directConnection=true`.
  Para escrituras habría que reapuntar el proxy al primario `10.5.83.85`.
- Allowlist de `mongodb-qa`: `10.4.24.18` (Admin) y `172.16.78.93`
  (Percy2). El proxy la aplica en vivo, sin reiniciar.
- Hyper-V (`winnat`) reservó al arrancar los rangos `26768-27067`, que
  incluyen 27017 y 27018: cualquier bind fallaba con `EACCES`. Se liberó con
  `net stop winnat`, se arrancaron los dos proxies y se volvió a iniciar
  `winnat`; la reserva quedó fuera de esos puertos. Sin ese paso, MongoDB y
  DocumentDB no pueden escuchar aunque se ejecute como administrador.
- Causa final del fallo de conexión: era la **contraseña**, no la red. `jmaron`
  existe en `admin` (SCRAM-SHA-256 y SCRAM-SHA-1); con la contraseña vigente y
  `directConnection=true` la sesión entra. El `ETIMEDOUT 10.5.83.84` era el
  descubrimiento del replica set, ya resuelto con ese parámetro.
- Para saber qué entrada autorizó una conexión: el log
  `data/logs/mongodb-qa.log` registra `ALLOW <ip>` y esa IP se cruza con la
  allowlist del servicio.

## Decisiones

- ADR `docs/adr/0015-arranque-automatico-windows.md`: tarea programada como
  SYSTEM, lanzador idempotente, sin compilar en el arranque y sin arrancar
  proxies desde el lanzador.
- Los proxies se siguen arrancando desde la pantalla **Proxies**; si se quiere
  arranque automático, va como columna y migración dentro de la app, no como
  script paralelo.
- Sigue vigente: MongoDB es TCP, proxy transparente, allowlist por servicio.

## Hecho

- `scripts/windows/start-qabase.ps1`: lanzador idempotente con chequeo de
  puerto y de `/api/health`, rotación de log a 5 MB, aviso si el build es más
  antiguo que el código y códigos de salida claros.
- `scripts/windows/install-qabase-task.ps1` y `uninstall-qabase-task.ps1`:
  registro y baja de la tarea, con guardia de elevación y verificación
  posterior.
- Logs separados: `data/logs/qabase.log` (lanzador y vigilante) y
  `data/logs/qabase-app.log` (salida del proceso). Con un solo archivo el
  vigilante no podía escribir: quien redirige la salida lo mantiene abierto.
- Scripts npm `service:install`, `service:uninstall` y `service:start`.
- README con la sección de arranque automático y el ADR 0015.

## Pendiente

- Levantar el contenedor de Jaeger en `10.5.83.150:16686`; el proxy `16687`
  ya está listo y sirve en cuanto el destino responda.
- Rotar la contraseña de `jmaron`, que se compartió fuera del repo.
- Si tras un reinicio `winnat` vuelve a reservar 27017/27018, definir una
  solución permanente: fijar el rango dinámico TCP en `49152-65535` o agregar
  una exclusión que no toque los puertos de los proxies.
- Decidir si se implementa el arranque automático de proxies dentro de la app
  (columna y migración) o se mantienen manuales desde la pantalla Proxies.
- Integrar `feat/proxy-jaeger-payment2` a `main` cuando se autorice.
- No volver a arrancar el antiguo `runner.js` de Mantis mientras QABase gestione
  el servicio.

## Archivos clave

- `scripts/windows/start-qabase.ps1`
- `scripts/windows/install-qabase-task.ps1`
- `scripts/windows/uninstall-qabase-task.ps1`
- `docs/adr/0015-arranque-automatico-windows.md`
- `package.json` (scripts `service:*`)
- `data/logs/qabase.log` y `data/logs/qabase-app.log` (ignorados por Git)

## Verificación

```text
powershell -File scripts\windows\start-qabase.ps1
2026-11-02 14:57:37 Arranque solicitado (raiz=D:\Deploy\QABase puerto=3000).
2026-11-02 14:57:40 OK QABase escuchando en http://127.0.0.1:3000 (pid 30384).

Start-ScheduledTask -TaskName 'QABase'   # desde consola elevada
Task LastRunTime=02/11/2026 10:18:00 LastTaskResult=0 NextRunTime=02/11/2026 10:20:11
Proceso 20368 ejecuta como NT AUTHORITY\SYSTEM ::
  "C:\Program Files\nodejs\node.exe" "D:\Deploy\QABase\apps\api\dist\server.js"
GET /api/health -> 200 {"status":"ok"}

# Pasada del vigilante (disparador de 5 minutos), sin duplicar el proceso
2026-11-02 15:20:13 OK QABase ya respondia en http://127.0.0.1:3000/api/health;
                    no se inicia otro proceso.
```

## Siguiente paso

Reiniciar la PC sin abrir sesión y comprobar que QABase vuelve solo en
`http://127.0.0.1:3000`; después, arrancar los proxies desde la UI.

## Skills sugeridas

`code-review` para el cierre, `web-design-guidelines` para la revisión visual y
`handoff` al terminar.

# ADR 0016 — Sincronización directa de Mesa de Ayuda desde QABase

- **Estado:** aceptado
- **Fecha:** 2026-11-30
- **Actualiza:** ADR 0005 (`0005-sincronizacion-agente-local.md`)
- **Spec:** `docs/specs/006-sincronizacion-mesa-ayuda.md`

## Contexto

El ADR 0005 asumía que QABase corría en un VPS sin conectividad TCP hacia
`mesadeayuda.cajalosandes.pe`, delegando la extracción en un agente Python
externo en Termux.

Actualmente QABase corre localmente en Windows, donde
`mesadeayuda.cajalosandes.pe:443` es alcanzable de forma directa. Además, el
perfil del usuario en Combodo iTop es Backoffice (`pages/UI.php`) sin permiso
`REST Services User` para `webservices/rest.php`, y requiere consultar de forma
rápida los requerimientos (`R-*`) reportados/creados por él mediante un botón en
la interfaz y sincronización automática periódica.

## Decisión

1. **Sincronización directa de solo lectura desde QABase:** el backend de
   QABase incorpora un cliente HTTP de solo lectura contra
   `mesadeayuda.cajalosandes.pe` (`POST /api/helpdesk/sync` y scheduler
   periódico configurable) manteniendo además `POST /api/helpdesk/ingest` para
   ingestas externas.
2. **Alcance estricto:** solo importa requerimientos (`^R-\d+$`) reportados por
   el usuario configurado. **Nunca** crea, edita, cierra, asigna ni comenta
   tickets.
3. **Secretos fuera del repo y de SQLite:** las credenciales de iTop viven
   únicamente en `data/helpdesk.env` (ignorado por Git) o variables de entorno
   del proceso. Nunca se guardan en SQLite ni se devuelven en respuestas, logs
   o auditoría.
4. **Circuit breaker persistente ante fallo de acceso:** iTop bloquea la cuenta
   al 5.º intento fallido de inicio de sesión. QABase reutiliza la cookie de
   sesión en memoria y, ante un fallo de autenticación, **nunca** reintenta en
   bucle: marca `auth_blocked = 1` en `helpdesk_sync_state` y pausa la
   sincronización automática hasta que el usuario intervenga manualmente.

## Consecuencias

- Se habilita el botón **"Sincronizar ahora"** y el **auto-sync** en la
  pantalla Mesa de Ayuda.
- Si `data/helpdesk.env` no está configurado, la sincronización directa informa
  el estado sin intentar llamadas de red.
- Si el HTML o el endpoint de exportación de iTop cambian, solo se ajusta
  `apps/api/src/modules/helpdesk/itop-client.ts`.

# Plan de trabajo detallado - Mayrilo Recall

> Nota: el nombre de trabajo original de este plan era "CallWhisper"; la aplicacion se renombro a "Adcagi Resume" y luego a "Mayrilo Recall".

## Estado actual (diciembre 2026)

> Este documento es el plan original. Sus casillas no se fueron marcando durante el desarrollo, asi
> que no reflejan el avance real: el estado vigente es esta seccion.

**MVP completo.** Configuracion inicial, historial, grabacion (microfono, sistema o ambos) con pausa,
carga de archivos de audio/video, transcripcion y resumen con OpenAI, chat RAG local (LanceDB) sobre
las sesiones, e instalador NSIS con actualizaciones automaticas desde GitHub Releases.

**Robustez y seguridad agregadas despues del MVP:**
- La grabacion se escribe en disco a medida que se graba; si la app se cierra, el audio se conserva.
- Al arrancar, las sesiones que quedaron grabando o procesando pasan a `error` y se pueden reintentar.
  Se pide confirmacion al cerrar la ventana con trabajo en curso.
- `app.db` se guarda de forma atomica (temporal + rename).
- Las API keys llegan a Python por variables de entorno, no por la linea de comandos.
- Los procesos de Python tienen timeout (segun la duracion del audio) y se cancelan al borrar la sesion
  o cerrar la app.
- La interfaz y el audio se sirven por el protocolo `app://` (evita la pantalla en blanco del
  empaquetado con `loadFile` y permite adelantar el audio sin cargarlo entero en memoria).
- El renderer solo accede a archivos por id de sesion; CSP, `sandbox`, navegacion bloqueada e
  instancia unica.
- Log en `%APPDATA%/adcagi-resume/logs/main.log` (con API keys ocultas).
- Tests con `npm test` (servicios de sesiones, base de datos, recuperacion, helpers) y lint limpio
  con `npm run lint`.

**Pendiente / decisiones abiertas:**
- Transcripcion y resumen solo funcionan con OpenAI; la UI ya no ofrece otros proveedores. Anthropic,
  Ollama y Custom siguen disponibles para el chat (y Ollama/Custom para embeddings).
- Si `safeStorage` no esta disponible, las API keys se guardan solo en base64.
- El instalador no esta firmado digitalmente (aviso de SmartScreen).
- Ver tambien el backlog post-MVP (seccion 16).

## [ ] 0) Objetivo operativo del proyecto

- [ ] Entregar una aplicacion de escritorio local para configurar proveedor IA, grabar reuniones, transcribir al finalizar y generar resumen estructurado.
- [ ] Garantizar que cualquier usuario pueda instalar, configurar, grabar y obtener resultados sin usar consola.

---

## [ ] 1) Alcance exacto del MVP (in-negociable)

### Incluido
- [ ] Onboarding inicial obligatorio si no existe configuracion.
- [ ] Home con boton `Nueva sesion` y cards de historial.
- [ ] Flujo completo: nueva sesion -> grabacion -> finalizar -> procesar -> resultados.
- [ ] Seleccion de fuente de audio al iniciar sesion (`mic`, `system`, `both`).
- [ ] Persistencia local de audio, transcript, summary y metadata.
- [ ] Proveedor por defecto OpenAI.
- [ ] Estados de sesion (`recording`, `processing`, `completed`, `error`).
- [ ] Mensajes de error claros para el usuario.

### Excluido del MVP (fase posterior)
- [ ] Edicion manual avanzada de transcript dentro de la app.
- [ ] Sincronizacion cloud.
- [ ] Multiusuario.
- [ ] Autostart del sistema operativo.
- [ ] Traduccion multilenguaje de interfaz.
- [ ] Exportaciones complejas (PDF/DOCX) si no son imprescindibles en primera version.

---

## [ ] 2) Arquitectura final a implementar

### 2.1 Componentes
- [ ] Renderer (React + Vite): vistas, UX y llamadas via `window.api`.
- [ ] Electron Main: orquestacion, IPC seguro, lifecycle, filesystem y SQLite.
- [ ] Audio Capture Service: captura por modo y escritura robusta de audio.
- [ ] Python Worker: preproceso, transcripcion y resumen.
- [ ] Storage: SQLite para metadatos + filesystem para artefactos.

### 2.2 Convenciones tecnicas obligatorias
- [ ] Resolver todos los paths de forma absoluta.
- [ ] No exponer API keys al renderer.
- [ ] Toda operacion critica con timeout y retry controlado.
- [ ] Traducir errores tecnicos a mensajes de UX claros.
- [ ] Crear carpeta unica por sesion.

---

## [ ] 3) Estructura de proyecto (definida)

- [ ] Crear estructura de carpetas objetivo:

```text
callWhisper/
  app/
    main/
      index.js
      ipc/
        settings.ipc.js
        sessions.ipc.js
        processing.ipc.js
      services/
        db.service.js
        settings.service.js
        sessions.service.js
        audio.service.js
        process-manager.service.js
        file-storage.service.js
      security/
        key-storage.js
      utils/
        logger.js
        paths.js
        validators.js
    preload/
      index.js
      contracts.js
    renderer/
      src/
        app/
        pages/
          Onboarding.jsx
          Home.jsx
          NewSessionModal.jsx
          ActiveSession.jsx
          SessionDetail.jsx
          Settings.jsx
        components/
        hooks/
        state/
        services/
          apiClient.js
        styles/
  python/
    main.py
    pipelines/
      transcribe.py
      summarize.py
    providers/
      openai_provider.py
      anthropic_provider.py
      ollama_provider.py
    models/
    utils/
      audio.py
      chunking.py
      text_cleaning.py
  data/
    app.db
  output/
    sessions/
  scripts/
  docs/
```

---

## [ ] 4) Modelo de datos (SQL exacto)

### 4.1 Tabla `settings`
- [ ] `id` INTEGER PK AUTOINCREMENT
- [ ] `provider` TEXT NOT NULL CHECK IN (`openai`,`anthropic`,`ollama`,`custom`)
- [ ] `api_key_ref` TEXT NULL
- [ ] `output_dir` TEXT NOT NULL
- [ ] `language` TEXT NOT NULL DEFAULT `es`
- [ ] `transcription_model` TEXT NOT NULL
- [ ] `summary_model` TEXT NOT NULL
- [ ] `created_at` TEXT NOT NULL (ISO8601 UTC)
- [ ] `updated_at` TEXT NOT NULL (ISO8601 UTC)

### 4.2 Tabla `sessions`
- [ ] `id` TEXT PK (UUID v4)
- [ ] `name` TEXT NOT NULL
- [ ] `audio_mode` TEXT NOT NULL CHECK IN (`mic`,`system`,`both`)
- [ ] `status` TEXT NOT NULL CHECK IN (`recording`,`processing`,`completed`,`error`)
- [ ] `provider_used` TEXT NOT NULL
- [ ] `started_at` TEXT NOT NULL
- [ ] `ended_at` TEXT NULL
- [ ] `duration_seconds` INTEGER NULL
- [ ] `session_dir` TEXT NOT NULL
- [ ] `audio_path` TEXT NULL
- [ ] `transcript_path` TEXT NULL
- [ ] `summary_path` TEXT NULL
- [ ] `metadata_path` TEXT NULL
- [ ] `error_code` TEXT NULL
- [ ] `error_message` TEXT NULL
- [ ] `created_at` TEXT NOT NULL
- [ ] `updated_at` TEXT NOT NULL

### 4.3 Tabla `jobs`
- [ ] `id` TEXT PK
- [ ] `session_id` TEXT NOT NULL FK
- [ ] `job_type` TEXT NOT NULL CHECK IN (`transcription`,`summary`)
- [ ] `status` TEXT NOT NULL CHECK IN (`queued`,`running`,`completed`,`error`)
- [ ] `attempt` INTEGER NOT NULL DEFAULT 1
- [ ] `started_at` TEXT NULL
- [ ] `ended_at` TEXT NULL
- [ ] `error_message` TEXT NULL

---

## [ ] 5) Contratos IPC (sin ambiguedad)

### 5.1 Settings
- [ ] `settings:get`
- [ ] `settings:save(payload)`
- [ ] `settings:testProvider(payload)`
- [ ] `settings:update`
- [ ] `settings:resetApiKey(provider)`

### 5.2 Sessions
- [ ] `sessions:list({page,pageSize,sort})`
- [ ] `sessions:create({name,audioMode})`
- [ ] `sessions:startRecording({sessionId})`
- [ ] `sessions:stopRecording({sessionId})`
- [ ] `sessions:getById({sessionId})`
- [ ] `sessions:openFolder({sessionId})`
- [ ] `sessions:delete({sessionId})` (opcional post-MVP)

### 5.3 Processing
- [ ] `processing:start({sessionId})`
- [ ] `processing:status({sessionId})`
- [ ] `processing:retry({sessionId, jobType})`

### 5.4 Eventos Main -> Renderer
- [ ] `session:statusChanged`
- [ ] `session:recordingTick`
- [ ] `processing:progress`
- [ ] `processing:completed`
- [ ] `processing:error`

---

## [ ] 6) UX detallada por pantalla

### 6.1 Onboarding
- [ ] Campo provider (select).
- [ ] Campo API key (si provider cloud).
- [ ] Selector output directory.
- [ ] Campo idioma.
- [ ] Campo modelo de transcripcion.
- [ ] Campo modelo de resumen.
- [ ] Boton `Probar conexion`.
- [ ] Boton `Guardar configuracion`.
- [ ] Validar obligatorios antes de continuar.
- [ ] Validar permisos de escritura en output directory.
- [ ] Validar API key para providers cloud.

### 6.2 Home
- [ ] Boton principal `Nueva sesion`.
- [ ] Cards con nombre, fecha, estado y duracion.
- [ ] Acciones por card: `Abrir detalle` y `Abrir carpeta`.

### 6.3 Nueva sesion (modal)
- [ ] Campo nombre (min 3, max 120).
- [ ] Selector modo audio (`mic`, `system`, `both`).
- [ ] Boton `Iniciar sesion`.

### 6.4 Sesion activa
- [ ] Indicador visual de grabacion.
- [ ] Timer HH:MM:SS.
- [ ] Mostrar modo de audio activo.
- [ ] Boton `Finalizar sesion`.
- [ ] Overlay de progreso por etapas de procesamiento.

### 6.5 Detalle de sesion
- [ ] Tabs: Transcripcion, Resumen, Metadatos.
- [ ] Acciones: copiar texto, abrir carpeta, reintentar resumen (si fallo).

---

## [ ] 7) Flujo backend paso a paso (operativo)

- [ ] `sessions:create`: validar datos, crear UUID/carpeta, insertar sesion `recording`.
- [ ] `sessions:startRecording`: iniciar captura por modo y emitir ticks.
- [ ] `sessions:stopRecording`: cerrar stream, calcular duracion, marcar `processing`, lanzar pipeline.
- [ ] `processing:start`: crear job transcripcion y ejecutar Python.
- [ ] Guardar `transcript.md` al completar transcripcion.
- [ ] Crear y ejecutar job de resumen.
- [ ] Guardar `summary.md` al completar resumen.
- [ ] Generar `metadata.json` y marcar sesion `completed`.
- [ ] En error, marcar sesion `error` con detalle de etapa.

---

## [ ] 8) Pipeline Python (exactitud prioritaria)

### 8.1 Entrada
- [ ] Recibir `audio_path`, `provider`, `models`, `language`, parametros de chunking.

### 8.2 Preproceso
- [ ] Normalizar volumen.
- [ ] Convertir a formato canonico de inferencia.
- [ ] Segmentar audio para evitar limites de API.

### 8.3 Transcripcion
- [ ] Usar modelo de speech recomendado vigente en OpenAI.
- [ ] Procesar por bloques y unificar cronologicamente.
- [ ] Conservar timestamps cuando sea posible.

### 8.4 Postproceso transcript
- [ ] Limpiar artefactos.
- [ ] Puntuacion basica y legibilidad.
- [ ] Formatear salida markdown.

### 8.5 Resumen estructurado
- [ ] Forzar salida con secciones: objetivos, temas, problematicas, acuerdos, pendientes, riesgos.
- [ ] Si falta evidencia, indicar `No identificado en la conversacion`.

---

## [ ] 9) Captura de audio: definicion tecnica

### 9.1 Modos
- [ ] `mic`: dispositivo de entrada.
- [ ] `system`: loopback audio sistema.
- [ ] `both`: mezcla controlada mic + system.

### 9.2 Requisitos funcionales
- [ ] Iniciar/parar sin corrupcion de archivo.
- [ ] Soportar sesiones largas (2h+).
- [ ] Manejar cambios de dispositivo con error recuperable.

### 9.3 Formato
- [ ] Grabar en WAV PCM 16-bit (o FLAC si pipeline compatible).
- [ ] Convencion de nombre estable por sesion.

---

## [ ] 10) Seguridad y credenciales

- [x] Guardar API keys en keychain/credential manager del SO.
- [ ] Guardar en DB solo referencia de credencial.
- [ ] Nunca loggear claves completas.
- [ ] Sanitizar logs sensibles.
- [ ] Permitir editar/revocar API key desde Settings.

---

## [ ] 11) Observabilidad y logs

- [ ] Definir niveles `info`, `warn`, `error`, `debug`.
- [ ] Crear `logs/app.log` con rotacion por tamano.
- [ ] Loggear inicio/cierre app.
- [ ] Loggear inicio/fin sesion.
- [ ] Loggear inicio/fin jobs.
- [ ] Loggear errores con codigo y stack interno.
- [ ] No incluir transcripcion completa en logs.

---

## [ ] 12) Plan de pruebas completo

### 12.1 Unit tests
- [ ] Validadores de settings/sessions.
- [ ] Mapeo de estados.
- [ ] Parseo de respuestas Python.
- [ ] Utilidades de paths y naming.

### 12.2 Integration tests
- [ ] Flujo crear -> grabar mock -> stop -> procesar -> completed.
- [ ] Error de proveedor -> estado error.
- [ ] Reintento de resumen exitoso.

### 12.3 E2E manual MVP
- [ ] Primera ejecucion sin settings.
- [ ] Completar onboarding valido.
- [ ] Crear sesion modo mic.
- [ ] Finalizar y validar archivos generados.
- [ ] Ver detalle en historial.
- [ ] Repetir con modo system.
- [ ] Repetir con modo both.

### 12.4 Casos de borde
- [ ] Nombre de sesion vacio.
- [ ] Output dir sin permisos.
- [ ] Sin internet (provider cloud).
- [ ] API key invalida.
- [ ] Audio cero bytes.
- [ ] Cierre abrupto durante `recording`.
- [ ] Cierre abrupto durante `processing`.

---

## [ ] 13) Cronograma de ejecucion (detallado por fases)

### [x] Fase A - Bootstrap (Dia 1-2)
- [x] Inicializar Electron + React + Vite.
- [x] Configurar preload seguro e IPC base.
- [x] Crear estructura de carpetas.
- [ ] Setup lint/format/testing.
- [x] Salida: app abre y renderer comunica con main por ping.

### [ ] Fase B - Persistencia y settings (Dia 3-4)
- [x] Implementar SQLite + migraciones.
- [x] Servicio de settings (get/save/update).
- [x] Integrar key storage.
- [x] Construir Onboarding + validaciones + testProvider.
- [ ] Salida: configuracion persiste y se recupera al reiniciar.

### [ ] Fase C - Sesiones base + Home (Dia 5-6)
- [x] CRUD minimo de sesiones.
- [x] Home con cards y estados.
- [ ] Modal nueva sesion.
- [x] Salida: sesiones visibles aun sin grabacion real.

### [ ] Fase D - Grabacion audio (Dia 7-9)
- [x] Captura mic/system/both.
- [ ] Timer y estado en UI.
- [ ] Finalizacion de sesion con cierre seguro de archivo.
- [ ] Salida: se genera `audio.wav` valido.

### [ ] Fase E - Pipeline Python transcripcion (Dia 10-12)
- [x] Contrato Node <-> Python.
- [ ] Transcripcion por bloques.
- [x] Persistencia de `transcript.md`.
- [ ] Salida: transcript completo tras finalizar sesion.

### [ ] Fase F - Resumen IA (Dia 13-14)
- [ ] Prompt estructurado.
- [x] Generacion de `summary.md`.
- [ ] Manejo de errores y retries.
- [ ] Salida: resumen con secciones exigidas.

### [ ] Fase G - Pulido y robustez (Dia 15-17)
- [x] Pantalla detalle de sesion.
- [x] Mejoras UX y errores.
- [ ] Logging y limpieza final.
- [ ] Salida: flujo MVP estable.

### [ ] Fase H - QA final y release local (Dia 18-20)
- [ ] Ejecutar matriz de pruebas.
- [ ] Corregir defectos criticos.
- [ ] Build instalable local.
- [ ] Salida: release candidata MVP.

---

## [ ] 14) Definicion de Done por modulo

- [ ] Onboarding Done: guarda config valida y prueba provider correcta.
- [ ] Sesiones Done: crear/iniciar/finalizar actualiza estado correcto.
- [ ] Audio Done: archivo reproducible sin corrupcion.
- [ ] Transcripcion Done: transcript utilizable y no vacio.
- [ ] Resumen Done: secciones obligatorias completas.
- [ ] Historial Done: sesiones visibles y detalle accesible.
- [ ] Errores Done: mensajes claros en fallos comunes.

---

## [ ] 15) Riesgos y mitigaciones

- [ ] Riesgo: captura de audio del sistema por plataforma.
- [ ] Mitigacion: abstraccion por SO y pruebas tempranas.
- [ ] Riesgo: limites API con audios largos.
- [ ] Mitigacion: chunking determinista + retries.
- [ ] Riesgo: costo cloud.
- [ ] Mitigacion: modelos configurables.
- [ ] Riesgo: privacidad.
- [ ] Mitigacion: keychain + avisos + logs sanitizados.
- [ ] Riesgo: bloqueo UI en procesamiento.
- [ ] Mitigacion: workers/procesos separados.

---

## [ ] 16) Backlog post-MVP priorizado

- [ ] Diarizacion de hablantes.
- [ ] Exportar transcript/resumen a PDF/DOCX.
- [ ] Busqueda full-text en historial.
- [ ] Integracion completa de Anthropic y Ollama.
- [ ] Modo offline completo con modelos locales.

---

## [ ] 17) Checklist operativo de implementacion (orden exacto)

- [ ] Crear base Electron + React.
- [ ] Definir contratos IPC.
- [ ] Implementar DB + migraciones.
- [ ] Implementar settings + key storage.
- [ ] Construir onboarding.
- [ ] Construir home + cards.
- [ ] Crear sesiones (sin audio real).
- [ ] Integrar captura audio por modo.
- [ ] Integrar stop + persistencia final de audio.
- [ ] Integrar worker Python para transcripcion.
- [ ] Integrar worker Python para resumen.
- [ ] Construir pantalla detalle de resultados.
- [ ] Implementar manejo de errores transversal.
- [ ] Implementar logging y trazabilidad.
- [ ] Ejecutar unit e integration tests.
- [ ] Ejecutar QA manual E2E.
- [ ] Generar build instalable y validacion final.

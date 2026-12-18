# Mayrilo Recall - Definicion de la aplicacion

> Nota: este documento se redacto originalmente bajo el nombre de trabajo "CallWhisper"; la aplicacion se renombro a "Adcagi Resume" y luego a "Mayrilo Recall" conservando el mismo alcance y funcionalidad.

## 1) Objetivo general

Construir una aplicacion de escritorio local que permita grabar reuniones (Google Meet o reuniones presenciales), generar una transcripcion completa y, al finalizar la sesion, producir un resumen estructurado con los puntos mas importantes:

- Objetivos de la reunion.
- Temas tratados.
- Problematicas detectadas.
- Acuerdos y decisiones.
- Pendientes y proximos pasos.

La aplicacion se ejecuta de forma local y el usuario decide el proveedor de IA (por defecto OpenAI), con posibilidad de extender a Anthropic, Ollama u otros.

---

## 2) Alcance del MVP

El MVP debe cubrir el flujo principal de punta a punta:

1. Configuracion inicial (primera ejecucion).
2. Pantalla inicial con historial de sesiones.
3. Creacion de nueva sesion con nombre.
4. Seleccion de fuente de audio al iniciar sesion:
   - Solo microfono.
   - Solo audio del sistema.
   - Ambos (microfono + sistema).
5. Grabacion de audio durante la sesion.
6. Finalizacion manual de sesion.
7. Transcripcion completa de la reunion (prioridad: exactitud).
8. Generacion de resumen estructurado.
9. Almacenamiento local de audio, transcripcion, resumen y metadatos.

No es obligatorio mostrar transcripcion en tiempo real en el MVP. Se prioriza calidad final sobre inmediatez.

---

## 3) Stack tecnologico acordado

### Frontend y escritorio

- React + Vite + JavaScript.
- Electron (shell de escritorio).

### Backend local

- Node.js (orquestacion de sesiones, archivos, integracion UI-backend, cola de procesos).
- Python (pipeline de procesamiento de audio/transcripcion, por robustez del ecosistema de audio/ASR).

### IA / proveedores

- Proveedor por defecto: OpenAI.
- Arquitectura preparada para extender a Anthropic, Ollama y otros.

### Persistencia

- SQLite para metadatos de sesiones y configuraciones.
- Sistema de archivos local para audio y documentos generados.

---

## 4) Arquitectura propuesta

## 4.1 Modulos principales

1. **UI (React)**
   - Pantallas: onboarding, home, nueva sesion, sesion activa, detalle de sesion.
   - Gestion de estado de UI.
   - Llamadas a API local del proceso principal (Electron main).

2. **Electron Main Process**
   - Punto central de orquestacion.
   - Gestion de ventanas y eventos.
   - IPC seguro entre renderer y backend.
   - Inicio/parada de captura de audio.
   - Lanzamiento de tareas de Python para transcripcion/resumen.

3. **Servicio de captura de audio (Node/Electron)**
   - Captura segun modo seleccionado:
     - Microfono.
     - Sistema.
     - Ambos.
   - Escritura de audio a disco (WAV/FLAC recomendado para calidad).
   - Control de estado (recording, paused opcional, stopped, error).

4. **Pipeline IA (Python + adaptadores)**
   - Preprocesado de audio (normalizacion, division por segmentos si aplica).
   - Transcripcion completa.
   - Postprocesado (unificacion de segmentos, limpieza minima).
   - Generacion de resumen estructurado.

5. **Capa de persistencia**
   - SQLite: sesiones, estado, timestamps, provider, rutas, errores.
   - File storage: audio original, transcripcion `.txt/.md`, resumen `.md/.json`.

## 4.2 Flujo interno

1. Usuario crea sesion y elige fuente de audio.
2. Se crea registro de sesion en SQLite (estado `recording`).
3. Se inicia captura y guardado de audio local.
4. Usuario finaliza sesion.
5. Se cierra audio y estado pasa a `processing`.
6. Python procesa audio y genera transcripcion.
7. Con la transcripcion se genera resumen.
8. Se actualiza sesion a `completed` y aparece en historial.

---

## 5) Modelo de datos sugerido

## 5.1 Tabla `settings`

- `id`
- `provider` (openai/anthropic/ollama/...)
- `api_key_encrypted` (si aplica)
- `output_dir`
- `language`
- `transcription_model`
- `summary_model`
- `created_at`
- `updated_at`

## 5.2 Tabla `sessions`

- `id`
- `name`
- `audio_mode` (`mic`, `system`, `both`)
- `status` (`recording`, `processing`, `completed`, `error`)
- `provider_used`
- `started_at`
- `ended_at`
- `audio_path`
- `transcript_path`
- `summary_path`
- `error_message`
- `created_at`
- `updated_at`

---

## 6) Estructura de carpetas local (referencia)

```text
output/
  sessions/
    2026-05-17_10-30-12_retro-equipo/
      audio.wav
      transcript.md
      summary.md
      metadata.json
```

- `audio.wav`: grabacion final de sesion.
- `transcript.md`: transcripcion completa.
- `summary.md`: resumen estructurado.
- `metadata.json`: datos de ejecucion (duracion, proveedor, modelos, etc.).

---

## 7) Funcionalidades detalladas

## 7.1 Onboarding (primera ejecucion)

Si no existe configuracion previa, mostrar asistente de configuracion:

- Seleccion de proveedor IA (default OpenAI).
- API key (si aplica; Ollama puede no requerir).
- Ruta de almacenamiento de archivos.
- Idioma principal de transcripcion.
- Modelos sugeridos para transcripcion y resumen.
- Boton para guardar y validar configuracion.

## 7.2 Home

- Boton principal: `Nueva sesion`.
- Grid/lista de cards con sesiones anteriores:
  - Nombre.
  - Fecha/hora.
  - Estado.
  - Accesos: abrir transcript/resumen/carpeta.

## 7.3 Crear nueva sesion

Formulario minimo:

- Nombre de la sesion (obligatorio).
- Fuente de audio:
  - Solo microfono.
  - Solo sistema.
  - Ambos.

Al confirmar:

- Crear sesion.
- Iniciar grabacion.
- Navegar a vista de sesion activa.

## 7.4 Sesion activa

- Estado visual de grabacion.
- Duracion transcurrida.
- Modo de audio seleccionado.
- Boton `Finalizar sesion`.

Al finalizar:

- Mostrar progreso de procesamiento (transcribiendo/resumiendo).
- Al completar, permitir abrir resultados.

## 7.5 Resultado de sesion

- Vista de transcripcion completa.
- Vista de resumen estructurado.
- Acciones:
  - Copiar texto.
  - Abrir carpeta local.
  - Exportar (opcional en MVP+).

---

## 8) Estrategia de transcripcion (precision primero)

Como prioridad es exactitud final y no tiempo real:

1. Grabar audio en formato de alta calidad (WAV/FLAC).
2. Procesar al final por bloques internos si es necesario (para archivos largos).
3. Unificar segmentos en orden cronologico.
4. Aplicar postprocesado ligero (puntuacion basica y limpieza de artefactos).
5. Generar una transcripcion final consolidada.

Notas:

- Para reuniones largas, el procesamiento por bloques evita fallos por limites de tamano.
- Si se implementa diarizacion (identificacion de hablantes), mejora la legibilidad del resultado final.

---

## 9) Seguridad y privacidad

La app es local, pero se deben cubrir estas bases:

- Guardar API keys cifradas o en keychain del sistema operativo.
- Evitar logs con contenido sensible (audio/transcript completo).
- Mostrar claramente cuando el audio se enviara a un proveedor cloud.
- Permitir cambiar proveedor y revocar credenciales desde configuracion.

---

## 10) Manejo de errores esperado

- Sin permisos de microfono/sistema: mensaje claro + guia para habilitar permisos.
- API key invalida: validacion y reintento.
- Falla de red/proveedor: marcar sesion en `error` con detalle util.
- Corte durante grabacion: guardar parcial disponible y notificar.
- Falla en resumen pero no en transcripcion: conservar transcript y permitir reintentar resumen.

---

## 11) Manual basico de uso

## Primera vez

1. Abrir la app.
2. Completar configuracion inicial:
   - Proveedor.
   - API key (si aplica).
   - Carpeta de salida.
3. Guardar.

## Iniciar una sesion

1. Ir a Home.
2. Click en `Nueva sesion`.
3. Escribir nombre de sesion.
4. Elegir modo de audio (microfono/sistema/ambos).
5. Iniciar grabacion.

## Finalizar y obtener resultados

1. Click en `Finalizar sesion`.
2. Esperar procesamiento.
3. Abrir transcripcion y resumen desde la vista de resultado o desde las cards del historial.

---

## 12) Hoja de ruta sugerida (MVP)

Fase 1 - Base tecnica

- Estructura Electron + React + Vite.
- SQLite + repositorio de sesiones.
- Pantallas de onboarding y home.

Fase 2 - Grabacion

- Captura audio mic/sistema/ambos.
- Guardado robusto de archivo.
- Vista de sesion activa.

Fase 3 - IA

- Integracion proveedor OpenAI.
- Pipeline Python de transcripcion final.
- Generacion de resumen estructurado.

Fase 4 - Pulido

- Manejo de errores.
- Mejoras de UX.
- Ajustes de exportacion e historial.

---

## 13) Criterios de exito del MVP

- Se puede completar onboarding y guardar configuracion.
- Se puede crear una sesion y grabar audio correctamente.
- Al finalizar, se genera transcripcion completa utilizable.
- Se genera resumen con objetivos, problematicas y acuerdos.
- Todo queda accesible desde historial local de sesiones.

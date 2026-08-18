# Adcagi Resume

Aplicación de escritorio (Windows) para grabar reuniones, transcribirlas, generar un resumen estructurado y hacer preguntas sobre ellas mediante un chat con RAG local.

## Descargar

Las versiones publicadas están en [GitHub Releases](https://github.com/CamiloGilFranco/ACG-Sumarize/releases). Descarga el `.exe` más reciente y ejecútalo — es un instalador normal de Windows (NSIS), no requiere tener Python ni ninguna otra dependencia instalada por separado.

> El instalador no está firmado digitalmente, así que Windows SmartScreen puede mostrar una advertencia la primera vez ("Windows protegió tu PC"). Es normal para apps sin certificado de firma de código: hacé clic en **"Más información" → "Ejecutar de todas formas"**.

La app revisa sola si hay una versión nueva disponible cada vez que se abre, y permite descargarla e instalarla desde la misma interfaz, sin desinstalar la anterior.

## Desarrollo

```bash
npm install
npm install --prefix app/renderer
npm run dev
```

## Cómo publicar una versión

1. Subí el número de `"version"` en el `package.json` de la raíz (ej. `1.0.0` → `1.0.1`).
2. Solo la primera vez (o si cambiás la versión de Python fijada en `scripts/fetch-python-runtime.js`):
   ```bash
   npm run fetch-python-runtime
   ```
   Descarga el runtime portátil de Python que se empaqueta dentro del instalador, en `vendor/python-runtime/` (no se sube a git).
3. Solo la primera vez: creá un [token de acceso personal de GitHub](https://github.com/settings/tokens) con permiso `repo`, y configuralo como variable de entorno antes de publicar:
   ```powershell
   $env:GH_TOKEN = "tu_token_aqui"
   ```
4. Publicá:
   ```bash
   npm run release
   ```
   Esto construye el renderer, empaqueta el instalador con `electron-builder`, y lo sube directo como un nuevo GitHub Release (con las versiones/tags que `electron-updater` necesita para detectar la actualización desde instalaciones anteriores).

Para probar el empaquetado sin publicar nada (por ejemplo, para verificar el instalador antes de subirlo):
```bash
npm run package
```
El instalador queda en `release/`.

<p align="center"><img src="docs/brand/mayrilo-recall-logo.png" alt="Mayrilo Recall" width="360" /></p>

# Mayrilo Recall

Aplicación de escritorio (Windows) para grabar reuniones, transcribirlas, generar un resumen estructurado y hacer preguntas sobre ellas mediante un chat con RAG local.

> Antes se llamaba "Adcagi Resume". Por compatibilidad se mantienen el `appId` (`com.adcagi.resume`), el `name` del `package.json` (`adcagi-resume`) y la carpeta de datos `%APPDATA%\adcagi-resume`: cambiarlos haría que las instalaciones existentes perdieran sus sesiones o dejaran de recibir actualizaciones.

## Descargar

Las versiones publicadas están en [GitHub Releases](https://github.com/CamiloGilFranco/mayrilo-recall/releases/latest). Descarga `Mayrilo-Recall-Setup-<versión>.exe` y ejecútalo — es un instalador normal de Windows (NSIS), no requiere tener Python ni ninguna otra dependencia instalada por separado.

> El instalador no está firmado digitalmente, así que Windows SmartScreen puede mostrar una advertencia la primera vez ("Windows protegió tu PC"). Es normal para apps sin certificado de firma de código: hacé clic en **"Más información" → "Ejecutar de todas formas"**.

La app revisa sola si hay una versión nueva disponible cada vez que se abre, y permite descargarla e instalarla desde la misma interfaz, sin desinstalar la anterior. Las sesiones, la configuración y las API keys se conservan.

## Desarrollo

```bash
npm install
npm install --prefix app/renderer
npm run dev
```

Otros comandos útiles:

```bash
npm test     # tests del proceso principal (node:test, sin dependencias extra)
npm run lint # lint del renderer
```

Para probar en desarrollo la interfaz compilada tal como queda instalada (protocolo `app://`, con CSP), compilá el renderer y arrancá Electron con `ADCAGI_USE_DIST=1`:

```powershell
npm run build:renderer; $env:ADCAGI_USE_DIST = "1"; npm start
```

Si algo falla en una instalación, el registro está en `%APPDATA%\adcagi-resume\logs\main.log`.

## Compilar el instalador localmente

Para probar el instalador sin publicar nada:

```bash
npm run fetch-python-runtime   # solo la primera vez: Python portátil en vendor/python-runtime/ (no se sube a git)
npm run package
```

El instalador queda en `release/`.

## Publicar una versión nueva

Las releases las compila y sube GitHub Actions ([.github/workflows/release.yml](.github/workflows/release.yml)) al hacer push de un tag `vX.Y.Z`:

```bash
npm version patch        # o minor / major: sube la versión en package.json y crea el tag
git push --follow-tags
```

El workflow corre los tests y el lint, descarga el Python embebido, compila el instalador y crea un **borrador** de release con el `.exe`, el `.blockmap` y `latest.yml`. Revisa el borrador en GitHub, escribe las notas y pulsa **Publish release**: desde ese momento las apps instaladas ven la versión nueva al abrirse. Mientras siga en borrador, nadie la recibe.

`latest.yml` es el archivo que consulta el actualizador; el `.blockmap` permite descargar solo las partes del instalador que cambiaron.

## Licencia

Mayrilo Recall es software libre: puedes usarlo, estudiarlo, modificarlo y redistribuirlo bajo los términos de la [GNU General Public License v3.0](LICENSE). Cualquier versión modificada que se distribuya debe mantener el aviso de autoría original y publicarse también bajo la GPL-3.0, con su código fuente.

Copyright (C) 2026 Camilo Gil Franco

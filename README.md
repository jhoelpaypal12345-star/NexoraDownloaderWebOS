# Nexora Downloader para LG webOS TV (`.ipk` — v1.0.0)

Edición nativa para **LG webOS TV** (`com.nexora.downloader`) con interfaz HTML5 1920×1080 optimizada para **LG Magic Remote y D-Pad**, más un **webOS JS Service** en Node.js (`com.nexora.downloader.service`) para resolver códigos de AFTVnews y descargar archivos sin bloqueos CORS.

## Cómo generar el `.ipk` en 30 segundos

### Opción 1: GitHub Actions (sin instalar nada en Windows)
1. Crea un repositorio vacío en GitHub (ej. `NexoraDownloaderWebOS`).
2. Descomprime `NexoraDownloader-webOS-V1.zip` y súbelo desde PowerShell:
   ```powershell
   cd C:\Users\Pc01\Downloads\NexoraDownloaderWebOS
   git init
   git add .
   git commit -m "Nexora Downloader LG webOS v1.0.0"
   git branch -M main
   git remote add origin https://github.com/TU_USUARIO/NexoraDownloaderWebOS.git
   git push -u origin main
   ```
3. Entra a la pestaña **Actions** en GitHub (~30 segundos) y descarga **`NexoraDownloader-webOS-v1.0.0-ipk`** desde **Artifacts** (`com.nexora.downloader_1.0.0_all.ipk`).

### Opción 2: Directo en Windows (si tienes Node.js)
```powershell
npm install -g @webos-tools/cli
cd C:\Users\Pc01\Downloads\NexoraDownloaderWebOS
ares-package app service -o dist
```
El paquete quedará en `dist\com.nexora.downloader_1.0.0_all.ipk`.

## Cómo instalar el `.ipk` en tu TV LG webOS

1. En tu televisor LG, abre la tienda **LG Content Store / Apps** e instala **Developer Mode**.
2. Abre **Developer Mode**, inicia sesión con tu cuenta LG y activa **Dev Mode Status** y **Key Server** (anota la IP de tu TV y la Passphrase).
3. En tu PC Windows instala **[webOS Dev Manager](https://github.com/webosbrew/dev-manager-desktop/releases)** (muy fácil y visual).
4. Conecta tu TV LG en *webOS Dev Manager* → pestaña **Apps** → pulsa **Install** y selecciona `com.nexora.downloader_1.0.0_all.ipk`.

## Limitaciones técnicas de LG webOS (importante)
- **No ejecuta `.apk` de Android**: LG webOS es un sistema basado en Linux/HTML5 que solo instala paquetes `.ipk`.
- **Instalación de otros `.ipk` desde la app**: En televisores LG sin root, el sistema operativo bloquea que una app de terceros instale otros `.ipk` internamente. Nexora descarga y gestiona los archivos en tu TV, y para instalar nuevos `.ipk` necesitarás *webOS Dev Manager* (PC) o Homebrew Channel (en TVs con root).

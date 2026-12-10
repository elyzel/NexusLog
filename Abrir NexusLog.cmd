@echo off
setlocal
cd /d "%~dp0"

set "APP_URL=http://127.0.0.1:5173/"
powershell.exe -NoProfile -Command "try { $page = Invoke-WebRequest $env:APP_URL -UseBasicParsing -TimeoutSec 2; if ($page.Content -match '<title>NexusLog') { exit 0 } } catch {} ; exit 1" >nul 2>&1
if not errorlevel 1 (
  start "" "%APP_URL%"
  exit /b 0
)

if not exist "node_modules\vite\bin\vite.js" (
  echo As dependencias do NexusLog ainda precisam ser instaladas. Consulte o README.md.
  pause
  exit /b 1
)

set "NODE_EXE="
for /f "delims=" %%I in ('where.exe node.exe 2^>nul') do if not defined NODE_EXE set "NODE_EXE=%%I"
if not defined NODE_EXE (
  for /d %%D in ("%ProgramFiles%\WindowsApps\OpenAI.CodexPrimaryRuntime*") do (
    if exist "%%~fD\dependencies\node\bin\node.exe" set "NODE_EXE=%%~fD\dependencies\node\bin\node.exe"
  )
)

if not defined NODE_EXE (
  echo O Node.js nao foi encontrado. Consulte os requisitos no README.md.
  pause
  exit /b 1
)

"%NODE_EXE%" "node_modules\vite\bin\vite.js" --host 127.0.0.1 --open
if errorlevel 1 pause

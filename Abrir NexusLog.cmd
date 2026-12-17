@echo off
setlocal
cd /d "%~dp0" || (
  echo Nao foi possivel abrir a pasta do Traceback.
  pause
  exit /b 1
)

if not exist "node_modules\vite\bin\vite.js" (
  echo As dependencias do Traceback ainda precisam ser instaladas. Consulte o README.md.
  pause
  exit /b 1
)

set "NEXUSLOG_NODE="
for /f "delims=" %%I in ('where.exe node.exe 2^>nul') do call :try_node "%%I"
call :try_node "%ProgramFiles%\nodejs\node.exe"
call :try_node "%LocalAppData%\Programs\nodejs\node.exe"

if not defined NEXUSLOG_NODE (
  for /f "usebackq delims=" %%I in (`powershell.exe -NoProfile -NonInteractive -Command "foreach ($package in (Get-AppxPackage -Name 'OpenAI.CodexPrimaryRuntime*')) { $package.InstallLocation }" 2^>nul`) do (
    call :try_node "%%I\dependencies\node\bin\node.exe"
  )
)

if not defined NEXUSLOG_NODE (
  for /d %%D in ("%ProgramFiles%\WindowsApps\OpenAI.CodexPrimaryRuntime*") do (
    call :try_node "%%~fD\dependencies\node\bin\node.exe"
  )
)

if not defined NEXUSLOG_NODE (
  echo Nao encontrei uma instalacao compativel do Node.js. Instale o Node.js 24.
  pause
  exit /b 1
)

set "NEXUSLOG_OPEN_OPTION="
if /i "%~1"=="--no-open" set "NEXUSLOG_OPEN_OPTION=--no-open"
"%NEXUSLOG_NODE%" "scripts\start-nexuslog.mjs" %NEXUSLOG_OPEN_OPTION%
set "NEXUSLOG_EXIT=%errorlevel%"
if "%NEXUSLOG_EXIT%"=="1" (
  echo.
  echo O Traceback nao conseguiu iniciar. Confira o erro acima.
)
if not "%NEXUSLOG_EXIT%"=="0" (
  pause
)
exit /b %NEXUSLOG_EXIT%

:try_node
if defined NEXUSLOG_NODE exit /b 0
if not exist "%~1" exit /b 0
"%~1" -e "const [major, minor] = process.versions.node.split('.').map(Number); process.exit(major > 22 || (major === 22 && minor >= 12) ? 0 : 1)" >nul 2>&1
if not errorlevel 1 set "NEXUSLOG_NODE=%~1"
exit /b 0

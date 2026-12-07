@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>nul || goto :node_missing
if exist "node_modules\next\package.json" goto :launch
call npm.cmd ci
if errorlevel 1 goto :failed
:launch
call npm.cmd run teacher:code
if errorlevel 1 goto :failed
echo.
node -e "fetch('http://127.0.0.1:3000/api/lessons/trung-binh-trung-vi',{signal:AbortSignal.timeout(1500)}).then(r=>r.json()).then(x=>process.exit(x.lesson?.id==='trung-binh-trung-vi'?0:1)).catch(()=>process.exit(1))"
if errorlevel 1 goto :start_server
echo RoleFlip is running at http://127.0.0.1:3000
start "" "http://127.0.0.1:3000"
pause
exit /b 0
:start_server
echo Open the Local address shown below. Press Ctrl+C to stop RoleFlip.
echo.
if exist ".next\BUILD_ID" (
  call npm.cmd run start
) else (
  call npm.cmd run dev
)
if errorlevel 1 goto :failed
exit /b 0
:node_missing
echo Install Node.js 22.13 or newer to run RoleFlip.
:failed
pause
exit /b 1

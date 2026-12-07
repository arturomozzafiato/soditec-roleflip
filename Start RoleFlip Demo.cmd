@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>nul || goto :missing
if not exist "node_modules\next\package.json" (
  call npm.cmd ci
  if errorlevel 1 goto :failed
)
if not defined PORT set "PORT=3167"
set "RF_DEMO_URL=http://127.0.0.1:%PORT%"
node -e "fetch(process.env.RF_DEMO_URL+'/api/lessons/trung-binh-trung-vi',{signal:AbortSignal.timeout(1500)}).then(r=>r.json()).then(v=>process.exit(v.lesson?.id==='trung-binh-trung-vi'?0:1)).catch(()=>process.exit(1))"
if not errorlevel 1 (
  start "" "%RF_DEMO_URL%"
  exit /b 0
)
echo RoleFlip demo: %RF_DEMO_URL%
echo Trong Phong giang vien, chon nut vao ban demo.
start "" /b node -e "const u=process.env.RF_DEMO_URL; let n=0; const id=setInterval(async()=>{try{const r=await fetch(u+'/api/lessons/trung-binh-trung-vi',{signal:AbortSignal.timeout(2000)});if((await r.json()).lesson?.id==='trung-binh-trung-vi'){clearInterval(id);require('child_process').spawn('rundll32.exe',['url.dll,FileProtocolHandler',u],{detached:true,stdio:'ignore'}).unref()}}catch{}if(++n>=25)clearInterval(id)},1000)"
node scripts\start-demo.mjs
if errorlevel 1 goto :failed
exit /b 0
:missing
echo Can Node.js 22.13 tro len.
:failed
pause
exit /b 1

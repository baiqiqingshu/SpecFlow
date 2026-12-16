@echo off
chcp 65001 >nul
setlocal EnableExtensions DisableDelayedExpansion
pushd "%~dp0" || exit /b 1
where node >nul 2>nul || (echo 未找到 node，请先安装 Node.js 22 或更高版本。& goto failed)
where git >nul 2>nul || (echo 未找到 git，请先安装 Git for Windows。& goto failed)
node -e "if(parseInt(process.versions.node)<22)throw Error('需要 Node.js 22 或更高版本，当前 '+process.version)" || goto failed
node server.mjs --check-port || goto failed
if /i "%~1"=="--no-browser" (
  node server.mjs || goto failed
) else (
  node server.mjs --open-browser || goto failed
)
popd
exit /b 0
:failed
echo SpecFlow 启动失败，请查看上方信息。
if "%~1"=="" pause
popd
exit /b 1

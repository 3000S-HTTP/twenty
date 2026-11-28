@echo off
setlocal
cd /d "%~dp0"
title twenty - Cloudflare Pages installer

echo.
echo   twenty installer for Cloudflare Pages
echo   ------------------------------------
echo.

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-pages.ps1" %*

echo.
if errorlevel 1 (
  echo   The installer stopped. Read the message above.
) else (
  echo   All done.
)
echo.
pause
endlocal
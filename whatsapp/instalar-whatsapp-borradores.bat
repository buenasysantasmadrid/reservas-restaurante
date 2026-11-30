@echo off
title Instalar WhatsApp borradores
rem Instala el ayudante de "WhatsApp a todos" de la app de reservas en ESTE ordenador.
rem Se queda funcionando escondido y arranca solo al encender el ordenador.
rem Para quitarlo: Windows+R, escribir shell:startup y borrar "WhatsApp borradores".
set "D=%LOCALAPPDATA%\WhatsAppBorradores"
set "S=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
if not exist "%D%" mkdir "%D%"
echo Descargando el ayudante...
powershell -NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol='Tls12'; Invoke-WebRequest -UseBasicParsing 'https://buenasysantasmadrid.github.io/reservas-restaurante/whatsapp/whatsapp-borradores.ps1' -OutFile '%D%\whatsapp-borradores.ps1'"
if not exist "%D%\whatsapp-borradores.ps1" goto fallo
> "%S%\WhatsApp borradores.vbs" echo CreateObject("WScript.Shell").Run "powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File ""%D%\whatsapp-borradores.ps1""", 0, False
wscript "%S%\WhatsApp borradores.vbs"
echo.
echo  LISTO. El ayudante ya esta funcionando y arrancara solo cada vez que se encienda el ordenador.
echo  En la app: WhatsApp a todos, Mediodia o Noche, y no tocar nada hasta que termine.
echo.
pause
exit /b
:fallo
echo.
echo  No se pudo descargar. Comprueba que hay internet y vuelve a abrir este archivo.
pause

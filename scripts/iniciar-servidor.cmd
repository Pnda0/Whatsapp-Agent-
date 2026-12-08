@echo off
rem Sobe o servidor (usado pela tarefa "Stories" do Agendador do Windows; veja o README).
cd /d "%~dp0.."
if not exist data mkdir data
node src\server.js >> data\servidor.log 2>&1

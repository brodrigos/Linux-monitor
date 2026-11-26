# deploy.ps1 - Deploy do Linux-monitor para 192.168.1.101
$scriptDir = $PSScriptRoot
$server = "192.168.1.101"
$user = "rodrigo"
$password = "ro2601bs"

# sshpass path
$sshpass = "C:\Users\rodsi\AppData\Local\Microsoft\WinGet\Packages\xhcoding.sshpass-win32_Microsoft.Winget.Source_8wekyb3d8bbwe\sshpass.exe"
$pwFile = "C:\Users\rodsi\AppData\Local\Temp\sshpw.txt"
if (Test-Path $pwFile) { Remove-Item $pwFile -Force }
Set-Content -Path $pwFile -Value $password

function Invoke-SSH {
    param([string]$command)
    & $sshpass -P "password" -k -f $pwFile ssh -o StrictHostKeyChecking=no "$user@$server" $command
}

function Send-FileToServer {
    param([string]$localPath, [string]$remotePath)
    $content = Get-Content -Raw $localPath -Encoding UTF8
    Invoke-SSH "cat > '$remotePath' << 'HEREDOC_EOF'`n$content`nHEREDOC_EOF"
    Write-Host "  ✅ Uploaded: $remotePath" -ForegroundColor Green
}

function Send-Module {
    param([string]$name)
    $localPath = Join-Path $scriptDir "modules\$name.js"
    $remotePath = "/home/rodrigo/Linux-monitor/modules/$name.js"
    if (Test-Path $localPath) {
        Send-FileToServer $localPath $remotePath
    }
}

function Send-Lib {
    param([string]$name)
    $localPath = Join-Path $scriptDir "lib\$name.js"
    $remotePath = "/home/rodrigo/Linux-monitor/lib/$name.js"
    if (Test-Path $localPath) {
        Send-FileToServer $localPath $remotePath
    }
}

Write-Host "🚀 Linux-monitor Deploy - $server" -ForegroundColor Cyan
Write-Host "=====================================" -ForegroundColor Cyan

# 1. Criar/remover diretório
Write-Host "`n📁 Creating directory..." -ForegroundColor Yellow
Invoke-SSH "mkdir -p ~/Linux-monitor/modules ~/Linux-monitor/lib"

# 2. Enviar arquivos do projeto (apenas código fonte, sem node_modules)
Write-Host "`n📦 Uploading project files..." -ForegroundColor Yellow

Send-FileToServer (Join-Path $scriptDir "server.js") "/home/rodrigo/Linux-monitor/server.js"
Send-FileToServer (Join-Path $scriptDir "ws-ssh.js") "/home/rodrigo/Linux-monitor/ws-ssh.js"
Send-FileToServer (Join-Path $scriptDir "package.json") "/home/rodrigo/Linux-monitor/package.json"
Send-FileToServer (Join-Path $scriptDir "ecosystem.config.js") "/home/rodrigo/Linux-monitor/ecosystem.config.js"
Send-FileToServer (Join-Path $scriptDir "install.sh") "/home/rodrigo/Linux-monitor/install.sh"
Send-FileToServer (Join-Path $scriptDir "backup-schedule.json") "/home/rodrigo/Linux-monitor/backup-schedule.json"

# Enviar módulo por módulo
Write-Host "`n📦 Uploading modules..." -ForegroundColor Yellow
@("status", "system", "memory", "disk", "apps", "backup", "remote-access") | ForEach-Object {
    Send-Module $_
}

# Enviar lib
Write-Host "`n📦 Uploading libs..." -ForegroundColor Yellow
Send-Lib "exec"
Send-Lib "helpers"

# Enviar public files
$publicFiles = @("index.html", "app.js", "style.css")
$publicDir = Join-Path $scriptDir "public"
Write-Host "`n📦 Uploading public files..." -ForegroundColor Yellow
if (Test-Path $publicDir) {
    Get-ChildItem $publicDir -File | ForEach-Object {
        $remotePath = "/home/rodrigo/Linux-monitor/public/$($_.Name)"
        Send-FileToServer $_.FullName $remotePath
    }
}

# 3. Instalar dependências
Write-Host "`n📦 Installing dependencies..." -ForegroundColor Yellow
Invoke-SSH "cd ~/Linux-monitor && npm install --production 2>&1"

# 4. Reiniciar com PM2
Write-Host "`n🔄 Restarting with PM2..." -ForegroundColor Yellow
Invoke-SSH "cd ~/Linux-monitor && pm2 restart linux-monitor 2>&1 || pm2 start ecosystem.config.js 2>&1"
Invoke-SSH "cd ~/Linux-monitor && pm2 save 2>&1"

# 5. Verificar
Write-Host "`n✅ Checking service status..." -ForegroundColor Yellow
Invoke-SSH "cd ~/Linux-monitor && pm2 status linux-monitor"

# 6. Testar endpoint
Write-Host "`n🧪 Testing endpoint..." -ForegroundColor Yellow
Invoke-SSH "curl -s http://localhost:3032/api/status | head -c 200"

Write-Host "`n=====================================" -ForegroundColor Cyan
Write-Host "✅ Deploy completed!" -ForegroundColor Green

# Cleanup
if (Test-Path $pwFile) { Remove-Item $pwFile -Force }

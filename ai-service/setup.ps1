[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
$project = Split-Path -Parent $PSScriptRoot
$models = Join-Path $PSScriptRoot 'models'
$downloader = Join-Path $PSScriptRoot 'scripts/download_models.py'
$setupEnv = Join-Path $PSScriptRoot '.setup-venv'
$setupPython = Join-Path $setupEnv 'Scripts/python.exe'
$modelName = 'shopee-review-qwen'
$originalOllamaHost = $env:OLLAMA_HOST

function Invoke-Checked {
    param([string]$Failure, [string]$Executable, [string[]]$Arguments)
    & $Executable @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "$Failure (mã thoát $LASTEXITCODE)"
    }
}

function Import-Chatbot {
    param([string]$Directory)
    Push-Location -LiteralPath $Directory
    try {
        Invoke-Checked 'Ollama không import được chatbot' $ollama @('create', $modelName, '-f', 'Chat.Modelfile')
    } finally {
        Pop-Location
    }
}

function Get-Chatbot {
    $tags = Invoke-RestMethod "$ollamaUrl/api/tags" -TimeoutSec 10
    if ($tags.models | Where-Object { $_.name -in @($modelName, "${modelName}:latest") }) {
        Invoke-RestMethod "$ollamaUrl/api/show" -Method Post -TimeoutSec 15 -ContentType 'application/json' -Body $showBody
    }
}

function Test-ChatTemplate {
    param($Model)
    return ($Model.template -like '*<|im_start|>*' -and $Model.template -like '*<|im_end|>*')
}

try {
    $python = $null
    $pythonArgs = @()
    foreach ($name in @('py', 'python', 'python3')) {
        $command = Get-Command $name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if (!$command) { continue }
        $prefix = @()
        if ($name -eq 'py') { $prefix = @('-3') }
        & $command.Source @prefix -c 'import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)' 2>$null
        if ($LASTEXITCODE -eq 0) {
            $python = $command.Source
            $pythonArgs = $prefix
            break
        }
    }
    if (!$python) { throw 'Cần Python 3.11 trở lên. Cài Python rồi mở lại PowerShell để cập nhật PATH.' }

    $ollamaCommand = Get-Command ollama -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (!$ollamaCommand) { throw 'Thiếu Ollama. Cài Ollama for Windows và mở lại PowerShell.' }
    $ollama = $ollamaCommand.Source

    if (!(Test-Path -LiteralPath (Join-Path $project '.env') -PathType Leaf)) {
        throw 'Thiếu .env ở thư mục gốc. Sao chép .env.example và điền cấu hình theo README.'
    }
    $docker = (Get-Command docker -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
    Push-Location -LiteralPath $project
    try {
        $config = & $docker compose config --format json
        if ($LASTEXITCODE -ne 0) { throw 'Docker Compose không đọc được cấu hình. Kiểm tra .env.' }
        $ai = ($config | Out-String | ConvertFrom-Json).services.'ai-service'.environment
        Invoke-Checked 'Docker Desktop chưa chạy hoặc không truy cập được Docker Engine' $docker @('info', '--format', '{{.ServerVersion}}')
    } finally {
        Pop-Location
    }
    if ($ai.ASPECT_MODEL -ne 'transformer' -or $ai.RELEVANCE_SUGGESTIONS -ne '1' -or $ai.CHAT_OLLAMA_MODEL -ne $modelName) {
        throw 'Sửa .env hoặc biến môi trường để dùng ASPECT_MODEL=transformer, RELEVANCE_SUGGESTIONS=1 và CHAT_OLLAMA_MODEL=shopee-review-qwen.'
    }
    $dockerOllama = [uri]$ai.CHAT_OLLAMA_URL
    if (!$dockerOllama.IsAbsoluteUri -or $dockerOllama.Scheme -ne 'http' -or
        $dockerOllama.Host -ne 'host.docker.internal' -or $dockerOllama.AbsolutePath -ne '/') {
        throw 'CHAT_OLLAMA_URL phải trỏ tới Ollama trên host Windows, ví dụ http://host.docker.internal:11434.'
    }
    $ollamaUrl = "http://127.0.0.1:$($dockerOllama.Port)"
    $env:OLLAMA_HOST = $ollamaUrl
    try {
        Invoke-RestMethod "$ollamaUrl/api/version" -TimeoutSec 5 | Out-Null
    } catch {
        throw "Không kết nối được Ollama tại $ollamaUrl. Mở Ollama hoặc chạy ollama serve trong terminal khác."
    }

    if (Test-Path -LiteralPath $setupPython -PathType Leaf) {
        $python = $setupPython
        $pythonArgs = @()
    }
    & $python @pythonArgs $downloader
    $downloadExit = $LASTEXITCODE
    if ($downloadExit -eq 3) {
        if (!(Test-Path -LiteralPath $setupPython -PathType Leaf)) {
            Invoke-Checked 'Không tạo được môi trường Python tải model' $python ($pythonArgs + @('-m', 'venv', $setupEnv))
        }
        Invoke-Checked 'Không cài được huggingface_hub' $setupPython @('-m', 'pip', 'install', 'huggingface_hub>=1.0,<2')
        Invoke-Checked 'Không tải hoặc xác minh được model' $setupPython @($downloader)
    } elseif ($downloadExit -ne 0) {
        throw "Không tải hoặc xác minh được model (mã thoát $downloadExit)."
    }

    $ggufName = 'chat-qwen25-q4.gguf'
    $modelFile = Join-Path $models 'Chat.Modelfile'
    if (!(Test-Path -LiteralPath (Join-Path $models $ggufName) -PathType Leaf) -or
        !(Test-Path -LiteralPath $modelFile -PathType Leaf)) {
        throw 'Thiếu GGUF hoặc Chat.Modelfile sau khi tải.'
    }
    $manifest = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'scripts/models.lock.json') -Raw | ConvertFrom-Json
    $ggufDigest = $manifest[0].files.$ggufName.sha256
    $showBody = @{ model = $modelName } | ConvertTo-Json -Compress
    $blobPattern = "(?m)^FROM\s+[^\r\n]*sha256[-:]${ggufDigest}[`"']?\s*$"
    $installed = Get-Chatbot
    if ($installed.modelfile -match $blobPattern -and (Test-ChatTemplate $installed)) {
        Write-Host "Ollama đã có đúng GGUF và template Qwen cho $modelName."
    } else {
        Import-Chatbot $models
        $installed = Get-Chatbot
        if ($installed.modelfile -match $blobPattern -and !(Test-ChatTemplate $installed)) {
            # Some Ollama versions cannot infer ChatML from the GGUF metadata.
            $chatDir = Join-Path $models '.ollama'
            New-Item -ItemType Directory -Path $chatDir -Force | Out-Null
            $chatTemplate = @'
FROM ../chat-qwen25-q4.gguf
TEMPLATE """{{ range .Messages }}<|im_start|>{{ .Role }}
{{ .Content }}<|im_end|>
{{ end }}<|im_start|>assistant
"""
PARAMETER stop "<|im_start|>"
PARAMETER stop "<|im_end|>"
'@
            Set-Content -LiteralPath (Join-Path $chatDir 'Chat.Modelfile') -Value $chatTemplate -Encoding ascii
            Import-Chatbot $chatDir
            $installed = Get-Chatbot
        }
        if ($installed.modelfile -notmatch $blobPattern -or !(Test-ChatTemplate $installed)) {
            throw "Ollama chưa nhận đúng GGUF hoặc template Qwen cho $modelName."
        }
    }

    $smoke = @{
        model = $modelName
        messages = @(@{ role = 'user'; content = 'Reply with OK.' })
        stream = $false
        keep_alive = 0
        options = @{ num_predict = 12; num_ctx = 1024 }
    } | ConvertTo-Json -Depth 5 -Compress
    try {
        $reply = Invoke-RestMethod "$ollamaUrl/api/chat" -Method Post -TimeoutSec 120 -ContentType 'application/json' -Body $smoke
    } catch {
        throw "Ollama không chạy được bài kiểm tra chatbot. $($_.Exception.Message)"
    }
    if (!$reply.done -or [string]::IsNullOrWhiteSpace($reply.message.content)) {
        throw 'Ollama không sinh được nội dung trong bài kiểm tra chatbot.'
    }
    Write-Host 'Model đã sẵn sàng. Tại thư mục gốc, chạy docker compose up -d --build.'
} catch {
    [Console]::Error.WriteLine("Cài đặt AI thất bại. $($_.Exception.Message)")
    exit 1
} finally {
    $env:OLLAMA_HOST = $originalOllamaHost
}

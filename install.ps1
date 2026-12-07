# svs-video 一鍵安裝（Windows）：winget → Node.js / FFmpeg → HyperFrames + 渲染用 Chrome → 專案套件。
# 已經裝好的項目會自動跳過，可以重複執行。通常直接雙擊 install.cmd 就好。
#
#   powershell -ExecutionPolicy Bypass -File install.ps1              安裝缺少的項目
#   powershell -ExecutionPolicy Bypass -File install.ps1 -Yes         全部用預設答案，不發問
#   powershell -ExecutionPolicy Bypass -File install.ps1 -Check       只檢查環境，不安裝
#   powershell -ExecutionPolicy Bypass -File install.ps1 -Link        安裝完設定全域指令 svs-video（npm link）
#   powershell -ExecutionPolicy Bypass -File install.ps1 -LocalHyperframes
#                                                                      HyperFrames 裝在專案資料夾內（.tools\）
param(
  [switch]$Yes,
  [switch]$Check,
  [switch]$Link,
  [switch]$NoLink,
  [switch]$LocalHyperframes
)

$ErrorActionPreference = "Continue"  # npm / winget write progress to stderr; check $LASTEXITCODE instead
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
$Dir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Dir

$NodeMin = 22
$HfMin = [version]"0.8.0"
$Tools = Join-Path $Dir ".tools"

function Step($t) { Write-Host ""; Write-Host "==> $t" -ForegroundColor Cyan }
function Ok($t) { Write-Host "  √ $t" -ForegroundColor Green }
function Warn($t) { Write-Host "  ! $t" -ForegroundColor Yellow }
function Bad($t) { Write-Host "  × $t" -ForegroundColor Red }
function Die($t) { Write-Host ""; Write-Host "安裝中止：$t" -ForegroundColor Red; exit 1 }
function Has($c) { [bool](Get-Command $c -ErrorAction SilentlyContinue) }
function Ask($q, $def) {
  if ($Yes) { return $def -eq "y" }
  $hint = if ($def -eq "y") { "[Y/n]" } else { "[y/N]" }
  $a = Read-Host "  $q $hint"
  if (-not $a) { $a = $def }
  return $a -match "^[Yy]"
}
# 讓這個視窗看得到剛裝好的程式（winget 會改系統 PATH，但目前的視窗不會自動更新）
function Refresh-Path {
  $m = [Environment]::GetEnvironmentVariable("Path", "Machine")
  $u = [Environment]::GetEnvironmentVariable("Path", "User")
  $env:Path = "$m;$u"
}

function Node-Major {
  if (-not (Has node)) { return 0 }
  try { return [int](& node -p "process.versions.node.split('.')[0]") } catch { return 0 }
}

# 找 hyperframes 的 JS 入口（Windows 上直接用 node 執行，不經過 .cmd）
function Hf-Js {
  $dirs = @((Join-Path $Tools "node_modules"))
  if ($env:APPDATA) { $dirs += (Join-Path $env:APPDATA "npm\node_modules") }
  foreach ($p in ($env:Path -split ";")) { if ($p) { $dirs += (Join-Path $p "node_modules") } }
  foreach ($d in $dirs) {
    $pkg = Join-Path $d "hyperframes\package.json"
    if (Test-Path $pkg) {
      try {
        $j = Get-Content $pkg -Raw -Encoding UTF8 | ConvertFrom-Json
        $rel = if ($j.bin -is [string]) { $j.bin } else { $j.bin.hyperframes }
        $js = Join-Path (Join-Path $d "hyperframes") $rel
        if (Test-Path $js) { return $js }
      } catch {}
    }
  }
  return $null
}
function Hf-Version {
  $js = Hf-Js
  if (-not $js) { return $null }
  try {
    $out = (& node $js --version 2>$null | Out-String)
    if ($out -match "(\d+\.\d+\.\d+)") { return [version]$Matches[1] }
  } catch {}
  return $null
}

function Report {
  $script:Missing = @()
  Step "檢查環境"
  if (Has winget) { Ok "winget" } else { Warn "沒有 winget（Node.js、FFmpeg 需要手動安裝）" }
  $nm = Node-Major
  if ($nm -ge $NodeMin) { Ok "Node.js $(& node -v)" }
  elseif ($nm -gt 0) { Bad "Node.js $(& node -v) 太舊（需要 v$NodeMin 以上）"; $script:Missing += "node" }
  else { Bad "Node.js 未安裝"; $script:Missing += "node" }
  if ((Has ffmpeg) -and (Has ffprobe)) {
    $v = ((& ffmpeg -version | Select-Object -First 1) -split " ")[2]
    Ok "FFmpeg $v"
  } else { Bad "FFmpeg / FFprobe 未安裝"; $script:Missing += "ffmpeg" }
  $hv = Hf-Version
  if ($hv -and $hv -ge $HfMin) { Ok "HyperFrames $hv（$(Hf-Js)）" }
  elseif ($hv) { Bad "HyperFrames $hv 太舊（需要 $HfMin 以上）"; $script:Missing += "hyperframes" }
  else { Bad "HyperFrames 未安裝"; $script:Missing += "hyperframes" }
  if (Test-Path (Join-Path $Dir "node_modules\yaml")) { Ok "專案套件已安裝" } else { Bad "專案套件未安裝（npm install）"; $script:Missing += "deps" }
}

Report
if ($Check) {
  Write-Host ""
  if ($Missing.Count -eq 0) { Write-Host "環境都準備好了。（渲染用 Chrome 會在安裝時確認）" -ForegroundColor Green }
  else { Write-Host "缺少：$($Missing -join ', ')。雙擊 install.cmd 會自動安裝。" -ForegroundColor Yellow }
  exit 0
}

function Winget-Install($id, $name) {
  if (-not (Has winget)) {
    Die "找不到 winget。請自行安裝 $name（Node.js：https://nodejs.org ，FFmpeg：https://www.gyan.dev/ffmpeg/builds/ ），再重新執行 install.cmd"
  }
  Write-Host "  用 winget 安裝 $name（$id）"
  & winget install --id $id -e --source winget --accept-package-agreements --accept-source-agreements
  if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne -1978335189) { Die "winget 安裝 $name 失敗（代碼 $LASTEXITCODE）。" }
  Refresh-Path
}

# ---------- 1. Node.js ----------
if ((Node-Major) -lt $NodeMin) {
  Step "安裝 Node.js"
  if (-not (Ask "用 winget 安裝 Node.js LTS？" "y")) { Die "需要 Node.js $NodeMin 以上：https://nodejs.org" }
  if (Has node) { & winget upgrade --id OpenJS.NodeJS.LTS -e --source winget --accept-package-agreements --accept-source-agreements | Out-Null; Refresh-Path }
  if ((Node-Major) -lt $NodeMin) { Winget-Install "OpenJS.NodeJS.LTS" "Node.js" }
  if ((Node-Major) -lt $NodeMin) { Die "裝好了新版 Node.js，但仍先找到舊版：$((Get-Command node).Source)（$(& node -v)）。請移除舊版後重跑。" }
  Ok "Node.js $(& node -v)"
}

# ---------- 2. FFmpeg ----------
if (-not ((Has ffmpeg) -and (Has ffprobe))) {
  Step "安裝 FFmpeg"
  if (-not (Ask "用 winget 安裝 FFmpeg？" "y")) { Die "需要 FFmpeg：https://www.gyan.dev/ffmpeg/builds/" }
  Winget-Install "Gyan.FFmpeg" "FFmpeg"
  if (-not ((Has ffmpeg) -and (Has ffprobe))) { Die "裝完仍找不到 ffmpeg。請關掉視窗重新打開 install.cmd 再試一次。" }
  Ok "FFmpeg 已安裝"
}

# ---------- 3. HyperFrames ----------
function Install-HfLocal {
  Write-Host "  安裝到專案資料夾內：$Tools"
  & npm install -g --prefix $Tools hyperframes@latest
  if ($LASTEXITCODE -ne 0) { Die "HyperFrames 安裝失敗。" }
}
$hv = Hf-Version
$needLocal = $LocalHyperframes -and -not (Test-Path (Join-Path $Tools "node_modules\hyperframes"))
if (-not $hv -or $hv -lt $HfMin -or $needLocal) {
  Step "安裝 HyperFrames CLI"
  if ($LocalHyperframes) { Install-HfLocal }
  else {
    & npm install -g hyperframes@latest
    if ($LASTEXITCODE -ne 0) { Warn "全域安裝失敗，改裝在專案資料夾內。"; Install-HfLocal }
  }
  Refresh-Path
  $hv = Hf-Version
  if (-not $hv) { Die "裝完仍找不到可用的 hyperframes。" }
  Ok "HyperFrames $hv"
}
$HfJs = Hf-Js

Step "確認渲染用 Chrome（第一次會下載，約 150 MB）"
& node $HfJs browser ensure
if ($LASTEXITCODE -ne 0) { Die "下載渲染用 Chrome 失敗，請確認網路後重跑。" }
Ok "Chrome 已就緒"

# ---------- 4. 專案套件 ----------
Step "安裝專案套件"
if (Test-Path (Join-Path $Dir "package-lock.json")) { & npm ci --no-audit --no-fund } else { & npm install --no-audit --no-fund }
if ($LASTEXITCODE -ne 0) { Die "npm 安裝專案套件失敗。" }
Ok "專案套件安裝完成"

# ---------- 5. 全域指令（選用） ----------
$doLink = $Link
if (-not $Link -and -not $NoLink) { $doLink = Ask "要設定全域指令 svs-video（在任何資料夾都能直接打 svs-video）？" "n" }
if ($doLink) {
  Step "設定全域指令 svs-video"
  & npm link --no-audit --no-fund | Out-Null
  if ($LASTEXITCODE -eq 0) { Ok "之後可以直接用：svs-video song.ustx --render" } else { Warn "npm link 失敗，略過。可改用：node `"$Dir\bin\svs-video.mjs`"" }
}

# ---------- 6. 最後檢查 ----------
Step "最後檢查"
& node (Join-Path $Dir "bin\svs-video.mjs") --help | Out-Null
if ($LASTEXITCODE -ne 0) { Die "svs-video 無法執行：node bin\svs-video.mjs --help" }
Ok "svs-video 可以執行"
Report
if ($Missing.Count -gt 0) { Die "仍缺少：$($Missing -join ', ')" }
Ok "所有相依項目都已就緒"

Write-Host ""
Write-Host "安裝完成！" -ForegroundColor Green
Write-Host ""
Write-Host "在 OpenUtau 匯出人聲 WAV 之後："
Write-Host "  • 用網頁介面：在檔案總管雙擊「啟動介面.cmd」"
Write-Host "  • 或用指令："
Write-Host "      cd `"$Dir`""
Write-Host "      node bin\svs-video.mjs `"C:\路徑\你的歌.ustx`" --render"
Write-Host ""
Write-Host "影片會輸出到 out\ 資料夾。詳細用法請看 README.md。"

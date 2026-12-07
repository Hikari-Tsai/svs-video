#!/usr/bin/env bash
# svs-video 一鍵安裝：Homebrew → Node.js / FFmpeg → HyperFrames + 渲染用 Chrome → 專案套件。
# 已經裝好的項目會自動跳過，可以重複執行。
#
#   ./install.sh            安裝缺少的項目（遇到要不要裝 Homebrew / 設全域指令時會問）
#   ./install.sh -y         全部用預設答案，不發問
#   ./install.sh --check    只檢查環境，不安裝任何東西
#   ./install.sh --link     安裝完順便設定全域指令 svs-video（npm link）
#   ./install.sh --local-hyperframes
#                           HyperFrames 裝在專案資料夾內（.tools/），不用全域安裝
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$DIR"

NODE_MIN=22
HF_MIN_MAJOR=0
HF_MIN_MINOR=8
LOCAL_HF_PREFIX="$DIR/.tools"

YES=0
CHECK=0
LINK=""
LOCAL_HF=0
for a in "$@"; do
  case "$a" in
    -y | --yes) YES=1 ;;
    --check) CHECK=1 ;;
    --link) LINK=1 ;;
    --no-link) LINK=0 ;;
    --local-hyperframes) LOCAL_HF=1 ;;
    -h | --help)
      sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "不認得的參數：$a（用 --help 看說明）" >&2
      exit 2
      ;;
  esac
done

# ---------- 輸出樣式 ----------
if [ -t 1 ]; then
  B=$'\033[1m' G=$'\033[32m' Y=$'\033[33m' R=$'\033[31m' C=$'\033[36m' N=$'\033[0m'
else
  B="" G="" Y="" R="" C="" N=""
fi
step() { printf '\n%s==> %s%s\n' "$B$C" "$1" "$N"; }
ok() { printf '  %s✓%s %s\n' "$G" "$N" "$1"; }
warn() { printf '  %s!%s %s\n' "$Y" "$N" "$1"; }
bad() { printf '  %s✗%s %s\n' "$R" "$N" "$1"; }
die() {
  printf '\n%s安裝中止：%s%s\n' "$R" "$1" "$N" >&2
  exit 1
}
has() { command -v "$1" >/dev/null 2>&1; }

# ask "問題" y|n → 回傳 0 = 是
ask() {
  local q="$1" def="$2" hint ans
  [ "$def" = y ] && hint="[Y/n]" || hint="[y/N]"
  if [ "$YES" = 1 ] || [ ! -t 0 ]; then
    [ "$def" = y ]
    return
  fi
  read -r -p "  $q $hint " ans || ans=""
  ans="${ans:-$def}"
  case "$ans" in [Yy]*) return 0 ;; *) return 1 ;; esac
}

OS="$(uname -s)"
MISSING=()

# ---------- 偵測 ----------
node_major() { node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0; }

# 找 hyperframes：專案內 .tools 優先，其次 PATH
hf_bin() {
  if [ -x "$LOCAL_HF_PREFIX/bin/hyperframes" ]; then
    echo "$LOCAL_HF_PREFIX/bin/hyperframes"
  elif has hyperframes; then
    command -v hyperframes
  fi
}
hf_ok() {
  local bin v maj min
  bin="$(hf_bin)"
  [ -n "$bin" ] || return 1
  v="$("$bin" --version 2>/dev/null | grep -Eo '[0-9]+\.[0-9]+\.[0-9]+' | head -1)"
  [ -n "$v" ] || return 1
  maj="${v%%.*}"
  min="${v#*.}"
  min="${min%%.*}"
  [ "$maj" -gt "$HF_MIN_MAJOR" ] || { [ "$maj" -eq "$HF_MIN_MAJOR" ] && [ "$min" -ge "$HF_MIN_MINOR" ]; }
}

load_brew_env() {
  local b
  for b in /opt/homebrew/bin/brew /usr/local/bin/brew /home/linuxbrew/.linuxbrew/bin/brew; do
    if [ -x "$b" ]; then
      eval "$("$b" shellenv)"
      return 0
    fi
  done
  return 1
}

# 讓這次執行看得到 Homebrew（剛裝好、或 shell 設定還沒載入時）
has brew || load_brew_env || true

report() {
  step "檢查環境"
  if [ "$OS" = Darwin ]; then
    if has brew; then ok "Homebrew $(brew --version | head -1 | awk '{print $2}')"; else bad "Homebrew 未安裝"; MISSING+=(brew); fi
  fi
  if has node && [ "$(node_major)" -ge "$NODE_MIN" ]; then
    ok "Node.js $(node -v)"
  elif has node; then
    bad "Node.js $(node -v) 太舊（需要 v$NODE_MIN 以上）"
    MISSING+=(node)
  else
    bad "Node.js 未安裝"
    MISSING+=(node)
  fi
  if has ffmpeg && has ffprobe; then
    ok "FFmpeg $(ffmpeg -version | head -1 | awk '{print $3}')"
  else
    bad "FFmpeg / FFprobe 未安裝"
    MISSING+=(ffmpeg)
  fi
  if hf_ok; then
    ok "HyperFrames $("$(hf_bin)" --version 2>/dev/null | head -1)（$(hf_bin)）"
  elif [ -n "$(hf_bin)" ]; then
    bad "HyperFrames 版本太舊（需要 $HF_MIN_MAJOR.$HF_MIN_MINOR 以上）"
    MISSING+=(hyperframes)
  else
    bad "HyperFrames 未安裝"
    MISSING+=(hyperframes)
  fi
  if [ -d node_modules/yaml ]; then ok "專案套件已安裝"; else bad "專案套件未安裝（npm install）"; MISSING+=(deps); fi
}

report

if [ "$CHECK" = 1 ]; then
  echo
  if [ "${#MISSING[@]}" -eq 0 ]; then
    printf '%s環境都準備好了。%s（渲染用 Chrome 會在安裝時確認）\n' "$G" "$N"
  else
    printf '%s缺少：%s%s。執行 ./install.sh 會自動安裝。\n' "$Y" "${MISSING[*]}" "$N"
  fi
  exit 0
fi

# ---------- 1. Homebrew（macOS） ----------
if [ "$OS" = Darwin ] && ! has brew; then
  step "安裝 Homebrew"
  echo "  Node.js 和 FFmpeg 會透過 Homebrew 安裝。安裝過程會要你輸入 Mac 的登入密碼。"
  ask "現在安裝 Homebrew？" y || die "需要 Homebrew。可以自行安裝：https://brew.sh ，再重新執行 ./install.sh"
  /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)" ||
    die "Homebrew 安裝失敗，請看上面的錯誤訊息。"
  load_brew_env || die "找不到剛裝好的 Homebrew。"
  # 讓之後開的終端機也找得到 brew
  PROFILE="$HOME/.zprofile"
  [ "${SHELL##*/}" = bash ] && PROFILE="$HOME/.bash_profile"
  BREW_BIN="$(command -v brew)"
  if ! grep -qs "brew shellenv" "$PROFILE"; then
    printf '\neval "$(%s shellenv)"\n' "$BREW_BIN" >>"$PROFILE"
    ok "已在 $PROFILE 加入 Homebrew 路徑設定"
  fi
  ok "Homebrew 安裝完成"
fi

# ---------- 2. Node.js、FFmpeg ----------
pkg_install() { # pkg_install <brew 名稱> <apt 名稱> <說明>
  if has brew; then
    brew install "$1" || die "brew install $1 失敗。"
  elif [ "$OS" = Linux ] && has apt-get; then
    echo "  使用 apt 安裝 $3（需要 sudo 密碼）"
    sudo apt-get update -y && sudo apt-get install -y "$2" || die "apt 安裝 $3 失敗。"
  else
    die "請自行安裝 $3，再重新執行 ./install.sh"
  fi
}

if ! has node || [ "$(node_major)" -lt "$NODE_MIN" ]; then
  step "安裝 Node.js"
  if [ "$OS" = Linux ] && ! has brew; then
    die "Linux 請依 https://nodejs.org/en/download 安裝 Node.js $NODE_MIN 以上（例如用 nvm），再重新執行 ./install.sh"
  fi
  if has node && brew list node >/dev/null 2>&1; then brew upgrade node || true; else pkg_install node nodejs Node.js; fi
  hash -r
  if [ "$(node_major)" -lt "$NODE_MIN" ]; then
    die "裝好了新版 Node.js，但終端機仍先找到舊版：$(command -v node)（$(node -v)）。請移除舊版或調整 PATH 後重跑。"
  fi
  ok "Node.js $(node -v)"
fi

if ! has ffmpeg || ! has ffprobe; then
  step "安裝 FFmpeg"
  pkg_install ffmpeg ffmpeg FFmpeg
  hash -r
  ok "FFmpeg $(ffmpeg -version | head -1 | awk '{print $3}')"
fi

# ---------- 3. HyperFrames ----------
npm_global_writable() {
  local p
  p="$(npm prefix -g 2>/dev/null)" || return 1
  [ -w "$p" ] && { [ ! -d "$p/lib/node_modules" ] || [ -w "$p/lib/node_modules" ]; }
}

install_hf_local() {
  echo "  安裝到專案資料夾內：$LOCAL_HF_PREFIX"
  npm install -g --prefix "$LOCAL_HF_PREFIX" hyperframes@latest || die "HyperFrames 安裝失敗。"
}

if ! hf_ok || { [ "$LOCAL_HF" = 1 ] && [ ! -x "$LOCAL_HF_PREFIX/bin/hyperframes" ]; }; then
  step "安裝 HyperFrames CLI"
  if [ "$LOCAL_HF" = 1 ]; then
    install_hf_local
  elif npm_global_writable; then
    npm install -g hyperframes@latest || die "npm install -g hyperframes 失敗。"
  else
    warn "全域 npm 資料夾（$(npm prefix -g)）沒有寫入權限，改裝在專案資料夾內。"
    install_hf_local
  fi
  hash -r
  hf_ok || die "裝完仍找不到可用的 hyperframes。"
  ok "HyperFrames $("$(hf_bin)" --version | head -1)"
fi
HF="$(hf_bin)"

step "確認渲染用 Chrome（第一次會下載，約 150 MB）"
"$HF" browser ensure || die "下載渲染用 Chrome 失敗，請確認網路後重跑。"
ok "Chrome 已就緒"

# ---------- 4. 專案套件 ----------
step "安裝專案套件"
if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi
ok "專案套件安裝完成"

# ---------- 5. 全域指令（選用） ----------
if [ -z "$LINK" ]; then
  if ask "要設定全域指令 svs-video（在任何資料夾都能直接打 svs-video）？" n; then LINK=1; else LINK=0; fi
fi
if [ "$LINK" = 1 ]; then
  step "設定全域指令 svs-video"
  if npm_global_writable; then
    npm link --no-audit --no-fund >/dev/null && ok "之後可以直接用：svs-video song.ustx --render"
  else
    warn "全域 npm 資料夾沒有寫入權限，略過。可改用：node \"$DIR/bin/svs-video.mjs\""
  fi
fi

# ---------- 6. 最後檢查 ----------
step "最後檢查"
node bin/svs-video.mjs --help >/dev/null 2>&1 && ok "svs-video 可以執行" || die "svs-video 無法執行：node bin/svs-video.mjs --help"
MISSING=()
report >/dev/null
[ "${#MISSING[@]}" -eq 0 ] || die "仍缺少：${MISSING[*]}"
ok "所有相依項目都已就緒"

cat <<EOF

${G}${B}安裝完成！${N}

在 OpenUtau 匯出人聲 WAV 之後：

  • 用網頁介面：在 Finder 雙擊「啟動介面.command」
  • 或用指令：
      cd "$DIR"
      node bin/svs-video.mjs ~/路徑/你的歌.ustx --render

影片會輸出到 out/ 資料夾。詳細用法請看 README.md。
EOF

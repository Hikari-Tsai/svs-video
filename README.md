<p align="center">
  <img src="assets/logo.svg" width="112" alt="svs-video logo" />
</p>

<h1 align="center">svs-video</h1>

<p align="center">OpenUtau 專案 → 鋼琴捲簾 + 唱法曲線 + 卡拉 OK 歌詞影片</p>

<p align="center">
  <img src="assets/demo.gif" width="720" alt="svs-video 輸出畫面：滿版鋼琴捲簾、F0 唱法曲線、和聲音符與卡拉 OK 歌詞" />
  <br />
  <sub>示範曲是為這個專案寫的原創旋律與歌詞，專案檔在 <a href="examples/demo/demo.ustx"><code>examples/demo/demo.ustx</code></a>，可以直接拿來試。</sub>
</p>

把 OpenUtau 專案（`.ustx`）和匯出的音訊，自動做成 **鋼琴捲簾 + 唱法曲線 + 卡拉 OK 歌詞** 的影片。可輸出橫式 16:9、直式 9:16，或兩種一起做。

不用開剪輯軟體：一行指令就會讀專案、混音、排歌詞、畫畫面，最後輸出 MP4。

---

## 目錄

1. [功能](#功能)
2. [系統需求](#系統需求)
3. [安裝](#安裝)
4. [在 OpenUtau 準備檔案](#在-openutau-準備檔案)
5. [網頁介面（推薦）](#網頁介面推薦)
6. [做出第一支影片](#做出第一支影片)
7. [預覽與微調](#預覽與微調)
8. [常用情境](#常用情境)
9. [修改歌詞（假名換漢字、調整分行）](#修改歌詞假名換漢字調整分行)
10. [參數總覽](#參數總覽)
11. [運作方式](#運作方式)
12. [疑難排解](#疑難排解)
13. [檔案結構](#檔案結構)

---

## 功能

| 元素 | 說明 |
| --- | --- |
| 鋼琴捲簾 | 直接讀 .ustx 的音符、音高和曲速變化（包含中途變速）。音符流過播放線，捲簾滿版鋪滿整個畫面，攝影機讓正在唱的旋律留在標題和歌詞之間。唱到的音符會發光。和聲軌用主唱的同色系、刷淡顯示，畫在主唱音符下面。 |
| 歌詞底墊 | 歌詞後面有一條霧化（模糊）加主題色的底墊，壓住後面的音符；沒有歌詞的間奏會自動淡出。標題和進度條下面也有淡淡的漸層。 |
| 鏡頭跟隨 | 每個半音的高度固定，鏡頭跟著旋律上下平滑移動，正在唱的音符保持在畫面內。 |
| 唱法曲線（F0 / top-line） | 實際唱出的音高線，看得到滑音、轉音、顫音。只畫在播放線左側，像是游標光點一路畫出來的；前方的音符只顯示方塊。優先分析人聲 WAV，沒有的話改用 .ustx 的音高線。和聲軌也有自己的音高線，比較細、比較淡。 |
| 游標光點 | 沿著唱法曲線移動；兩個音符之間會直線滑向下一個音，預設滑行時間過了 70% 就到位、在新音高上等音符開始（可調），不會到了才跳過去。和聲有第二個比較小、比較淡的游標，只在和聲唱的段落出現。播放線會隨節拍脈動。 |
| 卡拉 OK 歌詞 | 逐字填色，時間點精準到每個音符。目前句和下一句交替顯示，自動分行。也可以整個關掉（`--no-lyrics`，或網頁介面取消「顯示歌詞字幕」），捲簾會往下多用歌詞的空間。 |
| 背景 | 動態光暈加漂浮粒子；也可以用自己的圖，會自動模糊並緩慢推近。 |
| 立繪 | 放一張角色圖（建議去背 PNG），可以放在音符和背景之間，或最前面蓋過音符和歌詞。網頁介面裡直接用滑鼠拖曳移動、拉角落或滾輪縮放（維持長寬比），橫式和直式分開設定。 |
| 介面 | 開場標題卡、歌名與聲庫資訊、進度條和時間。 |
| 人聲殘響 | 人聲自動加上 Hall 殘響（預設 20%，可調或關閉），伴奏不受影響。 |
| 分軌音量 | 主唱、和音、伴奏各自調整音量；和音預設 65%（比主唱少 35%）。 |
| 輸出 | 橫式 1920×1080、直式 1080×1920，30fps H.264 MP4。也能只剪一段做短影音。 |

支援日文（假名）、中文（漢字或拼音）、中日混合的專案。

---

## 系統需求

| 項目 | 版本 | 用途 |
| --- | --- | --- |
| 作業系統 | macOS（Apple Silicon 或 Intel）／ Windows 10、11 | 主要在 macOS + M1 Pro 開發與測試 |
| [Node.js](https://nodejs.org) | 22 以上 | 執行本工具（HyperFrames 需要 22 以上） |
| [FFmpeg](https://ffmpeg.org) | 6 以上（含 ffprobe） | 混音、分析音高、處理背景圖 |
| [HyperFrames CLI](https://hyperframes.heygen.com) | 0.8 以上 | 把畫面渲染成 MP4（會自己下載專用的 Chrome） |
| OpenUtau | 0.1.x | 製作 .ustx、匯出人聲 WAV |
| 網路 | 渲染時需要 | 下載動畫函式庫（GSAP）和字型 |

> **字型**：中文在 macOS 用內建的「蘋方」，Windows 用「微軟正黑體」（沒有的話用微軟雅黑），Linux 用 Noto Sans CJK。日文都用 Noto Sans JP。
>
> **Windows 支援**是新加入的：程式裡和平台有關的部分（選檔視窗、啟動 HyperFrames、路徑）都處理過了，但還沒有在實體 Windows 電腦上完整跑過。遇到問題歡迎開 issue。
>
> **Linux**：指令列可以用（安裝程式支援 apt），網頁介面的選檔視窗需要安裝 `zenity`。

---

## 安裝

下面先介紹 macOS，Windows 請看 [Windows](#windows)。

### macOS：一鍵安裝（推薦）

把這個資料夾放到你想放的位置（例如 `~/svs-video`），然後擇一：

- **在 Finder 雙擊 `install.command`**。如果出現「無法打開，因為無法驗證開發者」，改成按右鍵 →「打開」→「打開」。
- 或在終端機執行：

```bash
cd ~/svs-video
```

```bash
./install.sh
```

安裝程式會依序檢查、只補裝缺少的項目（已經裝好的會跳過，可以重複執行）：

| 步驟 | 內容 |
| --- | --- |
| 1 | Homebrew（沒有的話會先問你，安裝時要輸入 Mac 登入密碼） |
| 2 | Node.js 22 以上、FFmpeg（含 ffprobe） |
| 3 | HyperFrames CLI，以及渲染用的 Chrome（第一次約 150 MB） |
| 4 | 本專案的 npm 套件 |
| 5 | （選用）全域指令 `svs-video` |

看到「安裝完成！」就可以開始用了。全程大約 5–15 分鐘，主要看網路速度。

常用選項：

| 指令 | 用途 |
| --- | --- |
| `./install.sh --check` | 只檢查環境、列出缺什麼，不安裝任何東西 |
| `./install.sh -y` | 全部用預設答案，不發問 |
| `./install.sh --link` | 順便設定全域指令 `svs-video` |
| `./install.sh --local-hyperframes` | HyperFrames 裝在專案資料夾內（`.tools/`），不動全域 npm |

> 如果全域 npm 資料夾沒有寫入權限（例如 Node.js 是從官網安裝檔裝的），安裝程式會自動改用 `--local-hyperframes` 的方式，不需要 `sudo`。`svs-video` 會優先使用 `.tools/` 裡的 HyperFrames。

### macOS：手動安裝

不想用安裝程式，或想知道它做了什麼，可以照下面一步一步來。

#### 1. 安裝 Homebrew（已有可跳過）

```bash
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
```

#### 2. 安裝 Node.js 和 FFmpeg

```bash
brew install node ffmpeg
```

確認 `node --version` 顯示 v22 以上。

#### 3. 安裝 HyperFrames CLI 和渲染用 Chrome

```bash
npm install -g hyperframes
```

```bash
hyperframes browser ensure
```

可以用 `hyperframes doctor` 檢查：Node.js、FFmpeg、FFprobe、Chrome 這幾項打勾就可以用。Docker、TTS、BGM 是選用項目，沒有也沒關係。

#### 4. 安裝 svs-video 的套件

```bash
cd ~/svs-video
```

```bash
npm install
```

確認可以執行：

```bash
node bin/svs-video.mjs --help
```

#### 5.（選用）設定成全域指令

想在任何資料夾直接打 `svs-video`：

```bash
npm link
```

之後就可以用 `svs-video song.ustx --render` 代替 `node bin/svs-video.mjs song.ustx --render`。以下範例都用完整寫法。


### Windows

支援 Windows 10、11。

#### 一鍵安裝（推薦）

1. 在 GitHub 頁面按 **Code → Download ZIP**，解壓縮到你想放的位置（例如 `C:\Users\你的名字\svs-video`）。路徑可以有中文或空白。
2. 在檔案總管雙擊 **`install.cmd`**。
   - 如果出現「Windows 已保護您的電腦」，按「其他資訊」→「仍要執行」。
   - 也可以在解壓縮前，對 ZIP 檔按右鍵 →「內容」→ 勾選「解除封鎖」，之後就不會再跳出來。

安裝程式會依序檢查，只補裝缺少的項目（可以重複執行）：

| 步驟 | 內容 |
| --- | --- |
| 1 | Node.js LTS（用 Windows 內建的 `winget` 安裝，會先問你） |
| 2 | FFmpeg（含 ffprobe，用 `winget` 安裝 `Gyan.FFmpeg`） |
| 3 | HyperFrames CLI，以及渲染用的 Chrome（第一次約 150 MB） |
| 4 | 本專案的 npm 套件 |
| 5 | （選用）全域指令 `svs-video` |

看到「安裝完成！」就可以用了。安裝過程中如果跳出「使用者帳戶控制」視窗，請按「是」。

常用選項（在 PowerShell 裡、svs-video 資料夾內執行）：

| 指令 | 用途 |
| --- | --- |
| `powershell -ExecutionPolicy Bypass -File install.ps1 -Check` | 只檢查環境，不安裝 |
| `powershell -ExecutionPolicy Bypass -File install.ps1 -Yes` | 全部用預設答案，不發問 |
| `powershell -ExecutionPolicy Bypass -File install.ps1 -Link` | 順便設定全域指令 `svs-video` |
| `powershell -ExecutionPolicy Bypass -File install.ps1 -LocalHyperframes` | HyperFrames 裝在專案資料夾內（`.tools\`） |

> 找不到 `winget` 的話（較舊的 Windows 10），到 Microsoft Store 安裝或更新「應用程式安裝程式」（App Installer），或手動安裝 [Node.js](https://nodejs.org)（LTS 版）和 [FFmpeg](https://www.gyan.dev/ffmpeg/builds/)（要把 `bin` 資料夾加到 PATH），再重新執行 `install.cmd`。

#### 手動安裝

在 PowerShell 執行：

```powershell
winget install --id OpenJS.NodeJS.LTS -e
```

```powershell
winget install --id Gyan.FFmpeg -e
```

裝完**關掉 PowerShell 再開一個新的**，讓系統讀到新的 PATH，然後：

```powershell
npm install -g hyperframes
```

```powershell
hyperframes browser ensure
```

```powershell
cd C:\Users\你的名字\svs-video
```

```powershell
npm install
```

確認可以執行：

```powershell
node bin\svs-video.mjs --help
```

#### 在 Windows 上使用

- **網頁介面**：在檔案總管雙擊 **`啟動介面.cmd`**，瀏覽器會自動打開 `http://127.0.0.1:5178/`。關掉那個黑色視窗就會停止。「選擇檔案…」會跳出 Windows 的選檔視窗；如果沒看到，檢查一下工作列，它可能在瀏覽器後面。專案清單會自動找下載、桌面、文件、音樂資料夾（也包含 OneDrive 裡的桌面和文件）。
- **指令**：在 PowerShell 裡，路徑用反斜線，有空白就加引號，其他參數和 macOS 完全一樣：

```powershell
node bin\svs-video.mjs "C:\Users\你的名字\Downloads\我的歌\我的歌.ustx" --render
```

- 在 macOS 存檔的 `.ustx` 可以直接在 Windows 用，反過來也可以；專案裡伴奏的路徑兩種寫法都認得。

---

## 在 OpenUtau 準備檔案

本工具讀 .ustx 拿音符、歌詞和音高，讀 WAV 拿聲音。OpenUtau 裡需要做的事：

### 1. 存檔

確認 .ustx 已經存檔。程式讀的是存好的檔案，不是 OpenUtau 裡還沒存的狀態。

### 2. 匯出每一軌的 WAV（建議）

在 OpenUtau 選 **File → Export Wav Files**（中文介面是「檔案 → 匯出 → 匯出 Wav 檔案」）。會在專案旁邊產生：

```
my-song/
├── my-song.ustx
└── Export/
    ├── my-song_Track1.wav      ← 主唱（只有人聲）
    └── my-song_Track2.wav      ← 其他軌
```

程式會自動找到這些檔案。**單獨的人聲 WAV 很重要**，唱法曲線就是從它分析出來的。

### 3. 伴奏

- 伴奏已經以音訊軌（wave part）放在 OpenUtau 專案裡，而且檔案還在原位置：會自動混進去。
- 伴奏不在專案裡，或檔案搬過位置：用 `--add-audio 伴奏.mp3` 指定。會**自動對齊**：程式會找出歌曲在伴奏檔裡從第幾秒開始，不用自己量（見[伴奏自動對齊](#伴奏自動對齊)）。

### 也可以用 Mixdown

用 **Mixdown To Wav File** 存成 `Export/<專案名>.wav` 的話，程式會直接用這個檔案當聲音。

不過混音檔裡有伴奏，沒辦法分析人聲，唱法曲線會改用 .ustx 的音高線。

---

## 網頁介面（推薦）

不想打指令的話，用網頁介面操作：選專案、加伴奏、調畫面、改歌詞、預覽、輸出，全部用點的。

**啟動**：macOS 在 Finder 雙擊 **`啟動介面.command`**（第一次如果被擋，按右鍵 →「打開」）；Windows 在檔案總管雙擊 **`啟動介面.cmd`**。瀏覽器會自動打開 `http://127.0.0.1:5178/`。也可以在終端機（PowerShell）執行：

```bash
npm run ui
```

**使用流程**

1. **專案**：自動列出下載、桌面、文件、音樂資料夾裡的 `.ustx`，點一下就開啟；不在清單裡就按「選擇檔案…」，或把 `.ustx` 的完整路徑貼到搜尋框後按 Enter。
2. **聲音**：顯示找到的人聲 WAV。專案資料夾裡的伴奏會自動加入並**自動對齊**，旁邊顯示偏移秒數，可以直接改數字微調。也可以勾選和聲專案。**音量**區列出要混進去的每一軌（主唱／和音／伴奏），各有一條拉桿（0–150%，0 = 靜音）；和音預設 65%（比主唱少 35%），改過的軌旁邊有 ↺ 可以改回預設。**人聲殘響**用拉桿調整（0–100%），按「▶ 試聽」會只混音、不出畫面，重複播放右邊「預覽起點」那一段；播放中拉動殘響或音量拉桿，大約半秒後就換成新的混音，播放位置不變。第一次試聽要先把每個人聲算一次殘響（幾秒鐘，暫存在系統暫存資料夾），之後換比例都很快。
3. **畫面**：比例、配色、歌名、捲簾縮放、唱法曲線、背景圖和封面。
4. **歌詞**：按「編輯歌詞與分行」，左邊改字（假名換漢字、調整斷行），右邊即時顯示每一行實際對到的音符；音符數對不上時會告訴你多了或少了幾個。
5. **預覽與輸出**：選一段（8～25 秒）先輸出草稿預覽，完成後直接在頁面上播放；確認沒問題再按「輸出影片」。

**小提醒**

- 每個專案的設定會記在瀏覽器裡，下次打開會還原。
- 輸出會依序排隊執行，可以隨時取消；關掉網頁也會繼續，但關掉啟動時的終端機視窗就會停止。
- 介面只在這台電腦上執行（只接受 127.0.0.1 的連線），不會上傳任何檔案。
- 輸出的影片在 `svs-video/out/`；預覽片段在 `out/ui-preview/`。

## 做出第一支影片

> 想先看看效果？用附的示範曲（沒有聲音，唱法曲線用 ustx 的音高線）：
>
> ```bash
> node bin/svs-video.mjs examples/demo/demo.ustx --aspect landscape --render
> ```

```bash
cd ~/svs-video
```

```bash
node bin/svs-video.mjs ~/Downloads/my-song/my-song.ustx --title "歌名" --credit "原曲：作者" --render
```

> 路徑裡有空格或特殊字元時，請用引號包起來，例如 `"$HOME/Downloads/my song/my song.ustx"`。注意 `~` 放在引號裡面不會展開，所以引號裡要用 `$HOME`。

執行時會看到類似這樣的訊息：

```
• Project: my-song  (574 notes, 140 BPM → 190 BPM)
• Lyric track 0 (topa), 572 syllables, script=ja
• Audio: vocal Track1  my-song_Track1.wav
• Audio: added  off vocal.mp3
• Duration: 268.7s
• F0 line: measured from my-song_Track1.wav
• Wrote editable lyrics → out/my-song/lyrics.txt
• landscape: project → out/my-song/landscape  (62 lyric lines)
• portrait: project → out/my-song/portrait  (80 lyric lines)
• Rendering landscape → out/my-song/my-song-landscape.mp4
• Done landscape in 360s
```

### 輸出結果

都在 `out/<歌名>/`：

| 檔案 | 說明 |
| --- | --- |
| `<歌名>-landscape.mp4` | 橫式成品 |
| `<歌名>-portrait.mp4` | 直式成品 |
| `lyrics.txt` | 自動分行的歌詞，可以修改（見[修改歌詞](#修改歌詞假名換漢字調整分行)） |
| `audio.wav` | 混好的音訊 |
| `landscape/`、`portrait/` | HyperFrames 專案，可以預覽或微調 |

### 輸出時間

在 M1 Pro 上大約是歌曲長度的 1.3 倍，4 分半的歌約 6 分鐘，橫式和直式各算一次。

只想先看效果：不加 `--render`，改用下一節的預覽；或用 `--start`、`--end` 只輸出一小段。

---

## 預覽與微調

不加 `--render` 時只會產生專案、不輸出影片，速度很快（幾秒）。接著用 HyperFrames 預覽：

```bash
node bin/svs-video.mjs ~/Downloads/my-song/my-song.ustx
```

```bash
hyperframes preview out/my-song/landscape
```

瀏覽器會打開預覽畫面，可以拖時間軸檢查。滿意了再輸出：

```bash
hyperframes render out/my-song/landscape -o out/my-song/my-song-landscape.mp4
```

或者直接重跑一次，加上 `--render`。

> 每次重跑 svs-video 都會重新產生 `landscape/`、`portrait/`，在 HyperFrames 裡手動改過的地方會被覆蓋。調整內容請盡量用指令參數或 `lyrics.txt`。

---

## 常用情境

```bash
# 只做橫式
node bin/svs-video.mjs song.ustx --aspect landscape --render

# 只做直式，剪 1:05～1:35 給 Shorts / Reels / TikTok
node bin/svs-video.mjs song.ustx --aspect portrait --start 65 --end 95 --render

# 加伴奏（專案裡沒有，或伴奏檔搬過位置）
node bin/svs-video.mjs song.ustx --add-audio "off vocal.mp3" --render

# 自動對齊沒對上時，手動指定：正數 = 伴奏往後延，負數 = 跳過伴奏開頭幾秒
node bin/svs-video.mjs song.ustx --add-audio "inst.wav@1.2" --render
node bin/svs-video.mjs song.ustx --add-audio "inst.wav@-1.29" --render

# 不要自動對齊，伴奏從 0 秒開始放
node bin/svs-video.mjs song.ustx --add-audio "inst.wav@0" --render

# 人聲殘響：多一點 / 不要殘響（預設 20%）
node bin/svs-video.mjs song.ustx --reverb 35 --render
node bin/svs-video.mjs song.ustx --reverb 0 --render

# 分軌音量：和音改成 50%、伴奏調小到 80%（預設和音 65%、其他 100%）
node bin/svs-video.mjs song.ustx --extra "song(cho).ustx" --cho-volume 50 --volume "伴奏.mp3=80" --render

# 主唱 + 和聲（和聲是另外的 ustx，各自匯出過 WAV）
node bin/svs-video.mjs main.ustx --extra cho.ustx --extra cho2.ustx --render

# 換配色、加背景圖和封面
node bin/svs-video.mjs song.ustx --theme sakura --bg art.png --cover art.png --render

# 整體再放大 20%（音符高度和捲動速度一起放大，鏡頭看得更近）
node bin/svs-video.mjs song.ustx --zoom 1.2 --render

# 想看更多音符就縮小
node bin/svs-video.mjs song.ustx --zoom 0.8 --render

# 只調音符高度，不改捲動速度（預設 橫式 36px / 直式 46px）
node bin/svs-video.mjs song.ustx --note-height 52 --render

# 唱法曲線：強制用 ustx 音高線 / 指定人聲檔 / 不畫
node bin/svs-video.mjs song.ustx --f0 ustx --render
node bin/svs-video.mjs song.ustx --f0-wav vocal_only.wav --render
node bin/svs-video.mjs song.ustx --f0 off --render

# 快速草稿（畫質較低、比較快）
node bin/svs-video.mjs song.ustx --quality draft --render

# 指定輸出資料夾
node bin/svs-video.mjs song.ustx --out ~/Movies/svs --render
```

**配色主題**

| 主題 | 風格 |
| --- | --- |
| `night`（預設） | 深藍紫、冷色調 |
| `sakura` | 粉紅、暖紫 |
| `dusk` | 橘紅黃昏 |
| `mint` | 綠松石、清爽 |

---

## 修改歌詞（假名換漢字、調整分行）

.ustx 裡存的是**發音**，例如「ぼくわ」或拼音「wo ai ni」，所以自動產生的歌詞就是發音。要換成正式歌詞：

### 1. 先跑一次

會產生 `out/<歌名>/lyrics.txt`，內容像這樣：

```
そしてきみがしらずに
しあわせな
はいになたあとで
ぼくわいまさら
```

### 2. 修改這個檔案

- **一行就是畫面上的一句**：可以自由合併或拆開，畫面會照你的分行。
- **每個字對應一個音符**：照順序對應。
- **一個字唱好幾個音符**：寫成 `字*音符數`。
  - 例：「君」唱「き・み」兩個音符 → `君*2`
- **好幾個字一起對應好幾個音符**：用大括號 `{字串}*音符數`。
  - 例：「知ら」唱「し・ら」→ `{知ら}*2`
- **中文拼音軌**：把每個拼音換成一個漢字就好，一個拼音一個字。
- 以 `#` 開頭的行是註解，會被忽略。

修改後：

```
そして君*2が{知ら}*2ずに
しあわせな
灰*2になたあとで
僕*2は今*2さら
```

### 3. 用 `--lyrics` 重新產生

```bash
node bin/svs-video.mjs song.ustx --lyrics out/song/lyrics.txt --render
```

字數和音符數對不上時，程式會停下來告訴你差幾個，例如：

```
✖ Lyrics file has 576 sung syllables but the project has 572.
```

> **小提醒**：編輯前先把 `lyrics.txt` 複製一份（例如 `my-lyrics.txt`），再用 `--lyrics my-lyrics.txt`。沒加 `--lyrics` 重跑時，原本的 `lyrics.txt` 會被覆蓋。

---

## 參數總覽

執行 `node bin/svs-video.mjs --help` 也看得到。

### 畫面

| 參數 | 說明 | 預設 |
| --- | --- | --- |
| `--aspect <a>` | `landscape`、`portrait`、`both`；也接受 `16:9`、`9:16` | `both` |
| `--theme <name>` | `night`、`sakura`、`dusk`、`mint` | `night` |
| `--cursor-arrive <%>` | 游標在音符間滑向下一個音，滑行時間過了幾 % 就抵達（10–100；100 = 音符開始時才到） | `70` |
| `--bg <image>` | 背景圖（自動模糊、壓暗、緩慢推近） | 動態光暈 |
| `--cover <image>` | 封面小圖，顯示在標題旁 | 無 |
| `--chara <image>` | 立繪（建議去背 PNG） | 無 |
| `--chara-layer <l>` | `behind`（音符與背景之間）或 `front`（最前面） | `behind` |
| `--chara-box <x,y,w>` | 立繪中心 x、中心 y、寬度，都是畫面比例（0–1），高度依原圖比例。`--chara-box-landscape` / `--chara-box-portrait` 分別指定 | 橫式 `0.84,0.6,0.24`、直式 `0.74,0.68,0.5` |
| `--title <text>` | 歌名 | .ustx 檔名 |
| `--subtitle <text>` | 副標 | `Vocal: <聲庫名>` |
| `--credit <text>` | 原作者等額外資訊 | 無 |
| `--zoom <x>` | 整體縮放捲簾：音符高度和水平捲動速度一起放大。`1.2` = 放大 20%，`0.8` = 看得更廣（可用 0.3–4） | `1` |
| `--note-height <px>` | 只調音符高度，會覆蓋 `--zoom` 的垂直部分。越大，鏡頭上下移動越多 | 橫式 36、直式 46 |
| `--f0 <mode>` | 唱法曲線：`auto`、`audio`、`ustx`、`off` | `auto` |
| `--f0-wav <file>` | 指定用來分析唱法曲線的人聲 WAV（只能有人聲） | 自動找 |

### 歌詞

| 參數 | 說明 | 預設 |
| --- | --- | --- |
| `--lyrics <file>` | 使用編輯過的歌詞檔 | 自動分行 |
| `--lyrics-track <n>` | 第幾軌當歌詞軌（從 0 起算） | 音符最多的那一軌 |
| `--extra <ustx>` | 額外的和聲專案，音符一起顯示並混音；可重複 | 無 |
| `--no-lyrics` | 不顯示歌詞字幕（音符上的小字保留），捲簾往下多用歌詞的空間 | 顯示 |

### 音訊

| 參數 | 說明 |
| --- | --- |
| `--audio <file>` | 只用這些音檔，取代自動偵測；可重複 |
| `--add-audio <file>` | 額外混入，例如伴奏；可重複。預設自動對齊；`檔名@秒數` 手動指定（負數 = 跳過開頭），`檔名@0` 不對齊 |
| `--no-auto-audio` | 不自動找音檔 |
| `--reverb <%>` | 人聲 Hall 殘響比例，0–100；`0` = 不加。只套用在單獨匯出的人聲 WAV（Mixdown 或 `--audio` 的檔案不加）。預設 `20` |
| `--volume <檔案>=<%>` | 單一分軌的音量，以原本音量為 100%（`0` = 靜音，可超過 100）。檔案寫完整路徑或檔名，可重複 |
| `--cho-volume <%>` | 和音的預設音量：主唱（歌詞軌的人聲）以外的人聲分軌，包含 `--extra` 專案的人聲。預設 `65`（比主唱少 35%） |

### 範圍與輸出

| 參數 | 說明 | 預設 |
| --- | --- | --- |
| `--start <sec>` | 從第幾秒開始 | 0 |
| `--end <sec>` | 到第幾秒結束 | 歌曲結尾 |
| `--out <dir>` | 輸出資料夾 | `./out` |
| `--render` | 產生專案後直接輸出 MP4 | 不輸出 |
| `--quality <q>` | `draft`、`standard`、`high` | `standard` |
| `--fps <n>` | 影格率 | 30 |

---

## 運作方式

### 音訊自動偵測

1. 有 `Export/<專案名>.wav`（Mixdown）→ 只用它。
2. 否則用每一軌的 `Export/<專案名>_<軌道名>.wav`，再加上專案裡的伴奏 wave part。軌道的音量和靜音（Mute / Solo）設定都會套用。
3. 用了 `--audio` 就不會自動偵測；`--add-audio` 則是額外加入。
4. 單獨的人聲 WAV 先加 Hall 殘響（見下方）。
5. 全部混成一個檔，加上限幅器避免爆音。

找不到任何音訊時會顯示警告，輸出無聲影片。

### 人聲殘響（Reverb）

單獨匯出的人聲 WAV 會先加上 Hall 殘響再混音，伴奏不受影響：

- **效果器**：[@audio/reverb-fdn](https://github.com/audiojs/reverb)（MIT 授權），8 條延遲線的回授延遲網路（FDN），每條線各自衰減高頻，是常見的 Hall 型演算法殘響。
- **設定**：殘響時間約 2.2 秒、預延遲 30 毫秒；送進殘響的訊號先切掉 180 Hz 以下，避免低頻混濁。
- **比例**：`--reverb 20`（預設）表示 80% 原音 + 20% 殘響，和一般效果器的 Mix 旋鈕相同。人聲 WAV 的尾端會延長約 3 秒，讓最後一個音自然消失。
- 唱法曲線還是從原本沒有殘響的人聲分析，不受影響。

### 伴奏自動對齊

`--add-audio` 加入的伴奏（沒有寫 `@秒數` 時）會自動對齊到專案的時間軸，約 1～2 秒算完：

1. **旋律比對（粗略）**：把 .ustx 音符的音名，和伴奏每 0.1 秒的和聲成分（chroma）滑動比對，找出最吻合的位置。只能準到零點幾秒，和聲軌甚至可能差一拍。
2. **節拍鎖定（精確）**：在這個位置前後約半小節內，把專案的拍子格線對到伴奏的鼓點，列出所有「拍子對得上」的候選位置；再看哪一個候選讓大鼓剛好落在每小節第一拍，精度約 5 毫秒。
3. **信心檢查**：拍子對不起來（例如伴奏和專案不是同一首、曲速不同），就不套用，從 0 秒開始放並顯示警告和推測值，請試聽後用 `檔名@秒數` 手動指定。

輸出時會顯示結果，例如 `Auto-aligned inst.mp3: skip its first 1.29s (= inst.mp3@-1.29)`，之後想固定下來可以直接用括號裡的寫法。

> 專案裡的伴奏 wave part 會照 OpenUtau 裡的位置放，不會自動對齊。

### 唱法曲線（F0）

- **`auto`（預設）**：有歌詞軌的單獨人聲 WAV 就分析音訊，沒有就用 ustx。
- **`audio`**：從人聲 WAV 偵測實際音高，每 10 毫秒一點。只在當下音符的上下 8 個半音內搜尋，所以不會跳八度。一首 4 分半的歌約 1 秒就分析完。
- **`ustx`**：用 OpenUtau 的音高點（含滑音形狀）、顫音和 pitd 曲線重建，和 OpenUtau 編輯器裡的音高線相同。
- 兩種方法的實測差距中位數約 3～4 cents（100 cents 是一個半音）。

### 自動分行

依照休止符、長音、小節開頭和每行合適的字數斷句：橫式每行約 16 字，直式約 11 字。

日文假名本身看不出詞的邊界，偶爾會在詞的中間斷開，用 `lyrics.txt` 手動調整就好。

### 鏡頭

每 0.25 秒看一次「正在唱的音」和「接下來 1.5 秒的旋律」，平滑地移動過去，並盡量把畫面上看得到的音符（前方約 3 秒、後方約 1 秒）都框進來，越近的越優先。遇到大跳音會提前移動，並確保正在唱的音符留在畫面中間 80% 的範圍內。

---

## 疑難排解

**`⚠ No audio found — the video will be silent.`**
找不到音訊。請在 OpenUtau 匯出 WAV（見[準備檔案](#在-openutau-準備檔案)），或用 `--audio` 指定。

**`⚠ Backing track not found: …`**
專案裡的伴奏檔不在原本的路徑。用 `--add-audio 伴奏檔` 指定新位置。

**伴奏和人聲沒對齊**
用 `--add-audio` 加的伴奏預設會自動對齊；看輸出訊息裡的 `Auto-aligned … @秒數`。如果還是不準，或顯示 `Could not auto-align`，用 `--add-audio "伴奏.mp3@秒數"` 手動指定：正數表示伴奏往後延，負數表示跳過伴奏開頭幾秒。

**唱法曲線是直角階梯狀，沒有細節**
表示用的是 ustx 音高線，而且專案裡沒有調過音高。匯出單獨人聲 WAV 後重跑，就會改用音訊分析。

**`✖ Lyrics file has X sung syllables but the project has Y.`**
歌詞檔的字數和音符數對不上。檢查 `*n` 的數字，或從新產生的 `lyrics.txt` 重新開始。

**歌詞軌選錯（例如抓到和聲軌）**
用 `--lyrics-track 1` 指定軌道，從 0 起算。

**中文字型怪怪的**
中文在 macOS 用內建的蘋方，Windows 用微軟正黑體，日文用 Noto Sans JP。中日混合的專案會依假名和漢字的比例自動選擇。

**`找不到 hyperframes。請先執行 ./install.sh`、`command not found: node` 等環境問題**
執行 `./install.sh --check` 看缺什麼，再執行 `./install.sh` 補裝。剛裝完 Homebrew 的話，請關掉終端機重開一個。

**Windows：`'node' 不是內部或外部命令`、找不到 `ffmpeg` 或 `hyperframes`**
剛用 winget 裝好時，已經開著的視窗還讀不到新的 PATH。關掉 PowerShell／命令提示字元再開一個；或直接雙擊 `install.cmd` 重跑，它會檢查並補裝。

**Windows：雙擊 `.cmd` 一閃就關掉，或被 SmartScreen 擋下**
在「Windows 已保護您的電腦」視窗按「其他資訊」→「仍要執行」。如果還是一閃就關，在 svs-video 資料夾的網址列輸入 `cmd` 按 Enter，再輸入 `install.cmd`，就能看到錯誤訊息。

**Windows：網頁介面按「選擇檔案…」沒反應**
選檔視窗可能開在瀏覽器後面，看一下工作列。也可以在檔案總管對 `.ustx` 按 Shift + 右鍵 →「複製路徑」，貼到網頁介面「專案」的搜尋框後按 Enter，就會直接開啟。

**輸出失敗或卡住**
先跑 `./install.sh --check` 和 `hyperframes doctor` 檢查環境；Chrome 有問題就執行 `hyperframes browser ensure --force` 重新下載。渲染需要網路。

**想要更快**
用 `--quality draft`，或用 `--start`、`--end` 只輸出一段來確認效果。

---

## 檔案結構

```
svs-video/
├── bin/svs-video.mjs   指令本體（參數、流程）
├── bin/svs-video-ui.mjs  網頁介面的啟動程式
├── ui/
│   ├── server.mjs      網頁介面的本機伺服器（API、輸出佇列）
│   └── public/         網頁（index.html、app.js、style.css）
├── src/
│   ├── ustx.mjs        解析 .ustx：曲速表、小節、音符、音高點、pitd、wave part
│   ├── lyrics.mjs      發音 → 音節 → 自動分行；讀取編輯過的歌詞檔
│   ├── f0.mjs          唱法曲線：人聲 WAV 音高偵測，或從 ustx 重建
│   ├── audio.mjs       音訊偵測、混音（ffmpeg）、人聲殘響、背景圖處理
│   ├── align.mjs       伴奏自動對齊（旋律比對 + 節拍／重拍鎖定）
│   ├── build.mjs       產生 HyperFrames 專案（背景／捲簾／歌詞／介面／開場）
│   └── themes.mjs      配色主題
├── examples/demo/      原創示範曲（demo.ustx），沒有人聲 WAV 也能輸出
├── assets/             README 用的 logo 與示範 GIF
├── install.sh          一鍵安裝（macOS / Linux，可重複執行；--check 只檢查）
├── install.command     在 Finder 雙擊執行 install.sh
├── 啟動介面.command    在 Finder 雙擊打開網頁介面
├── install.ps1         一鍵安裝（Windows，winget + npm；-Check 只檢查）
├── install.cmd         在檔案總管雙擊執行 install.ps1
├── 啟動介面.cmd        在檔案總管雙擊打開網頁介面（Windows）
├── .tools/             （選用）裝在專案內的 HyperFrames
├── out/                輸出（每首歌一個資料夾）
└── package.json
```

## 授權

[MIT](LICENSE)。使用的殘響效果器 [@audio/reverb-fdn](https://github.com/audiojs/reverb) 也是 MIT 授權。

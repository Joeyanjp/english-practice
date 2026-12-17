# Wall Street Practice Studio (British English)

仿照 **Wall Street English** 互动做题风格打造的英音在线闯关与听说训练网站，支持 **GitHub Pages** 免费托管，手机和电脑随时随地都能直接打开练习！

---

## 一、学习路径设计

1. **🟢 Foundation Track（基础闯关 1–8 关，当前默认首页）**
   - 从最简单的 4–7 词高频短句起步（Stage 1–8，共 80 道原版 WSE 五大题型交互题）：
     - `Stage 1`：Be 动词与日常自我介绍
     - `Stage 2`：日常习惯与一般现在时（do / does / 三单 -s）
     - `Stage 3`：正在发生的事（现在进行时）
     - `Stage 4`：聊昨天与过去（一般过去时）
     - `Stage 5`：问路、出行与买票（来自你的 Unit 14 & Unit 24）
     - `Stage 6`：核心介词（in / on / at / behind / next to / for / by）
     - `Stage 7`：聊计划与礼貌请求（going to / Could you / Would you）
     - `Stage 8`：Level 8 Checkpoint 综合通关 & 衔接 37–50 的桥梁
   - **默认纯英文界面**，需要时点右上角 **`💡 中文提示`** 才显示中文。
   - 每答对一题**自动播放标准英音**，建议顺嘴小声跟读一遍；答错弹出 **`💡 Feedback`** 解析，并在本关末尾强制回炉重做，同时自动记入 **Mistakes（错题反复刷）**。
2. **🚌 Commute MP3（坐车磨耳朵）**
   - 内含基础 1–4 关、5–8 关以及 Unit 38–39 的坐车随身英音 MP3，手机可直接在线听或一键下载离线听。
3. **🟡 Unit 38–39（进阶巩固区）**
   - 等基础 8 关刷顺后，可随时切到这里继续盲听、跟读与 4 秒快反；后续我们也会把 EN37、EN40–EN50 逐步做成同样手感的闯关包。

---

## 二、如何发布到 GitHub Pages（随时随地手机/电脑直接打开）

> **隐私安全提醒**：只推送本目录 `english-trainer/`（`.gitignore` 已自动排除临时文件，且绝对不会包含你 `Wall Street English/` 里的原始截图、个人姓名 PDF 或 2.4GB 视频）。

### 3 步发布：
1. 登录 GitHub，点击右上角 **`+` → `New repository`**：
   - Repository name 填例如 `english-practice`
   - 选择 **Public**（免费 GitHub 账号使用 GitHub Pages 需公开仓库，本目录仅含通用英语练习题与合成语音，不含任何个人隐私）
   - 点击 **Create repository**
2. 在电脑上打开终端，进入 `c:\YJP\wall street\english-trainer`，依次执行：
   ```powershell
   git init
   git add .
   git commit -m "Initial British English WSE Practice Studio"
   git branch -M main
   git remote add origin https://github.com/<你的GitHub用户名>/english-practice.git
   git push -u origin main
   ```
3. 回到 GitHub 仓库页面 → **Settings** → 左侧 **Pages**：
   - **Source** 选 `Deploy from a branch`
   - **Branch** 选 `main`，文件夹选 **`/docs`**，点击 **Save**
   - 等待 1–2 分钟，页面顶部就会出现你的专属网址：
     `https://<你的GitHub用户名>.github.io/english-practice/`
   - 把这个网址发到微信收藏或添加到手机主屏幕，坐车、在家、上班随时随地都能像 App 一样打开刷题（而且自带 HTTPS，手机录音跟读也能直接用）！

---

## 三、本地电脑直接预览
双击 **`启动网页训练器.bat`** 即可在 `http://localhost:3800` 离线体验完整网站。

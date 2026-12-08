# 博客项目交接说明（给新 Agent）

## 唯一工作目录

**所有改动只做在：`c:\Users\Camevian\blog\blog-fullstack-extracted\blog`**  
不要改桌面上的 `Desktop\blog--fullstack-extracted\blog`。

## 样式基准（用户喜欢的）

- 参考样式来源：**桌面** `C:\Users\Camevian\Desktop\blog--fullstack-extracted\blog\public\index.html`（只读参考，不要编辑）
- 当前工作区已按该样式对齐：
  - 品牌：**Faustus部落格**（title + 导航 logo）
  - 主题：米白 `--groove: #e8e4df`、`--groove-p: #e2ddd6` 等
  - 字体：`SimSun` / 宋体（body、nav、表单等）
  - 导航 logo 前符号：`{`（不是 ◈）
  - 点阵背景：右下角密→外疏，随音乐节拍抖动（`initDotMatrix`、`startBeatLoop`）
  - 标题/导航：方块字挖空、抖动、脉冲（`initPageTitleChars`、`initNavLogoChars`）
  - Hero：浅色背景 `#f0ede8`、时钟/日期/天气

## 已实现功能（需保持）

| 功能 | 说明 |
|------|------|
| 天气 | 前端请求 `/api/home/weather`（后端代理 wttr.in），失败隐藏 + 重试 |
| 访问逻辑 | 未登录可看：日记、精选文字(PDF)、音乐、工具；不能改；网盘需登录可看/下载，管理员可上传 |
| 留言 | 首页每日日记下「留言」区块；GET/POST `/api/home/guestbook`；仅注册用户可发 |
| 我的网盘 | 导航「我的网盘」、文件夹树+物理路径、上传时间/下载量/大小/估计下载时间；注册用户下载、管理员上传 |
| 打包版本号 | 左下角版本条、`/api/version`、复制按钮 |

## 后端入口与路由

- 入口：`server/index.js`
- 路由：`/api/auth`、`/api/home`（含 weather、guestbook、diaries、announcement）、`/api/pdfs`、`/api/music`、`/api/tools`、`/api/drive`、`/api/admin`、`/api/version`

## 部署提醒

- 部署时用**整份** `public/index.html` 覆盖服务器，避免只更新后端导致前端样式/页面不一致。
- 见 `index.html` 顶部注释。

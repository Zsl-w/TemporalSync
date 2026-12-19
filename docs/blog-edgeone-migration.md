# 博客存储迁移指南：Supabase → EdgeOne Pages Blob

本文档说明如何将 TemporalSync 博客数据从 Supabase 迁移到 EdgeOne Pages Blob，并配置新的管理口令与本地开发环境。

## 1. EdgeOne Pages 控制台环境变量

在 EdgeOne Pages 项目控制台的 **环境变量** 中配置以下变量即可（**无需**提前在控制台手动创建 Blob 命名空间，运行时会自动按强一致模式创建/访问）：

| 变量名 | 是否必填 | 说明 |
| --- | --- | --- |
| `BLOG_ADMIN_PASSCODE` | 必填 | `/admin` 后台登录口令（未配置时后台登录返回 `503`） |
| `BLOG_BLOB_STORE` | 可选 | Blob 存储命名空间名称，默认 `blogs` |

> 线上运行在 EdgeOne Pages Functions 中时，会自动使用内置上下文访问 Blob，无需在控制台填写 `EDGEONE_PROJECT_ID` 或 `EDGEONE_API_TOKEN`。

## 2. 本地 `.env` 配置说明

### 方式 A：纯本地文件模式（推荐用于开发预览）

在 `.env` 中**只需**配置管理口令，未提供云端凭证时会自动写入 `.local-blog-store/`（已在 `.gitignore` 中忽略）：

```dotenv
BLOG_ADMIN_PASSCODE=你的管理口令
BLOG_BLOB_STORE=blogs
```

如需自定义本地存储目录，可额外设置 `LOCAL_BLOG_STORE_DIR`。

### 方式 B：本地直连 EdgeOne 云端 Blob

如需在本地服务或迁移脚本中直接读写线上 Blob，再补充以下两项：

```dotenv
EDGEONE_PROJECT_ID=你的项目ID
EDGEONE_API_TOKEN=你的API_Token
```

> 迁移完成后可移除临时使用的 `SUPABASE_URL` / `SUPABASE_ANON_KEY`；切勿将任何 `.env` 或密钥提交到 Git。

## 3. 一键迁移命令流程

迁移脚本 `scripts/migrate-blogs.ts` 通过 `npm run migrate:blogs -- [flags]` 运行，直接调用 Supabase REST API（不依赖 `@supabase/supabase-js`）。

### 第一步：预演（`--dry-run`）

只拉取数据并统计文章与外链图片数量，不写入任何目标存储：

```bash
npm run migrate:blogs -- --dry-run --migrate-images
```

### 第二步：备份并迁移到本地预览

导出完整 JSON 快照到 `backups/blogs.json`，同时写入本地 `.local-blog-store/` 并转存外链图片为 `/api/blogs/media/<sha256前16位>.<ext>`：

```bash
npm run migrate:blogs -- --target=local --backup=backups/blogs.json --migrate-images
```

启动 `npm run dev`，访问 `http://localhost:3000/blog` 和 `http://localhost:3000/admin` 确认本地效果与图片加载。

### 第三步：迁移至 EdgeOne Blob 线上存储

确认本地预览无误后，从备份文件幂等导入线上 Blob（重复执行会复用已上传的图片）：

```bash
npm run migrate:blogs -- --target=blob --from-file=backups/blogs.json --migrate-images
```

### 常用参数说明

| 参数 | 说明 |
| --- | --- |
| `--dry-run` | 仅统计，不写入存储 |
| `--target=blob\|local` | 目标存储类型，默认 `blob` |
| `--store=<name>` | 指定 Blob 命名空间（默认 `BLOG_BLOB_STORE` 或 `blogs`） |
| `--project-id=<id>` / `--token=<tok>` | 覆盖环境变量中的 EdgeOne 凭证 |
| `--dir=<path>` | 指定本地存储目录（默认 `LOCAL_BLOG_STORE_DIR` 或 `.local-blog-store`） |
| `--from-file=<path>` | 从 JSON 备份文件导入，不查询 Supabase |
| `--backup=<path>` | 迁移前保存导出数据的 JSON 快照 |
| `--migrate-images` | 下载外链图片（≤ 4 MB、超时 15s、魔数校验）并重写为 `/api/blogs/media/<key>`；单张失败会保留原链接 |

## 4. 迁移后核验清单

- [ ] **列表瘦身**：请求 `GET /api/blogs`，确认返回数组为摘要对象，包含 `coverUrl`、`readTime`，且**不包含** `content` 字段。
- [ ] **详情加载**：打开 `/blog/:id`（或 `GET /api/blogs/:id`），确认正文、代码高亮与封面图均正常渲染；不存在的 ID 返回 `404`。
- [ ] **媒体缓存**：确认迁移后的图片地址为 `/api/blogs/media/<key>`，响应头包含 `X-Content-Type-Options: nosniff` 与长效缓存 `Cache-Control: public, max-age=31536000, immutable`。
- [ ] **后台登录与上传**：访问 `/admin`，使用 `BLOG_ADMIN_PASSCODE` 登录，测试上传图片（≤ 4 MB，支持 PNG/JPEG/WebP/GIF/AVIF，拒绝 SVG 等非图片内容）。
- [ ] **强一致增删改**：新建、编辑并删除一篇测试文章，刷新 `/blog` 与 `/admin` 确认列表与详情立即同步生效。

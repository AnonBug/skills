---
name: money-oss-maintenance
description: 维护人民币及世界货币展厅 money 项目的阿里云 OSS 资源，包括补币、版别、票样与流通实物、预览和中间图、设计故事、入口目录，以及上传后不显示的排查。仅用于 currency-atlas 资源维护，不用于名画项目、网站界面改版或服务器部署。
---

# 人民币与货币展厅 OSS 资源维护

适用于 `money.halfbvg.com`。协议依据 money 前端与线上目录于 2026-12-07 核对；版本、数量和资源路径每次重新读取，不把历史快照当发布基线。

## 项目边界与入口

| 用途 | 地址 |
| --- | --- |
| 网站实际读取的入口 | `https://assets.halfbvg.com/currency-atlas/catalog.json` |
| 入口 OSS 对象 | `oss://halfbvg-art-assets/currency-atlas/catalog.json` |
| 素材源目录 | `currency-atlas/v1/original/`、`currency-atlas/v1/preview/` |
| 全球资料源指针 | `currency-atlas/v1/catalog/world/current.json` |
| 网站可读资源区 | `currency-atlas/published/`；以入口的 `files`、`media` 为准 |
| 网页代码仓库 | `https://github.com/AnonBug/money` |

Bucket 为 `halfbvg-art-assets`。本技能仅维护 `currency-atlas/`；同桶的 `where-is-art/` 属于独立名画 skill，不能混用入口、schema、脚本或发布流程。不修改桶级 ACL、CORS、防盗链、RAM 账号来代替资源发布；发现缺口先定位具体对象及现有配置，确有必要的配置修复限于任务授权范围。

**更新 `world/current.json` 不会自动更新展厅。** 网页直接读公开 `catalog.json`，不依赖服务器目录同步，也不扫描 OSS。没有定时任务或浏览器轮询；不要自行恢复。普通补币、故事和图片更新不需要改代码、推送 money 仓库或重新部署网站。

## 工作流程

1. **明确范围并读基线。** 人民币主要维护 `files.cn` 引用的国家包，不能用仅含中国的目录覆盖全球入口。检查线上 HTML 的 `meta[name="money-catalog"]` 是否仍指向上表入口；保存最新入口原始字节、受影响国家包及其地址到本次工作目录。只要求核查时保持只读；已授权更新资源时完成该范围的发布，不重复征求同意。
2. **读数据契约。** 修改国家包、版别、拼图、尺寸、票样或故事前读 [数据契约](references/data-contract.md)。按稳定 ID 合并增量，保留其他国家、未涉及版别、来源及故事。若内容由其他工程生成，也将变更写回真实编辑源或保留可重放补丁，避免下一次生成回退。
3. **准备候选与资源。** 先生成本地文件，检查版别顺序、正反面、尺寸和预览裁切。已在 OSS 的素材优先服务端复制到网站可读位置，不重新下载上传。原图、预览和中间图保持分工。路径使用新内容哈希或新版本，不覆盖已发布的 immutable 对象。
4. **发布前读 [发布与排查](references/publishing.md)。** 上传或复制新资源，核验完整性和匿名访问，再最后替换公开入口。保留未改国家地址及可复用图片路径；`revision` 不要求与每条资源路径同名。切换前重新读取入口，基线变化则重新合并，不能覆盖别人的更新。
5. **验收并交付。** 重新打开/刷新网页，核对实际入口、国家包、展板及单件正反面，必要时检查故事、票样对照和手机缩放。报告新旧版本、修改对象、验收结果及回滚备份位置。只运行 HTTP 校验时，不声称完成浏览器或真机验收。

使用执行环境已有的 OSS 授权。技能和仓库不保存凭据、签名 URL、用户目录快照或货币图片。创建技能、准备资源不代表授权上传网站到 ChatGPT Sites；明确指定的发布目的地之外不顺带发布。

## 只读校验工具

需要 Node.js 22+，无第三方依赖。`SKILL_DIR` 为本技能目录，`JOB_DIR` 为项目外的本次工作目录。

```sh
# 核对网站入口、中国国家包、哈希、路由、版别和预览引用，并抽查图片可访问性。
node "$SKILL_DIR/scripts/audit-catalog.mjs" --country cn --media

# 全部国家与总数；只读，不扫描或同步 OSS。
node "$SKILL_DIR/scripts/audit-catalog.mjs" --all

# 新国家包和资源已可公开读取、但尚未替换入口时，检查本地候选入口。
node "$SKILL_DIR/scripts/audit-catalog.mjs" \
  --entry-file "$JOB_DIR/catalog-next.json" --country cn --media

# 已下载资料源指针时，同时报告两个入口的版本；不同版本只作为诊断线索。
node "$SKILL_DIR/scripts/audit-catalog.mjs" --source-pointer "$JOB_DIR/world-current.json"
```

`--entry-file` 的相对 URL 按 `--entry`（默认线上入口 URL）解析，而非本地文件目录。工具仅 GET/HEAD 远程资源；读取中入口改变会失败，保留输出、重新读取后再审查。网络失败停止，不自动重试发布或修改权限。

校验器不生成拼图、不验证图片像素尺寸/视觉正确性，不检查每个图片对象，也不认定故事事实或版权。变更文件仍需逐项验收；有 money 源码时可补充运行 `npm run media:check -- --remote` 检查中间图像素上限。工具测试：

```sh
node --test "$SKILL_DIR/scripts/audit-catalog.test.mjs"
```

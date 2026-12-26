---
name: where-is-art-oss-maintenance
description: 维护虫子看画（原名画在哪里、虫子的艺术小筑）Web 和微信小程序共用的私有阿里云 OSS、作品与画家目录、图片服务数据库、专题、黑名单及视觉标注。用于新增作品、补图、排查上传后两端看不到图片、核对版本、准备发布和回滚。不用于改版或账号管理。
---

# 虫子看画 · 名画 OSS 内容维护

适用于上海私有 OSS 和 `art-media` 图片服务。每次以线上指针、服务代码、运行中数据库及两端当前接口为准。作品数、revision、服务器目录和客户端版本会变，不能把历史值当成基线。

**先确定授权范围。** 排查时只读远端，在项目外独立目录工作。需要改变线上列表时，明确说明涉及的 OSS 指针、数据库和图片服务。如已获相应授权，备份后执行并验证。无需顺带发布 Web、小程序、推送业务仓库或上传云端开发站点。技能脚本只读远端和生成本地文件。

## 找到实际入口

| 目标 | 需要检查或变更的内容 |
| --- | --- |
| 新作品、画家、关联、馆藏、专题内容 | 完整 catalog → 不可变 release → 对应 `catalog.db` → 协同切换 `current.json` 与图片服务 |
| 已有作品补图 | 更新主目录或 `media-archive.json`。仅改 archive 也要重建数据库并同步切换，主目录同 ID 优先 |
| 新图没出现 | 查物理文件、主目录关联、候选版本、在用数据库和黑名单。两端都不会扫描 `media/` |
| 专题名单、标签、封面 | `topic-directory.json` 引用现有正式专题。首页最多 3 个，保留完整公开名单 |
| 隐藏、仅浏览、恢复 | `media-policy.json` 独立刷新。保留历史映射及 OSS 拒绝规则，不启动 `halfbvg-media-policy.timer` |
| 每日一画、推荐或搜索 | 读 [运维排查](references/operations.md) 与 [视觉标注](references/visual-search.md)，普通入库不改变每日一画排期 |

先读 [数据契约](references/contracts.md)。涉及线上变更时再读 [发布与回滚](references/publishing.md)。

## 1. 获取基线与对照版本

- 使用 Node 24、已授权的阿里云 CLI、与线上匹配的可信 Web 工作区（含 `server/media` 与依赖）。`SKILL_DIR` 指本技能目录，`JOB_DIR` 指独立工作目录，`WEB_ROOT` 指上述工作区。隔离其他人未提交的代码。只导入已检查的模块。
- Bucket 为 `halfbvg-art-assets`，地域 `cn-shanghai`，前缀 `where-is-art/`。保持 private 和 BlockPublicAccess。不要把密钥、签名 URL、会话、数据库和真实目录写进 Git、日志、回复或客户端。
- `--endpoint internal` 用于具备上海 OSS 内网访问的维护环境。异地维护可显式选 `public`，仍使用 CLI 身份，可能计公网流量。图片服务只走内网。无权限时改用私有导出目录，禁止放宽运行身份或使用匿名资产域名。

```sh
umask 077
node "$SKILL_DIR/scripts/oss-audit.mjs" snapshot --endpoint internal --out "$JOB_DIR/base"
```

也可将 `--endpoint internal` 换成 `--source "$EXPORTED_CONTENT"`，输入是含 `current.json` 和 `releases/` 的 content 树。接受 gzip 或解压后的原始字节。保留基线不动。查看 `audit.json`，错误停止，警告逐一核实。

若发现新 release 与当前版本不同，用独立目录对照。`R` 是通过私有 LIST 查到的 20 位修订，`WORK` 是预期可见作品 ID。

```sh
node "$SKILL_DIR/scripts/oss-audit.mjs" snapshot --endpoint internal \
  --release "$R" --out "$JOB_DIR/candidate"
node "$SKILL_DIR/scripts/media-check.mjs" --snapshot "$JOB_DIR/candidate" \
  --web-root "$WEB_ROOT" --work "$WORK" --out "$JOB_DIR/probe"
```

非活跃版本的 `current.json` 仅供本地建库，`snapshot.json` 标记 `candidate: true`。不得作为发布基线或直接上传。新目录存在不说明已经切换或通过审核。还要从真实基线重放变更、比对构建结果与远端文件。

## 2. 核对实物

用已授权 CLI 对本次物理前缀完整列举（不加 `-d`，确认成功并包含末尾总数）。`PREFIX` 例如 `media/nga-open/`，限定范围，避免整桶遍历或批量下载原图。`TARGET` 指含六份 JSON 的本地快照或准备结果的 `private/`。

```sh
aliyun oss ls "oss://halfbvg-art-assets/where-is-art/$PREFIX" \
  --endpoint https://oss-cn-shanghai-internal.aliyuncs.com > "$JOB_DIR/objects.txt" &&
node "$SKILL_DIR/scripts/media-inventory.mjs" --snapshot "$TARGET" \
  --prefix "$PREFIX" --listing "$JOB_DIR/objects.txt" --out "$JOB_DIR/objects.json"
```

脚本对照主目录和生效的补图记录，按文件路径和字节数区分缺失、大小异常、未知大小、未直接引用。未引用项包括历史版本、原始素材、DZI 瓦片或未编目文件，逐组复核，**不要自动删除或入库**。另验格式、尺寸、哈希、版权和瓦片完整性。

## 3. 合并、建库与验收

按稳定 ID 从 `base/catalog.json` 合并，维护可重放的编辑源。不要用旧 public 目录覆盖线上。按任务范围独立编写 [变更计划](references/contracts.md#变更计划)，不得从意外删除反推允许清单。

```sh
node "$SKILL_DIR/scripts/oss-audit.mjs" check --snapshot "$JOB_DIR/base" \
  --catalog "$JOB_DIR/candidate-catalog.json" --plan "$JOB_DIR/change-plan.json" \
  --out "$JOB_DIR/audit.json"
```

可加 `--directory`、`--archive`、`--policy` 核验配置。按发布文档运行 `prepare-release.mjs`，它会执行实际建库和两端目录读取。`media-check.mjs` 可另带 `--work` 核查 1 至 16 个预期可见 ID。结构通过后仍须核对真实文件和生产接口。

报告生效版本、数量、实物与剩余问题、回滚点，分开说明本地测试、线上接口、浏览器与微信真机结果。运行 `node --test "$SKILL_DIR"/scripts/*.test.mjs` 回归技能。

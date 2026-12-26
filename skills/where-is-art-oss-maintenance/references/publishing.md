# 私有 OSS 和图片服务协同发布

## 本地验证

以 [主流程](../SKILL.md) 生成只读基线，使用可信的 Node 24 项目与匹配的服务模块。打开 `scripts/build-content-delivery.mjs`、`server/ai-search/corpus.mjs`、`server/media/catalog.mjs`、`mobile-catalog.mjs`、`web-catalog.mjs`、`access.mjs` 确认实现。不要运行会从旧本地源重建并筛除作品的发布包装脚本。输出目录必须是新路径。

```sh
node "$SKILL_DIR/scripts/prepare-release.mjs" prepare   --snapshot "$JOB_DIR/base" --catalog "$JOB_DIR/candidate-catalog.json"   --plan "$JOB_DIR/change-plan.json" --web-root "$WEB_ROOT"   --out "$JOB_DIR/release"
node "$SKILL_DIR/scripts/media-check.mjs" --snapshot "$JOB_DIR/release/private"   --web-root "$WEB_ROOT" --work "$WORK" --out "$JOB_DIR/lookup"
npm --prefix "$WEB_ROOT/server/media" test
```

主目录变化时，prepare 先检查基线、计划、关联和每份详情，再生成索引、语料、映射、gzip 文件与校验表。使用实际图片服务建库，读回指针、archiveHash、Web 导航和小程序首页。失败时不生成顶层待切换指针。不得从残留的临时目录发布。

- `raw/` 是未压缩中间文件。`gzip/` 内容才对应不可变 release。索引哈希针对未压缩原始字节，不能重排或重新美化 JSON。
- `private/` 含平铺快照、`catalog.db` 和 `media-check.json`，只供受控服务使用。**不得将 private、数据库、校验报告、备份、凭据或整个工作目录上传到 OSS 或静态站点。**
- 顶层 `current.json` 是待切换的完整指针。回滚用基线的原始字节、原元数据与旧服务版本。检查 `verification.json`、`audit.json` 和指定作品查询结果。查明所有告警，尤其是旧建库器不接受 `thumb.jpg` 的情况。选择使用已授权的兼容版本，或真正生成 WebP 并重建清单和新 revision。不能用改后缀或覆盖旧 release 解决。

## 上传与切换

仅在任务授权发布时执行。发布作品不要求重新发布两个客户端。保持私有桶、HTTPS、已有拒绝规则、最小权限、流量熔断和禁用的历史 timer 不变。单写入者持有发布窗口直至读回完成。

1. **保存恢复点。** 备份 OSS 原始指针、将改动的可变对象及元数据。记录活动服务路径、数据库、代码哈希和配置，安全备份 Caddy 及服务配置。确认服务、计费、内网回源、磁盘和内存健康，保留至少 8 GiB 空闲。不要在服务监听目录覆盖活动数据库。
2. **先核验不可变文件。** 新增图片按任务前缀上传，核对实际编码、Content-Type、尺寸、哈希与 DZI 清单。将 `release/gzip/` 的内容映射到 `where-is-art/content/releases/R/`，不多套一层目录。JSON 用 `application/json; charset=utf-8`，实际 gzip 文件才标记 gzip。全部核对路径、大小、校验表和完整性。简单 PUT 且 ETag 确为 MD5 时可与 gzipMd5 对照，其他情况认证读取后核实哈希。已有 release 相同则复用，有差异先查明原因，禁止覆盖、删除、全桶同步或盲切。
3. **旁路准备同版本数据库。** 核实实际运行路径与 MEDIA_DB。复制当前受信服务到独立新版本，保持环境、权限和资源限制，按同一套输入构建或安全送达 `catalog.db`。部署身份和运行身份分开，不为建库扩大运行时 RAM。核验数据库完整性、revision、archiveHash 和逻辑记录。抽查一组新旧作品的 web-v1、mini-v1、策略、缩略图、预览图和高清回源。当前生产指针尚未变更时使用离线检查，不能为通过检查关闭版本保护。
4. **最后确认基线。** 以下命令认证重读 current、topic-directory、media-policy 和 media-archive。任一变化都需重新合并。其他本次改动的可变对象单独复核。两次读取不能替代锁。优先使用已验证支持的条件写入方式。

```sh
node "$SKILL_DIR/scripts/oss-audit.mjs" recheck --endpoint internal --snapshot "$JOB_DIR/base"
```

5. **在同一窗口联动。** 先备好切换、超时和回滚操作。核对 `/opt/art-media/current`、服务单元与部署脚本的当前实现。让服务器在短时受控窗口观察目标版本，再写入已校验的完整指针，明文 JSON、`no-cache,max-age=0,must-revalidate`。立即原子切换服务版本并重启 art-media，或调用已核验的 `server/media/deploy/activate.sh`。OSS 写入与服务器切换跨系统，期间可能短暂不可用。脚本只能回退本地服务，不能代替 OSS 回滚。不要只改 current 后等服务自己建库。
6. **验收。** 私有读回指针和配置，核对两端 `/api/media/status`、`content/current.json`、指定新旧作品、画家页、详情、实际图片及高清缩放。验证旧直链匿名拒绝，受限作品仍不可取。检查流量、缓存、监控、原服务与 timer 状态。Web 用新会话，小程序冷启动。只看接口不得声称微信真机通过。保留结果和恢复点，清理本次临时敏感材料。
7. **异常回滚。** 若目标已切换且确认无人再次写入，恢复旧指针原字节、与其匹配的 archive 和上个服务版本，重新验证两端。保留最新版权限制。策略需恢复时用经核实的条目生成新 revision，不复用冲突版本。发现第三方新版本时停止覆盖。无法确保一致时保持安全拒绝服务，绝不开放 OSS 或删除文件。

## 可变配置

- 仅改 archive 也需新数据库。用下方命令试建，检查归属和遮蔽关系。按上述备份、核验、协调切换与回滚流程，用 archive 的哈希作为切换信号。主目录不变时不要伪造新 R。
- 仅改 `topic-directory.json` 或 `media-policy.json` 时，先用 check 加对应候选和变更计划，按最新远端增量合并。保存旧版本与元数据，使用可重新验证的缓存策略，观察服务刷新和真实授权，无需重建目录。黑名单更新 revision 和 updatedAt。旧工具若依赖公开域名，先适配再使用。
- 联合变更时拆出兼容中间状态，新增专题先发布包含专题的 release 再加入名单。删除专题时先解除入口引用，保留推荐过滤关系。prepare 针对与当前可变配置兼容的主目录更新。

```sh
node "$SKILL_DIR/scripts/media-check.mjs" --snapshot "$JOB_DIR/base"   --archive "$JOB_DIR/candidate-archive.json" --plan "$JOB_DIR/change-plan.json"   --web-root "$WEB_ROOT" --work "$WORK" --out "$JOB_DIR/archive-check"
```

### 新增专题

1. 在编辑源与候选完整 catalog 中增加正式专题，保留稳定 ID 和成员作品关系；完成 release 发布后，再把 ID 加入最新 `topic-directory.json.topicIds`。仅创建目录元数据不能代替正式专题内容。
2. 为该 ID 合并 `topics[id]` 展示配置，通常补充标签；封面可省略或选专题内作品。默认推荐权重为 1，不因新增就把所有专题设成最高权重；用户要求仅列表展示时设置 `homeHidden: true`。
3. 对目录候选使用 `check --snapshot … --directory … --plan …`，计划中 `directory: true`。若刚切换 release，重新取得基线再校验目录，不能拿旧版快照校验新专题。发布前比对最新远端配置，保留其他专题和未知字段。
4. 冷启动后在“全部专题”核对新增卡片、标签筛选、关键词及作品入口；首页只显示至多 3 个，新增专题当天未抽中不代表上传失败。验证使用专题名、成员画家名或作品名；无需另建专题搜索索引。

仅调整已有专题标签、封面或推荐设置时跳过 release，按上面的单文件配置流程发布即可。完整名单、详情资源与已有收藏均不得因首页名额而删减。

### 维护历史资源映射

另存最新私有 `content/media-history.json`。核对小程序 `server/media-policy/engine.cjs` 的 mergeHistory，增量合并主目录和有效补充图。保留旧 keys、prefixes、artistIds、新旧 thumbnail、preview、delivery、processing.originalUrl 和 DZI 切片前缀。同 image ID 不改所属作品。未知旧记录单列，禁止清空重建。更新前单独比对原始字节，recheck 不涵盖 history。旧 timer 保持停用，禁止高频轮询。历史映射不代替授权服务的策略检查。

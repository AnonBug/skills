# 发布与回滚

## 准备可审查的本地结果

需 Node 22+、可用 Web checkout、已有 OSS 凭据。脚本只读取公开 URL 或生成本地文件，不读取凭据、不上传。查看任务是否已授权更新线上；只要求整理方案时不发布。

```sh
node "$SKILL_DIR/scripts/oss-audit.mjs" snapshot --out "$JOB_DIR/baseline"
# 根据任务，以 baseline/catalog.json 合并生成 candidate-catalog.json 和 change-plan.json。
node "$SKILL_DIR/scripts/prepare-release.mjs" prepare \
  --snapshot "$JOB_DIR/baseline" --catalog "$JOB_DIR/candidate-catalog.json" \
  --plan "$JOB_DIR/change-plan.json" --web-root "$WEB_ROOT" \
  --out "$JOB_DIR/release"
```

WEB_ROOT 为可信 Web 仓库 checkout，须有构建器与搜索语料模块。生成前检查它们是否符合契约；helper 会导入执行这些模块。输出包含 gzip 版本目录、待切换 current.json、verification.json、audit.json，以及本地中间 raw 文件。目录必须不存在，避免混入旧产物。候选 catalog 的增量和配套源文件应保存在本次任务记录中。

不要直接执行旧 `npm run content:publish` 或 `content:build`：它们可能先以过时本地数据重建，并通过旧 publicCatalog 包装筛掉已有浏览图像。helper 调用构建函数，保留候选数据；它不是权利审核器。

检查：所有目标作品仍有正确画家关系；旧作品/图片不意外减少；index/详情/manifest/search-text 属于同一 revision；专题目录引用有效；补充图与黑名单仍能匹配。结构错误停止，警告逐项确认，不因旧历史 hash 警告重写旧版本。

## 上传顺序与元数据

1. 先上传本次新增图片、预览、缩略图及全部 DZI 文件，检查路径、实际格式、尺寸、哈希。没有图片变更时跳过。
2. 上传 `release/gzip/` 的**内容**到 `oss://halfbvg-art-assets/where-is-art/content/releases/<new-revision>/`，保持层级，不多套一层 gzip 目录。
3. 在资产域名验证所有 release 文件及新增资源成功后，才允许切换指针。单 JSON PUT 通常 ETag 为 MD5，但分片上传等方式不能依赖这个假设；不一致时做 GET 验证实际字节哈希。Node fetch 解压后 hash 对照 verification.sha256，HEAD Content-Length 对照 gzipBytes。
4. 发布窗口只允许一个写入者。先运行下方 recheck，再立即切换；若其他 agent 仍在写，应协调完成顺序。前后两次 GET **不是原子锁**，不能保证并发安全。具备可靠条件写接口时可用 ETag 条件提交，否则保持单写入者直到读回完成。
5. 上传保存的待切换 current.json，读回并比较完整内容和索引 hash。记录旧指针作为回滚文件。

```sh
node "$SKILL_DIR/scripts/oss-audit.mjs" recheck --snapshot "$JOB_DIR/baseline"
```

若 current 或任一可变配置变化，停止激活，取新快照并重放增量，不覆盖别人的发布。网络错误最多有限重试（建议 3 次退避），有任何缺失文件即不切指针；生成失败的版本可以留待排查，不要求删资源。

| 对象 | Content-Type | Content-Encoding | Cache-Control |
| --- | --- | --- | --- |
| releases/R 下压缩 JSON | application/json; charset=utf-8 | gzip，必须实际压缩 | public,max-age=31536000,immutable |
| current.json | application/json; charset=utf-8 | 无，helper 输出明文 | no-cache,max-age=0,must-revalidate |
| topic-directory / archive / policy 等可变配置 | application/json; charset=utf-8 | 与实际字节一致 | no-cache,max-age=0,must-revalidate |
| 新哈希图片路径 | 按真实格式 | 通常无 | public,max-age=31536000,immutable |

例如 ossutil v2 的单个压缩 JSON 上传形式如下；先用已安装版本 `ossutil cp --help` 核实参数，旧版 `--meta` 语法不同：

```sh
ossutil cp "$LOCAL_GZIP_JSON" "$IMMUTABLE_OSS_OBJECT" \
  --content-type 'application/json; charset=utf-8' \
  --content-encoding gzip --cache-control 'public,max-age=31536000,immutable'
```

占位变量必须指向本次计划内目标，不写 `--delete` 或全桶同步。若目标 immutable 对象已存在，先比较内容；相同则跳过，不同则停止并生成正确新版本，不能强制覆盖。发布 helper 不上传媒体文件，不能以 JSON 上传成功代替图像检查。

## 可变配置单独发布

- **只改专题入口或展示配置**：保存旧 topic-directory，按线上最新 topicIds 与 topics 配置增量修改，保留未涉及字段，校验引用及可选标签/封面/推荐参数，再更新单文件，不必重建 release。
- **只补已有作品图片**：保存旧 archive，按 image ID 合并；先上传资源，补齐下述 media-history，再上传 archive。同 ID 主图覆盖问题必须改主 catalog。归档更新在客户端新会话生效。
- **黑名单**：优先使用小程序项目 `scripts/media-policy/manage.cjs export <local-file>` 与 `publish <candidate-file>`。它会读取历史映射校验目标、生成新 revision、保存策略版本历史、发布并读回；**它不写回 media-history**。发布前仍须比对最新线上条目，避免旧候选覆盖别人。没有此工具时不能只写 policy 后就声称 OSS 直链已隐藏，需完成 operations.md 所述 worker 核验。
- **联合改目录+release**：多个对象无法一次事务切换。新增专题先上包含专题的 release 再加 directory；删专题先移除 directory 引用再发 release，且不得误删推荐屏蔽用的主题关系。发布前对中间状态做关联验证。helper prepare 只支持 release 本身已与当前可变配置兼容的情况；需联合变更时拆成兼容步骤。

### 新增专题

1. 在编辑源与候选完整 catalog 中增加正式专题，保留稳定 ID 和成员作品关系；完成 release 发布后，再把 ID 加入最新 `topic-directory.json.topicIds`。仅创建目录元数据不能代替正式专题内容。
2. 为该 ID 合并 `topics[id]` 展示配置，通常补充标签；封面可省略或选专题内作品。默认推荐权重为 1，不因新增就把所有专题设成最高权重；用户要求仅列表展示时设置 `homeHidden: true`。
3. 对目录候选使用 `check --snapshot … --directory … --plan …`，计划中 `directory: true`。若刚切换 release，重新取得基线再校验目录，不能拿旧版快照校验新专题。发布前比对最新远端配置，保留其他专题和未知字段。
4. 冷启动后在“全部专题”核对新增卡片、标签筛选、关键词及作品入口；首页只显示至多 3 个，新增专题当天未抽中不代表上传失败。验证使用专题名、成员画家名或作品名；无需另建专题搜索索引。

仅调整已有专题标签、封面或推荐设置时跳过 release，按上面的单文件配置流程发布即可。完整名单、详情资源与已有收藏均不得因首页名额而删减。

### 维护历史资源映射

worker 合并的是 `media-history.json` 和当前主 catalog，**不直接读取 media-archive**。因此仅补充 archive 的图像必须同时登记历史映射，否则客户端 hidden 生效但直链可能不受控。archive 与 history 的 images 是两种不同结构，不能互相复制。

读取并另存最新 `content/media-history.json`（通用 snapshot 脚本未包含它），使用小程序 `server/media-policy/engine.cjs` 的 `mergeHistory` 增量生成：先合并当前 catalog，再将已知作品的候选 archive 图像作为 catalog.images 合并。所得 `{schemaVersion:1, images:[{id,artworkId,artistIds,keys,prefixes}]}` 保留旧 keys/prefixes/artistIds 的并集，同图像 ID 不得改所属作品。不能以新图列表重建整个 history。未知作品的旧 archive 记录保留原记录并单独核查，不为通过脚本虚构作品。

新增/替换图片时核对历史映射包含新旧 thumbnail、preview、delivery、processing.originalUrl 和 DZI `_files/` 前缀。对主 catalog 更新，worker 会持续合并到本地 history，但持续维护 OSS history 可避免快速切版与服务器重建时丢历史。上传 history 前单独重新 GET 比较旧快照，纳入同一个单写入发布窗口；发生变化需再合并。通用 recheck 只覆盖 current 和三个客户端可变配置，**不代替此项比较**。先上传资源再合并 history；隐私/版权紧急隐藏时还须核验 worker 实际访问结果。

## 验收与回滚

远端重新 snapshot；核对 revision 确为新版本而非回退。检查每个变更作品详情、thumbnail/preview/delivery，DZI 至少覆盖最低/最高级瓦片和完整本地文件清单。核对新增画家目录、关键词搜索、AI 搜索语料覆盖及下载限制。实际调用付费 AI 仅在验证任务需要且已有授权时进行，语料结构验证本身不需调用模型。

小程序真正结束旧实例再进入；确认有效 revision、指定画家作品列表、高清查看。Web 新会话验证同一组 ID。只检查了 HTTP 时报告为接口检查，不能说真机通过。不要靠“小程序旧 check-remote 脚本 exit 0”判成功：部分旧脚本没启用 media-policy/archive，会退到旧 approvedFallbackRevision，必须明确断言实际加载 revision 等于 current。

回滚需仍持有发布窗口且线上指针正是本次新版本；若有人又发布了更新，先协调或重放修正，不直接覆盖。确认旧 release 完整后恢复原 current JSON 和正确元数据，读回验证；不删除新旧 release 或图片。分别恢复本次改过的可变配置，避免引用不存在专题。**黑名单回滚要用旧 entries 生成新的 revision**，不能复用一个 revision 配不同内容。

OSS 行为参考：[对象元数据](https://www.alibabacloud.com/help/en/oss/user-guide/manage-object-metadata-10)、[ossutil cp](https://www.alibabacloud.com/help/en/oss/developer-reference/cp/)。

# 更新不生效、推荐与图像策略

## 分层定位

| 现象 | 应核查的层 |
| --- | --- |
| 只看到画家，没有作品 | current catalog 的作品 artistIds 是否含目标画家；仅上传 media 文件或画家记录不会创建作品关系 |
| 作品有了但没图 | 主 index 是否有 whole/reference + thumbnail + publicationStatus；archive 是否有同作品、新 image ID；主 ID 是否遮住补图；是否命中 hidden |
| 大图失败 / 拉伸 | 详情 URL 的双层 revision；preview/delivery 真正尺寸、比例和画面；DZI 资源完整；合法域名与 HTTPS |
| 修改后重启仍旧 | current 是否切换；index 与目录是否合法；是否进入 approvedFallbackRevision；不是先删缓存就结案 |
| 专题未出现 | 先检查 topic-directory 的 topicIds 及当前 release；小程序 1.0.47 起首页最多 3 个，完整名单在全部专题页，还须检查 homeHidden 和已有推荐屏蔽规则 |
| AI 没搜到但关键词有 | search-text-v1 是否同 revision，作品 description/个体导读是否有内容；AI 检索合并逻辑属服务端代码，不能靠补图解决 |
| 新内容没立即进 feed | 服务端刷新时机、客户端已有游标/会话、图像和策略过滤；不要恢复旧扩展池 |

小程序 catalog/index/archive 在一次 App 会话中缓存；作品详情缓存最多 24 项。冷启动重取入口，页面返回不是重新加载目录。Web 同样应开启新会话检验。小程序特定结构校验错误或入库批次专题可触发 approvedFallbackRevision；不是所有网络失败都回退，topic-directory 无效也可能直接报错。

### 主推荐与每日一画不同

首页 feeds：`https://stats.halfbvg.com/api/recommendations`。当前服务从完整 catalog/index + archive + media-policy 取图，无需单独扩展池。通常在请求时每 60 秒检查入口；失败短暂退避。已有游标固定推荐会话，新增内容应以新会话验收，不要求正在翻页的列表中途改集合。随机分页检查同会话跨页重复，不能只比较两次新会话。

当前 `miniprogram/lib/recommendation-catalog.js` 排除主题 ID：`danae`、`stories-of-zeus`、`rococo-myth-and-love` 的作品，符合用户不主动推荐相关裸体题材的要求。专题仅退出首页可在 topic-directory 设置 `homeHidden: true`；退出全部专题目录则移除 `topicIds` 中的 ID。**不要把这些完整 topics 关系一并删掉**，否则可能让作品重新进入推荐。若后续数据模型改成独立标签，应同步客户端/服务端过滤后再迁移，不能靠 OSS 随意新造一个客户端不读的字段。

每日一画：`https://stats.halfbvg.com/daily-art.json`，来源为单独审核的 `content/daily-art-pool.json` 及排期/发布脚本 `scripts/daily-art/publish.cjs`。普通作品入库不自动进入该精选池，除非任务明确要求调整每日一画，否则保持它不动。

AI 搜索语料由 Web `server/ai-search/corpus.mjs` 生成，包含 description 与 scope 为 individual 的导读正文及来源。新 release 必须附 `search-text-v1.json`；仅图片补充无需重新生成语料。库中作品没有文本不一定有语料 document，但关键词仍应能按标题/画家检索；不能编造资料填充。

AI 读图是另一份独立输入：见 [视觉标注发布](visual-search.md)。搜索请求 `visualAnnotations: true` 时约每 60 秒检查标注入口与补充图片目录；文件上传成功不等于已进入搜索。验收须检查接口的 `visualRevision`、`visualCount`、`visualStale` 和实际证据字段，尤其注意入口 revision 算法及图片身份关联。

### 黑名单的两层生效

小程序启动、回前台及约每 60 秒检查策略；同 revision 配不同 entries 会被拒绝。刷新失败沿用最近有效策略，超过约 10 分钟未能验证时采取隐藏图像的保守行为。因此网络/策略发布问题可能表现为“全没图”，先看策略更新时间与状态。

服务端 media-policy worker 读取策略和 media-history，按历史资源 URL 对 where-is-art/media、assets 前缀对象标记 `art_display_hidden=true`。保留历史版本资源映射，包括 processing.originalUrl 与 DZI 瓦片前缀；仅查当前 catalog 会漏掉旧直链。worker 不直接读取 media-archive，补充图的历史映射维护见 [发布文档](publishing.md#维护历史资源映射)。worker 通常一轮完成后约 30 秒再跑，切片多时可能更长。

已有服务器路径（不包含账号或密钥）：

- 服务代码 `/opt/halfbvg-media-policy/current`
- 状态 `/var/lib/halfbvg-media-policy/{status,heartbeat,managed,history}.json`
- 用已授权连接读取 systemd/journal 日志与上述状态，核对 revision、待处理/错误条目。不能因客户端已不显示就声称 OSS 对象已拒绝访问。

在现有部署验证 hidden 的一个普通图和一个旧版本/DZI 路径是否受控，恢复时确认 worker 清除相应标记；不要为了验证直接改桶 ACL。view_only 是产品下载限制，不让公开图 URL 变成私有，也不能撤回已保存文件或所有第三方缓存。不得承诺绝对防下载。

### 典型任务走法

1. **“达利补在 media 下，为何没看到？”**：查对象不是终点；查作品存在、artistIds、主/补充图 ID 优先级、资源 URL 与策略。更新正确记录，不能只重排 OSS 文件夹。
2. **“给画家加五件作品”**：线上快照→作品/图像/来源/馆藏增量→保持 IDs 与其余全部记录→新 release→先资源后指针→同一 revision 的画家页与搜索验收。
3. **“暂时隐藏这张图”**：保留作品、收藏和资源；增量加 image hidden；校验策略和历史映射→发布新策略 revision→客户端刷新+worker 状态+资源访问检查。
4. **“移除某个专题入口”**：修改 topic-directory，保留原作与媒体；查是否还需“不主动推荐”，当前只有移除入口不会自动达到该要求。

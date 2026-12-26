# 更新不生效、推荐与图像策略

## 分层定位

1. 用私有身份获取 OSS `content/current.json`，读 Web 和小程序各自的 `/api/media/content/current.json` 与 `/api/media/status`。对照 `art-media` 实际打开的数据库指针、archiveHash 和策略版本。线上接口是精简视图，不能用于“修复”OSS 的完整指针。
2. 按稳定 ID 查当前和候选 release。给新旧版各取快照。用 `media-inventory.mjs` 核对物理目录，用 `media-check.mjs` 和与部署匹配的代码试建库。已有新 release 但两端查询 200 且 artworks 为空时，先看该版本是否生效。核对变更数量和真实上传时间，不凭目录时间推断谁回滚了版本。
3. 当前 R 与数据库不一致，或 archive 与本地哈希不一致时，服务会令 `freshUntil=0`，需要有效策略的请求可返回 503。查最近的切换、OSS 权限与内网、账号状态、策略同步、监控和熔断。优先恢复一组已经验证过的匹配版本。禁止单独强改指针、清空黑名单或开放 OSS。
4. 同时查旧画和指定新作。Web 通过作品 ID 批查与画家分类查找，小程序通过 works 与 artist 分页查找。两端均核对详情和图像记录，见 [数据契约](contracts.md)。已打开的页面或小程序会话可能固定旧 R，Web 新开页面，小程序真正冷启动。不要只看首页推荐。
5. 有标题无图时查 whole/reference、publicationStatus、rights、真实宽高、补图 ID、策略，以及匿名 session、短期票据与 `file/` 的响应。区分元数据、会话失败、429、过期和回源错误。对比真实文件头、Content-Type 与缓存命中。虚拟 `thumb.webp` 可对应 JPEG。DZI 另查描述、图幅、瓦片层级与坐标。
6. Web 或小程序某一端单独异常时检查入口域名和 Caddy 对 mini 请求头的处理、请求超时、匿名会话、客户端缓存、文件格式识别。详情或查看器异常时核对同一 R 下的双层 revision。完整目录不能作为首屏诊断的强制下载项。

### 主推荐与每日一画不同

首页 feeds：`https://stats.halfbvg.com/api/recommendations`。推荐服务可能有独立数据源和缓存，先核对实际部署的读取端、刷新状态和过滤规则。旧扩展池不作为作品入库入口。已有游标固定推荐会话，新增内容应以新会话验收，不要求正在翻页的列表中途改集合。随机分页检查同会话跨页重复，不能只比较两次新会话。

当前 `miniprogram/lib/recommendation-catalog.js` 排除主题 ID：`danae`、`stories-of-zeus`、`rococo-myth-and-love` 的作品，符合用户不主动推荐相关裸体题材的要求。专题仅退出首页可在 topic-directory 设置 `homeHidden: true`；退出全部专题目录则移除 `topicIds` 中的 ID。**不要把这些完整 topics 关系一并删掉**，否则可能让作品重新进入推荐。若后续数据模型改成独立标签，应同步客户端/服务端过滤后再迁移，不能靠 OSS 随意新造一个客户端不读的字段。

每日一画：`https://stats.halfbvg.com/daily-art.json`，来源为单独审核的 `content/daily-art-pool.json` 及排期/发布脚本 `scripts/daily-art/publish.cjs`。普通作品入库不自动进入该精选池，除非任务明确要求调整每日一画，否则保持它不动。

AI 搜索语料由 Web `server/ai-search/corpus.mjs` 生成，包含 description 与 scope 为 individual 的导读正文及来源。新 release 必须附 `search-text-v1.json`；仅图片补充无需重新生成语料。库中作品没有文本不一定有语料 document，但关键词仍应能按标题/画家检索；不能编造资料填充。

AI 读图是另一份独立输入：见 [视觉标注发布](visual-search.md)。搜索请求 `visualAnnotations: true` 时约每 60 秒检查标注入口与补充图片目录；文件上传成功不等于已进入搜索。验收须检查接口的 `visualRevision`、`visualCount`、`visualStale` 和实际证据字段，尤其注意入口 revision 算法及图片身份关联。

### 策略与历史数据

`media-policy.json` 由图片服务定期验证。检查 `access.mjs` 中的 revision、updatedAt 及条目规则，确认服务实际接受了新 revision。Web 目录按策略过滤，小程序还会本地判断，受限图像在授权和交付时都应被拦截。隐藏测试使用已有受限样本，并选普通画作作对照。记录 403、503 等状态，无需记录完整文件票据。

`halfbvg-media-policy.timer` 已停用，不得恢复。历史 `media-history.json` 只在必要时增量维护。不能假设后台会自动写入或清除对象标签。桶、对象 ACL 和已有拒绝策略独立保留。普通图片旧直链也应匿名拒绝。view_only 限制产品下载，无法撤销已保存图片。若发现来自历史入口的异常访问，单独记录并按授权处理。

推荐、每日一画和搜索服务可能仍有依赖旧域名的脚本。先确认线上实际读取端、缓存和私有化适配；不得通过恢复匿名访问解决。

# OSS 数据契约

## 客户端读取图

所有路径相对 `https://assets.halfbvg.com/where-is-art/`：

```text
content/current.json
  └─ releases/<revision>/
       ├─ catalog.json                 完整数据，维护与服务端使用
       ├─ catalog-index.json           两端目录、列表、缩略图
       ├─ image-manifest.json          作品到图像的映射
       ├─ search-text-v1.json          AI 搜索文本语料
       └─ artwork-details/<revision>/<artworkId>.json
content/topic-directory.json           公开专题名单、顺序及可选展示配置
content/media-archive.json             补充图像记录，非自动目录扫描
content/media-policy.json              图片黑名单
content/media-history.json             黑名单服务使用的历史资源映射
annotations/visual-semantics/current.json 视觉标注批次入口，独立于作品 release
media/<collection>/<artworkId>/<hash-prefix>/...
assets/...                            保留的历史资源路径
```

详情实际是 `content/releases/R/artwork-details/R/ID.json`，不能漏掉第二个 R。上传目录命名本身没有画家归属语义；`artistIds` 才决定作品在哪位画家下出现。

### current.json

```json
{
  "schemaVersion": 1,
  "revision": "0123456789abcdef0123",
  "index": "releases/0123456789abcdef0123/catalog-index.json",
  "catalog": "releases/0123456789abcdef0123/catalog.json",
  "images": "releases/0123456789abcdef0123/image-manifest.json",
  "indexSha256": "解压后的索引文件字节的完整 SHA-256",
  "artworkCount": 1,
  "imageCount": 1
}
```

新版本 revision 使用 `sha256('art-atlas-content-v1\n' + JSON.stringify(catalog)).slice(0,20)`。固定候选对象序列化结果，不在计算后改顺序、元数据。旧线上版本曾出现 catalog hash 与 revision 不同：读取按真实指针，保留历史版本；这不要求改写旧 release，但须确认对应 `search-text-v1.json` 存在，避免 AI 服务缺语料时校验回退失败。

### 完整 catalog 与关联

| 数组 | 必需关联与维护要点 |
| --- | --- |
| periods | 稳定 `id`、`category: china/foreign`；保留现有年代与风格分组 |
| artists | `id/name/category/periodId`；作品通过 artistIds 归属，留意 directoryVisible |
| artworks | `id/title/artistIds`；详情中的年代、材料、尺寸、故事、导读、来源按已有 schema 增量维护 |
| images | `id/artworkId/role` 关联作品；保留来源、许可、尺寸、三档资源及 rights |
| topics | `id/title/artworkIds`，仅编辑专题，不保存入库批次 |
| venues | `id/name` 与已有地点资料；坐标格式沿用客户端 schema |
| holdings | `artworkId/venueId` 指向现存记录；收藏地不等于当前展出 |

ID 用 ASCII 字母数字、`-_.`，首字符字母数字，最多 200 字符，唯一且稳定。作品、画家和专题收藏都依赖 ID；不能为改中文名而换 ID。不同版本或同名作品不靠标题去重。

`catalog-index` 是投影，不是编辑源。它保留完整 periods/artists/topics；作品只保留 id/title/artistIds/imageStatus；图像保留 whole/reference 的 id、artworkId、role、thumbnail.url、publicationStatus、rights。当前构建器仅在有 rights 时输出后两项，因此新增主目录浏览图须有真实的 rights 对象。详情保留 `{work, images}` 全字段。

### 画家目录地区（2026-12-15 起）

画家新增 `directoryRegion`，可选值 `china`（中国）、`western`（欧美）、`japan`（日本）、`russia`（俄罗斯及前苏联）。新客户端优先按它展示目录；`category: china/foreign` 保留给旧客户端、推荐服务和历史数据，**不要把 category 改成四分类**。中国画家的现有分类和朝代不变，未填 directoryRegion 时仍归中国。

- 新增外国画家时显式填写 directoryRegion；已有值必须保留，不能让批量导入覆盖。国别说明 `countryLabel` 保留实际国别、历史时期与活动地区，不用栏目名替换它。
- `periodId` 仍表达朝代、时期或流派。同一流派可同时出现在欧美与俄苏目录，各入口仅显示本地区画家；无需复制流派或更改画家/作品 ID。
- 兼容旧目录时：先保留中国 category；其余按 countryLabel 的主要归属开头，日本→japan，俄国/俄罗斯/苏联→russia，其余→western。“法国；生于今白俄罗斯”不因出生地改归俄苏。复杂跨国归属应通过 directoryRegion 明确维护，不随意改写国籍。
- 完整 catalog 与 catalog-index 都必须保留 directoryRegion。Web 旧 `foreign` 路由兼容映射为 `western`。发布仍需完整新 release，不能只覆盖 index；中国分组、作品关系、图片许可及专题不随目录调整改变。
- Web 的 `scripts/migrate-artist-regions.mjs` 可对新鲜完整基线生成可重放候选和变更计划，保持已有显式归类。它不上传、不从本地旧 catalog 覆盖线上。

### 专题目录与首页推荐（小程序 1.0.47 起）

`topicIds` 仍是公开专题目录的唯一名单，必须指向当前 release 的正式专题；`topics` 是可选展示配置，以专题 ID 为键，不能让名单外的专题自动进入目录。首页的 3 个名额由客户端选择，**不要把 topicIds 截成 3 个**。名单控制目录发现入口，不是访问权限：移除后已有直达链接或收藏可能仍可访问。保留未知字段，不重建或覆盖其他 agent 的配置。

```json
{
  "schemaVersion": 1,
  "topicIds": ["rembrandt-self-portraits"],
  "topics": {
    "rembrandt-self-portraits": {
      "tags": ["人物", "自画像"],
      "homeWeight": 1,
      "homeHidden": false
    }
  }
}
```

- `tags`：最多 6 个不重复、去首尾空白的非空字符串，每个不超过 16 个字符；用于标签筛选及搜索。省略时读取专题本身的 tags，再回退中国/西方绘画。
- 新专题通常补 1–3 个与内容相符的简短标签，优先复用现有标签，例如“人物”“自画像”“动物”“神话”；可加更具体的子题材。不要写无依据的标签、整句广告或为搜索堆词。筛选标签来自配置，不必把标签塞进专题标题。
- `coverArtworkId`：可选，必须属于该专题的 artworkIds。该画无可用缩略图或被图像策略隐藏时，自动回退另一件可用作品；无图时用占位。
- `homeWeight`：可选数字 1–5，默认 1；提高抽中概率，不保证固定置顶。
- `homeHidden: true`：仅退出首页推荐，仍在全部专题页及其搜索中。退出公开目录须从 `topicIds` 移除；保留全量专题关系，尤其是用于推荐屏蔽的关系。
- 小程序首页最多 3 个专题；候选排除空专题、homeHidden 和现有推荐屏蔽专题。超过 3 个时按北京时间日期稳定抽样，同时降低标签、作品、画家高度重叠的组合。同一份目录在同一天不因返回页面重排；少于等于 3 个候选沿用名单顺序。没有个人画像，也不保证每天完全不重复。
- 全部专题按 `topicIds` 顺序展示；标签和关键词组合筛选，关键词覆盖专题标题、描述、标签、成员画作名和画家名。本地搜索不调用 AI。客户端对非法可选值容错，不代表发布器可以写入错误配置。
- 仅改这些配置无需生成新 release；按发布流程备份、增量合并并核对新鲜基线，单文件发布后冷启动小程序验证。旧客户端忽略可选配置，Web 是否消费这些新字段须检查当前实现，不能假定同步支持。

### 图片分层

- `thumbnail`：列表与卡片，通常约 320 像素。不要给它原图 URL。
- `preview`：详情和高清浏览初始占位，通常最长边约 1280，不放大小图。
- `delivery`：大图浏览才使用；`kind: image` 原比例 JPEG/WebP 或 `kind: dzi` 完整切片。
- 顶层 width/height 记录交付画面的真实尺寸，不能拿方形缩略图尺寸代替。保留预览与高清相同画面范围和宽高比；缩略图可按产品需要裁切。
- 新对象用内容哈希目录（常用完整源图 SHA-256 的前 20 位）；sourceHash 保存完整 SHA-256。原图变化用新路径，不能覆盖 immutable URL。
- DZI 同时上传描述文件和全部瓦片，核对 TileSize/Overlap/Format 与 `_files/<level>/<x>_<y>`；只有 `.dzi` 返回 200 不算成功。
- 同时维护主 catalog 和媒体来源清单中的真实 sourceUrl、sourceImageUrl、credit、license、licenseUrl、尺寸、处理记录。字段是事实，不为通过校验改写许可结论。
- 原图来源可在机构域名；客户端 thumbnail/preview/delivery 使用现有资产域名或相对 `media/`、`assets/` 路径。新外域需要另行配置小程序合法域名，不能靠内容更新解决。

### 补充目录与黑名单

`media-archive.json` 为 `{schemaVersion:1, updatedAt, images:[完整图像记录]}`。只接入当前 catalog 已有作品且主目录不存在的 image ID；主目录同 ID 优先。补图至此不能让新作品或新画家自动出现，也不能用它覆盖主目录坏 URL。迁移补图进主目录时保持 ID、来源、权限，并检查黑名单仍命中。

`media-policy.json` 为 `{schemaVersion:1, revision, updatedAt, entries:[]}`，entry 为 `{scope:'artist'|'work'|'image', id, state:'hidden'|'view_only', ...已有说明字段}`。同 scope:id 只能一条；hidden 优先。更新 entries 必须更新 revision 与 updatedAt。当前实现最多 50000 条。

- 无条目：维持资源本身权限，不需维护白名单。
- view_only：允许浏览但禁下载；资源本身可浏览不代表获得版权许可。
- hidden：两端隐藏图像；服务端 worker 进一步标记历史对象，保护资源直链。
- 删除条目：恢复原有权限，不自动获得下载许可。

保留 review-required 的真实状态；未知权利不得改成 cleared。新增仅供浏览的主目录图像可沿用版本 1 rights schema，download 为 false，display 等字段与实际审核证据一致；客户端启用媒体策略时可展示 review-required。下载还由 rights.js 判断，不能只移除黑名单就承诺可下载。下载许可必须有来源证据，不以“如有问题联系下架”替代授权判断。

## 变更计划

这是机器可检查的任务范围，示例 ID 须替换为真实目标；空数组表示不允许变化：

```json
{
  "artists": ["target-artist"],
  "artworks": ["target-work"],
  "images": ["target-work-whole"],
  "periods": [], "topics": [], "venues": [],
  "holdingWorks": ["target-work"],
  "remove": {"images": []},
  "reorder": [],
  "directory": false,
  "archive": [], "archiveRemove": [],
  "policy": [], "policyRemove": []
}
```

主数组字段允许对应 ID 新增/修改；remove 显式允许删除；reorder 填需要改顺序的主数组名。holdingWorks 允许指定作品的馆藏关系变化。directory 为 true 才允许修改 topic-directory（含 topicIds 和可选展示配置）。archive/archiveRemove 填 image ID；policy/policyRemove 填 `scope:id`。仅可变配置更新也传 `--plan`，避免覆盖其他 agent 的条目。

## 找到可重放编辑源

先用 `rg` 按稳定 ID 搜索 `content/`，不要只按画家文件名猜测：

- 常用 `foreign-catalog.json` / `foreign-media-manifest.json` / `foreign-sources.json`，以及 masters、oss-import、tang、wu-daozi、published-munch 等对应文件。
- 导读在 `content/artwork-guides/` 与已有 corrections；正式专题在 `content/curated-topics.json`。
- `content/media-index.json` 是资源盘点，不是客户端内容入口。没有完整本地媒体树时不要跑全量 media:index 重建，否则会丢掉线上记录；改为增量合并。
- 源文件名、npm 命令可能变化，以当前仓库实现为准；提交的增量源或补丁必须能重放到最新线上基线。不得把线上 20 MB+ 快照、图片、凭据混入技能仓库。

核对实现位置：小程序 `miniprogram/lib/{content,media-policy,rights,recommendation-catalog}.js`；Web `src/infrastructure/contentDelivery.ts`；构建 `scripts/build-content-delivery.mjs`；搜索 `server/ai-search/corpus.mjs`。规则变动时更新本技能与测试，而不是绕开报错。

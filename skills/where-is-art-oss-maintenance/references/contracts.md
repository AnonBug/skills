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
content/topic-directory.json           首页正式专题的 ID 与顺序
content/media-archive.json             补充图像记录，非自动目录扫描
content/media-policy.json              图片黑名单
content/media-history.json             黑名单服务使用的历史资源映射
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

主数组字段允许对应 ID 新增/修改；remove 显式允许删除；reorder 填需要改顺序的主数组名。holdingWorks 允许指定作品的馆藏关系变化。directory 为 true 才允许修改首页 topicIds。archive/archiveRemove 填 image ID；policy/policyRemove 填 `scope:id`。仅可变配置更新也传 `--plan`，避免覆盖其他 agent 的条目。

## 找到可重放编辑源

先用 `rg` 按稳定 ID 搜索 `content/`，不要只按画家文件名猜测：

- 常用 `foreign-catalog.json` / `foreign-media-manifest.json` / `foreign-sources.json`，以及 masters、oss-import、tang、wu-daozi、published-munch 等对应文件。
- 导读在 `content/artwork-guides/` 与已有 corrections；正式专题在 `content/curated-topics.json`。
- `content/media-index.json` 是资源盘点，不是客户端内容入口。没有完整本地媒体树时不要跑全量 media:index 重建，否则会丢掉线上记录；改为增量合并。
- 源文件名、npm 命令可能变化，以当前仓库实现为准；提交的增量源或补丁必须能重放到最新线上基线。不得把线上 20 MB+ 快照、图片、凭据混入技能仓库。

核对实现位置：小程序 `miniprogram/lib/{content,media-policy,rights,recommendation-catalog}.js`；Web `src/infrastructure/contentDelivery.ts`；构建 `scripts/build-content-delivery.mjs`；搜索 `server/ai-search/corpus.mjs`。规则变动时更新本技能与测试，而不是绕开报错。

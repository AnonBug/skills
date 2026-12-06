# 货币目录与资源契约

修改数据时读取。以本次公开入口及所引用国家包为基线；下列 ID 和字段来自现有人民币读取协议，不是待上传的完整模板。

## 公开入口与资料源

公开 `currency-atlas/catalog.json` 的结构：

| 字段 | 约定 |
| --- | --- |
| `schema` | 当前为 `1` |
| `revision` | 非空版本标识，供追踪；可用日期或哈希，不是加载新内容的开关 |
| `countries` | 国家代码 → `{name, region}`；人民币代码 `cn` |
| `files` | 国家代码 → 完整国家 JSON URL；可为相对入口的路径 |
| `routes` | 展板 ID → 国家代码；新增/删除展板时同步 |
| `circulation` | 第四套人民币流通实物映射，按 `itemId`、版别索引定位；与国家包一起维护 |
| `media` | `original`、`preview`、`medium` 各为以 `/` 结尾的目录或含 `{name}` 的 URL 模板 |
| `counts` | 可选 `{countries, items, tables}`；统计全体国家，不是本次增量 |

资源 URL 应为公开 HTTPS，不含账号、临时签名或凭据。相对 URL 以公开入口地址为基准；不要把旧服务器 `/catalog/releases/...` 地址原样放进 OSS 入口，它会解析为资产域名下的路径。

资料源 `v1/catalog/world/current.json` 通常只有 `revision`、`index`、`coverage`，后两者相对于 `v1/catalog/world/`，继续指向版本内 `index.json`、`coverage.json` 和国家文件。它不是公开入口的同一 schema，不能原样复制覆盖公开 `catalog.json`。`v1/catalog/current.json`、旧服务器 `/catalog/current.json` 和仓库开发快照也不是当前展厅入口。

只改中国时：复制最新全球入口，替换 `files.cn`，根据新中国包重建属于 `cn` 的 `routes`，按新旧包差值调整全局统计；保留其他国家及无关顶层字段。中国包无关条目也必须保留。仅修改故事时通常不改图片模板、路由和件数。

## 国家包及稳定 ID

完整国家包包括 `code`、`meta`、`items`、`tables`、`coins`、`measurements`。

- `code: "cn"`；`meta.name` 为“中国”，`meta.sections` 保存套系说明。现有展板 ID 为 `cn1` 至 `cn5`，不能因排序变化重新编号。
- `items[]` 保存 `{id,c,s,kind,den,desc,versions}`。`s` 引用 `meta.sections`；`kind` 为纸币或硬币。稳定 `cn-...` ID 已被展板、故事、流通实物和深链接引用；不能按面额粗暴去重，或补币时整体重排 ID。
- `versions[]` 用 `label` 区分年份/版别。数组索引就是 `tables.items[][1]` 和 `circulation[itemId][vi]` 的关联键。追加通常比插入安全；确需重排时重映射所有引用。
- 文件名若为 `cn-<14位十六进制>.json`，哈希是**最终文件字节的 SHA-256 前 14 位**。美化 JSON、修改换行后必须重新算名；不要修改旧哈希路径下的内容。
- `coins` 保留以原图文件名为键的轮廓、尺寸和正反面数据；不能因硬币与纸币同面额而合并。`measurements` 记录真实毫米尺寸与来源，不是扫描像素。

## 原图、正反面与人民币票样

| `mode` | `images` / 背面约定 |
| --- | --- |
| `pair` | 两个文件，顺序为正面、背面 |
| `combined` | 同一图内的正反面；保留现有 `coins` 裁切元数据 |
| `blank` | 一个文件，背面留空；展板的背面裁切为 `null` |

使用 WebP，保留原比例和透明背景。新文件名沿用小写字母、数字、短横线及 `.webp`，用内容哈希避免缓存冲突。来源 URL 保存在 `versions[].sources`，不靠猜测补造背面、币边或尺寸。

人民币的三个层次要分清：

1. `versions[].images` / `sources` 是当前版别的默认实物资料。
2. `versions[].specimen.images` / `sources` 保存原票样，不能被实物替换丢失。现有前端的显式票样切换仅用于 `cn4`；其他套系也可能保留此资料，但不能因此声称都有切换入口。
3. 顶层 `circulation[itemId][vi]` 可为第四套提供实物图片及来源。`cn4` 的 `circulationSheets`、`circulationFrames` 必须与这套实物同步；不能只换详情原图，导致展盘仍用旧票样。

实际毫米尺寸查询优先用 `version.specimen.images[0]`，没有票样才用 `version.images[0]` 作为 `measurements` 键。改文件名要同步这些映射。对于全球纸币，已有 `portraitBack: true` 是竖版背面扫描的对齐提示，不是要求永久旋转整张纸币；保留其含义。

## 预览、展板与中间图

`tables[tableId]` 包含 `c`、`section`、`name`、可选 `year`、`items`、`layout`、`size`、`sheets`，可能还有 `cover` 和流通实物预览字段。

- `items` 每项为 `[itemId, versionIndex, [frontCrop, backCrop]]`；裁切是 `[x,y,width,height]`，单位为对应拼图像素，必须落在 `size=[width,height]` 内。
- `sheets[0/1]` 是正反面拼图，二者对应同一版别、位置、顺序。改图片尺寸、顺序、行列或比例时重新生成拼图及裁切数据。全览和展板都使用这些数据，不是只换一张封面就完成。
- `circulationSheets` 和 `circulationFrames[itemId][side]` 是实物模式的对应拼图及裁切；保留未涉及的 `cover`、`circulationCover` 等兼容字段。
- 非展板默认版别会读取 `preview/desk-<原图文件名>`。对于 `cn4`，实物和票样切换可涉及不同原图，所有实际可选变体都需检查；有 `table.year` 时前端按版别 `label` 中的年份筛选。
- **不要混淆两种矩形**：展板 crop 为 `[x,y,w,h]`；`coins[image].rects` 为 `[left,top,right,bottom]`，配合 `source=[width,height]`。把后者当作宽高会造成旋转、裁切和定位异常。

图片分级是手机内存限制的组成部分：

- `preview`：轻量拼图和替代版别预览，用于全览及展盘初始图。
- `medium`：单张票币最长边 384 像素、WebP 质量 82，不放大小图。可用已生成文件，或沿用 OSS 图片处理模板 `?x-oss-process=image/resize,m_lfit,w_384,h_384,limit_1/quality,q_82/format,webp`。
- `original`：仅单件详情读取正反面高清图。不能为“更清楚”把展盘中间图改成完整原图。

`revision` 更新不意味着必须换所有图片目录。入口的媒体模板是全局的；若切到新根目录，全部被引用图片都要可读，否则应复用已有目录并只添加新哈希文件。不能拿“新版目录里只有新增图片”的根目录替换全局模板。

## 设计故事

放在 `items[].versions[].stories`，不是国家根节点或入口顶层：

```json
{
  "stories": [{
    "id": "s-example",
    "kind": "background",
    "scope": "issue",
    "title": "故事标题",
    "text": "有来源支持的正文。\n可分段。",
    "sources": [{"label": "发行机构", "url": "https://example.com/source"}]
  }]
}
```

正文是纯文本；来源采用 HTTP(S) URL，可带 PDF 页码。保留已有 `id`、`kind`、`scope`、来源与其他故事。网页按数组顺序显示、相同 ID 去重；没有有效正文就不显示小书本图标。补故事不额外添加界面提示或按钮。不同年份的事实不要复制成所有版别都适用。

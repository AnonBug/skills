# 视觉标注进入搜索

维护的是 AI 看图产生的主体、场景、颜色、动作、情绪与检索提示，不是作品名称数据库，也不是用户打开详情时的即时 AI 解读。只补视觉标注无需重建作品 release 或重发小程序；新增作品仍须先走完整目录发布流程。

## 入口与校验

入口为 `oss://halfbvg-art-assets/where-is-art/annotations/visual-semantics/current.json`，结构：

```json
{
  "schemaVersion": 1,
  "revision": "批次数组按下述算法计算的20位哈希",
  "batches": [{
    "manifest": "批次目录/manifest.json",
    "annotations": "annotations.json",
    "manifestSha256": "manifest解压后原始字节的64位SHA256",
    "annotationsSha256": "annotations解压后原始字节的64位SHA256"
  }]
}
```

`manifest` 相对入口目录，`annotations` 相对对应 manifest 所在目录；也可沿用已登记的完整 OSS URL。只允许既定标注目录下的 JSON，不含 query/hash 或跨源地址。旧域名仅用于识别对象，使用授权身份读取私有对象；**不改写 immutable 文件的原字节**，否则文件哈希失效。

入口 revision 必须严格使用 **JavaScript 的 `SHA256(JSON.stringify(batches)).slice(0, 20)`**。它不是完整入口文件哈希、不是 catalog revision，也不是 Python 默认带空格或排序后的 JSON 哈希。保持批次顺序和对象字段顺序，确定候选后只序列化一次：

```javascript
import { createHash } from 'node:crypto';
const candidate = { ...latest, batches: mergedBatches };
candidate.revision = createHash('sha256')
  .update(JSON.stringify(candidate.batches)).digest('hex').slice(0, 20);
const bytes = Buffer.from(JSON.stringify(candidate, null, 2) + '\n');
```

入口校验失败会让服务沿用最近有效快照；冷实例无有效快照时 `visualCount` 可能为 0。不要通过关闭校验或删除旧批次让新入口“通过”。同一作品在多批中出现时，后面的有效条目优先；未涉及批次保持原顺序。

## 批次与图片关联

- manifest 的 `works` 含稳定的 `artwork_id`、`image_id`、`image_url`、`image_sha256` 和相对批次目录的 `annotation_file`；annotations 以 artwork ID 为键。missing_image、reference_only 及非 whole 图不会用于视觉搜索。
- annotations 必须有非空 `description`、`search_text`；`subjects/objects/scene/actions/colors/lighting/composition/visual_style/atmosphere/themes/associations/search_queries` 为数组；`time_of_day/season` 为字符串或 null；`emotions` 为 label、evidence、1–5 整数 intensity 的数组。
- 服务限制：description ≤1500 字符，search_text ≤1600；上述数组各 ≤32 项且每项 ≤160；emotions ≤8 项，label ≤40、evidence ≤500。消费者组合后的画面段落和情绪段落各 ≤500，检索提示合计 ≤2000。输入字段分别合规不保证组合后合规；上传前执行消费者的 `batchEntries/visualPassages` 校验。
- 标注必须与当前作品及同一张 whole 图片对应，图片目录需与当前 thumbnail 的不可变目录一致。2026-12-14 起搜索同时读取主 index 与 `media-archive.json`，主目录同 ID 优先；补充目录不能覆盖主记录或创建作品。图片换路径或换 ID 后需核对标注是否仍有效。
- 截至该次修复：单批最多 20,000 条，入口最多 512 批、512 KiB，合并去重后最多 50,000 件，所有批次累计解码字节最多 128 MiB，单个 JSON 最多 12 MiB。总加载有 30 秒预算及有限并发。达到边界应调整发布组织或经授权升级服务容量，不能删旧标注、截断全量或跳过校验。

## 发布与验收

1. 读取最新入口，按已授权作品增量准备新批次，先上传所有不可变文件。核验 manifest、annotations 和所引用逐画标注文件，核对 SHA256、字段及图片身份。
2. 合并批次名单，按上面的算法生成候选 revision；完整验证全部活跃批次。入口旧 revision 已错时，只能在整份候选重新通过校验后修正，不把“算出新哈希”当作全量验证。
3. 发布前重新 GET 比较入口原字节，发生并发变更就重新合并。保留旧入口及验证报告；更新单个 current.json，Content-Type 为 application/json; charset=utf-8、Cache-Control 为 no-cache,max-age=0,must-revalidate，再读回比较全部字节。其他目录、图像权限不变。
4. 先检查发布工具能否私有读写与验收。若仍依赖匿名公开域名，先适配，不得开放桶。兼容后可运行 `node scripts/publish-visual-annotations.mjs --out JOB_DIR MANIFEST_URL...` 准备候选，加 `--publish` 发布；只修错误入口 revision 使用 `--repair-revision`。先核验工具版本，旧 Web checkout 可能仍使用两万件上限或旧域名，不能直接部署覆盖线上服务。
5. 搜索服务在下一次请求且约 60 秒缓存到期后重查；新标注或补充图片版本会使结果缓存失效，旧分页游标提示重新搜索。检查 `/api/ai-search` 的 `visualRevision` 等于新入口，`visualStale: false`，`visualCount` 符合实际有效关联数；用新标注独有的画面/情绪表述验证返回 `visual_description` 或 `visual_emotion` 证据。先用 keyword 模式检查加载，再用少量已授权 AI 查询验收语义搜索，不为验收遍历调用模型。

作品总数、唯一标注数、实际有效关联数分别统计；不得把批次行数相加当作覆盖量，也不能把“有图作品均已标注”说成所有无图作品都具备视觉信息。接口 HTTP 200 或 `visualRevision` 字段存在本身不代表加载成功。

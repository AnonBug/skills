# 发布、验收与更新不生效排查

发布范围为本次用户要求的货币资料。以下命令是操作示例，执行前替换变量为已核对的对象；不通过创建技能或运行审查来隐式发布。

## 先留基线，再生成候选

使用项目外的 `JOB_DIR` 保存本次入口原始字节、受影响国家 JSON、候选、对象清单及结果，不把私有素材和完整快照提交到 skills 仓库。

```sh
curl --fail --silent --show-error \
  'https://assets.halfbvg.com/currency-atlas/catalog.json' \
  -o "$JOB_DIR/catalog-before.json"
```

根据 `files.cn` 等实际地址下载国家包，不猜最新文件名。必要时读取私有资料源：

```sh
aliyun ossutil cat oss://halfbvg-art-assets/currency-atlas/v1/catalog/world/current.json \
  > "$JOB_DIR/world-current.json"
```

保存候选前后差异：涉及哪些 item/version/table、图片、故事及 `circulation`，哪些国家保持原样；保留未知但无关的字段。不要用 money 仓库的 `public/catalog/` 覆盖线上，它是开发测试快照。

## 资源先就绪，入口最后切换

1. **列出依赖。** 包括默认和替代版别原图、票样、流通实物、拼图、`desk-` 预览、封面及国家 JSON；只改故事时不重新处理已有图片。先验证本地比例、裁切、正反面和真实尺寸。
2. **发布不可变资源。** 新路径使用内容哈希；版本目录可复用未变资源地址。已有 OSS 私有素材采用服务端复制，源对象继续保持私有。例如：

   ```sh
   aliyun ossutil cp \
     "oss://halfbvg-art-assets/currency-atlas/v1/original/$currency_image_name" \
     "oss://halfbvg-art-assets/$currency_public_original_key" \
     --acl public-read --content-type image/webp \
     --cache-control 'public,max-age=31536000,immutable' \
     --metadata-directive REPLACE
   ```

   `currency_public_original_key` 必须位于已核对的 `currency-atlas/published/` 中，与候选 `media.original` 的解析结果一致。普通本地上传同样设置对象 ACL、类型和缓存。不要覆盖旧 immutable URL；若目标已存在，先比较内容/哈希再复用，不能把成功覆盖当作成功发布。
3. **国家包采用新文件名。** 上传最终字节对应的 `cn-<sha256前14位>.json`；对象设置 `public-read`、`application/json`、`public,max-age=31536000,immutable`。数据未 gzip 压缩时不标记 `Content-Encoding: gzip`。
4. **匿名读取验收所有变更对象。** 用网站的 `Origin` / `Referer` 检查 JSON 和图片，包括中间图处理 URL。国家 JSON 返回正确跨域响应（允许本站或 `*`），图片允许本站防盗链来源。只看 OSS CLI 上传成功不够；有鉴权的 CLI 能读不代表浏览器能读。
5. **检查候选入口。** 全局 `countries/files/routes/counts` 与国家包一致，其他国家不丢失，`circulation` 保留版别关联，所有媒体模板能覆盖旧图和新图。可运行 skill 校验器的 `--entry-file` 模式；图片抽查之外，还需逐项验证本次新增/替换对象。
6. **再次读取公开入口并比较基线。** 对象 bytes/hash 与 `catalog-before.json` 相同才继续；不同就暂停切换，重新读、合并、校验，不用旧候选强行覆盖。协作发布时协调单一写入者，避免比较与替换之间另一方同时写入。
7. **最后上传公开入口。**

   ```sh
   aliyun ossutil cp "$JOB_DIR/catalog-next.json" \
     oss://halfbvg-art-assets/currency-atlas/catalog.json \
     --acl public-read --content-type application/json --cache-control no-store
   ```

   `world/current.json` 若属于本次资料源生成流程，可按该流程维护；它不能代替这一步。入口更新不需要 GitHub push 或服务器部署。

读取或上传失败时先报告失败对象并保留旧入口。对明确的瞬时错误可有界重试；缺文件、schema/哈希/权限错误、基线已变化都应修正原因后重新校验，不循环强推。

## 验收

- 重新 GET 公开入口，确认实际 `revision`、`files.cn`、路由和 `Cache-Control: no-store`；不要仅比较版本号，核对实际 JSON 地址与内容。
- 以 `Origin: https://money.halfbvg.com` 检查入口与国家 JSON；以 `Referer: https://money.halfbvg.com/` 检查图片。保持同桶名画及其他站点的现有配置。
- 刷新或重新打开网站。会话不后台刷新目录；已开的详情继续使用加载时的数据是预期行为。
- 从中国全览进入受影响展板，再进入具体版别，确认预览、正反面、比例、旋转及返回位置；第四套涉及实物/票样时按实际可达入口验证两套资源。已有隐藏控件不能当作普通用户可见的切换入口。
- 核对设计故事是否跟随正确版别，手机展盘是否仍使用小图；抽查一个未修改国家，确认全球入口没有退回人民币子集。
- 若有 money checkout：`npm run media:check -- --remote` 校验全部国家、哈希、路由与代表图片；浏览器验收仍独立完成。本地预览默认读取开发快照，不能据此判断线上目录是否更新。

## 常见症状

| 症状 | 优先检查 |
| --- | --- |
| `world/current.json` 新、网站仍旧 | 网页 meta 指向哪个入口；公开 `catalog.json` 的 `files` 是否仍旧。不要启用已移除的同步定时器 |
| `revision` 新、货币没变 | `files.cn` 实际地址/字节是否仍旧；版本标识不是自动查找新目录的指令 |
| OSS CLI 能读，网站 403 | 对象是否仍私有、复制目标是否正确；分别查对象 ACL、JSON CORS、图片 Referer |
| 新币只在大图出现，展盘旧或空 | `sheets`、裁切、流通拼图、替代版别 `desk-` 预览；是否切换媒体根后遗漏旧资源 |
| 正反面错位、旋转异常 | images 顺序、pair/combined/blank、两种裁切矩形、portraitBack、毫米尺寸键 |
| 第一套大量纸币缩放卡死 | 中间图是否实际限制最长边 384；展盘是否误用原图或巨幅拼图 |
| 故事没有入口 | 是否在当前 `versions[vi].stories`，是否有非空 `text`，国家文件是否已切换 |
| 其他国家消失 | 是否用局部国家列表、旧本地快照或只含增量的 manifest 覆盖全球入口 |

## 回滚

保留旧入口、旧国家包及原图。若本次发布有问题，先确认公开入口仍是本次写入的版本/字节，再恢复 `catalog-before.json`，沿用 `public-read`、`application/json`、`no-store`，刷新网站验证。

如果期间已有别人发布，不把整个入口退回旧快照；重新以最新入口合并撤销本次变更。回滚不删除历史素材、不恢复服务器同步任务，也不改网页部署版本。

---
name: where-is-art-oss-maintenance
description: 维护“虫子的艺术小筑”微信小程序与“名画在哪里”Web 共用的阿里云 OSS 作品、画家、专题、图像与图片黑名单；诊断上传后不显示、目录回退、缩略图或高清图缺失。用于内容资源更新与发布，不用于小程序界面改版或账号管理。
---

# 名画 OSS 内容维护

面向执行资源更新的 agent。基础读取协议核对于 2026-12-07、小程序 1.0.34；画家四分类核对于 2026-12-15；专题列表核对于 2026-12-12、小程序 1.0.47；视觉搜索读取规则核对于 2026-12-14 的服务端修复。线上版本与数量会变化，每次重新读取，不能把本文日期或旧修订当作发布基线。

## 选择维护入口

| 请求 | 实际维护入口 |
| --- | --- |
| 作品、画家、朝代流派、馆藏、专题内容 | 合并线上完整 catalog，生成完整新 release，最后切换 `content/current.json` |
| 已有作品补图 | 主目录图像记录，或 `content/media-archive.json` 补充记录；只上传 `media/` 不会被发现 |
| 专题名单、标签、封面与首页推荐 | `content/topic-directory.json`；引用当前 release 已有的正式专题，字段见数据契约 |
| AI 读图标注进入搜索 | `annotations/visual-semantics/current.json` 及批次 manifest/annotations；读 [视觉标注发布](references/visual-search.md) |
| 隐藏图像、仅浏览禁下载、恢复原权限 | `content/media-policy.json` 黑名单；不重发小程序 |
| 每日一画 / 首页 feeds | 两套系统；读运维参考，不能把入库批次当专题或旧扩展池 |

开始前读 [数据契约](references/contracts.md)。发布时读 [发布与回滚](references/publishing.md)；新增专题按其中“新增专题”流程同步名单与标签。排查更新不生效、推荐、黑名单时读 [运维与排查](references/operations.md)。

## 环境与范围

- 公开资源：`https://assets.halfbvg.com/where-is-art/`，内容在 `content/` 下。
- Bucket：`halfbvg-art-assets`，地域 `cn-shanghai`，对象前缀 `where-is-art/`。使用现有凭据；技能不携带密钥、不修改桶权限。
- Web 仓库：`https://github.com/AnonBug/where-is-art`。已有工作区可能有其他 agent 的未提交内容，使用独立 checkout 或导入已核验构建模块。
- 本地项目通常名为 `名画在哪里-小程序`、`达·芬奇名画地图`，只用于发现，不能假设其他机器有原作者的绝对路径。
- 脚本只读远程或准备本地文件，不自动发布。任务只要求检查、方案、准备时到本地结果为止；明确要求更新线上资源时完成该范围发布，不重复申请同意。缺权限时留下可发布结果并说明具体缺少什么。
- 资源更新不等于微信提审、发布小程序或部署网站；不要顺带执行，也不要上传 ChatGPT 云端。

## 工作流程

1. **读取基线**，输出到项目外的独立目录，避免开发工具监听数万文件：

   ```sh
   node "$SKILL_DIR/scripts/oss-audit.mjs" snapshot --out "$JOB_DIR/baseline"
   ```

   `SKILL_DIR` 为本技能目录，`JOB_DIR` 为本次工作目录。脚本下载当前指针、完整目录、索引及三个可变配置；读取期间基线变化就停止，只输出摘要。

2. **按稳定 ID 合并增量**。以快照 `catalog.json` 为候选基线，同时将更新写回真实编辑源或可重放补丁。不能以本机旧 `public/catalog.json` 覆盖线上。保留画家、作品、专题 ID；同名不同版本不合并。入库/补图批次不写进 `topics`。

3. **准备图片和证据**。新路径使用哈希目录，旧 immutable URL 不覆盖。分别维护 thumbnail、preview、delivery；记录真实来源、署名、许可、尺寸及文件哈希。未知许可保持未知，不伪造 `cleared`、下载权限或来源哈希。无争议图片无需额外登记黑名单。

4. **检查变更范围**。创建允许变更 ID 清单，见 [计划格式](references/contracts.md#变更计划)。

   ```sh
   node "$SKILL_DIR/scripts/oss-audit.mjs" check \
     --snapshot "$JOB_DIR/baseline" --catalog "$JOB_DIR/candidate-catalog.json" \
     --plan "$JOB_DIR/change-plan.json" --out "$JOB_DIR/audit.json"
   ```

   可另加 `--directory`、`--archive`、`--policy` 指向候选配置。计划来自任务范围，不能把意外全量删除照抄成允许清单来通过检查。

5. **本地生成**。完整目录更新用 `prepare-release.mjs`，仅写本地。它直接调用 Web 构建函数，不走旧许可筛除包装。索引、详情、映射、搜索语料必须属于同一修订；单改可变配置无需生成新 release。

6. **发布与验收**。按发布文档先上传、核验新资源和不可变版本，再切换指针。发布窗口只允许一个写入者；基线变化就重新读取、合并、校验，不强行覆盖。读取/补传有界重试，失败不切换到不完整版本。

7. **记录结果**。报告新旧 revision、变更数量、目标文件、抽查结果和回滚位置。区分文件上传、指针切换、客户端冷启动验收。只做 API 校验时不能声称真机验证通过。

## 不可丢失的约定

- 小程序不扫描对象存储。作品先存在于当前 release，补充图才会被接入；主目录的同名 image ID 优先，补充目录不能覆盖旧值。
- 公开专题名单与完整 topics 分开。首页最多推荐 3 个，但 `topicIds` 必须保留完整公开名单；仅退出首页用 `homeHidden`。这些设置不删除作品，也不保证 feeds 停推；见运维参考。
- 黑名单只有 `hidden`、`view_only`，前者优先；删除规则恢复原权限，不把未知许可变成可下载。
- 保留未涉及的作品、来源、许可、专题、可变配置与历史版本。隐藏图像保留资料与收藏，不能用删作品/物理文件代替。
- 不修补旧 release 的 JSON；普通 JSON 不标成 gzip；目录和详情路径中的两层 revision 一致。
- 小程序会话固定目录快照；更新后真正冷启动。黑名单单独定时刷新，二者不能混为一谈。

运行 `node --test "$SKILL_DIR/scripts/oss-audit.test.mjs"` 验证校验器。脚本只校验结构、关联、差异和入口一致性，不认定版权、不检查图像像素、不代替远端文件校验，也不授予发布权限。

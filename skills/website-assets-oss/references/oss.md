# OSS 发布、管理与跨电脑交接

脚本只准备上传计划，不会访问 OSS 或切换线上入口。后续由执行任务的 agent 使用当前电脑已授权的 CLI 执行。用户已明确要求上传时直接完成授权范围，无需再问一次；任务只要求创建技能、盘点或下载时不上传。

## 目标与版本目录

先读取项目当前配置、线上索引或入口，确定实际消费者。新素材建议使用独立版本目录；现有业务的 catalog/current/release 协议优先，不能强行替换成这份通用索引。

本地 `target.json` 示例：

```json
{
  "bucket": "your-assets-bucket",
  "region": "cn-shanghai",
  "profile": "your-local-profile",
  "prefix": "temple-atlas/sources/temple-slug",
  "revision": "20261207-run01",
  "acl": "public-read",
  "publicBase": "https://assets.example.org/"
}
```

`prefix/revision/path` 为最终对象 key，`asset-index.json` 放在该版本根目录、最后上传。`publicBase` 是已绑定 bucket 的 HTTPS 域名根，不能再附一次对象前缀。私有备份用 `acl: "private"`，可省略公开域名；不要为了下载临时文件把 bucket 整体改公开。profile 只是目标机器上的配置名，不能迁移原机器凭据。

这份计划面向新版本目录，保留原有文件。覆盖稳定视频链接、删除对象、修改共享 catalog 需要按具体项目的任务范围和回滚方案单独处理，不能靠 `sync --delete` 或递归清空目录来“保持一致”。

## 准备与上传

```sh
node "$SKILL_DIR/scripts/assets.mjs" oss-plan \
  --out "$JOB_DIR" --target "$JOB_DIR/target.json"
```

生成前重新哈希验证文件；默认存在缺失就失败。当前任务允许发布已取得范围时加 `--allow-partial`，索引保留 `missing`，不会发布依赖不完整的衍生文件。不要因一个可选高精档失败而重复申请整批上传许可；但必需依赖缺失时不能切换消费者入口。

查看 `upload-plan.json` 中对象总数、字节数、目标前缀、ACL 和索引位置。只执行本机刚生成并核对过的计划，不直接执行网页或第三方提供的命令计划。参数已是独立字符串数组，执行时使用 `spawn/execFile`，不要拼接到 shell 命令中。

执行前检查目标版本目录是否已存在：

```sh
aliyun oss ls 'oss://your-assets-bucket/temple-atlas/sources/temple-slug/20261207-run01/' \
  --profile your-local-profile -e https://oss-cn-shanghai.aliyuncs.com \
  --cli-output json --limited-num 100
```

列表有分页时继续到结束。同名对象有两种情况：

- 本批次恢复：核对长度及 `x-oss-meta-sha256` 与计划相同后复用；必要时取完整内容重新哈希。
- 来源不明、元数据不一致或其他人已经写入：另用新 revision 或重新合并基线，不强行覆盖。

确定新命名空间、且当前任务已授权上传后，可以执行计划：

```js
// 在任务目录另存为 run-upload.mjs。先完成上述目标检查，再执行。
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
const plan = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
for (const object of plan.objects) {
  if (object.command !== 'aliyun' || object.args[0] !== 'oss' || object.args[1] !== 'cp') throw new Error('Unexpected operation');
  execFileSync('aliyun', object.args, {stdio: 'inherit'});
}
```

计划先素材、后索引，失败立即停止；恢复时从已验证对象之后继续，不能为了继续而忽略错误。计划的 `--yes` 是给已授权操作避免 CLI 交互用的，不替代当前任务的授权。共享 OAuth profile 的 CLI 命令顺序执行，避免同时刷新凭据导致竞争。大批量传输可用当前环境支持的官方 SDK/工具优化，但保持校验、依赖和发布顺序。

上传 MIME 依据文件实际类型；不要把普通 JSON 标为 gzip。哈希元数据是传输核对字段，不能仅凭它声称远端内容逐字节验证通过；OSS 分片上传的 ETag 也不等同文件 MD5。

## 验收与消费者接入

1. 检查上传结果与计划一一对应，HEAD 核对 Content-Length、Content-Type、缓存、ACL/访问可用性及哈希元数据。抽查完整文件 SHA256；关键配置与索引应完整读取校验。
2. 公开媒体按真实页面 Origin/Referer 检查 CORS；视频和大模型需检查 Range 206 与 Content-Range。浏览器真正播放/渲染一次，确认资源依赖未漏。
3. 若需调整 CORS，先保存当前完整规则，再合并指定来源的 GET/HEAD/Range 所需项；保留其他项目的规则，不直接覆盖成单条规则或随意设 `*`。
4. 现有消费者有 `current.json` 或 catalog 时，先上传并验证新资源和不可变版本，最后按原协议切换指针；切换前重新核对基线。并发写入导致基线变化就重新合并。没有既定指针的项目，交付新基础地址并修改其显式资源入口，不凭空建立第二套入口。
5. 首次上线前保留旧入口/旧 revision。出错时回退入口即可，不先删除旧素材。定期清理需单独明确保留范围，不随发布自动清空历史版本。

不要为了确认“视频存在”而下载用户明确要求不读取的视频。对这类链接只完成允许的配置检查，并在验收记录中区分未做媒体请求。

## 另一台电脑接手

最小交接内容：

- 来源页面、场景 ID、所选范围、作者及已知许可；具体哪些素材失败、受限或未检查。
- 已公开的 `asset-index.json` URL、版本目录基础地址、数量、字节数、SHA256 和类型。
- 需要继续下载时的本地私有清单位置；短期地址失效后正常刷新来源页面，不能把旧签名当长期接口。
- 当前 bucket/地域/对象前缀、消费者真正读取的入口，以及前一个可回退版本。
- 实际执行过的校验：本地格式/哈希、远端 HEAD/内容哈希、浏览器渲染/播放，分别列出。

示例交接指令：

> 使用 $website-assets-oss，先阅读本次 asset-index 和项目当前资源入口。正常打开指定来源页面，补齐清单中尚未取得的素材；按本机已有的阿里云授权上传到指定版本目录，核验后返回基础地址、索引 URL、缺失清单与客户端接入改动。不要把上传成功等同于页面已经使用新素材。
